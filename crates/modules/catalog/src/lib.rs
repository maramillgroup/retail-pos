//! Модуль `catalog` (ТЗ 3.7, 6.3, 9.4; ADR-0007). Публичный интерфейс для модуля `stock`:
//! создание товара с размерами в приходе, поиск варианта по штрихкоду, справочники по умолчанию.

mod module;
mod repo;
mod routes;
pub mod services;

use platform::Routes;
use platform::migrate::ModuleMigrations;

pub use module::MANIFEST;
pub use repo::products::keep_used_barcodes;
pub use services::defaults::setup_defaults;
pub use services::expense_categories::{
    create as create_expense_category, list as expense_categories, set_hidden as hide_expense_category,
};
pub use services::locations::{list_in as places_list, mark_counted as mark_places_counted};
pub use services::products::{
    ChangedProduct, CreatedProduct, CreatedSku, FoundProduct, FoundSkuView, LabelRow, NewProduct, NewSku,
    ProductChange, ProductFillIn, ReasonInfo, SkuInfo, activate_draft_products, add_sizes as add_product_sizes,
    article_of, card as product_card, category_scale, check_location, create_product, delete_draft_product,
    delete_draft_products, draft_sku_ids, drop_unused_draft_products, fill_product, label_rows, location_codes,
    lookup_barcode, main_photos, price_and_version, reason_info, search_products, set_products_location,
    set_sale_price, set_size_location, set_sku_locations, settle_draft_skus, sku_infos, update_product,
};
pub use services::suppliers::list_in as suppliers_list;

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}
