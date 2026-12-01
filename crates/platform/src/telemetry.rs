//! Структурированные логи JSON (ТЗ 4.6). Уровень — переменная `RUST_LOG`.

use tracing_subscriber::EnvFilter;

pub fn init() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    // Повторная инициализация (в тестах) не считается ошибкой.
    let _ = tracing_subscriber::fmt().json().with_env_filter(filter).try_init();
}
