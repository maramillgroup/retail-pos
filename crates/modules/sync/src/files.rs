//! Содержимое файлов магазина — фото товаров и дефектов (ADR-0063). Строки `files` идут общим обменом, а сами снимки —
//! здесь, отдельно и по одному: большое фото на медленной связи не держит продажи. Содержимое сверяется по `sha256`.

use std::time::Duration;

use axum::body::Bytes;
use contracts::sync::FilesInput;
use platform::files::{FileStore, sha256_hex};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::{PgConnection, PgPool, Row};
use uuid::Uuid;

use crate::local::{Upstream, upstream_of};
use crate::net::Net;

/// Файлов за один проход.
const PORTION: i64 = 20;
/// Через сколько минут снова искать содержимое, которого нигде пока нет.
const RETRY_MINUTES: i32 = 10;

struct Stored {
    key: String,
    size: u64,
    sha256: String,
}

async fn stored(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<Stored>> {
    Ok(
        sqlx::query("SELECT storage_key, size_bytes, sha256::text AS sha256 FROM files WHERE id = $1")
            .bind(id)
            .fetch_optional(conn)
            .await?
            .map(|r| Stored {
                key: r.get("storage_key"),
                size: u64::try_from(r.get::<i32, _>("size_bytes")).unwrap_or(0),
                sha256: r.get("sha256"),
            }),
    )
}

/// Сервер учёта: у каких из этих файлов магазина нет содержимого.
pub async fn missing(db: &Db, store: &FileStore, ctx: &Ctx, ids: &[Uuid]) -> AppResult<Vec<Uuid>> {
    let mut out = Vec::new();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    for id in ids.iter().take(usize::try_from(PORTION).unwrap_or(0)) {
        if let Some(f) = stored(&mut tx, *id).await?
            && store.size(&f.key).await? != Some(f.size)
        {
            out.push(*id);
        }
    }
    tx.commit().await?;
    Ok(out)
}

/// Сервер учёта: принять содержимое. Не то, что записано в строке файла, — отказ.
pub async fn receive(db: &Db, store: &FileStore, ctx: &Ctx, id: Uuid, bytes: &Bytes) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let f = stored(&mut tx, id).await?.ok_or(AppError::NotFound)?;
    tx.commit().await?;
    if sha256_hex(bytes) != f.sha256 {
        return Err(AppError::Internal("содержимое файла не совпало с записью".into()));
    }
    store.put(&f.key, bytes).await
}

/// Сервер учёта: отдать содержимое; `None` — его ещё не прислали.
pub async fn give(db: &Db, store: &FileStore, ctx: &Ctx, id: Uuid) -> AppResult<Option<Vec<u8>>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let f = stored(&mut tx, id).await?.ok_or(AppError::NotFound)?;
    tx.commit().await?;
    own(store, &f).await
}

/// Содержимое из хранилища, если оно целое.
async fn own(store: &FileStore, f: &Stored) -> AppResult<Option<Vec<u8>>> {
    match store.get(&f.key).await {
        Ok(b) if sha256_hex(&b) == f.sha256 => Ok(Some(b)),
        Ok(_) | Err(AppError::NotFound) => Ok(None),
        Err(e) => Err(e),
    }
}

/// ПК: отправить фото, которых нет на сервере, и получить чужие. Ответ — сколько файлов разобрано. Файл, чья строка ещё
/// ждёт отправки, ждёт вместе с ней.
pub async fn exchange(owner: &PgPool, store: &FileStore, up: &dyn Upstream) -> AppResult<usize> {
    let ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT f.id FROM files f LEFT JOIN sync_files s ON s.id = f.id
         WHERE (s.id IS NULL OR (NOT s.done AND s.retry_at <= now()))
           AND NOT EXISTS (SELECT 1 FROM sync_log l WHERE l.tbl = 'files' AND l.pk ->> 'id' = f.id::text)
         ORDER BY f.created_at DESC LIMIT $1",
    )
    .bind(PORTION)
    .fetch_all(owner)
    .await?;
    if ids.is_empty() {
        return Ok(0);
    }
    let absent = up.files_missing(&FilesInput { ids: ids.clone() }).await?;
    let mut failed = None;
    for id in &ids {
        let done = match one(owner, store, up, *id, absent.contains(id)).await {
            Ok(d) => d,
            Err(e) => {
                failed = Some(e);
                false
            }
        };
        sqlx::query(
            "INSERT INTO sync_files (id, done, retry_at) VALUES ($1, $2, now() + $3 * interval '1 minute')
             ON CONFLICT (id) DO UPDATE SET done = EXCLUDED.done, retry_at = EXCLUDED.retry_at",
        )
        .bind(id)
        .bind(done)
        // Не передался — скоро снова, а пока идут остальные.
        .bind(if failed.is_some() { 1 } else { RETRY_MINUTES })
        .execute(owner)
        .await?;
        if let Some(e) = failed {
            return Err(e);
        }
    }
    Ok(ids.len())
}

/// Один файл: `true` — содержимое есть и здесь, и на сервере.
async fn one(owner: &PgPool, store: &FileStore, up: &dyn Upstream, id: Uuid, absent: bool) -> AppResult<bool> {
    let mut conn = owner.acquire().await?;
    let Some(f) = stored(&mut conn, id).await? else {
        return Ok(false);
    };
    drop(conn);
    match (own(store, &f).await?, absent) {
        (Some(_), false) => Ok(true),
        (Some(b), true) => up.file_put(id, b).await.map(|()| true),
        (None, true) => Ok(false),
        (None, false) => match up.file_get(id).await? {
            Some(b) if sha256_hex(&b) == f.sha256 => store.put(&f.key, &b).await.map(|()| true),
            _ => Ok(false),
        },
    }
}

/// После запуска: файл отмечен как полученный, а в папке его нет (папку удалили, базу вернули из копии) — получить снова.
pub async fn recheck(owner: &PgPool, store: &FileStore) -> AppResult<()> {
    let rows = sqlx::query(
        "SELECT f.id, f.storage_key, f.size_bytes FROM files f JOIN sync_files s ON s.id = f.id WHERE s.done",
    )
    .fetch_all(owner)
    .await?;
    let mut lost: Vec<Uuid> = Vec::new();
    for r in &rows {
        let size = u64::try_from(r.get::<i32, _>("size_bytes")).unwrap_or(0);
        if store.size(&r.get::<String, _>("storage_key")).await? != Some(size) {
            lost.push(r.get("id"));
        }
    }
    sqlx::query("DELETE FROM sync_files WHERE id = ANY($1)")
        .bind(&lost)
        .execute(owner)
        .await?;
    Ok(())
}

/// Фото в фоне, отдельно от обмена данными; без связи — повтор с растущей паузой до 5 мин.
pub fn spawn(owner: PgPool, store: FileStore, net: Net) {
    tokio::spawn(async move {
        if let Err(e) = recheck(&owner, &store).await {
            tracing::warn!(error = %e, "sync: папка фото не сверена");
        }
        let mut pause = Duration::from_secs(5);
        let mut seen = net.seen();
        loop {
            let moved = match upstream_of(&owner, &net).await {
                Ok(Some(up)) => exchange(&owner, &store, &up).await,
                Ok(None) => Ok(0),
                Err(e) => Err(e),
            };
            match moved {
                Ok(0) => {
                    pause = Duration::from_secs(5);
                    net.wait(&mut seen, pause).await;
                }
                Ok(_) => pause = Duration::from_secs(5),
                Err(e) => {
                    tracing::info!(error = %e, "sync: фото не переданы");
                    pause = if net.wait(&mut seen, pause).await {
                        Duration::from_secs(5)
                    } else {
                        (pause * 2).min(Duration::from_secs(300))
                    };
                }
            }
        }
    });
}
