//! Модуль `assistant` (ТЗ §6.9, §9.8; ADR-0069): чат с ИИ, приёмка по фото накладной, база знаний, обращения.
//!
//! ИИ работает с правами сотрудника: только чтение и черновики ([`tools`]). Инструменты выполняются там, где данные
//! (на ПК — его сервером), а к службе ИИ обращается только сервер учёта ([`gate`]): ключи, модели, адреса,
//! инструкции и месячный предел — его настройки ([`config`]), программа на компьютере о них не знает.

mod alerts;
mod chat;
mod claude;
pub mod config;
pub mod gate;
mod kb;
pub mod links;
pub mod llm;
mod mask;
mod module;
mod prompt;
mod routes;
mod settings;
mod speech;
pub mod support;
pub mod tickets;
mod tools;
mod whisper;
mod yandex;

use platform::Routes;
use platform::migrate::ModuleMigrations;

pub use chat::{interrupted, spawn_cleanup};
pub use gate::Assistant;
pub use module::MANIFEST;

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}
