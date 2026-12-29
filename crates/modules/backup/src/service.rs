//! Копии на сервере учёта: создать, показать, загрузить файл, восстановить.

use std::fs::File;
use std::io::{Seek, Write};

use axum::body::Body;
use chrono::{DateTime, Utc};
use contracts::Permission;
use contracts::api::Confirmation;
use contracts::backup::{BackupBlocker, BackupList, BackupView, RestoreInput};
use futures_util::StreamExt;
use module_core::audit::{self, Action, Confirmed, Entry};
use module_core::links;
use module_sync::data::{self, Replace};
use platform::files::FileStore;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::{Value, json};
use sqlx::{PgConnection, Row};
use tempfile::NamedTempFile;
use uuid::Uuid;

use crate::archive;
use crate::crypt::{self, Header};
use crate::store::Backups;

/// Сколько дней хранятся копии (ТЗ §9.9).
pub const KEEP_DAYS: i32 = 30;
/// Наибольший файл, который можно загрузить для восстановления.
const MAX_UPLOAD: u64 = 1024 * 1024 * 1024;

fn io(e: impl std::fmt::Display) -> AppError {
    AppError::Internal(format!("файл копии: {e}"))
}

/// Работа с файлом и базой вперемешку — в отдельном потоке, чтобы чтение диска не задерживало запросы касс; закрытое
/// окно программы её не обрывает.
async fn apart<T, F>(work: impl FnOnce() -> F + Send + 'static) -> AppResult<T>
where
    T: Send + 'static,
    F: Future<Output = AppResult<T>>,
{
    let (rt, lang) = (tokio::runtime::Handle::current(), i18n::current());
    tokio::task::spawn_blocking(move || rt.block_on(i18n::scope(lang, work())))
        .await
        .map_err(io)?
}

async fn applied(conn: &mut PgConnection) -> AppResult<Vec<i64>> {
    Ok(sqlx::query_scalar("SELECT backup_migrations()").fetch_all(conn).await?)
}

fn view(r: &sqlx::postgres::PgRow) -> BackupView {
    BackupView {
        id: r.get("id"),
        kind: r.get("kind"),
        size_bytes: r.get("size_bytes"),
        data_at: r.get::<DateTime<Utc>, _>("data_at").to_rfc3339(),
    }
}

pub async fn list(db: &Db, tenant: Uuid) -> AppResult<BackupList> {
    let mut tx = db.tenant_tx(tenant).await?;
    let items = sqlx::query("SELECT id, kind, size_bytes, data_at FROM backups ORDER BY data_at DESC, id DESC")
        .fetch_all(&mut *tx)
        .await?
        .iter()
        .map(view)
        .collect();
    Ok(BackupList {
        items,
        keep_days: KEEP_DAYS,
    })
}

/// Записать готовый файл в список; он уже лежит в папке магазина.
async fn register(
    db: &Db,
    store: &Backups,
    tenant: Uuid,
    kind: &str,
    file: NamedTempFile,
    data_at: DateTime<Utc>,
) -> AppResult<BackupView> {
    let id = Uuid::now_v7();
    let size = i64::try_from(file.as_file().metadata().map_err(io)?.len()).map_err(io)?;
    file.as_file().sync_all().map_err(io)?;
    let path = store.file(tenant, id)?;
    file.persist(&path).map_err(io)?;
    let saved = async {
        let mut tx = db.tenant_tx(tenant).await?;
        let r = sqlx::query(
            "INSERT INTO backups (id, tenant_id, kind, size_bytes, data_at) VALUES ($1, $2, $3, $4, $5)
             RETURNING id, kind, size_bytes, data_at",
        )
        .bind(id)
        .bind(tenant)
        .bind(kind)
        .bind(size)
        .bind(data_at)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(view(&r))
    }
    .await;
    if saved.is_err() {
        std::fs::remove_file(&path).ok();
    }
    saved
}

async fn make(db: &Db, store: &Backups, files: &FileStore, tenant: Uuid, kind: &str) -> AppResult<BackupView> {
    let dir = store.tenant_dir(tenant)?;
    let mut tx = db.tenant_snapshot(tenant).await?;
    let header = Header {
        tenant_id: tenant,
        created_at: Utc::now(),
        migrations: applied(&mut tx).await?,
    };
    // Незашифрованный архив — без имени в папке: исчезает сам, даже если сервер остановят.
    let mut plain = archive::write(&mut tx, tenant, files, tempfile::tempfile_in(&dir).map_err(io)?).await?;
    tx.commit().await?;
    plain.rewind().map_err(io)?;
    let mut sealed = NamedTempFile::new_in(&dir).map_err(io)?;
    crypt::encrypt(store.key(), &header, plain, &mut sealed)?;
    register(db, store, tenant, kind, sealed, header.created_at).await
}

pub async fn create(
    db: &Db,
    store: &Backups,
    files: &FileStore,
    tenant: Uuid,
    kind: &'static str,
) -> AppResult<BackupView> {
    let (db, store, files) = (db.clone(), store.clone(), files.clone());
    apart(move || async move {
        let _turn = store.turn().await;
        make(&db, &store, &files, tenant, kind).await
    })
    .await
}

async fn find(conn: &mut PgConnection, id: Uuid) -> AppResult<BackupView> {
    sqlx::query("SELECT id, kind, size_bytes, data_at FROM backups WHERE id = $1")
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(view)
        .ok_or(AppError::NotFound)
}

async fn confirm(db: &Db, ctx: &Ctx, c: Option<&Confirmation>) -> AppResult<Confirmed> {
    module_auth::confirm(db, ctx, Permission::SettingsBackupRestore, c, Utc::now()).await
}

/// Файл копии для скачивания: в нём все данные магазина, поэтому — PIN-код или бейдж и запись в журнал.
pub async fn download(
    db: &Db,
    store: &Backups,
    ctx: &Ctx,
    id: Uuid,
    c: Option<&Confirmation>,
) -> AppResult<(tokio::fs::File, BackupView)> {
    let by = confirm(db, ctx, c).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let b = find(&mut tx, id).await?;
    let file = tokio::fs::File::open(store.file(ctx.tenant_id, id)?)
        .await
        .map_err(io)?;
    record(&mut tx, ctx, id, Action::Export, by, json!({ "data_at": b.data_at })).await?;
    tx.commit().await?;
    Ok((file, b))
}

/// Копия создана вручную или загружена файлом — в журнал действий (ADR-0135); ночную делает программа.
pub async fn made(db: &Db, ctx: &Ctx, b: &BackupView, event: &str) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let diff = json!({ "event": event, "data_at": b.data_at });
    record(&mut tx, ctx, b.id, Action::Create, Confirmed::None, diff).await?;
    tx.commit().await?;
    Ok(())
}

async fn record(
    conn: &mut PgConnection,
    ctx: &Ctx,
    id: Uuid,
    action: Action,
    confirmed_by: Confirmed,
    diff: Value,
) -> AppResult<()> {
    audit::record(
        conn,
        Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "backup",
            entity_id: id,
            action,
            confirmed_by,
            diff: Some(diff),
            comment: None,
        },
    )
    .await
}

/// «Выгрузить все данные»: zip с файлами Excel — из базы, с которой работает программа, поэтому и без связи.
pub async fn export(db: &Db, ctx: &Ctx, c: Option<&Confirmation>) -> AppResult<tokio::fs::File> {
    let by = confirm(db, ctx, c).await?;
    let (db, ctx) = (db.clone(), ctx.clone());
    let file = apart(move || async move {
        let mut tx = db.tenant_snapshot(ctx.tenant_id).await?;
        let file = crate::export::write(&mut tx, tempfile::tempfile().map_err(io)?).await?;
        tx.commit().await?;
        let mut tx = db.tenant_tx(ctx.tenant_id).await?;
        record(&mut tx, &ctx, ctx.tenant_id, Action::Export, by, json!({ "all": true })).await?;
        tx.commit().await?;
        Ok(file)
    })
    .await?;
    Ok(tokio::fs::File::from_std(file))
}

/// Скачанная раньше копия возвращается в список: проверяется целиком, хранится одна — последняя загруженная.
pub async fn upload(db: &Db, store: &Backups, tenant: Uuid, body: Body) -> AppResult<BackupView> {
    let dir = store.tenant_dir(tenant)?;
    let mut file = NamedTempFile::new_in(&dir).map_err(io)?;
    let mut size = 0u64;
    let mut parts = body.into_data_stream();
    while let Some(part) = parts.next().await {
        let part = part.map_err(|_| AppError::Validation(i18n::tr("backup-unknown-file").into()))?;
        size += part.len() as u64;
        if size > MAX_UPLOAD {
            return Err(AppError::Validation(i18n::tr("backup-too-large").into()));
        }
        file.write_all(&part).map_err(io)?;
    }
    let (db, store) = (db.clone(), store.clone());
    apart(move || async move {
        let _turn = store.turn().await;
        let header = crypt::decrypt(store.key(), File::open(file.path()).map_err(io)?, &mut std::io::sink())?;
        let mut tx = db.tenant_tx(tenant).await?;
        fits(&mut tx, tenant, &header).await?;
        let old: Vec<Uuid> = sqlx::query_scalar("DELETE FROM backups WHERE kind = 'uploaded' RETURNING id")
            .fetch_all(&mut *tx)
            .await?;
        tx.commit().await?;
        for id in old {
            std::fs::remove_file(store.file(tenant, id)?).ok();
        }
        register(&db, &store, tenant, "uploaded", file, header.created_at).await
    })
    .await
}

/// Копия — этого магазина и не из более новой версии программы.
async fn fits(conn: &mut PgConnection, tenant: Uuid, h: &Header) -> AppResult<()> {
    if h.tenant_id != tenant {
        return Err(AppError::Validation(i18n::tr("backup-foreign").into()));
    }
    let here = applied(conn).await?;
    if h.migrations.iter().any(|m| !here.contains(m)) {
        return Err(AppError::Validation(i18n::tr("backup-newer").into()));
    }
    Ok(())
}

/// Что мешает восстановить (вопрос 170): открытая смена, неотправленные данные, компьютер без связи.
pub async fn blockers(db: &Db, tenant: Uuid) -> AppResult<Vec<BackupBlocker>> {
    let mut tx = db.tenant_tx(tenant).await?;
    blockers_in(&mut tx).await
}

async fn blockers_in(conn: &mut PgConnection) -> AppResult<Vec<BackupBlocker>> {
    let mut out: Vec<BackupBlocker> = links::computers(conn)
        .await?
        .into_iter()
        .filter_map(|c| {
            let reason = if c.silent {
                "silent"
            } else if c.shift_open {
                "shift"
            } else if c.pending > 0 {
                "unsent"
            } else {
                return None;
            };
            Some(BackupBlocker {
                computer: c.name,
                reason: reason.into(),
            })
        })
        .collect();
    // Смена, открытая на компьютере, который на связь не выходит (отвязан или давно выключен).
    let left: Vec<(String, bool)> = sqlx::query_as(
        "SELECT DISTINCT d.name, d.revoked_at IS NOT NULL OR l.device_id IS NOT NULL AS gone
         FROM shifts s JOIN devices d ON d.id = s.device_id LEFT JOIN device_links l ON l.device_id = d.id
         WHERE s.closed_at IS NULL ORDER BY 1",
    )
    .fetch_all(conn)
    .await?;
    for (computer, gone) in left {
        if !out.iter().any(|b| b.computer == computer) {
            let reason = if gone { "silent" } else { "shift" };
            out.push(BackupBlocker {
                computer,
                reason: reason.into(),
            });
        }
    }
    Ok(out)
}

/// Заменить данные магазина данными копии. Перед этим — копия нынешних данных; номера чеков и документов назад не
/// идут; журнал действий, устройства и подписка остаются нынешними.
pub async fn restore(
    db: &Db,
    store: &Backups,
    files: &FileStore,
    ctx: &Ctx,
    id: Uuid,
    input: &RestoreInput,
) -> AppResult<BackupView> {
    let by = confirm(db, ctx, input.confirmation.as_ref()).await?;
    let (db, store, files, ctx) = (db.clone(), store.clone(), files.clone(), ctx.clone());
    let skip_silent = input.skip_silent;
    apart(move || async move {
        let _turn = store.turn().await;
        let tenant = ctx.tenant_id;
        let mut tx = db.tenant_tx(tenant).await?;
        let b = find(&mut tx, id).await?;
        let mut plain = tempfile::tempfile_in(store.tenant_dir(tenant)?).map_err(io)?;
        let sealed = File::open(store.file(tenant, id)?).map_err(io)?;
        let header = crypt::decrypt(store.key(), sealed, &mut plain)?;
        fits(&mut tx, tenant, &header).await?;
        plain.rewind().map_err(io)?;
        let mut archive = archive::Reader::open(plain)?;

        data::lock(&mut tx, tenant).await?;
        let blocked = blockers_in(&mut tx).await?;
        if blocked.iter().any(|b| b.reason != "silent" || !skip_silent) {
            return Err(AppError::Conflict(i18n::tr("backup-blocked").into()));
        }
        let before = make(&db, &store, &files, tenant, "before_restore").await?;

        let mut replace = Replace::begin(&mut tx, tenant, &archive.tables()).await?;
        for t in replace.order.clone() {
            let mut rows = archive.rows(&t)?;
            replace
                .load(&mut tx, &t, || {
                    let mut part = rows()?;
                    if t == "tenants" {
                        // Подписку и блокировку ведёт сервис, а не магазин.
                        for r in part.iter_mut().filter_map(Value::as_object_mut) {
                            r.remove("status");
                            r.remove("plan_id");
                        }
                    }
                    Ok(part)
                })
                .await?;
        }
        replace.finish(&mut tx).await?;
        data::new_epoch(&mut tx, tenant).await?;
        let diff = json!({ "restored_to": b.data_at, "copy_before": before.id });
        record(&mut tx, &ctx, id, Action::Update, by, diff).await?;
        archive.restore_files(&files).await?;
        tx.commit().await?;
        tracing::info!(tenant = %tenant, backup = %id, "backup: магазин восстановлен из копии");
        Ok(b)
    })
    .await
}

/// Ночные копии и удаление старых: раз в 10 минут, магазины по очереди.
pub fn spawn_worker(db: Db, store: Backups, files: FileStore) {
    tokio::spawn(async move {
        let mut retry: std::collections::HashMap<Uuid, tokio::time::Instant> = Default::default();
        loop {
            if let Err(e) = nightly(&db, &store, &files, &mut retry).await {
                tracing::error!(error = ?e, "backup: ночные копии");
            }
            if let Err(e) = expire(&db, &store).await {
                tracing::error!(error = ?e, "backup: удаление старых копий");
            }
            tokio::time::sleep(std::time::Duration::from_secs(600)).await;
        }
    });
}

/// Копии магазинам, которым пора; неудача — уведомление владельцу и повтор через час.
pub async fn nightly(
    db: &Db,
    store: &Backups,
    files: &FileStore,
    retry: &mut std::collections::HashMap<Uuid, tokio::time::Instant>,
) -> AppResult<()> {
    let mut tx = db.system_tx().await?;
    let due: Vec<Uuid> = sqlx::query_scalar("SELECT backup_due()").fetch_all(&mut *tx).await?;
    tx.commit().await?;
    for tenant in due {
        let now = tokio::time::Instant::now();
        if retry.get(&tenant).is_some_and(|at| *at > now) {
            continue;
        }
        match create(db, store, files, tenant, "nightly").await {
            Ok(_) => {
                retry.remove(&tenant);
            }
            Err(e) => {
                tracing::error!(error = ?e, tenant = %tenant, "backup: копия не создана");
                retry.insert(tenant, now + std::time::Duration::from_secs(3600));
                module_notify::backup_failed(db, tenant, false).await?;
            }
        }
    }
    Ok(())
}

pub async fn expire(db: &Db, store: &Backups) -> AppResult<()> {
    let mut tx = db.system_tx().await?;
    let old: Vec<(Uuid, Uuid)> = sqlx::query_as("SELECT tenant_id, id FROM backup_expired($1)")
        .bind(KEEP_DAYS)
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    for (tenant, id) in old {
        let mut tx = db.tenant_tx(tenant).await?;
        sqlx::query("DELETE FROM backups WHERE id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        std::fs::remove_file(store.file(tenant, id)?).ok();
    }
    Ok(())
}
