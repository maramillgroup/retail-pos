//! Модуль `money` (ТЗ §3.7, §6.7, §7.4, §9.5; ADR-0067): расходы магазина и «Прибыль и убытки» по месяцам.
//! Склад и касса — только чтение; доставка по приёмке раскладывается по партиям через публичный API `stock`,
//! формулы — `domain::pnl`.

mod module;
mod repo;
mod routes;
pub mod services;

use platform::Routes;
use platform::migrate::ModuleMigrations;

pub use module::MANIFEST;

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}
