//! Маршруты `/api/v1/sales/customers` и открытые без входа `/api/v1/public/signup`.

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::IntoResponse;
use contracts::Permission;
use contracts::customers::{
    CustomerErase, CustomerFound, CustomerInput, CustomerList, CustomerQuery, CustomerSettingsView, CustomerView,
    PhoneLink, SignupForm, SignupInput, SignupInvite,
};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use serde::Deserialize;
use uuid::Uuid;

use super::signup::Client;
use super::{services as s, settings, shop_page, signup};

const VIEW: Access = Access::Permission(Permission::SalesCustomersView);
const FIND: Access = Access::Permission(Permission::PosCustomerFind);
const SETTINGS: Access = Access::Permission(Permission::SettingsCompany);

pub(crate) fn routes(r: Routes) -> Routes {
    r.get("/customers", VIEW, list)
        .get("/customers/{id}", VIEW, view)
        .post(
            "/customers/{id}",
            Access::Permission(Permission::SalesCustomersEdit),
            update,
        )
        .post(
            "/customers/{id}/erase",
            Access::Permission(Permission::SalesCustomersDelete),
            erase,
        )
        .get("/customers/find", FIND, find)
        .get("/customers/find/{id}", FIND, found)
        // Приглашение показывают и касса, и «Покупатели»: в нём только открытый адрес страницы.
        .get("/customers/invite", Access::Session, invite)
        // Адрес страницы нужен телефону до входа сотрудника: от него зависит значок (ADR-0111).
        .get("/phone-page", Access::Device, phone_page)
        .get("/customers/settings", SETTINGS, get_settings)
        .post("/customers/settings", SETTINGS, save_settings)
}

/// Только на сервере учёта: на компьютере магазина страницы регистрации нет.
pub(crate) fn public_routes() -> Routes {
    Routes::new()
        .get("/signup/{code}", Access::Public, signup_form)
        .post("/signup/{code}", Access::Public, sign_up)
        .get("/signup/{code}/logo", Access::Public, signup_logo)
}

async fn list(State(st): State<AppState>, ctx: Ctx, Query(q): Query<CustomerQuery>) -> AppResult<Json<CustomerList>> {
    Ok(Json(s::list(&st.db, &ctx, &q).await?))
}

async fn view(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<CustomerView>> {
    Ok(Json(s::view(&st.db, &ctx, id).await?))
}

async fn update(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<CustomerInput>,
) -> AppResult<StatusCode> {
    s::update(&st.db, &ctx, id, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn erase(
    State(st): State<AppState>,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<CustomerErase>,
) -> AppResult<StatusCode> {
    s::erase(&st.db, &ctx, id, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct FindQuery {
    phone: String,
}

async fn find(State(st): State<AppState>, ctx: Ctx, Query(q): Query<FindQuery>) -> AppResult<Json<Vec<CustomerFound>>> {
    Ok(Json(s::find(&st.db, &ctx, &q.phone).await?))
}

async fn found(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Json<CustomerFound>> {
    Ok(Json(s::found(&st.db, &ctx, id).await?))
}

async fn invite(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<SignupInvite>> {
    Ok(Json(settings::invite_view(&st.db, &ctx).await?))
}

async fn phone_page(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<PhoneLink>> {
    Ok(Json(shop_page::phone_page(&st.db, &ctx).await?))
}

async fn get_settings(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<CustomerSettingsView>> {
    Ok(Json(settings::view(&st.db, &ctx).await?))
}

async fn save_settings(
    State(st): State<AppState>,
    ctx: Ctx,
    Json(b): Json<serde_json::Value>,
) -> AppResult<Json<CustomerSettingsView>> {
    Ok(Json(settings::save(&st.db, &ctx, b).await?))
}

async fn signup_form(State(st): State<AppState>, Path(code): Path<String>) -> AppResult<Json<SignupForm>> {
    Ok(Json(signup::form(&st.db, &code).await?))
}

async fn signup_logo(State(st): State<AppState>, Path(code): Path<String>) -> AppResult<impl IntoResponse> {
    let (mime, bytes) = signup::logo(&st.db, &st.files, &code).await?;
    let headers = [
        (header::CONTENT_TYPE, mime),
        (header::CACHE_CONTROL, "public, max-age=3600".into()),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
    ];
    Ok((headers, bytes))
}

async fn sign_up(
    State(st): State<AppState>,
    Path(code): Path<String>,
    headers: HeaderMap,
    Json(b): Json<SignupInput>,
) -> AppResult<StatusCode> {
    signup::register(&st.db, &code, &client(&headers), &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Адрес посетителя ставит Caddy: он последний в `X-Forwarded-For`, всё левее мог прислать сам посетитель.
fn client(h: &HeaderMap) -> Client {
    let text = |name: &str| h.get(name).and_then(|v| v.to_str().ok());
    Client {
        ip: text("x-forwarded-for")
            .and_then(|v| v.rsplit(',').next())
            .and_then(|v| v.trim().parse().ok()),
        user_agent: text(header::USER_AGENT.as_str()).map(|v| v.chars().take(400).collect()),
    }
}
