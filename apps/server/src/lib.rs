//! Сборка сервера из модулей (ТЗ 3.6, 3.8 `apps/server`).

mod connect;
pub mod demo_goods;
#[cfg(feature = "local")]
pub mod local;
pub mod mail;
pub mod new_store;
pub mod pg_install;
pub mod phone;
pub mod relay;
pub mod seed;
pub mod signup;

use std::sync::Arc;

use axum::extract::{DefaultBodyLimit, Request};
use axum::middleware::{self, Next};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::get;
use axum::{Extension, Router};
use module_assistant::Assistant;
use platform::http::{BoxFuture, inject_state};
use platform::migrate::ModuleMigrations;
use platform::module::Manifest;
use platform::{AppError, AppState, Authenticator, Db, DeviceCtx, Granted};
use std::time::Duration;

use axum::http::{HeaderName, HeaderValue, Method, header};
use platform::http::DEVICE_HEADER;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::request_id::{MakeRequestUuid, PropagateRequestIdLayer, SetRequestIdLayer};
use tower_http::trace::TraceLayer;
use uuid::Uuid;

/// Все модули в порядке зависимостей (таблица 3.7).
/// Подписчики шины событий (outbox) всех модулей.
pub fn outbox_handlers() -> Vec<module_core::outbox::Handler> {
    let mut all = module_sales::orders::handlers();
    all.extend(module_pos::handlers());
    all.extend(module_notify::handlers());
    all
}

pub fn manifests() -> Vec<Manifest> {
    vec![
        module_core::MANIFEST,
        module_auth::MANIFEST,
        module_catalog::MANIFEST,
        module_stock::MANIFEST,
        module_sales::MANIFEST,
        module_pos::MANIFEST,
        module_sync::MANIFEST,
        module_notify::MANIFEST,
        module_backup::MANIFEST,
        module_money::MANIFEST,
        module_analytics::MANIFEST,
        module_staff::MANIFEST,
        module_history::MANIFEST,
        module_assistant::MANIFEST,
        module_search::MANIFEST,
        module_nkt::MANIFEST,
        module_marking::MANIFEST,
        module_multistore::MANIFEST,
        module_storefront::MANIFEST,
        module_mailing::MANIFEST,
        module_billing::MANIFEST,
        module_fx::MANIFEST,
    ]
}

/// Миграции модулей в порядке зависимостей.
pub fn migrations() -> Vec<ModuleMigrations> {
    vec![
        module_core::migrations(),
        module_auth::migrations(),
        module_catalog::migrations(),
        module_stock::migrations(),
        module_pos::migrations(),
        module_sales::migrations(),
        module_sync::migrations(),
        module_notify::migrations(),
        module_money::migrations(),
        module_staff::migrations(),
        module_assistant::migrations(),
        module_backup::migrations(),
        module_billing::migrations(),
        module_fx::migrations(),
        module_storefront::migrations(),
    ]
}

/// Проверка устройств и прав через публичные интерфейсы модулей core и auth.
pub struct ModuleAuthenticator;

impl Authenticator for ModuleAuthenticator {
    fn device<'a>(&'a self, db: &'a Db, token: &'a str) -> BoxFuture<'a, Result<DeviceCtx, AppError>> {
        Box::pin(module_core::devices::verify(db, token))
    }
    fn granted<'a>(&'a self, db: &'a Db, tenant_id: Uuid, user_id: Uuid) -> BoxFuture<'a, Result<Granted, AppError>> {
        Box::pin(module_auth::granted(db, tenant_id, user_id, false))
    }
    fn device_store<'a>(
        &'a self,
        db: &'a Db,
        tenant_id: Uuid,
        device_id: Uuid,
        user_id: Uuid,
    ) -> BoxFuture<'a, Result<Uuid, AppError>> {
        Box::pin(module_core::devices::store_of(db, tenant_id, device_id, user_id))
    }
}

/// То же на сервере ПК — с «Проверкой без PIN-кодов» (ADR-0079). У сервера учёта её нет: он сверяет PIN-код всегда.
struct PcAuthenticator(module_sync::net::Net);

impl Authenticator for PcAuthenticator {
    fn device<'a>(&'a self, db: &'a Db, token: &'a str) -> BoxFuture<'a, Result<DeviceCtx, AppError>> {
        ModuleAuthenticator.device(db, token)
    }
    fn granted<'a>(&'a self, db: &'a Db, tenant_id: Uuid, user_id: Uuid) -> BoxFuture<'a, Result<Granted, AppError>> {
        Box::pin(module_auth::granted(db, tenant_id, user_id, self.0.is_pin_free()))
    }
    fn device_store<'a>(
        &'a self,
        db: &'a Db,
        tenant_id: Uuid,
        device_id: Uuid,
        user_id: Uuid,
    ) -> BoxFuture<'a, Result<Uuid, AppError>> {
        ModuleAuthenticator.device_store(db, tenant_id, device_id, user_id)
    }
    fn pin_free(&self) -> bool {
        self.0.is_pin_free()
    }
}

pub fn state(db: Db, sessions: platform::session::SessionKeys) -> AppState {
    state_with_files(db, sessions, platform::files::FileStore::from_env())
}

/// Состояние с явной папкой файлов (сервер на ПК — папка данных программы).
pub fn state_with_files(
    db: Db,
    sessions: platform::session::SessionKeys,
    files: platform::files::FileStore,
) -> AppState {
    platform::migrate::remember(&migrations());
    AppState {
        db,
        sessions,
        files,
        auth: Arc::new(ModuleAuthenticator),
        discounts: Arc::new(module_sales::PromoDiscounts),
    }
}

/// HTTP-приложение с разрешёнными адресами окна приложения ПК (CORS).
/// Tauri открывает интерфейс с адреса `tauri://localhost` (macOS) или `http://tauri.localhost` (Windows).
pub fn app_with_cors(state: AppState, origins: &[String]) -> Router {
    with_cors(app(state), origins)
}

/// То же с резервными копиями магазинов — рабочий сервер учёта.
pub fn app_with_backups(state: AppState, origins: &[String], backups: module_backup::Backups) -> Router {
    let router = module_backup::nest_into(
        central_modules(Assistant::central(), signup::Signup::from_env()),
        module_backup::Place::Server(backups),
    );
    with_cors(finish(router, state), origins)
}

fn with_cors(router: Router, origins: &[String]) -> Router {
    let allowed: Vec<HeaderValue> = origins.iter().filter_map(|o| HeaderValue::from_str(o).ok()).collect();
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(allowed))
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            header::ACCEPT_LANGUAGE,
            HeaderName::from_static(DEVICE_HEADER),
        ])
        .max_age(Duration::from_secs(3600));
    router.layer(cors)
}

/// HTTP-приложение сервера ПК: маршруты сервера учёта и обмен с ним (`/api/v1/sync/local`) — с теми же CORS и языком.
pub fn local_app(state: AppState, origins: &[String], owner: sqlx::PgPool, net: module_sync::net::Net) -> Router {
    let state = AppState {
        auth: Arc::new(PcAuthenticator(net.clone())),
        ..state
    };
    let assistant = relay::Relay::assistant(owner.clone(), net.clone());
    let place = module_backup::Place::Pc {
        owner: owner.clone(),
        net: net.clone(),
    };
    let router = module_backup::nest_into(modules(assistant), place);
    let sessions = state.sessions.clone();
    with_cors(
        finish(module_sync::local::nest_into(router, owner, net, sessions), state),
        origins,
    )
}

/// Наибольший размер тела запроса — как у загружаемого фото; больше — ответ 413. Задан явно, а не по умолчанию
/// axum, чтобы не измениться незаметно при обновлении библиотеки.
pub const BODY_LIMIT: usize = module_core::files::MAX_BYTES;

/// HTTP-приложение: маршруты модулей этапа 1 под `/api/v1/<модуль>`, страница регистрации покупателя — `/reg/<код>`.
pub fn app(state: AppState) -> Router {
    app_with_assistant(state, Assistant::central())
}

/// Модули, регистрация покупателя и создание магазина: они есть только у сервера учёта, на компьютере магазина их нет.
fn central_modules(assistant: Assistant, signup: signup::Signup) -> Router<AppState> {
    let router = module_sales::public_routes().nest_into(modules(assistant), "public");
    let router = connect::routes().nest_into(router, "phone");
    signup::routes()
        .nest_into(router, "owner")
        .layer(Extension(signup))
        .layer(Extension(module_assistant::links::Here))
        .route("/reg/{code}", get(signup_page))
        .merge(module_assistant::links::router())
}

/// Страница одна для всех магазинов: анкету и правила она запрашивает сама.
async fn signup_page() -> impl IntoResponse {
    (
        [
            (header::REFERRER_POLICY, "no-referrer"),
            (header::X_FRAME_OPTIONS, "DENY"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self'",
            ),
        ],
        Html(include_str!("../../signup/index.html")),
    )
}

/// То же с другими службами ИИ (тесты — с заглушкой).
pub fn app_with_assistant(state: AppState, assistant: Assistant) -> Router {
    finish(central_modules(assistant, signup::Signup::from_env()), state)
}

/// То же со своими правилами создания магазинов (тесты — с заглушкой писем).
pub fn app_with_signup(state: AppState, signup: signup::Signup) -> Router {
    finish(central_modules(Assistant::central(), signup), state)
}

fn modules(assistant: Assistant) -> Router<AppState> {
    let mut router = Router::new();
    router = module_core::routes().nest_into(router, "core");
    router = module_auth::routes().nest_into(router, "auth");
    router = module_catalog::routes().nest_into(router, "catalog");
    router = module_stock::routes().nest_into(router, "stock");
    router = module_pos::routes().nest_into(router, "pos");
    router = module_sales::routes().nest_into(router, "sales");
    router = module_sync::routes().nest_into(router, "sync");
    router = module_notify::routes().nest_into(router, "notify");
    router = module_staff::routes().nest_into(router, "staff");
    router = module_assistant::routes().nest_into(router, "assistant");
    router = module_money::routes().nest_into(router, "money");
    router = module_history::routes().nest_into(router, "history");
    router = module_analytics::home_routes().nest_into(router, "home");
    router = module_analytics::routes().nest_into(router, "analytics");
    module_search::routes()
        .nest_into(router, "search")
        .layer(Extension(assistant))
}

fn finish(router: Router<AppState>, state: AppState) -> Router {
    router
        .layer(DefaultBodyLimit::max(BODY_LIMIT))
        .layer(middleware::from_fn_with_state(state.clone(), inject_state))
        .layer(middleware::from_fn(language))
        .layer(PropagateRequestIdLayer::x_request_id())
        .layer(TraceLayer::new_for_http())
        .layer(SetRequestIdLayer::x_request_id(MakeRequestUuid))
        .with_state(state)
}

/// Тексты ответа — на языке сотрудника: его программа присылает в `Accept-Language` (ADR-0048).
async fn language(req: Request, next: Next) -> Response {
    let lang = req
        .headers()
        .get(header::ACCEPT_LANGUAGE)
        .and_then(|v| v.to_str().ok())
        .and_then(i18n::Lang::parse)
        .unwrap_or(i18n::Lang::Ru);
    i18n::scope(lang, next.run(req)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn module_codes_are_unique_and_dependencies_are_declared_earlier_or_external() {
        let all = manifests();
        let codes: HashSet<_> = all.iter().map(|m| m.code).collect();
        assert_eq!(codes.len(), all.len());
        // Модули этапа 1, которых ещё нет, появятся в следующих вехах.
        let future = ["pos"];
        for (i, m) in all.iter().enumerate() {
            for dep in m.depends_on {
                let earlier = all[..i].iter().any(|p| p.code == *dep);
                assert!(
                    earlier || future.contains(dep),
                    "{}: зависимость {dep} не объявлена выше",
                    m.code
                );
            }
        }
    }

    #[test]
    fn every_declared_permission_belongs_to_one_module() {
        let mut seen = HashSet::new();
        for m in manifests() {
            for p in m.permissions {
                assert!(seen.insert(*p), "право {} объявлено дважды", p.code());
            }
        }
    }

    #[test]
    fn stage_two_stubs_have_no_permissions() {
        for m in manifests().iter().filter(|m| m.stage == 2) {
            assert!(m.permissions.is_empty(), "{}", m.code);
        }
    }
}
