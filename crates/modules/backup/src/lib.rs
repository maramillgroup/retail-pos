//! Модуль `backup` (ТЗ §3.7, §4.2, §9.9; ADR-0068): резервные копии данных магазина на сервере учёта, восстановление из
//! них и выгрузка всех данных в Excel.
//!
//! Копия — зашифрованный архив: строки всех таблиц магазина на один момент и фото. Восстановление заменяет данные
//! магазина одной транзакцией и меняет их номер (`sync_epochs`): компьютеры загружают данные заново.

mod archive;
mod crypt;
mod export;
mod module;
mod routes;
pub mod service;
mod store;

use std::sync::Arc;

use axum::{Extension, Router};
use platform::migrate::ModuleMigrations;
use platform::{AppState, Routes};

pub use module::MANIFEST;
pub use routes::Place;
pub use service::spawn_worker;
pub use store::Backups;

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}

/// Маршруты `/api/v1/backup` для сервера учёта или сервера ПК.
pub fn nest_into(app: Router<AppState>, place: Place) -> Router<AppState> {
    routes().nest_into(app, "backup").layer(Extension(Arc::new(place)))
}
