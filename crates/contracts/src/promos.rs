//! API акций (ТЗ §6.6 `promotions`, §7.5, §9.3; ADR-0065). Проценты — в сотых долях, суммы — в сотых долях валюты
//! магазина, даты — `ГГГГ-ММ-ДД` по часовому поясу магазина.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::api::Confirmation;

/// Вид акции.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
pub enum PromoKind {
    /// Скидка в %.
    Percent,
    /// Скидка суммой с каждой единицы товара.
    Amount,
    /// Новая цена.
    FixedPrice,
    /// Второй товар со скидкой.
    SecondItem,
    /// Скидка от суммы чека.
    CheckSum,
    /// День рождения.
    Birthday,
}

/// Акция магазина. Какие поля заполнены, зависит от вида: `percent_bp` — у скидок в процентах, `money` — скидка суммой
/// или новая цена, `check_from` — от какой суммы чека, `window_days` и `signup_days` — у дня рождения.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoInput {
    pub name: String,
    pub kind: PromoKind,
    #[ts(type = "number | null")]
    pub percent_bp: Option<i64>,
    #[ts(type = "number | null")]
    pub money: Option<i64>,
    #[ts(type = "number | null")]
    pub check_from: Option<i64>,
    /// Дней до и после дня рождения.
    pub window_days: Option<i16>,
    /// Через сколько дней после регистрации покупателя.
    pub signup_days: Option<i16>,
    pub starts_on: String,
    /// Пусто — постоянная.
    pub ends_on: Option<String>,
    /// На все товары; у скидки от суммы чека и ко дню рождения — всегда.
    pub all_products: bool,
    pub products: Vec<Uuid>,
    /// Правка: версия, которую открыли.
    pub version: Option<i32>,
}

/// Строка списка «Акции». Продажи по акции отдаёт касса (`PromoSales`).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoRow {
    pub id: Uuid,
    pub name: String,
    pub kind: PromoKind,
    #[ts(type = "number | null")]
    pub percent_bp: Option<i64>,
    #[ts(type = "number | null")]
    pub money: Option<i64>,
    #[ts(type = "number | null")]
    pub check_from: Option<i64>,
    pub window_days: Option<i16>,
    pub signup_days: Option<i16>,
    pub starts_on: String,
    pub ends_on: Option<String>,
    pub all_products: bool,
    /// Товаров в списке акции; на все товары — 0.
    pub products: i32,
    /// `active`, `permanent` (без срока), `planned`, `finished`.
    pub status: String,
    pub author: String,
    pub version: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoSize {
    pub sku_id: Uuid,
    pub label: Option<String>,
    pub qty: i32,
}

/// Товар акции: остаток и цена сейчас, цена по акции — если у вида акции есть цена за единицу.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoGoods {
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub unit_code: String,
    pub sizes: Vec<PromoSize>,
    pub qty: i32,
    #[ts(type = "number")]
    pub price: i64,
    #[ts(type = "number | null")]
    pub promo_price: Option<i64>,
}

/// Событие истории: `create`, `update`, `finish`; `fields` — что изменили.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoEvent {
    pub at: String,
    pub action: String,
    pub employee: String,
    pub confirmed_by: String,
    pub fields: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoView {
    pub promo: PromoRow,
    /// Дней до конца, считая сегодняшний; без срока и у завершённой — пусто.
    pub days_left: Option<i32>,
    /// Товары акции; на все товары — те, что есть в наличии.
    pub goods: Vec<PromoGoods>,
    /// Выбранные товары — для окна «Изменить акцию».
    pub products: Vec<Uuid>,
    pub history: Vec<PromoEvent>,
}

/// Что даст акция, пока её не запустили: маржа по остатку и сколько товаров станет дешевле закупочной.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoPreview {
    /// В сотых долях процента; без права видеть закупочные цены и у видов без цены за единицу — пусто.
    #[ts(type = "number | null")]
    pub margin_bp: Option<i64>,
    pub below_cost: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoFinish {
    pub confirmation: Option<Confirmation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoPricesInput {
    pub products: Vec<Uuid>,
}

/// Цена товара по действующей акции — этикетка и карточка товара.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoPrice {
    pub product_id: Uuid,
    pub promo_id: Uuid,
    pub promo_name: String,
    #[ts(type = "number")]
    pub price: i64,
}

/// Продажи по акции за вычетом возвратов. Маржа — с правом видеть прибыль, в сотых долях процента.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoSales {
    pub promo_id: Uuid,
    pub checks: i32,
    pub qty: i32,
    #[ts(type = "number")]
    pub amount: i64,
    #[ts(type = "number")]
    pub discount: i64,
    #[ts(type = "number | null")]
    pub margin_bp: Option<i64>,
    /// Какой была бы маржа по ценам без скидки.
    #[ts(type = "number | null")]
    pub margin_full_bp: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoProductSales {
    pub product_id: Uuid,
    pub qty: i32,
}

/// Карточка акции: итог и продано по товарам.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PromoSalesView {
    pub total: Option<PromoSales>,
    pub products: Vec<PromoProductSales>,
}
