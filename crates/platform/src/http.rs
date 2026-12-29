//! Маршруты модулей с обязательным уровнем доступа (ТЗ 12.2 «Права»):
//! модуль получает только [`Routes`], а каждый метод добавления маршрута требует [`Access`],
//! поэтому маршрут без права не собирается. Проверка выполняется на сервере для каждого запроса.

use std::future::Future;
use std::net::{IpAddr, Ipv4Addr};
use std::pin::Pin;
use std::sync::Arc;

use axum::Router;
use axum::extract::{DefaultBodyLimit, FromRequestParts, Request, State};
use axum::handler::Handler;
use axum::http::HeaderMap;
use axum::http::request::Parts;
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::routing::{MethodRouter, get, post};
use chrono::Utc;
use contracts::Permission;
use uuid::Uuid;

use crate::db::Db;
use crate::error::AppError;
use crate::session::SessionKeys;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Кто может вызвать маршрут.
#[derive(Clone, Copy, Debug)]
pub enum Access {
    /// Без входа (проверка работы сервера, страница регистрации покупателя).
    Public,
    /// Зарегистрированный компьютер, без входа сотрудника (экран блокировки, вход).
    Device,
    /// Вошедший сотрудник, без отдельного права (свои данные: меню, смена PIN).
    Session,
    /// Вошедший сотрудник с правом из матрицы 5.2.
    Permission(Permission),
}

/// Зарегистрированное устройство.
#[derive(Clone, Copy, Debug)]
pub struct DeviceCtx {
    pub tenant_id: Uuid,
    pub store_id: Uuid,
    pub device_id: Uuid,
}

/// Права сотрудника, прочитанные из БД для текущего запроса.
#[derive(Clone, Debug, Default)]
pub struct Granted {
    pub permissions: Vec<Permission>,
    /// Права с областью «свои»: только свои документы (ТЗ 5.2; замечания 31, 134 к b1.6).
    pub own: Vec<Permission>,
}

impl Granted {
    pub fn has(&self, p: Permission) -> bool {
        self.permissions.contains(&p)
    }

    /// Право на все записи, а не только свои.
    pub fn all(&self, p: Permission) -> bool {
        self.has(p) && !self.own.contains(&p)
    }
}

/// Контекст запроса после проверки доступа.
#[derive(Clone, Debug)]
pub struct Ctx {
    pub tenant_id: Uuid,
    pub store_id: Option<Uuid>,
    pub device_id: Option<Uuid>,
    pub user_id: Option<Uuid>,
    pub granted: Granted,
    /// «Проверка без PIN-кодов» (ADR-0079): PIN-код не сверяется, права проверяются как всегда.
    pub pin_free: bool,
}

impl Ctx {
    /// Сотрудник, вошедший в сессию; для маршрутов `Session` и `Permission` он есть всегда.
    pub fn user(&self) -> Result<Uuid, AppError> {
        self.user_id.ok_or(AppError::Unauthorized)
    }
    /// Магазин запроса. Устройства может и не быть: ИИ владельца обращается без него (ADR-0130).
    pub fn store(&self) -> Result<Uuid, AppError> {
        self.store_id.ok_or(AppError::DeviceUnknown)
    }
    pub fn device(&self) -> Result<DeviceCtx, AppError> {
        match (self.device_id, self.store_id) {
            (Some(device_id), Some(store_id)) => Ok(DeviceCtx {
                tenant_id: self.tenant_id,
                store_id,
                device_id,
            }),
            _ => Err(AppError::DeviceUnknown),
        }
    }
}

impl<S: Send + Sync> FromRequestParts<S> for Ctx {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        parts.extensions.get::<Ctx>().cloned().ok_or(AppError::Unauthorized)
    }
}

/// Проверка устройств и прав. Реализуется на сервере из публичных интерфейсов модулей
/// `core` (устройства) и `auth` (права), чтобы платформа не читала чужие таблицы.
pub trait Authenticator: Send + Sync {
    fn device<'a>(&'a self, db: &'a Db, token: &'a str) -> BoxFuture<'a, Result<DeviceCtx, AppError>>;
    fn granted<'a>(&'a self, db: &'a Db, tenant_id: Uuid, user_id: Uuid) -> BoxFuture<'a, Result<Granted, AppError>>;
    /// Магазин действующего устройства; устройство личное, а сотрудник не его владелец, — отказ во входе (ADR-0107).
    fn device_store<'a>(
        &'a self,
        db: &'a Db,
        tenant_id: Uuid,
        device_id: Uuid,
        user_id: Uuid,
    ) -> BoxFuture<'a, Result<Uuid, AppError>>;
    /// Включена ли «Проверка без PIN-кодов» (ADR-0079): только сервер ПК, связанный с сервером разработки.
    fn pin_free(&self) -> bool {
        false
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: Db,
    pub sessions: SessionKeys,
    pub files: crate::files::FileStore,
    pub auth: Arc<dyn Authenticator>,
    /// Скидки чека: реализует `sales`, вызывает `pos` (ADR-0007 п. 2).
    pub discounts: Arc<Discounts>,
}

pub type Discounts = dyn contracts::discounts::CartDiscounts<sqlx::PgConnection, AppError>;

pub const DEVICE_HEADER: &str = "x-device-token";

/// Маршрут модуля: метод, путь и доступ — для проверок по всем маршрутам (замечание 132 к b1.6).
#[derive(Clone, Debug)]
pub struct RouteSpec {
    pub method: &'static str,
    pub path: String,
    pub access: Access,
}

/// Маршруты одного модуля.
pub struct Routes {
    router: Router<AppState>,
    specs: Vec<RouteSpec>,
}

impl Default for Routes {
    fn default() -> Self {
        Self::new()
    }
}

impl Routes {
    pub fn new() -> Self {
        Routes {
            router: Router::new(),
            specs: Vec::new(),
        }
    }

    pub fn get<H, T>(self, path: &str, access: Access, handler: H) -> Self
    where
        H: Handler<T, AppState>,
        T: 'static,
    {
        self.add("GET", path, access, get(handler))
    }

    pub fn post<H, T>(self, path: &str, access: Access, handler: H) -> Self
    where
        H: Handler<T, AppState>,
        T: 'static,
    {
        self.add("POST", path, access, post(handler))
    }

    /// POST с телом больше общего предела сервера: фото накладной с компьютера на сервер учёта (ADR-0069).
    pub fn post_large<H, T>(self, path: &str, access: Access, max_bytes: usize, handler: H) -> Self
    where
        H: Handler<T, AppState>,
        T: 'static,
    {
        let method = post(handler).layer(DefaultBodyLimit::max(max_bytes));
        self.add("POST", path, access, method)
    }

    /// Все маршруты модуля — список для тестов прав.
    pub fn specs(&self) -> &[RouteSpec] {
        &self.specs
    }

    fn add(mut self, verb: &'static str, path: &str, access: Access, method: MethodRouter<AppState>) -> Self {
        self.specs.push(RouteSpec {
            method: verb,
            path: path.to_owned(),
            access,
        });
        let guarded = method.route_layer(middleware::from_fn(move |req: Request, next: Next| {
            check(access, req, next)
        }));
        Routes {
            router: self.router.route(path, guarded),
            specs: self.specs,
        }
    }

    /// Собирает маршруты модуля под префиксом `/api/v1/<prefix>`.
    pub fn nest_into(self, app: Router<AppState>, prefix: &str) -> Router<AppState> {
        app.nest(&format!("/api/v1/{prefix}"), self.router)
    }
}

async fn check(access: Access, mut req: Request, next: Next) -> Result<Response, AppError> {
    let state = req
        .extensions()
        .get::<AppState>()
        .cloned()
        .ok_or_else(|| AppError::Internal("состояние приложения не подключено".into()))?;
    let device_token = header(&req, DEVICE_HEADER).map(str::to_owned);
    let bearer = header(&req, "authorization")
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::to_owned);
    let ctx = authorize(&state, access, device_token.as_deref(), bearer.as_deref()).await?;
    let device = ctx.as_ref().and_then(|c| c.device_id);
    if let Some(ctx) = ctx {
        req.extensions_mut().insert(ctx);
    }
    Ok(crate::db::on_behalf(device, next.run(req)).await)
}

async fn authorize(
    state: &AppState,
    access: Access,
    device_token: Option<&str>,
    bearer: Option<&str>,
) -> Result<Option<Ctx>, AppError> {
    match access {
        Access::Public => Ok(None),
        Access::Device => {
            let token = device_token.ok_or(AppError::DeviceUnknown)?;
            let d = state.auth.device(&state.db, token).await?;
            Ok(Some(Ctx {
                tenant_id: d.tenant_id,
                store_id: Some(d.store_id),
                device_id: Some(d.device_id),
                user_id: None,
                granted: Granted::default(),
                pin_free: state.auth.pin_free(),
            }))
        }
        Access::Session | Access::Permission(_) => {
            let bearer = bearer.ok_or(AppError::Unauthorized)?;
            let claims = state.sessions.verify(bearer, Utc::now())?;
            let granted = state.auth.granted(&state.db, claims.tenant_id, claims.user_id).await?;
            if let Access::Permission(p) = access
                && !granted.has(p)
            {
                return Err(AppError::Forbidden);
            }
            let store_id = state
                .auth
                .device_store(&state.db, claims.tenant_id, claims.device_id, claims.user_id)
                .await?;
            Ok(Some(Ctx {
                tenant_id: claims.tenant_id,
                store_id: Some(store_id),
                device_id: Some(claims.device_id),
                user_id: Some(claims.user_id),
                granted,
                pin_free: state.auth.pin_free(),
            }))
        }
    }
}

fn header<'a>(req: &'a Request, name: &str) -> Option<&'a str> {
    req.headers().get(name).and_then(|v| v.to_str().ok())
}

/// Состояние в расширениях запроса, чтобы проверка доступа работала на любом маршруте.
pub async fn inject_state(State(state): State<AppState>, mut req: Request, next: Next) -> Response {
    req.extensions_mut().insert(state);
    next.run(req).await
}

/// Адрес посетителя ставит Caddy: он последний в `X-Forwarded-For`, всё левее мог прислать сам посетитель.
pub fn client_ip(h: &HeaderMap) -> IpAddr {
    h.get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit(',').next())
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED))
}
