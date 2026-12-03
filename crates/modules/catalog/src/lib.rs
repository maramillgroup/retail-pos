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
pub use services::products::{
    CreatedProduct, CreatedSku, NewProduct, NewSku, SkuInfo, activate_draft_products, check_location, create_product,
    delete_draft_products, lookup_barcode, reason_operation, set_sale_price, sku_infos,
};

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}
