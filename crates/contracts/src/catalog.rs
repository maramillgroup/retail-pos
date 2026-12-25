//! Запросы и ответы API `/api/v1/catalog` (веха В1). Суммы — целые минимальные единицы валюты (тиын).

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UnitView {
    pub code: String,
    pub name_short: String,
    /// Формы после числа: «пара / пары / пар».
    pub plural_forms: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SizeValueView {
    pub id: Uuid,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SizeScaleView {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub values: Vec<SizeValueView>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductTypeView {
    pub id: Uuid,
    pub name: String,
    pub unit_code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CategoryView {
    pub id: Uuid,
    pub name: String,
    pub unit_code: String,
    pub size_scale_id: Option<Uuid>,
    pub marking_required: bool,
    pub types: Vec<ProductTypeView>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReasonView {
    pub id: Uuid,
    pub operation: String,
    pub name: String,
    pub is_system: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExpenseCategoryView {
    pub id: Uuid,
    pub name: String,
    pub pnl_group: String,
    pub is_system: bool,
}

/// Справочники каталога для форм и фильтров.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct References {
    pub units: Vec<UnitView>,
    pub categories: Vec<CategoryView>,
    pub size_scales: Vec<SizeScaleView>,
    pub reasons: Vec<ReasonView>,
    pub expense_categories: Vec<ExpenseCategoryView>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BarcodeView {
    pub code: String,
    pub kind: String,
    pub is_primary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SkuView {
    pub id: Uuid,
    pub size_value_id: Option<Uuid>,
    pub size_label: Option<String>,
    pub ntin: Option<String>,
    pub gtin: Option<String>,
    pub barcodes: Vec<BarcodeView>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductCard {
    pub id: Uuid,
    pub name: String,
    pub article: String,
    /// Заводской артикул (ADR-0083); пусто — не указан.
    pub factory_article: Option<String>,
    pub category_id: Uuid,
    pub category: String,
    pub product_type: String,
    pub gender: String,
    pub season: String,
    pub color: Option<String>,
    pub material: Option<String>,
    pub brand: Option<String>,
    pub country: Option<String>,
    pub description: Option<String>,
    /// Свои характеристики: «Высота голенища» — «32 см».
    pub attributes: Vec<ProductAttribute>,
    /// Фото по порядку, первое — главное (`GET /core/files/{id}`).
    pub photo_ids: Vec<Uuid>,
    pub unit_code: String,
    /// Цена продажи, тиын.
    #[ts(type = "number")]
    pub sale_price: i64,
    pub location_id: Option<Uuid>,
    pub location_code: Option<String>,
    pub supplier: Option<String>,
    pub show_online: bool,
    /// Заведён в черновике прихода и ещё не проведён: в поиске и продаже не участвует.
    pub is_draft: bool,
    /// Версия для правки: сохранение со старой версией — «товар уже изменили» (§8.6).
    pub version: i32,
    /// «В базе с».
    pub created_at: String,
    pub skus: Vec<SkuView>,
}

/// Результат поиска по штрихкоду (сканер в документе, общий поиск).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BarcodeLookup {
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub size_label: Option<String>,
    #[ts(type = "number")]
    pub sale_price: i64,
    pub unit_code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SupplierInput {
    pub name: String,
    pub tax_id: Option<String>,
    pub contact_name: Option<String>,
    pub phone: Option<String>,
    pub whatsapp: Option<String>,
    pub city: Option<String>,
    pub address: Option<String>,
    pub payment_delay_days: Option<i16>,
    pub delivery_terms: Option<String>,
    /// Похожий поставщик уже есть (название без кавычек, регистра и пробелов или тот же БИН) — создать всё равно.
    #[serde(default)]
    #[ts(optional)]
    pub confirm_similar: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SupplierView {
    pub id: Uuid,
    pub name: String,
    pub tax_id: Option<String>,
    pub contact_name: Option<String>,
    pub phone: Option<String>,
    pub whatsapp: Option<String>,
    pub city: Option<String>,
    pub address: Option<String>,
    pub payment_delay_days: Option<i16>,
    pub delivery_terms: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LocationView {
    pub id: Uuid,
    pub code: String,
    pub label_code: String,
    pub rack: i16,
    pub shelf: Option<i16>,
    pub disabled: bool,
    /// «у примерочной» (ADR-0016).
    pub description: Option<String>,
    /// Последняя инвентаризация места (веха В4), `ГГГГ-ММ-ДД`.
    pub last_counted_at: Option<String>,
    /// Метка места печаталась.
    pub label_printed: bool,
}

/// «Новое место» и правка места: зона, стеллаж, полка (необязательна), описание. Код собирается сам.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LocationInput {
    pub zone_id: Uuid,
    pub rack: i16,
    pub shelf: Option<i16>,
    pub description: Option<String>,
}

/// Метки мест отправлены на печать.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlaceLabelsPrinted {
    pub ids: Vec<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ZoneView {
    pub id: Uuid,
    pub letter: String,
    pub name: String,
    pub locations: Vec<LocationView>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewZone {
    /// Буква зоны A–Z; без буквы — первая свободная.
    pub letter: Option<String>,
    pub name: String,
}

/// «+ Стеллаж»: пачка мест по числу полок (ТЗ 9.4); 0 полок — одно место без полки.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewRack {
    pub zone_id: Uuid,
    pub rack: i16,
    pub shelves: i16,
    /// Описание для всех мест стеллажа: «у окна» (ADR-0016).
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProductAttribute {
    pub name: String,
    pub value: String,
}

/// Подсказки формы товара из уже введённых значений магазина (ТЗ 9.4: «подсказки из введённых значений»).
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Suggestions {
    pub colors: Vec<String>,
    pub materials: Vec<String>,
    pub brands: Vec<String>,
    pub countries: Vec<String>,
    /// Названия своих характеристик: «Высота голенища», «Высота каблука».
    pub attribute_names: Vec<String>,
}
