//! Модуль `core` (ТЗ 3.7). Публичный интерфейс для других модулей: устройства, аудит, файлы, настройки, тенанты.

pub mod audit;
pub mod changes;
pub mod company;
pub mod country;
pub mod desktop;
mod details;
pub mod devices;
pub mod files;
pub mod links;
pub mod logo;
mod module;
pub mod outbox;
pub mod prefs;
mod repo;
mod routes;
pub mod settings;
pub mod support;
pub mod tenants;

use platform::Routes;
use platform::migrate::ModuleMigrations;

pub use module::MANIFEST;

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}
