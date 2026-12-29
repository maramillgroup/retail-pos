//! Маршруты `/api/v1/backup`. Копии хранит сервер учёта: на нём маршрут выполняется сразу, а сервер ПК проверяет вход и
//! право сотрудника и передаёт запрос серверу учёта (`/device/...`) — PIN-код или бейдж проверяет он.

use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use contracts::Permission;
use contracts::backup::{BackupConfirm, OnBehalf, RestoreInput};
use module_sync::net::Net;
use platform::{Access, AppError, AppResult, AppState, Ctx, Routes};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use crate::service;
use crate::store::Backups;

/// Где работает сервер.
#[derive(Clone)]
pub enum Place {
    /// Сервер учёта: копии здесь.
    Server(Backups),
    /// Сервер ПК: копии на сервере учёта.
    Pc { owner: PgPool, net: Net },
}

const VIEW: Access = Access::Permission(Permission::SettingsCompany);
const MANAGE: Access = Access::Permission(Permission::SettingsBackupRestore);
/// Большая копия на слабом сервере восстанавливается не одну минуту.
const LONG: Duration = Duration::from_secs(30 * 60);

pub fn routes() -> Routes {
    Routes::new()
        .get("/list", VIEW, list)
        .get("/ready", MANAGE, ready)
        .post("/create", MANAGE, create)
        .post("/upload", MANAGE, upload)
        .post("/export", MANAGE, export)
        .post("/{id}/download", MANAGE, download)
        .post("/{id}/restore", MANAGE, restore)
        .post("/device/list", Access::Device, device_list)
        .post("/device/ready", Access::Device, device_ready)
        .post("/device/create", Access::Device, device_create)
        .post("/device/upload", Access::Device, device_upload)
        .post("/device/{id}/download", Access::Device, device_download)
        .post("/device/{id}/restore", Access::Device, device_restore)
}

type At = Extension<Arc<Place>>;

fn server(place: &Place) -> AppResult<&Backups> {
    match place {
        Place::Server(b) => Ok(b),
        Place::Pc { .. } => Err(AppError::NotFound),
    }
}

/// Ответ сервера учёта — как есть, с его кодом и текстом ошибки.
async fn forward(owner: &PgPool, net: &Net, path: &str, body: impl Into<reqwest::Body>) -> AppResult<Response> {
    let offline = || AppError::Conflict(i18n::tr("backup-no-link").into());
    let up = module_sync::local::upstream_of(owner, net).await?.ok_or_else(offline)?;
    let r = up
        .forward(reqwest::Method::POST, &format!("/backup/device{path}"), body, LONG)
        .await
        .map_err(|e| {
            tracing::info!(error = %e, "backup: сервер учёта не отвечает");
            offline()
        })?;
    let mut out = Response::builder().status(StatusCode::from_u16(r.status().as_u16()).unwrap_or_default());
    if let Some(t) = r.headers().get(header::CONTENT_TYPE.as_str()) {
        out = out.header(header::CONTENT_TYPE, t.as_bytes());
    }
    out.body(Body::from_stream(r.bytes_stream()))
        .map_err(|e| AppError::Internal(e.to_string()))
}

async fn ask<T: Serialize>(owner: &PgPool, net: &Net, ctx: &Ctx, path: &str, input: T) -> AppResult<Response> {
    let body = OnBehalf {
        user_id: ctx.user()?,
        pin_free: ctx.pin_free,
        input,
    };
    let body = serde_json::to_vec(&body).map_err(|e| AppError::Internal(e.to_string()))?;
    forward(owner, net, path, body).await
}

/// Сотрудник, от имени которого обращается компьютер, — с проверкой права.
async fn behalf(st: &AppState, ctx: Ctx, user: Uuid, right: Permission) -> AppResult<Ctx> {
    let granted = st.auth.granted(&st.db, ctx.tenant_id, user).await?;
    if !granted.has(right) {
        return Err(AppError::Forbidden);
    }
    Ok(Ctx {
        user_id: Some(user),
        granted,
        ..ctx
    })
}

async fn list(State(st): State<AppState>, Extension(at): At, ctx: Ctx) -> AppResult<Response> {
    match &*at {
        Place::Server(_) => Ok(Json(service::list(&st.db, ctx.tenant_id).await?).into_response()),
        Place::Pc { owner, net } => ask(owner, net, &ctx, "/list", ()).await,
    }
}

async fn device_list(State(st): State<AppState>, ctx: Ctx, Json(b): Json<OnBehalf<()>>) -> AppResult<Response> {
    let ctx = behalf(&st, ctx, b.user_id, Permission::SettingsCompany).await?;
    Ok(Json(service::list(&st.db, ctx.tenant_id).await?).into_response())
}

async fn ready(State(st): State<AppState>, Extension(at): At, ctx: Ctx) -> AppResult<Response> {
    match &*at {
        Place::Server(_) => Ok(Json(service::blockers(&st.db, ctx.tenant_id).await?).into_response()),
        Place::Pc { owner, net } => ask(owner, net, &ctx, "/ready", ()).await,
    }
}

async fn device_ready(State(st): State<AppState>, ctx: Ctx, Json(b): Json<OnBehalf<()>>) -> AppResult<Response> {
    let ctx = behalf(&st, ctx, b.user_id, Permission::SettingsBackupRestore).await?;
    Ok(Json(service::blockers(&st.db, ctx.tenant_id).await?).into_response())
}

async fn create(State(st): State<AppState>, Extension(at): At, ctx: Ctx) -> AppResult<Response> {
    match &*at {
        Place::Server(b) => create_here(&st, b, &ctx).await,
        Place::Pc { owner, net } => ask(owner, net, &ctx, "/create", ()).await,
    }
}

async fn device_create(
    State(st): State<AppState>,
    Extension(at): At,
    ctx: Ctx,
    Json(b): Json<OnBehalf<()>>,
) -> AppResult<Response> {
    let ctx = behalf(&st, ctx, b.user_id, Permission::SettingsBackupRestore).await?;
    create_here(&st, server(&at)?, &ctx).await
}

async fn create_here(st: &AppState, b: &Backups, ctx: &Ctx) -> AppResult<Response> {
    let made = service::create(&st.db, b, &st.files, ctx.tenant_id, "manual").await?;
    service::made(&st.db, ctx, &made, "copy").await?;
    Ok(Json(made).into_response())
}

async fn upload_here(st: &AppState, b: &Backups, ctx: &Ctx, body: Body) -> AppResult<Response> {
    let made = service::upload(&st.db, b, ctx.tenant_id, body).await?;
    service::made(&st.db, ctx, &made, "upload").await?;
    Ok(Json(made).into_response())
}

async fn upload(State(st): State<AppState>, Extension(at): At, ctx: Ctx, body: Body) -> AppResult<Response> {
    match &*at {
        Place::Server(b) => upload_here(&st, b, &ctx, body).await,
        Place::Pc { owner, net } => {
            let path = format!("/upload?user_id={}", ctx.user()?);
            forward(owner, net, &path, reqwest::Body::wrap_stream(body.into_data_stream())).await
        }
    }
}

#[derive(Deserialize)]
struct Who {
    user_id: Uuid,
}

async fn device_upload(
    State(st): State<AppState>,
    Extension(at): At,
    ctx: Ctx,
    Query(q): Query<Who>,
    body: Body,
) -> AppResult<Response> {
    let ctx = behalf(&st, ctx, q.user_id, Permission::SettingsBackupRestore).await?;
    upload_here(&st, server(&at)?, &ctx, body).await
}

/// Выгрузка в Excel: данные есть и на компьютере, сервер учёта не нужен.
async fn export(State(st): State<AppState>, ctx: Ctx, Json(b): Json<BackupConfirm>) -> AppResult<Response> {
    let file = service::export(&st.db, &ctx, b.confirmation.as_ref()).await?;
    let body = Body::from_stream(tokio_util::io::ReaderStream::new(file));
    Ok(([(header::CONTENT_TYPE, "application/zip")], body).into_response())
}

async fn download(
    State(st): State<AppState>,
    Extension(at): At,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<BackupConfirm>,
) -> AppResult<Response> {
    match &*at {
        Place::Server(store) => download_here(&st, store, &ctx, id, b).await,
        Place::Pc { owner, net } => ask(owner, net, &ctx, &format!("/{id}/download"), b).await,
    }
}

async fn device_download(
    State(st): State<AppState>,
    Extension(at): At,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<OnBehalf<BackupConfirm>>,
) -> AppResult<Response> {
    let store = server(&at)?;
    let mut ctx = behalf(&st, ctx, b.user_id, Permission::SettingsBackupRestore).await?;
    ctx.pin_free = b.pin_free && store.is_dev();
    download_here(&st, store, &ctx, id, b.input).await
}

async fn download_here(st: &AppState, store: &Backups, ctx: &Ctx, id: Uuid, b: BackupConfirm) -> AppResult<Response> {
    let (file, _) = service::download(&st.db, store, ctx, id, b.confirmation.as_ref()).await?;
    let body = Body::from_stream(tokio_util::io::ReaderStream::new(file));
    Ok(([(header::CONTENT_TYPE, "application/octet-stream")], body).into_response())
}

async fn restore(
    State(st): State<AppState>,
    Extension(at): At,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<RestoreInput>,
) -> AppResult<Response> {
    match &*at {
        Place::Server(store) => restore_here(&st, store, &ctx, id, b).await,
        Place::Pc { owner, net } => ask(owner, net, &ctx, &format!("/{id}/restore"), b).await,
    }
}

async fn device_restore(
    State(st): State<AppState>,
    Extension(at): At,
    ctx: Ctx,
    Path(id): Path<Uuid>,
    Json(b): Json<OnBehalf<RestoreInput>>,
) -> AppResult<Response> {
    let store = server(&at)?;
    let mut ctx = behalf(&st, ctx, b.user_id, Permission::SettingsBackupRestore).await?;
    ctx.pin_free = b.pin_free && store.is_dev();
    restore_here(&st, store, &ctx, id, b.input).await
}

async fn restore_here(st: &AppState, store: &Backups, ctx: &Ctx, id: Uuid, b: RestoreInput) -> AppResult<Response> {
    Ok(Json(service::restore(&st.db, store, &st.files, ctx, id, &b).await?).into_response())
}
