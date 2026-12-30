use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{Html, IntoResponse, Response};
use contracts::Permission;
use contracts::api::{
    CompanyDetails, CompanyLogo, FileRef, Health, InventorySettings, NumberSettings, OutputInput, PrintSettings,
    ReceiptSettings, SalesSettings, StoreLook, SupportInfo, SupportLogInput, UserPref, UserPrefInput,
};
use platform::{Access, AppError, AppResult, AppState, Ctx, Routes};
use uuid::Uuid;

use crate::audit::{self, Action, Confirmed};
use crate::{changes, desktop, details, files, logo, prefs, settings, support};

pub fn routes() -> Routes {
    Routes::new()
        .get("/health", Access::Public, health)
        // Новая версия программы (ADR-0105): тайного в записи нет, программа спрашивает и до входа сотрудника.
        .get("/desktop-release", Access::Public, desktop_release)
        // Что изменилось в версии (ADR-0140): страница для браузера, ссылка на неё — в окне обновления.
        .get("/changes/{version}", Access::Public, changes_page)
        // Фото товаров и дефектов: загружает и смотрит любой сотрудник в сессии; права на сам товар
        // или документ проверяет модуль, который ссылается на файл.
        .post("/files", Access::Session, upload)
        .get("/files/{id}", Access::Session, download)
        // Личные настройки вида — свои у каждого сотрудника (ТЗ 6.2, 8.2).
        .get("/prefs", Access::Session, list_prefs)
        .post("/prefs", Access::Session, save_pref)
        .post("/prefs/reset-tables", Access::Session, reset_tables)
        // «Справка»: поддержка доступна и с экрана входа — журнал нужен, когда войти не получается.
        // «Числа и округление» (ADR-0033): читают все — по ним работают поля ввода; меняет владелец.
        .get("/settings/numbers", Access::Session, get_numbers)
        .post(
            "/settings/numbers",
            Access::Permission(Permission::SettingsCompany),
            save_numbers,
        )
        // Чек магазина (замечание 376): читает касса, меняет право «Компания».
        .get("/settings/receipt", Access::Session, get_receipt)
        .post(
            "/settings/receipt",
            Access::Permission(Permission::SettingsCompany),
            save_receipt,
        )
        // Общие продажи (ADR-0080): касса узнаёт о них из своего состояния.
        .get(
            "/settings/sales",
            Access::Permission(Permission::SettingsCompany),
            get_sales,
        )
        .post(
            "/settings/sales",
            Access::Permission(Permission::SettingsCompany),
            save_sales,
        )
        // Продажи при полной инвентаризации (ADR-0147): читают окна инвентаризации, меняет право «Компания».
        .get("/settings/inventory", Access::Session, get_inventory)
        .post(
            "/settings/inventory",
            Access::Permission(Permission::SettingsCompany),
            save_inventory,
        )
        // Этикетки, метки и документы на А4 (ADR-0049): читает окно печати, меняет право «Компания».
        .get("/settings/print", Access::Session, get_print)
        .post(
            "/settings/print",
            Access::Permission(Permission::SettingsCompany),
            save_print,
        )
        .post("/output", Access::Session, output)
        .get("/support", Access::Device, support_info)
        .post("/support/logs", Access::Device, support_log)
        .post("/devices/unlink", Access::Device, unlink_device)
        .get("/company", Access::Session, get_company)
        .post(
            "/company",
            Access::Permission(Permission::SettingsCompany),
            save_company,
        )
        .get(
            "/company/details",
            Access::Permission(Permission::SettingsCompany),
            get_details,
        )
        .post(
            "/company/details",
            Access::Permission(Permission::SettingsCompany),
            save_details,
        )
        .get(
            "/company/logo",
            Access::Permission(Permission::SettingsCompany),
            get_logo,
        )
        .post(
            "/company/logo",
            Access::Permission(Permission::SettingsCompany),
            save_logo,
        )
        .get(
            "/company/look",
            Access::Permission(Permission::SettingsCompany),
            get_look,
        )
        .post(
            "/company/look",
            Access::Permission(Permission::SettingsCompany),
            save_look,
        )
}

async fn desktop_release(State(s): State<AppState>) -> AppResult<Response> {
    let mut tx = s.db.system_tx().await?;
    let found = desktop::get(&mut tx).await?;
    tx.commit().await?;
    Ok(found.map_or_else(
        || StatusCode::NO_CONTENT.into_response(),
        |mut m| {
            changes::describe(&mut m);
            Json(m).into_response()
        },
    ))
}

#[derive(serde::Deserialize)]
struct PageLang {
    lang: Option<String>,
}

async fn changes_page(Path(version): Path<String>, Query(q): Query<PageLang>) -> AppResult<Response> {
    let lang = q
        .lang
        .as_deref()
        .and_then(i18n::Lang::parse)
        .unwrap_or_else(i18n::current);
    let page = changes::page(&version, lang).ok_or(AppError::NotFound)?;
    let headers = [
        (header::REFERRER_POLICY, "no-referrer"),
        (header::X_FRAME_OPTIONS, "DENY"),
        (
            header::CONTENT_SECURITY_POLICY,
            "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
        ),
    ];
    Ok((headers, Html(page)).into_response())
}

async fn get_company(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<contracts::api::CompanyView>> {
    Ok(Json(crate::company::get(&s.db, &ctx).await?))
}

async fn save_company(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(input): Json<contracts::api::CompanyInput>,
) -> AppResult<Json<contracts::api::CompanyView>> {
    Ok(Json(crate::company::save(&s.db, &ctx, &input).await?))
}

/// Компьютер отвязывает себя сам: сотрудника он проверил у себя и называет его.
async fn unlink_device(
    State(s): State<AppState>,
    ctx: Ctx,
    body: Option<Json<contracts::api::UnlinkedBy>>,
) -> AppResult<StatusCode> {
    let device = ctx.device()?;
    let by = match body.and_then(|Json(b)| b.user_id.map(|u| (u, b.confirmed_by))) {
        Some((user, how)) => {
            let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
            let known: bool = sqlx::query_scalar("SELECT EXISTS (SELECT FROM users WHERE id = $1)")
                .bind(user)
                .fetch_one(&mut *tx)
                .await?;
            tx.commit().await?;
            known.then(|| (user, Confirmed::from_code(how.as_deref())))
        }
        None => None,
    };
    crate::devices::unlink(&s.db, device, by).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn get_numbers(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<NumberSettings>> {
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    let n = settings::numbers(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(n))
}

async fn save_numbers(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(n): Json<NumberSettings>,
) -> AppResult<Json<NumberSettings>> {
    let by = ctx.user()?;
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    let was = settings::numbers(&mut tx).await?;
    settings::save_numbers(&mut tx, ctx.tenant_id, &n, by).await?;
    // Как записано: «без тиынов» — 0 знаков (ADR-0044 п. 2).
    let saved = settings::numbers(&mut tx).await?;
    audit::setting(&mut tx, &ctx, "numbers", audit::changes(&was, &saved)?).await?;
    tx.commit().await?;
    Ok(Json(saved))
}

async fn support_info() -> Json<SupportInfo> {
    Json(support::info())
}

async fn support_log(State(s): State<AppState>, ctx: Ctx, Json(input): Json<SupportLogInput>) -> AppResult<StatusCode> {
    support::save_log(&s.db, &ctx, &input).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn get_details(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<CompanyDetails>> {
    Ok(Json(details::get(&s.db, &ctx).await?))
}

async fn save_details(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(b): Json<CompanyDetails>,
) -> AppResult<Json<CompanyDetails>> {
    Ok(Json(details::save(&s.db, &ctx, &b).await?))
}

async fn get_logo(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<CompanyLogo>> {
    Ok(Json(logo::get(&s.db, &ctx).await?))
}

async fn save_logo(State(s): State<AppState>, ctx: Ctx, Json(b): Json<CompanyLogo>) -> AppResult<Json<CompanyLogo>> {
    Ok(Json(logo::save(&s.db, &ctx, &b).await?))
}

async fn get_look(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<StoreLook>> {
    Ok(Json(logo::get_look(&s.db, &ctx).await?))
}

async fn save_look(State(s): State<AppState>, ctx: Ctx, Json(b): Json<StoreLook>) -> AppResult<Json<StoreLook>> {
    Ok(Json(logo::save_look(&s.db, &ctx, &b).await?))
}

async fn list_prefs(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<Vec<UserPref>>> {
    Ok(Json(prefs::list(&s.db, &ctx).await?))
}

async fn save_pref(State(s): State<AppState>, ctx: Ctx, Json(input): Json<UserPrefInput>) -> AppResult<StatusCode> {
    prefs::save(&s.db, &ctx, &input).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn reset_tables(State(s): State<AppState>, ctx: Ctx) -> AppResult<StatusCode> {
    prefs::reset_tables(&s.db, &ctx).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn health() -> Json<Health> {
    Json(Health {
        status: "ok".into(),
        version: env!("CARGO_PKG_VERSION").into(),
        dev: std::env::var("RETAIL_DEV_SERVER").is_ok_and(|v| v == "1"),
        migrations: platform::migrate::known(),
    })
}

async fn upload(State(s): State<AppState>, ctx: Ctx, headers: HeaderMap, body: Bytes) -> AppResult<Json<FileRef>> {
    let mime = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let id = files::upload(&s.db, &s.files, &ctx, mime, body).await?;
    Ok(Json(FileRef { id }))
}

async fn download(State(s): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<impl IntoResponse> {
    let (mime, bytes) = files::download(&s.db, &s.files, &ctx, id).await?;
    Ok((
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "private, max-age=86400".into()),
        ],
        bytes,
    ))
}

async fn get_print(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<PrintSettings>> {
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    let p = settings::print(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(p))
}

/// Присылается только изменённое, остальное — как на сервере (замечание 563).
async fn save_print(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(change): Json<serde_json::Value>,
) -> AppResult<Json<PrintSettings>> {
    let by = ctx.user()?;
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    settings::lock(&mut tx, ctx.tenant_id, "print").await?;
    let was = settings::print(&mut tx).await?;
    let p = settings::patched(&was, change)?;
    settings::save_print(&mut tx, ctx.tenant_id, &p, by).await?;
    audit::setting(&mut tx, &ctx, "print", audit::changes(&was, &p)?).await?;
    tx.commit().await?;
    Ok(Json(p))
}

/// Печать, файл и «Поделиться» — в журнал действий (ТЗ 10.1).
async fn output(State(s): State<AppState>, ctx: Ctx, Json(p): Json<OutputInput>) -> AppResult<StatusCode> {
    let action = match (p.output.as_str(), p.file.as_str()) {
        ("print", "pdf") => Action::Print,
        ("save" | "share", "pdf" | "xlsx") => Action::Export,
        _ => return Err(AppError::Validation(i18n::tr("output-unknown").into())),
    };
    let cut = |v: &str, n: usize| v.trim().chars().take(n).collect::<String>();
    let section = p.section.as_deref().map(|s| cut(s, 20));
    let user = ctx.user()?;
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(user),
            device_id: Some(ctx.device()?.device_id),
            entity: "output",
            entity_id: Uuid::now_v7(),
            action,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({
                "output": p.output, "file": p.file, "form": cut(&p.form, 40), "title": cut(&p.title, 200),
                "section": section, "object_id": p.object_id
            })),
            comment: None,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn get_receipt(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<ReceiptSettings>> {
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    let r = settings::receipt(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(r))
}

async fn get_sales(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<SalesSettings>> {
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    let v = settings::sales(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(v))
}

/// От настройки зависит зарплата продавцов: кто и когда её менял — в журнале действий.
async fn save_sales(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(b): Json<SalesSettings>,
) -> AppResult<Json<SalesSettings>> {
    let by = ctx.user()?;
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    let was = settings::sales(&mut tx).await?;
    settings::save_sales(&mut tx, ctx.tenant_id, &b, by).await?;
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "stores",
            entity_id: ctx.device()?.store_id,
            action: Action::Update,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "event": "sales", "changes": audit::changes(&was, &b)? })),
            comment: Some(i18n::tr("shared-sales-title")),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(b))
}

async fn get_inventory(State(s): State<AppState>, ctx: Ctx) -> AppResult<Json<InventorySettings>> {
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    let v = settings::inventory(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(v))
}

/// От настройки зависит, продаёт ли касса: кто и когда её менял — в журнале действий.
async fn save_inventory(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(b): Json<InventorySettings>,
) -> AppResult<Json<InventorySettings>> {
    let by = ctx.user()?;
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    let was = settings::inventory(&mut tx).await?;
    settings::save_inventory(&mut tx, ctx.tenant_id, &b, by).await?;
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "stores",
            entity_id: ctx.device()?.store_id,
            action: Action::Update,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "event": "inventory", "changes": audit::changes(&was, &b)? })),
            comment: Some(i18n::tr("inventory-sales-setting")),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(b))
}

/// Настройки чека для журнала: вместо файла логотипа — есть он или нет.
fn receipt_shown(r: &ReceiptSettings) -> serde_json::Value {
    let mut v = serde_json::json!(r);
    v["logo_file_id"] = r.logo_file_id.is_some().into();
    v
}

/// Присылается только изменённое, остальное — как на сервере (замечание 563).
async fn save_receipt(
    State(s): State<AppState>,
    ctx: Ctx,
    Json(change): Json<serde_json::Value>,
) -> AppResult<Json<ReceiptSettings>> {
    let by = ctx.user()?;
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    settings::lock(&mut tx, ctx.tenant_id, "receipt").await?;
    let was = settings::receipt(&mut tx).await?;
    let r = settings::patched(&was, change)?;
    let saved = settings::save_receipt(&mut tx, ctx.tenant_id, &r, by).await?;
    let changes = audit::changes(&receipt_shown(&was), &receipt_shown(&saved))?;
    audit::setting(&mut tx, &ctx, "receipt", changes).await?;
    tx.commit().await?;
    Ok(Json(saved))
}
