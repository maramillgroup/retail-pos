//! Маршруты `/api/v1/notify`: свои уведомления вошедшего сотрудника.

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use contracts::notify::{
    NotificationList, NotificationQuery, NotifySettings, PushInput, PushShown, SaveNotifySettings, TelegramCode,
};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use serde::Deserialize;
use uuid::Uuid;

use crate::services as s;
use crate::{push, settings, telegram};

pub fn routes() -> Routes {
    Routes::new()
        .get("/notifications", Access::Session, list)
        .post("/notifications/{id}/read", Access::Session, read)
        .post("/read-all", Access::Session, read_all)
        .post("/client-events", Access::Session, client_event)
        .get("/settings", Access::Session, settings)
        .post("/settings", Access::Session, save_settings)
        .post("/telegram/code", Access::Session, telegram_code)
        .post("/telegram/unlink", Access::Session, telegram_unlink)
        .post("/push", Access::Session, push_on)
        .post("/push/off", Access::Session, push_off)
        .post("/push/shown", Access::Session, push_shown)
}

async fn list(
    State(st): State<AppState>,
    ctx: Ctx,
    Query(q): Query<NotificationQuery>,
) -> AppResult<Json<NotificationList>> {
    Ok(Json(s::list(&st.db, &ctx, &q).await?))
}

async fn read(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    s::read(&st.db, &ctx, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct ReadAll {
    section: Option<String>,
    /// Уведомления кассы.
    #[serde(default)]
    till: bool,
}

async fn read_all(State(st): State<AppState>, ctx: Ctx, Json(b): Json<ReadAll>) -> AppResult<StatusCode> {
    s::read_all(&st.db, &ctx, b.section.as_deref(), b.till).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Событие, о котором сообщает программа на компьютере: «Принтер не отвечает», «Выгрузка готова».
#[derive(Deserialize)]
struct ClientEvent {
    event: String,
    title: String,
    #[serde(default)]
    sub: String,
}

async fn client_event(State(st): State<AppState>, ctx: Ctx, Json(b): Json<ClientEvent>) -> AppResult<StatusCode> {
    s::client_event(&st.db, &ctx, &b.event, &b.title, &b.sub).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// «Настройки › Уведомления»: без права «Настройки уведомлений» — только «Мои устройства» (проверка в сервисе).
async fn settings(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<NotifySettings>> {
    Ok(Json(settings::get(&st.db, &ctx).await?))
}

async fn save_settings(
    State(st): State<AppState>,
    ctx: Ctx,
    Json(b): Json<SaveNotifySettings>,
) -> AppResult<Json<NotifySettings>> {
    Ok(Json(settings::save(&st.db, &ctx, &b).await?))
}

/// «Подключить» Telegram: одноразовый код для бота (10 минут).
async fn telegram_code(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<TelegramCode>> {
    Ok(Json(telegram::new_code(&st.db, &ctx).await?))
}

async fn telegram_unlink(State(st): State<AppState>, ctx: Ctx) -> AppResult<StatusCode> {
    telegram::unlink(&st.db, &ctx).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Уведомления на заблокированный экран этого телефона (ADR-0104).
async fn push_on(State(st): State<AppState>, ctx: Ctx, Json(b): Json<PushInput>) -> AppResult<StatusCode> {
    push::subscribe(&st.db, &ctx, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn push_off(State(st): State<AppState>, ctx: Ctx) -> AppResult<StatusCode> {
    push::unsubscribe(&st.db, &ctx).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Программа на экране телефона показала уведомления сама или её закрыли (замечание 1117).
async fn push_shown(State(st): State<AppState>, ctx: Ctx, Json(b): Json<PushShown>) -> AppResult<StatusCode> {
    push::shown(&st.db, &ctx, &b).await?;
    Ok(StatusCode::NO_CONTENT)
}
