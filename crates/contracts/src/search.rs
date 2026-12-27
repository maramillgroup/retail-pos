//! Общий поиск (ТЗ §9.10; ADR-0056): `/api/v1/search`. В ответе — только то, что можно по правам роли; закупочных цен нет.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SearchResult {
    pub groups: Vec<SearchGroup>,
    /// Отсканирован штрихкод: единственную находку открыть сразу.
    pub open: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SearchGroup {
    /// `products`, `checks`, `orders`, `documents`, `suppliers`, `places`, `customers`, `staff`.
    pub kind: String,
    pub hits: Vec<SearchHit>,
    /// Списки, в которых найдено больше, чем показано.
    pub more: Vec<SearchMore>,
}

/// «Показать все ›»: список и запрос для него.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SearchMore {
    /// `products`, `checks`, `orders`, `receipt`, `writeoff`, `revalue`, `inventory`, `suppliers`, `places`, `customers`, `staff`.
    pub list: String,
    pub q: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SearchHit {
    /// `product`, `sale`, `return`, `order`, `receipt`, `writeoff`, `revalue`, `inventory`, `supplier`, `place`, `customer`, `employee`.
    pub kind: String,
    pub id: Uuid,
    /// Размер, чей штрихкод отсканирован.
    pub sku_id: Option<Uuid>,
    /// Номер чека, заказа или документа.
    pub number: Option<i32>,
    /// Название товара или поставщика, код места, имя покупателя или сотрудника; у чеков и документов пусто.
    pub name: String,
    /// Что под названием: артикул и тип, поставщик документа, контакт, описание места, телефон покупателя, должность.
    pub notes: Vec<String>,
    /// Размеры товара в наличии.
    pub sizes: Vec<String>,
    pub qty: Option<i32>,
    /// Места хранения товара.
    pub places: Vec<String>,
    /// Цена продажи товара, сумма чека или заказа.
    #[ts(type = "number | null")]
    pub amount: Option<i64>,
    /// Чек и заказ — время (RFC 3339), документ — дата `ГГГГ-ММ-ДД`.
    pub at: Option<String>,
    /// Статус документа или заказа; `closed` — сотруднику закрыт доступ.
    pub status: Option<String>,
}
