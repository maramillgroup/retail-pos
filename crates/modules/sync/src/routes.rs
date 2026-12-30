//! Маршруты `/api/v1/sync` сервера учёта — для зарегистрированного компьютера (токен устройства); `phone/*` — для
//! сотрудника на телефоне (ADR-0094).

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use contracts::Permission;
use contracts::pos::TakeShiftInput;
use contracts::sync::{
    ClaimInput, Claimed, FilesInput, HandOver, Presence, PresenceInput, Pull, PullQuery, PushInput, PushResult,
    Snapshot, TakeInput,
};
use platform::{Access, AppResult, AppState, Ctx, Routes};

use uuid::Uuid;

use crate::{central, documents, feed, files};

pub fn routes() -> Routes {
    Routes::new()
        .post("/push", Access::Device, push)
        .get("/pull", Access::Device, pull)
        .post("/claim", Access::Device, claim)
        .post("/take", Access::Device, take)
        .post("/take-shift", Access::Device, take_shift)
        .post("/files/missing", Access::Device, files_missing)
        .post("/files/{id}", Access::Device, file_put)
        .get("/files/{id}", Access::Device, file_get)
        .post("/presence", Access::Device, presence)
        .get("/snapshot", Access::Device, snapshot)
        .post(
            "/phone/take-shift",
            Access::Permission(Permission::PosShiftOpenClose),
            take_shift_on_phone,
        )
}

async fn push(State(st): State<AppState>, ctx: Ctx, Json(b): Json<PushInput>) -> AppResult<Json<PushResult>> {
    central::only_computer(&st.db, &ctx).await?;
    Ok(Json(central::push(&st.db, &ctx, &b).await?))
}

async fn claim(State(st): State<AppState>, ctx: Ctx, Json(b): Json<ClaimInput>) -> AppResult<Json<Claimed>> {
    central::only_computer(&st.db, &ctx).await?;
    Ok(Json(documents::claim(&st.db, &ctx, &b).await?))
}

async fn take(State(st): State<AppState>, ctx: Ctx, Json(b): Json<TakeInput>) -> AppResult<Json<()>> {
    central::only_computer(&st.db, &ctx).await?;
    central::take(&st.db, &ctx, b.document_id, b.user_id).await?;
    Ok(Json(()))
}

async fn take_shift(State(st): State<AppState>, ctx: Ctx, Json(b): Json<HandOver>) -> AppResult<Json<()>> {
    central::only_computer(&st.db, &ctx).await?;
    central::take_shift(&st.db, &ctx, &b).await?;
    Ok(Json(()))
}

async fn take_shift_on_phone(
    State(st): State<AppState>,
    ctx: Ctx,
    Json(b): Json<TakeShiftInput>,
) -> AppResult<Json<()>> {
    central::take_shift_on_phone(&st.db, &ctx, &b).await?;
    Ok(Json(()))
}

async fn pull(State(st): State<AppState>, ctx: Ctx, Query(q): Query<PullQuery>) -> AppResult<Json<Pull>> {
    central::only_computer(&st.db, &ctx).await?;
    Ok(Json(feed::pull(&st.db, &ctx, q.after, q.epoch).await?))
}

async fn files_missing(State(st): State<AppState>, ctx: Ctx, Json(b): Json<FilesInput>) -> AppResult<Json<Vec<Uuid>>> {
    central::only_computer(&st.db, &ctx).await?;
    Ok(Json(files::missing(&st.db, &st.files, &ctx, &b.ids).await?))
}

async fn file_put(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>, body: Bytes) -> AppResult<Json<()>> {
    central::only_computer(&st.db, &ctx).await?;
    files::receive(&st.db, &st.files, &ctx, id, &body).await?;
    Ok(Json(()))
}

/// Содержимого ещё нет — 204.
async fn file_get(State(st): State<AppState>, ctx: Ctx, Path(id): Path<Uuid>) -> AppResult<Response> {
    central::only_computer(&st.db, &ctx).await?;
    Ok(match files::give(&st.db, &st.files, &ctx, id).await? {
        Some(b) => b.into_response(),
        None => StatusCode::NO_CONTENT.into_response(),
    })
}

async fn snapshot(State(st): State<AppState>, ctx: Ctx) -> AppResult<Json<Snapshot>> {
    central::only_computer(&st.db, &ctx).await?;
    Ok(Json(central::snapshot(&st.db, &ctx).await?))
}

async fn presence(
    State(st): State<AppState>,
    ctx: Ctx,
    Json(b): Json<PresenceInput>,
) -> AppResult<Json<Vec<Presence>>> {
    central::only_computer(&st.db, &ctx).await?;
    Ok(Json(central::presence(&st.db, &ctx, &b).await?))
}
