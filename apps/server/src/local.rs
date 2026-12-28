//! Сервер на ПК (ТЗ §3.3; ADR-0044 п. 1): тот же сервер учёта со своей базой PostgreSQL, встроенной в программу.
//! Приложение ПК запускает его рядом с собой (`retail-server local --data <папка>`) и обращается только к нему; с
//! сервером учёта он связан модулем `sync`.
//!
//! - База обновляется сама при обновлении программы: перед миграциями — копия базы.
//! - Раз в сутки — копия базы в `<папка>/backups` (последние 14).
//! - Каждая операция — одна транзакция PostgreSQL с синхронной записью на диск: выключение посреди операции
//!   оставляет её целиком или не оставляет вовсе.

use std::path::{Path, PathBuf};
use std::time::Duration;

use platform::session::SessionKeys;
use platform::{AppError, AppResult, Db, migrate, secret};
use postgresql_embedded::{PostgreSQL, Settings, VersionReq};
use serde::{Deserialize, Serialize};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{Connection, PgConnection, PgPool};

use crate::pg_install::PgInstall;
use crate::{local_app, migrations, state_with_files};

/// Версия PostgreSQL на ПК — как на сервере учёта (16).
pub const PG_VERSION: &str = "^16";
/// Копий базы в папке `backups`.
pub const KEEP_BACKUPS: usize = 14;
/// Строка в выводе, по которой приложение ПК узнаёт порт сервера.
pub const LISTEN_MARK: &str = "RETAIL_LOCAL_LISTEN";

/// Пароли базы и ключ сессий ПК — создаются при первом запуске, лежат в папке данных программы.
#[derive(Serialize, Deserialize)]
struct Secrets {
    superuser: String,
    owner: String,
    app: String,
    session: String,
}

fn io(e: impl std::fmt::Display) -> AppError {
    AppError::Internal(e.to_string())
}

fn secrets(dir: &Path) -> AppResult<Secrets> {
    let file = dir.join("secrets.json");
    if let Ok(text) = std::fs::read_to_string(&file) {
        return serde_json::from_str(&text).map_err(io);
    }
    let s = Secrets {
        superuser: secret::random_token(),
        owner: secret::random_token(),
        app: secret::random_token(),
        session: format!("{}{}", secret::random_token(), secret::random_token()),
    };
    std::fs::write(&file, serde_json::to_string(&s).map_err(io)?).map_err(io)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)).map_err(io)?;
    }
    Ok(s)
}

fn options(port: u16, user: &str, password: &str, db: &str) -> PgConnectOptions {
    PgConnectOptions::new()
        .host("127.0.0.1")
        .port(port)
        .username(user)
        .password(password)
        .database(db)
}

/// Роли и база — как на сервере учёта (ADR-0009): владелец схемы и роль сервера под RLS.
async fn prepare(port: u16, s: &Secrets) -> AppResult<()> {
    let mut c = PgConnection::connect_with(&options(port, "postgres", &s.superuser, "postgres")).await?;
    for (role, pw) in [("retail_owner", &s.owner), ("retail_app", &s.app)] {
        let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = $1)")
            .bind(role)
            .fetch_one(&mut c)
            .await?;
        let verb = if exists { "ALTER" } else { "CREATE" };
        let pw = pw.replace('\'', "''");
        sqlx::query(&format!("{verb} ROLE {role} LOGIN PASSWORD '{pw}'"))
            .execute(&mut c)
            .await?;
    }
    let db: bool = sqlx::query_scalar("SELECT EXISTS (SELECT FROM pg_database WHERE datname = 'retail')")
        .fetch_one(&mut c)
        .await?;
    if !db {
        sqlx::query("CREATE DATABASE retail OWNER retail_owner")
            .execute(&mut c)
            .await?;
    }
    c.close().await.ok();
    Ok(())
}

/// Копия базы `pg_dump -Fc` в папку копий; старше последних `KEEP_BACKUPS` — удаляются.
async fn backup(settings: &Settings, superuser: &str, dir: &Path, why: &str) -> AppResult<PathBuf> {
    std::fs::create_dir_all(dir).map_err(io)?;
    let file = dir.join(format!(
        "retail-{}-{why}.dump",
        chrono::Utc::now().format("%Y%m%d-%H%M%S")
    ));
    // Пишется под другим именем: недописанный файл — не копия (замечание 626).
    let part = file.with_extension("part");
    let exe = settings
        .binary_dir()
        .join(if cfg!(windows) { "pg_dump.exe" } else { "pg_dump" });
    let out = tokio::process::Command::new(exe)
        .args([
            "-Fc",
            "-h",
            "127.0.0.1",
            "-p",
            &settings.port.to_string(),
            "-U",
            "postgres",
            "-d",
            "retail",
            "-f",
        ])
        .arg(&part)
        .env("PGPASSWORD", superuser)
        .output()
        .await
        .map_err(io)
        .and_then(|out| {
            if out.status.success() {
                std::fs::rename(&part, &file).map_err(io)
            } else {
                Err(AppError::Internal(format!(
                    "копия базы не сделана: {}",
                    String::from_utf8_lossy(&out.stderr)
                )))
            }
        });
    if out.is_err() {
        std::fs::remove_file(&part).ok();
    }
    out?;
    let mut all = dumps(dir);
    all.sort();
    while all.len() > KEEP_BACKUPS {
        let old = all.remove(0);
        std::fs::remove_file(old).ok();
    }
    tracing::info!(file = %file.display(), "local: копия базы");
    Ok(file)
}

/// Готовые копии базы в папке.
fn dumps(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "dump"))
        .collect()
}

/// Перед заменой данных после восстановления магазина (ADR-0068): копия базы ПК и отдельный файл с изменениями,
/// которые не успели уйти на сервер.
fn keep_before_reload(settings: Settings, superuser: String, owner: PgPool, dir: PathBuf) -> module_sync::local::Keep {
    std::sync::Arc::new(move || {
        let (settings, superuser, owner, dir) = (settings.clone(), superuser.clone(), owner.clone(), dir.clone());
        Box::pin(async move {
            backup(&settings, &superuser, &dir, "before-restore").await?;
            let rows: Vec<serde_json::Value> = sqlx::query_scalar("SELECT to_jsonb(l) FROM sync_log l ORDER BY seq")
                .fetch_all(&owner)
                .await?;
            if rows.is_empty() {
                return Ok(None);
            }
            let name = format!("unsent-{}.json", chrono::Utc::now().format("%Y%m%d-%H%M%S"));
            let file = dir.join(&name);
            std::fs::write(&file, serde_json::to_vec_pretty(&rows).map_err(io)?).map_err(io)?;
            tracing::warn!(file = %file.display(), rows = rows.len(), "local: неотправленные изменения сохранены");
            Ok(Some(module_sync::local::Unsent {
                rows: rows.len(),
                file: name,
            }))
        })
    })
}

/// Есть ли миграции, которые ещё не применены к базе ПК (тогда перед ними — копия базы).
async fn pending(owner: &PgPool) -> AppResult<bool> {
    let table: bool = sqlx::query_scalar("SELECT to_regclass('_sqlx_migrations') IS NOT NULL")
        .fetch_one(owner)
        .await?;
    if !table {
        return Ok(false);
    }
    let applied: Vec<i64> = sqlx::query_scalar("SELECT version FROM _sqlx_migrations")
        .fetch_all(owner)
        .await?;
    Ok(migrations()
        .iter()
        .flat_map(|m| m.migrator.iter())
        .any(|m| m.migration_type.is_up_migration() && !applied.contains(&m.version)))
}

/// Последняя копия сделана раньше, чем сутки назад (или копий нет).
fn backup_due(dir: &Path) -> bool {
    let newest = dumps(dir)
        .iter()
        .filter_map(|f| f.metadata().ok()?.modified().ok())
        .max();
    newest.is_none_or(|t| t.elapsed().map(|d| d > Duration::from_secs(24 * 3600)).unwrap_or(true))
}

/// Система завершает процесс (выход из системы, выключение) — остановить базу по-хорошему.
async fn terminated() {
    #[cfg(unix)]
    {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            s.recv().await;
            return;
        }
    }
    std::future::pending::<()>().await;
}

/// Программа ПК закрыла вход сервера (закрылась или упала) — пора останавливаться.
async fn stdin_closed() {
    use tokio::io::AsyncReadExt;
    let mut stdin = tokio::io::stdin();
    let mut buf = [0u8; 64];
    loop {
        match stdin.read(&mut buf).await {
            Ok(0) | Err(_) => return,
            Ok(_) => {}
        }
    }
}

/// Что обязательно есть в распакованной PostgreSQL. Сборки b1.12 и b1.13 распаковали её без pg_trgm (поиск товаров),
/// сборки до b1.16 — в Windows без Visual C++ Runtime рядом с программами (замечание 460, ADR-0074).
const PG_FILES: &[&str] = if cfg!(all(windows, feature = "local-bundled")) {
    &[
        "share/extension/pg_trgm.control",
        "bin/postgres.exe",
        "bin/msvcp140.dll",
        "bin/vcruntime140.dll",
        "bin/vcruntime140_1.dll",
    ]
} else {
    &["share/extension/pg_trgm.control"]
};

/// Сколько ждать, пока папку данных освободит прежний сервер ПК: программа даёт ему на остановку 20 с.
const BUSY_WAIT: Duration = Duration::from_secs(30);

/// Папка данных — у одного сервера ПК (замечание 813): второй останавливал базу первого и поднимал свою. Замок снимает
/// сама система, когда процесс закончился, даже аварийно.
async fn own(data: &Path, wait: Duration) -> AppResult<std::fs::File> {
    let file = std::fs::File::create(data.join("server.lock")).map_err(io)?;
    let until = tokio::time::Instant::now() + wait;
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(std::fs::TryLockError::Error(e)) => return Err(io(e)),
            Err(std::fs::TryLockError::WouldBlock) if tokio::time::Instant::now() >= until => {
                return Err(AppError::Internal(
                    "база на этом компьютере занята другой копией программы".into(),
                ));
            }
            Err(std::fs::TryLockError::WouldBlock) => tokio::time::sleep(Duration::from_millis(100)).await,
        }
    }
}

/// Запустить сервер ПК: база, миграции, API на 127.0.0.1, отправка журнала, ежедневная копия. Причина отказа — в
/// выводе: программа переписывает её в журнал.
pub async fn run(data: PathBuf, port: u16) -> AppResult<()> {
    let result = start(data, port).await;
    if let Err(e) = &result {
        // Подробно: «ошибка базы данных» без причины не разобрать.
        tracing::error!(error = ?e, "local: сервер ПК остановлен с ошибкой");
    }
    result
}

async fn start(data: PathBuf, port: u16) -> AppResult<()> {
    std::fs::create_dir_all(&data).map_err(io)?;
    // До остановки базы ниже (`pg.stop`): она рассчитана на базу, оставшуюся после аварии, а не на работающую.
    let _own = own(&data, BUSY_WAIT).await?;
    let s = secrets(&data)?;
    let free = std::net::TcpListener::bind("127.0.0.1:0").map_err(io)?;
    let pg_port = free.local_addr().map_err(io)?.port();
    drop(free);
    let mut settings = Settings::new();
    // Та же основная версия PostgreSQL, что на сервере учёта; встроенная в программу — по сборке (POSTGRESQL_VERSION).
    settings.version = VersionReq::parse(PG_VERSION).map_err(io)?;
    settings.data_dir = data.join("pg-data");
    settings.password_file = data.join("pg-password");
    settings.host = "127.0.0.1".into();
    settings.port = pg_port;
    settings.username = "postgres".into();
    settings.password = s.superuser.clone();
    settings.temporary = false;
    settings.timeout = Some(Duration::from_secs(60));
    settings
        .configuration
        .insert("listen_addresses".into(), "127.0.0.1".into());
    // Программы PostgreSQL — от этой версии программы; папка базы остаётся как есть.
    let install = PgInstall::new(&data, postgresql_embedded::bundled_archive_id(), PG_FILES);
    let ready = install.current();
    let programs = match ready.clone() {
        Some(dir) => dir,
        None => {
            // И перед распаковкой тоже: база может не запускаться раз за разом — папки не должны копиться.
            install.clean(None);
            install.fresh()?
        }
    };
    settings.installation_dir = programs.clone();
    let mut pg = PostgreSQL::new(settings);
    pg.setup().await.map_err(io)?;
    if ready.is_none() {
        install.mark(&programs);
    }
    // Программа могла закрыться аварийно — прежний процесс базы останавливается, прежде чем стартовать.
    pg.stop().await.ok();
    pg.start().await.map_err(io)?;
    tokio::task::spawn_blocking(move || install.clean(Some(&programs)));

    let result = serve(&pg, &s, &data, pg_port, port).await;
    pg.stop().await.ok();
    result
}

/// Компания, к которой привязан сервер ПК, и с какого времени нет связи с сервером учёта.
async fn linked(owner: &PgPool) -> Option<(uuid::Uuid, Option<chrono::DateTime<chrono::Utc>>)> {
    sqlx::query_as("SELECT tenant_id, offline_since FROM sync_state WHERE id = 1")
        .fetch_optional(owner)
        .await
        .ok()
        .flatten()
}

/// «Нет связи дольше 1 ч» (ADR-0046): раз в 5 минут сервер ПК сверяет время без связи с порогом.
fn spawn_system_watch(db: Db, owner: PgPool) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(300)).await;
            if let Some((tenant, Some(since))) = linked(&owner).await
                && let Err(e) = module_notify::offline(&db, tenant, since).await
            {
                tracing::warn!(error = %e, "local: уведомление «Нет связи» не создано");
            }
        }
    });
}

/// Ответы поддержки — с сервера учёта раз в минуту (ADR-0069).
fn spawn_support(db: Db, owner: PgPool, net: module_sync::net::Net) {
    tokio::spawn(async move {
        let assistant = crate::relay::Relay::assistant(owner.clone(), net);
        // Программу закрыли посреди ответа Помощника — этот ответ уже не придёт.
        if let Some((tenant, _)) = linked(&owner).await
            && let Err(e) = module_assistant::interrupted(&db, tenant).await
        {
            tracing::warn!(error = %e, "local: прерванные ответы Помощника не отмечены");
        }
        loop {
            if let Some((tenant, _)) = linked(&owner).await
                && let Err(e) = module_assistant::tickets::pull_support(&db, assistant.gate.as_ref(), tenant).await
            {
                tracing::warn!(error = %e, "local: ответы поддержки не получены");
            }
            tokio::time::sleep(Duration::from_secs(60)).await;
        }
    });
}

async fn serve(pg: &PostgreSQL, s: &Secrets, data: &Path, pg_port: u16, port: u16) -> AppResult<()> {
    prepare(pg_port, s).await?;
    let backups = data.join("backups");
    let owner = PgPoolOptions::new()
        .max_connections(3)
        .connect_with(options(pg_port, "retail_owner", &s.owner, "retail"))
        .await?;
    if pending(&owner).await? {
        backup(pg.settings(), &s.superuser, &backups, "before-update").await?;
    }
    migrate::run_all(&owner, &migrations()).await?;
    module_sync::local::forget_passwords(&owner).await?;
    // Копия не удалась (кончилось место) — магазин всё равно работает: сообщить и повторить через час (замечание 625).
    let failed = backup_due(&backups)
        && backup(pg.settings(), &s.superuser, &backups, "daily")
            .await
            .inspect_err(|e| tracing::warn!(error = %e, "local: копия базы не сделана"))
            .is_err();

    // Подключения сервера ПК пишут журнал изменений (retail.node = 'local').
    let app_pool = PgPoolOptions::new()
        .max_connections(8)
        .connect_with(
            options(pg_port, "retail_app", &s.app, "retail").options([("retail.node", "local"), ("jit", "off")]),
        )
        .await?;
    let db = Db::from_pool(app_pool);
    spawn_system_watch(db.clone(), owner.clone());
    let (daily_db, daily_owner) = (db.clone(), owner.clone());
    if failed && let Some((tenant, _)) = linked(&owner).await {
        let _ = module_notify::backup_failed(&db, tenant, true).await;
    }
    module_core::outbox::spawn_worker(db.clone(), crate::outbox_handlers());
    module_notify::spawn_cleanup(db.clone(), true);
    let net = module_sync::net::Net::open(&data.join("net.json"));
    module_assistant::spawn_cleanup(db.clone());
    spawn_support(db.clone(), owner.clone(), net.clone());
    let keep = keep_before_reload(
        pg.settings().clone(),
        s.superuser.clone(),
        owner.clone(),
        backups.clone(),
    );
    module_sync::local::spawn_pusher(owner.clone(), net.clone(), keep);

    let files = platform::files::FileStore::new(data.join("files"));
    module_sync::files::spawn(owner.clone(), files.clone(), net.clone());
    let sessions = SessionKeys::new(s.session.clone().into_bytes(), 12);
    let origins = vec!["tauri://localhost".to_owned(), "http://tauri.localhost".to_owned()];
    let router = local_app(state_with_files(db, sessions, files), &origins, owner, net);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await.map_err(io)?;
    let bound = listener.local_addr().map_err(io)?.port();
    println!("{LISTEN_MARK} {bound}");

    // Ежедневная копия, пока программа открыта.
    let daily_pg = pg.settings().clone();
    let daily_secret = s.superuser.clone();
    let daily_dir = backups.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(3600)).await;
            if backup_due(&daily_dir)
                && let Err(e) = backup(&daily_pg, &daily_secret, &daily_dir, "daily").await
            {
                tracing::warn!(error = %e, "local: копия базы не сделана");
                if let Some((tenant, _)) = linked(&daily_owner).await {
                    let _ = module_notify::backup_failed(&daily_db, tenant, true).await;
                }
            }
        }
    });

    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                () = terminated() => {}
                () = stdin_closed() => {}
            }
        })
        .await
        .map_err(io)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    /// Замечание 813: вторая копия не получает папку данных, пока работает первая, и получает сразу после неё.
    #[tokio::test]
    async fn the_data_folder_belongs_to_one_server() {
        let dir = std::env::temp_dir().join(format!("retail-own-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = own(&dir, Duration::ZERO).await.unwrap();
        assert!(own(&dir, Duration::from_millis(300)).await.is_err());
        let (second, ()) = tokio::join!(own(&dir, Duration::from_secs(20)), async {
            tokio::time::sleep(Duration::from_millis(300)).await;
            drop(first);
        });
        assert!(second.is_ok());
        drop(second);
        std::fs::remove_dir_all(&dir).ok();
    }

    /// Замечание 626: недописанная копия не считается копией и не остаётся в папке.
    #[tokio::test]
    async fn an_unfinished_copy_is_not_a_copy() {
        let dir = std::env::temp_dir().join(format!("retail-backup-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("unsent-20261225-100000.json"), "[]").unwrap();
        std::fs::write(dir.join("retail-20261225-100000-daily.part"), "").unwrap();
        assert!(backup_due(&dir) && dumps(&dir).is_empty());
        std::fs::write(dir.join("retail-20261225-110000-daily.dump"), "").unwrap();
        assert!(!backup_due(&dir));

        let mut settings = Settings::new();
        settings.installation_dir = dir.join("no-postgres");
        assert!(backup(&settings, "", &dir, "daily").await.is_err());
        assert_eq!(dumps(&dir).len(), 1);
        std::fs::remove_dir_all(&dir).ok();
    }
}
