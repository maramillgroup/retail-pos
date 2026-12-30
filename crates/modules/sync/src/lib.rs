//! Модуль `sync` (ТЗ §3.3, §6.13; ADR-0044 п. 1): работа ПК без связи.
//!
//! На ПК работает тот же сервер со своей базой. Каждое изменение строки таблиц магазина триггер `sync_capture`
//! записывает в `sync_log` в той же транзакции, что и сама операция: выключение посреди операции не оставляет ни
//! операции без записи, ни записи без операции. Журнал уходит на сервер учёта пакетами (`local`), сервер применяет
//! строки как есть (`central`) — остатки, деньги и движения на сервере совпадают с ПК до штуки и тиына. Пакет несёт
//! `batch_id` (client_uuid): повторная отправка не применяется второй раз; строка — состояние, а не приращение,
//! поэтому и повтор строки не создаёт дубля.

pub mod accounts;
pub mod central;
pub mod data;
pub mod documents;
pub mod feed;
pub mod files;
pub mod local;
mod module;
pub mod net;
pub mod once;
pub mod pull;
mod routes;
pub mod tables;

use platform::Routes;
use platform::migrate::ModuleMigrations;

pub use module::MANIFEST;

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

/// Маршруты сервера учёта: приём пакетов и начальная копия (`/api/v1/sync`).
pub fn routes() -> Routes {
    routes::routes()
}
