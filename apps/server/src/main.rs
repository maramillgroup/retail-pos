//! Сервер учёта. Команды:
//!   retail-server serve                      — запустить API
//!   retail-server migrate                    — применить миграции (MIGRATE_DATABASE_URL)
//!   retail-server migrate-undo               — откатить все миграции (только сервер разработки)
//!   retail-server local --data <папка> [--port N] — сервер на ПК со встроенной базой (сборка с `--features local`)
//!   retail-server create-store <файл.json>   — новый пустой магазин с одним владельцем (new_store.rs, docs/runbook.md)
//!   retail-server seed-demo <e-mail владельца> [--goods] — создать демонстрационный магазин (только тестовые данные);
//!                                              --goods — с выдуманными товарами и документами (demo_goods.rs)
//!   retail-server ai-config show              — настройки ИИ: службы, модели, адреса, пределы (ключей в них нет)
//!   retail-server ai-config set <задача> '<json>' — изменить настройки ИИ; действует со следующего вопроса
//!   retail-server desktop-release show        — какую версию программы сервер предлагает компьютерам (ADR-0105)
//!   retail-server desktop-release set <файл>  — предлагать эту сборку и сообщить магазинам; `off` — не предлагать
//!   retail-server support-code                — код, которым чат поддержки в Telegram привязывается к обращениям
//!   retail-server push-key                    — новый ключ для уведомлений на телефон (`RETAIL_PUSH_KEY`, ADR-0104)
//!   retail-server seed-demo-notify            — демо-уведомления всех разделов и уровней в демо-магазинах (замечание 342)

use std::path::Path;

use platform::config::Config;
use platform::session::SessionKeys;
use platform::{AppError, AppResult, Db, migrate, secret, telemetry};
use retail_server::{app, app_with_backups, demo_goods, migrations, new_store, phone, seed, state};

#[tokio::main]
async fn main() {
    telemetry::init();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("serve") => serve().await,
        Some("migrate") => run_migrations(false).await,
        Some("migrate-undo") => run_migrations(true).await,
        #[cfg(feature = "local")]
        Some("local") => local(&args).await,
        Some("create-store") => create_store(args.get(1)).await,
        Some("seed-demo") => seed_demo(args.get(1).map(String::as_str), args.iter().any(|a| a == "--goods")).await,
        Some("seed-demo-notify") => seed_demo_notify().await,
        Some("ai-config") => ai_config(&args).await,
        Some("desktop-release") => desktop_release(&args).await,
        Some("support-code") => support_code().await,
        Some("push-key") => module_notify::push::new_key().map(|key| println!("RETAIL_PUSH_KEY={key}")),
        _ => Err(AppError::Config(
            "команда: serve | migrate | migrate-undo | create-store <файл.json> | seed-demo <e-mail владельца> [--goods] | \
             seed-demo-notify | ai-config show | ai-config set <chat|receipt|speech|limits|links> '<json>' | \
             desktop-release show | desktop-release set <файл> | desktop-release off | support-code | push-key"
                .into(),
        )),
    };
    if let Err(e) = result {
        eprintln!("ошибка: {e}");
        std::process::exit(1);
    }
}

async fn serve() -> AppResult<()> {
    let cfg = Config::from_env()?;
    let db = Db::connect_with(&cfg.database_url, cfg.db_max_connections).await?;
    let sessions = SessionKeys::new(cfg.session_secret.clone(), cfg.session_hours);
    // Исполнитель outbox: события модулей (ТЗ §3.6); подписчики — уведомления (ADR-0046).
    module_core::outbox::spawn_worker(db.clone(), retail_server::outbox_handlers());
    module_notify::spawn_cleanup(db.clone(), false);
    module_assistant::spawn_cleanup(db.clone());
    module_sales::customers::spawn_retention(db.clone());
    module_pos::services::oversold::spawn(db.clone());
    // Telegram-бот — только на сервере учёта и только с токеном из файла переменных окружения (ADR-0046 п. 10).
    if let Some(tg) = module_notify::telegram::Telegram::from_env() {
        module_notify::telegram::start(db.clone(), tg.clone(), Some(module_assistant::support::hook()));
        module_assistant::support::spawn(db.clone(), tg);
    }
    // Уведомления на заблокированный экран телефона — только с ключом сервера (ADR-0104).
    if let Some(push) = module_notify::push::Push::from_env() {
        module_notify::push::start(db.clone(), push);
    }
    let state = state(db, sessions);
    let backups = module_backup::Backups::from_env(&state.sessions)?;
    module_backup::spawn_worker(state.db.clone(), backups.clone(), state.files.clone());
    let listener = tokio::net::TcpListener::bind(&cfg.bind)
        .await
        .map_err(|e| AppError::Config(format!("не удалось занять адрес {}: {e}", cfg.bind)))?;
    tracing::info!(bind = %cfg.bind, version = env!("CARGO_PKG_VERSION"), "server started");
    let shops = phone::Shops::new(state.db.clone(), state.files.clone());
    let mut router = app_with_backups(state, &cfg.cors_origins, backups);
    // Программа для телефона в браузере (ADR-0095); нет переменной — страницы нет.
    if let Some(dir) = std::env::var_os("RETAIL_PHONE_DIR").filter(|d| !d.is_empty()) {
        router = router.merge(phone::pages(Path::new(&dir), shops));
    }
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .map_err(|e| AppError::Internal(e.to_string()))
}

/// Настройки ИИ на сервере учёта (ADR-0069): без новой сборки и без перезапуска.
async fn ai_config(args: &[String]) -> AppResult<()> {
    let db = Db::connect(&Config::from_env()?.database_url).await?;
    let mut tx = db.system_tx().await?;
    match (args.get(1).map(String::as_str), args.get(2), args.get(3)) {
        (Some("show"), ..) => {}
        (Some("set"), Some(key), Some(json)) => {
            let value = serde_json::from_str(json).map_err(|e| AppError::Config(format!("неверный JSON: {e}")))?;
            module_assistant::config::set(&mut tx, key, &value).await?;
        }
        _ => {
            return Err(AppError::Config(
                "ai-config show | ai-config set <chat|receipt|speech|limits|links> '<json>'".into(),
            ));
        }
    }
    let shown = module_assistant::config::show(&mut tx).await?;
    tx.commit().await?;
    println!("{shown:#}");
    Ok(())
}

/// Какую сборку программы предлагать компьютерам (ADR-0105): без новой сборки сервера и без перезапуска.
async fn desktop_release(args: &[String]) -> AppResult<()> {
    let db = Db::connect(&Config::from_env()?.database_url).await?;
    let mut tx = db.system_tx().await?;
    let mut published = None;
    match (args.get(1).map(String::as_str), args.get(2)) {
        (Some("show"), _) => {}
        (Some("off"), _) => module_core::desktop::clear(&mut tx).await?,
        (Some("set"), Some(file)) => {
            let text = std::fs::read_to_string(file).map_err(|e| AppError::Config(format!("{file}: {e}")))?;
            let manifest = serde_json::from_str(&text).map_err(|e| AppError::Config(format!("неверный JSON: {e}")))?;
            published = Some(module_core::desktop::set(&mut tx, &manifest).await?);
        }
        _ => {
            return Err(AppError::Config(
                "desktop-release show | desktop-release set <файл> | desktop-release off".into(),
            ));
        }
    }
    let shown = module_core::desktop::get(&mut tx).await?;
    tx.commit().await?;
    match shown {
        Some(m) => println!("{m:#}"),
        None => println!("обновление не предлагается"),
    }
    if let Some(version) = published {
        let n = module_notify::update_available(&db, &version).await?;
        println!("уведомлений: {n}");
    }
    Ok(())
}

async fn support_code() -> AppResult<()> {
    let db = Db::connect(&Config::from_env()?.database_url).await?;
    let code = module_assistant::support::new_code(&db).await?;
    println!("Отправьте боту из чата поддержки в течение 10 минут: {code}");
    Ok(())
}

#[cfg(feature = "local")]
async fn local(args: &[String]) -> AppResult<()> {
    let arg = |name: &str| {
        args.iter()
            .position(|a| a == name)
            .and_then(|i| args.get(i + 1))
            .cloned()
    };
    let data = arg("--data").ok_or_else(|| AppError::Config("укажите --data <папка данных программы>".into()))?;
    let port = arg("--port").and_then(|p| p.parse().ok()).unwrap_or(0);
    retail_server::local::run(std::path::PathBuf::from(data), port).await
}

async fn run_migrations(undo: bool) -> AppResult<()> {
    let url = std::env::var("MIGRATE_DATABASE_URL")
        .map_err(|_| AppError::Config("не задана переменная MIGRATE_DATABASE_URL".into()))?;
    let pool = sqlx::PgPool::connect(&url).await?;
    if undo {
        migrate::undo_all(&pool, &migrations()).await
    } else {
        migrate::run_all(&pool, &migrations()).await
    }
}

/// Демо-уведомления в каждом демо-магазине («Демо…»): по событию реестра, получателям по ролям, с записью в журнал.
async fn seed_demo_notify() -> AppResult<()> {
    let cfg = Config::from_env()?;
    let db = Db::connect(&cfg.database_url).await?;
    let day = chrono::Utc::now().date_naive().to_string();
    let tenants: Vec<uuid::Uuid> = {
        let mut tx = db.system_tx().await?;
        let ids = sqlx::query_scalar("SELECT notify_demo_tenants()")
            .fetch_all(&mut *tx)
            .await?;
        tx.commit().await?;
        ids
    };
    for tenant in tenants {
        let mut tx = db.tenant_tx(tenant).await?;
        let n = module_notify::demo(&mut tx, tenant, &day).await?;
        tx.commit().await?;
        println!("Демо-магазин {tenant}: уведомлений добавлено {n}");
    }
    Ok(())
}

async fn create_store(file: Option<&String>) -> AppResult<()> {
    let file = file.ok_or_else(|| AppError::Config("укажите файл с данными магазина".into()))?;
    let text = std::fs::read_to_string(file).map_err(|e| AppError::Config(format!("файл {file}: {e}")))?;
    let store: new_store::StoreFile =
        serde_json::from_str(&text).map_err(|e| AppError::Config(format!("файл {file}: {e}")))?;
    let cfg = Config::from_env()?;
    let db = Db::connect(&cfg.database_url).await?;
    let password = secret::random_token();
    let s = new_store::create(&db, &store, &password).await?;
    println!(
        "Магазин создан, товаров и документов в нём нет. Код магазина {}",
        s.tenant_id
    );
    println!(
        "Регистрация компьютера: e-mail {}, пароль {password}",
        store.owner_email.trim()
    );
    println!("Владелец: временный PIN {}  бейдж {}", s.temporary_pin, s.badge);
    Ok(())
}

async fn seed_demo(owner_email: Option<&str>, goods: bool) -> AppResult<()> {
    let cfg = Config::from_env()?;
    let email = owner_email.ok_or_else(|| AppError::Config("укажите e-mail владельца демо-магазина".into()))?;
    let password = secret::random_token();
    let db = Db::connect(&cfg.database_url).await?;
    let s = seed::demo(&db, "Демо-магазин обуви", email, &password).await?;
    println!("Демо-магазин создан (только тестовые данные).");
    println!("Регистрация компьютера: e-mail {}, пароль {password}", s.owner_email);
    for u in &s.users {
        println!(
            "{:<10} {:<8} временный PIN {}  бейдж {}",
            u.name,
            u.role.as_str(),
            u.temporary_pin,
            u.badge
        );
    }
    if goods {
        let owner = s
            .users
            .iter()
            .find(|u| u.role == contracts::RoleCode::Owner)
            .ok_or_else(|| AppError::Internal("в демо-магазине нет владельца".into()))?;
        let sessions = SessionKeys::new(cfg.session_secret.clone(), cfg.session_hours);
        // Исполнитель outbox: события модулей (ТЗ §3.6); подписчики — уведомления (ADR-0046).
        module_core::outbox::spawn_worker(db.clone(), retail_server::outbox_handlers());
        let today = chrono::Utc::now().date_naive().to_string();
        let filled = demo_goods::fill(app(state(db, sessions)), &s.owner_email, &password, owner, &today).await?;
        for line in filled.lines {
            println!("{line}");
        }
    }
    Ok(())
}
