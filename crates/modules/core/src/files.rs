//! Файлы магазина (ТЗ 6.2 `files`): фото товаров и дефектов. Содержимое — в хранилище сервера
//! (`platform::files`), запись о файле — в таблице `files` под изоляцией RLS.

use axum::body::Bytes;
use platform::files::{FileStore, sha256_hex};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

/// Фото: JPEG, PNG или WebP до 2 МБ (интерфейс уменьшает снимок до 1600 px перед загрузкой).
pub const MAX_BYTES: usize = 2 * 1024 * 1024;
const IMAGE_TYPES: [&str; 3] = ["image/jpeg", "image/png", "image/webp"];

pub async fn upload(db: &Db, store: &FileStore, ctx: &Ctx, mime: &str, bytes: Bytes) -> AppResult<Uuid> {
    let mime = plain_mime(mime);
    if !IMAGE_TYPES.contains(&mime.as_str()) {
        return Err(AppError::Validation(i18n::tr("photo-format").into()));
    }
    save(db, store, ctx, &mime, bytes).await
}

/// Вложение диалога с Помощником или обращения: фото или PDF (ADR-0069).
pub async fn upload_attachment(
    db: &Db,
    store: &FileStore,
    ctx: &Ctx,
    mime: &str,
    bytes: Bytes,
) -> AppResult<(Uuid, String)> {
    let mime = plain_mime(mime);
    let pdf = mime == "application/pdf" && bytes.starts_with(b"%PDF-");
    if !pdf && !IMAGE_TYPES.contains(&mime.as_str()) {
        return Err(AppError::Validation(i18n::tr("attachment-format").into()));
    }
    let id = save(db, store, ctx, &mime, bytes).await?;
    Ok((id, mime))
}

fn plain_mime(mime: &str) -> String {
    mime.split(';').next().unwrap_or_default().trim().to_ascii_lowercase()
}

async fn save(db: &Db, store: &FileStore, ctx: &Ctx, mime: &str, bytes: Bytes) -> AppResult<Uuid> {
    let by = ctx.user()?;
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Err(AppError::Validation(i18n::tr("photo-size").into()));
    }
    let id = Uuid::now_v7();
    let key = format!("{}/{}", ctx.tenant_id.simple(), id.simple());
    store.put(&key, &bytes).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    sqlx::query!(
        r#"INSERT INTO files (id, tenant_id, storage_key, mime, size_bytes, sha256, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7)"#,
        id,
        ctx.tenant_id,
        key,
        mime,
        i32::try_from(bytes.len()).unwrap_or(i32::MAX),
        sha256_hex(&bytes),
        by
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(id)
}

/// Содержимое и тип файла магазина.
pub async fn download(db: &Db, store: &FileStore, ctx: &Ctx, id: Uuid) -> AppResult<(String, Vec<u8>)> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let file = read(&mut tx, store, id).await?;
    tx.commit().await?;
    Ok(file)
}

/// То же без сотрудника: логотип на странице регистрации покупателя (ADR-0089).
pub async fn read(conn: &mut PgConnection, store: &FileStore, id: Uuid) -> AppResult<(String, Vec<u8>)> {
    let row = sqlx::query!("SELECT storage_key, mime FROM files WHERE id = $1", id)
        .fetch_optional(conn)
        .await?
        .ok_or(AppError::NotFound)?;
    Ok((row.mime, store.get(&row.storage_key).await?))
}

/// Картинка ли это и есть ли она у магазина — логотип.
pub async fn is_image(conn: &mut PgConnection, id: Uuid) -> AppResult<bool> {
    let mime = sqlx::query_scalar::<_, String>("SELECT mime FROM files WHERE id = $1")
        .bind(id)
        .fetch_optional(conn)
        .await?;
    Ok(mime.is_some_and(|m| IMAGE_TYPES.contains(&m.as_str())))
}

/// Есть ли файл у магазина — проверка ссылки на фото в документах и товарах.
pub async fn exists(conn: &mut PgConnection, id: Uuid) -> AppResult<bool> {
    Ok(
        sqlx::query_scalar!(r#"SELECT EXISTS (SELECT 1 FROM files WHERE id = $1) AS "e!""#, id)
            .fetch_one(conn)
            .await?,
    )
}
