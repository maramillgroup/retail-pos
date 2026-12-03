//! Модуль `catalog` (ТЗ 3.7, 6.3, 9.4; ADR-0007). Публичный интерфейс для модуля `stock`:
//! создание товара с размерами в приходе, поиск варианта по штрихкоду, справочники по умолчанию.

mod module;
mod repo;
mod routes;
pub mod services;

use platform::Routes;
use platform::migrate::ModuleMigrations;

pub use module::MANIFEST;
pub use services::defaults::setup_defaults;
pub use services::products::{CreatedProduct, CreatedSku, NewProduct, NewSku, create_product, lookup_barcode};

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}
