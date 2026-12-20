//! Маршруты `/api/v1/notify`: свои уведомления вошедшего сотрудника.

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use contracts::notify::{NotificationList, NotificationQuery};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use serde::Deserialize;
use uuid::Uuid;

use crate::services as s;

pub fn routes() -> Routes {
    Routes::new()
        .get("/notifications", Access::Session, list)
        .post("/notifications/{id}/read", Access::Session, read)
        .post("/read-all", Access::Session, read_all)
        .post("/client-events", Access::Session, client_event)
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
}

async fn read_all(State(st): State<AppState>, ctx: Ctx, Json(b): Json<ReadAll>) -> AppResult<StatusCode> {
    s::read_all(&st.db, &ctx, b.section.as_deref()).await?;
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
