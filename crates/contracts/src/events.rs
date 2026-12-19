//! Имена событий шины (ТЗ §3.6: `модуль.сущность.событие`) — общие для отправителя и подписчиков.

/// Документ склада проведён: `{ doc_id, doc_type, number, store_id, lines: [{ sku_id, qty }] }`.
pub const STOCK_DOCUMENT_POSTED: &str = "stock.document.posted";
/// Проведение документа склада отменено — те же поля.
pub const STOCK_DOCUMENT_UNPOSTED: &str = "stock.document.unposted";
