use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::IntoResponse;
use contracts::api::{FileRef, Health};
use platform::{Access, AppResult, AppState, Ctx, Routes};
use uuid::Uuid;

use crate::files;

pub fn routes() -> Routes {
    Routes::new()
        .get("/health", Access::Public, health)
        // Фото товаров и дефектов: загружает и смотрит любой сотрудник в сессии; права на сам товар
        // или документ проверяет модуль, который ссылается на файл.
        .post("/files", Access::Session, upload)
        .get("/files/{id}", Access::Session, download)
}

async fn health() -> Json<Health> {
    Json(Health {
        status: "ok".into(),
        version: env!("CARGO_PKG_VERSION").into(),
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
