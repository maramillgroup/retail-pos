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
pub use services::locations::list_in as places_list;
pub use services::products::{
    CreatedProduct, CreatedSku, FoundProduct, FoundSkuView, LabelRow, NewProduct, NewSku, ReasonInfo, SkuInfo,
    activate_draft_products, check_location, create_product, delete_draft_product, delete_draft_products, label_rows,
    location_codes, lookup_barcode, main_photos, reason_info, search_products, set_sale_price, sku_infos,
};
pub use services::suppliers::list_in as suppliers_list;

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}
