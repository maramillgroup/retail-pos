//! Запросы и ответы API `/api/v1/stock` (веха В1): приход, списание, переоценка.
//! Суммы — целые минимальные единицы валюты (тиын); даты — `ГГГГ-ММ-ДД`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::api::Confirmation;

/// Строка документа в запросе сохранения черновика. Какие поля нужны — зависит от вида документа:
/// приход — `unit_cost`, `sale_price`, `location_id`; списание — `reason_id`; переоценка — `new_price`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LineInput {
    pub sku_id: Uuid,
    /// Переоценка: не задаётся — берётся текущий остаток.
    pub qty: Option<i32>,
    #[ts(type = "number | null")]
    pub unit_cost: Option<i64>,
    #[ts(type = "number | null")]
    pub sale_price: Option<i64>,
    #[ts(type = "number | null")]
    pub new_price: Option<i64>,
    pub location_id: Option<Uuid>,
    pub reason_id: Option<Uuid>,
    pub reason_text: Option<String>,
    pub comment: Option<String>,
}

/// Сохранение черновика целиком (автосохранение, ТЗ 7.1). `version` — из последнего ответа:
/// если документ уже изменили на другом компьютере, сервер ответит конфликтом версий.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DocumentInput {
    pub version: Option<i32>,
    pub doc_date: String,
    pub supplier_id: Option<Uuid>,
    pub supplier_doc_no: Option<String>,
    pub supplier_doc_date: Option<String>,
    pub reason_id: Option<Uuid>,
    pub comment: Option<String>,
    pub lines: Vec<LineInput>,
}

/// Размер нового товара в приходе.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewProductSize {
    pub size_value_id: Option<Uuid>,
    pub qty: i32,
    pub factory_barcode: Option<String>,
    pub ntin: Option<String>,
    pub gtin: Option<String>,
}

/// «Форма товара» в приходе (ТЗ 9.4): новый товар и строки прихода по его размерам.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewProductInput {
    pub version: i32,
    pub name: String,
    pub article: String,
    pub category_id: Uuid,
    pub type_name: String,
    pub gender: String,
    pub season: String,
    pub color: Option<String>,
    pub material: Option<String>,
    pub brand: Option<String>,
    pub country: Option<String>,
    pub description: Option<String>,
    #[ts(type = "number")]
    pub unit_cost: i64,
    #[ts(type = "number")]
    pub sale_price: i64,
    pub location_id: Option<Uuid>,
    pub sizes: Vec<NewProductSize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PostRequest {
    pub confirmation: Option<Confirmation>,
}

/// Отмена проведения: причина обязательна (ТЗ 7.1).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UnpostRequest {
    pub confirmation: Option<Confirmation>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LineView {
    pub id: Uuid,
    pub line_no: i16,
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub size_label: Option<String>,
    pub unit_code: String,
    pub qty: i32,
    /// Без права видеть закупочную цену — пусто (кроме черновика прихода, где её вводят).
    #[ts(type = "number | null")]
    pub unit_cost: Option<i64>,
    #[ts(type = "number")]
    pub sale_price: i64,
    #[ts(type = "number | null")]
    pub new_price: Option<i64>,
    pub location_id: Option<Uuid>,
    pub reason_id: Option<Uuid>,
    pub reason_text: Option<String>,
    /// Себестоимость строки — после проведения.
    #[ts(type = "number | null")]
    pub cost_amount: Option<i64>,
    /// Сумма строки для таблицы: приход — сумма закупа; списание — себестоимость (после проведения);
    /// переоценка — изменение в ценах продажи (`qty × (стало − было)`).
    #[ts(type = "number | null")]
    pub amount: Option<i64>,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DocumentView {
    pub id: Uuid,
    pub doc_type: String,
    pub number: i32,
    pub doc_date: String,
    pub status: String,
    pub supplier_id: Option<Uuid>,
    pub supplier_name: Option<String>,
    pub supplier_doc_no: Option<String>,
    pub supplier_doc_date: Option<String>,
    pub reason_id: Option<Uuid>,
    pub comment: Option<String>,
    pub total_qty: i32,
    #[ts(type = "number | null")]
    pub total_cost: Option<i64>,
    #[ts(type = "number")]
    pub total_sale: i64,
    #[ts(type = "number | null")]
    pub total_sale_new: Option<i64>,
    /// Переоценка: «Изменение в ценах продажи» = стало − было.
    #[ts(type = "number | null")]
    pub total_change: Option<i64>,
    /// Приход: наценка в сотых долях процента (`(продажа − закуп) / закуп`), если видна себестоимость.
    #[ts(type = "number | null")]
    pub markup_bp: Option<i64>,
    pub posted_at: Option<String>,
    pub unposted_at: Option<String>,
    pub unpost_reason: Option<String>,
    pub labels_printed_at: Option<String>,
    pub author: String,
    pub version: i32,
    pub lines: Vec<LineView>,
}

/// Строка списка документов (ТЗ 9.4).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DocumentSummary {
    pub id: Uuid,
    pub doc_type: String,
    pub number: i32,
    pub doc_date: String,
    pub status: String,
    pub supplier_name: Option<String>,
    /// «Типы товаров» (приход) или «Товары» (списание, переоценка) через запятую.
    pub products: String,
    /// Списание: причины через запятую.
    pub reasons: String,
    pub total_qty: i32,
    #[ts(type = "number | null")]
    pub total_cost: Option<i64>,
    #[ts(type = "number")]
    pub total_sale: i64,
    #[ts(type = "number | null")]
    pub total_sale_new: Option<i64>,
    pub labels_printed: bool,
    pub source: String,
    pub author: String,
}

/// Размер найденного товара с остатком в магазине.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StockSku {
    pub sku_id: Uuid,
    pub size_value_id: Option<Uuid>,
    pub size_label: Option<String>,
    pub barcode: Option<String>,
    pub qty: i32,
}

/// Товар из поиска «Уже есть в базе?» с остатками по размерам (ТЗ 9.4).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StockProduct {
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub category: String,
    pub product_type: String,
    pub material: Option<String>,
    pub brand: Option<String>,
    #[ts(type = "number")]
    pub sale_price: i64,
    pub unit_code: String,
    pub location_code: Option<String>,
    pub skus: Vec<StockSku>,
}

/// Строка «Истории» документа (журнал аудита без автосохранений).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HistoryEntry {
    pub at: String,
    /// `create` / `post` / `unpost` / `delete` / `print`.
    pub action: String,
    pub author: String,
    /// `pin` / `badge` / `none`.
    pub confirmed_by: String,
    pub comment: Option<String>,
}

/// Этикетка варианта (ТЗ 10.4). `old_price` — у переоценки («Было»).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LabelItem {
    pub sku_id: Uuid,
    pub name: String,
    pub article: String,
    pub size_label: Option<String>,
    pub barcode: Option<String>,
    pub location_code: Option<String>,
    pub material: Option<String>,
    pub brand: Option<String>,
    #[ts(type = "number")]
    pub price: i64,
    #[ts(type = "number | null")]
    pub old_price: Option<i64>,
    pub qty: i32,
}

/// Отметка «этикетки напечатаны» и сколько напечатано.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LabelsPrinted {
    pub count: i32,
}
