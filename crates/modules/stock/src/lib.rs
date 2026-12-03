//! Модуль `stock` (ТЗ 3.7, 6.4, 6.5, 7.1–7.3, 9.4): складские документы — приход, списание, переоценка;
//! проведение и отмена через `domain::stock::Ledger`; партии FIFO, движения, остатки, история цен.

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
