//! Модуль `pos` (ТЗ §3.7, §6.6, §9.1; ADR-0038): смены, сотрудники на смене, чеки продажи и возврата, оплата,
//! внесение и изъятие, закрытие смены. Склад — через публичный API `stock` (продажа и возврат по партиям FIFO);
//! расчёт чека — `domain::pos`.

mod module;
mod repo;
mod routes;
pub mod services;

use platform::Routes;
use platform::migrate::ModuleMigrations;

pub use module::MANIFEST;
pub use repo::recount_returned;
pub use services::release::{handlers, release};

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}
