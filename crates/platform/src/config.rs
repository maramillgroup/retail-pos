//! Настройки сервера — только из переменных окружения (ТЗ 12.2 «Секреты»).

use crate::error::AppError;

#[derive(Clone, Debug)]
pub struct Config {
    /// Подключение роли приложения `retail_app` (на неё действует RLS).
    pub database_url: String,
    /// Подключение роли-владельца схемы `retail_owner` — только для миграций.
    pub migrate_database_url: Option<String>,
    pub session_secret: Vec<u8>,
    pub bind: String,
    pub session_hours: i64,
    /// Соединений с БД в пуле; на слабом сервере разработки — меньше.
    pub db_max_connections: u32,
    /// Адреса окна приложения ПК, которым разрешены запросы к API (CORS).
    pub cors_origins: Vec<String>,
}

impl Config {
    pub fn from_env() -> Result<Self, AppError> {
        let database_url = required("DATABASE_URL")?;
        let session_secret = required("RETAIL_SESSION_SECRET")?.into_bytes();
        if session_secret.len() < 32 {
            return Err(AppError::Config("RETAIL_SESSION_SECRET короче 32 символов".into()));
        }
        Ok(Config {
            database_url,
            migrate_database_url: std::env::var("MIGRATE_DATABASE_URL").ok(),
            session_secret,
            bind: std::env::var("RETAIL_BIND").unwrap_or_else(|_| "127.0.0.1:8080".into()),
            session_hours: std::env::var("RETAIL_SESSION_HOURS")
                .ok()
                .and_then(|v| v.parse().ok())
                .unwrap_or(12),
            db_max_connections: std::env::var("RETAIL_DB_MAX_CONNECTIONS")
                .ok()
                .and_then(|v| v.parse().ok())
                .unwrap_or(10),
            cors_origins: std::env::var("RETAIL_CORS_ORIGINS")
                .unwrap_or_default()
                .split(',')
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
                .collect(),
        })
    }
}

fn required(name: &str) -> Result<String, AppError> {
    std::env::var(name).map_err(|_| AppError::Config(format!("не задана переменная {name}")))
}
