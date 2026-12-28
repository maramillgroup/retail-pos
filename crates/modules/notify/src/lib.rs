//! Модуль `notify` (ТЗ §8.1 «Решение владельца 20.12.2026 (уведомления)»; ADR-0046): реестр событий
//! (`contracts::notify::EVENTS`), уведомления сотрудникам, центр и журнал уведомлений.
//!
//! Уведомление создаётся подписчиком шины событий (outbox) в транзакции разбора события; событие пишется в outbox в
//! той же транзакции, что и операция. На ПК без связи шину разбирает сервер ПК — уведомления уходят на сервер учёта
//! обменом (ADR-0044 п. 1), а события outbox не копируются: второго уведомления на сервере не будет.

mod devices;
pub mod digest;
mod module;
mod operations;
pub mod push;
mod recipients;
mod routes;
pub mod services;
mod settings;
pub mod telegram;

use platform::Routes;
use platform::migrate::ModuleMigrations;

pub use module::MANIFEST;
pub use services::{
    backup_failed, check_drafts, check_open_shifts, check_orders, demo, handlers, offline, spawn_cleanup,
    update_available,
};

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}
