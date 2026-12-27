//! Заказы онлайн (ТЗ §6.6, §7.2, §9.3; ADR-0072): заказ по телефону или из соцсетей, резерв, сборка, выдача чеком в
//! кассе, отмена. Суммы — тиын, время — RFC 3339.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Many;

/// Откуда пришёл заказ. `site` заводит только интернет-магазин (этап 2).
pub const CHANNELS: &[&str] = &["phone", "whatsapp", "instagram", "kaspi", "other"];
pub const DELIVERIES: &[&str] = &["pickup", "courier", "post"];

/// Товар заказа в списке.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderGoods {
    pub name: String,
    pub size: Option<String>,
    pub qty: i32,
}

/// Строка списка «Заказы онлайн».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderRow {
    pub id: Uuid,
    pub number: i32,
    pub at: String,
    /// `phone`, `whatsapp`, `instagram`, `kaspi`, `other`, `site`.
    pub channel: String,
    /// Пусто — личные данные удалены.
    pub contact_name: Option<String>,
    pub contact_phone: Option<String>,
    /// `pickup`, `courier`, `post`.
    pub delivery: String,
    pub comment: Option<String>,
    /// `new`, `assembling`, `assembled`, `issued`, `cancelled`.
    pub status: String,
    /// Отметка «Оплачен»: деньги пришли безналично до выдачи.
    pub paid: bool,
    /// `unpaid`, `paid` — отмечен оплаченным или выдан чеком, `part_returned`, `returned` — товар заказа вернули по чеку.
    pub payment: String,
    pub goods: Vec<OrderGoods>,
    pub qty: i32,
    #[ts(type = "number")]
    pub total: i64,
    /// Товара заказа не хватает на складе.
    pub short: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderQuery {
    /// Номер, телефон, имя или товар.
    pub q: Option<String>,
    pub from: Option<String>,
    pub to: Option<String>,
    #[serde(default)]
    #[ts(type = "string | null")]
    pub channel: Many<String>,
    /// Код статуса или `active` — ещё не выданные и не отменённые.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub status: Many<String>,
    /// `yes` / `no` / `returned` — был возврат, полный или частичный.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub paid: Many<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderLineView {
    pub id: Uuid,
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub size: Option<String>,
    /// Место хранения размера — для листа сборки.
    pub place: Option<String>,
    pub photo_file_id: Option<Uuid>,
    pub qty: i32,
    /// Цена и скидка — на день заказа.
    #[ts(type = "number")]
    pub price: i64,
    #[ts(type = "number")]
    pub discount: i64,
    pub promo_name: Option<String>,
    #[ts(type = "number")]
    pub amount: i64,
    /// Сколько собрано.
    pub picked: i32,
    /// Сколько есть для этого заказа, если не хватает.
    pub have: Option<i32>,
}

/// Чек, которым выдан заказ.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderCheck {
    pub id: Uuid,
    pub number: Option<i32>,
    pub at: String,
    #[ts(type = "number")]
    pub total: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderEvent {
    pub at: String,
    /// `create`, `edit`, `assembling`, `assembled`, `paid`, `unpaid`, `cancel`, `issued`, `erased`.
    pub event: String,
    pub author: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderView {
    pub order: OrderRow,
    pub customer_id: Option<Uuid>,
    pub address: Option<String>,
    pub author: Option<String>,
    /// Когда оплачен: по отметке, а без неё — по чеку выдачи.
    pub paid_at: Option<String>,
    pub lines: Vec<OrderLineView>,
    #[ts(type = "number")]
    pub discount: i64,
    pub check: Option<OrderCheck>,
    pub cancel_reason: Option<String>,
    pub history: Vec<OrderEvent>,
    pub version: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderLineInput {
    pub sku_id: Uuid,
    pub qty: i32,
}

/// Новый заказ и «Изменить». `id` нового создаёт программа: повторная отправка второго заказа не заведёт.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderInput {
    pub id: Uuid,
    pub channel: String,
    pub contact_name: String,
    pub contact_phone: String,
    pub delivery: String,
    pub address: Option<String>,
    pub comment: Option<String>,
    pub paid: bool,
    pub lines: Vec<OrderLineInput>,
    /// Версия, которую меняют; у нового — пусто.
    pub version: Option<i32>,
}

/// Расчёт заказа до сохранения; `order_id` — заказ, который меняют: его резерв не мешает.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderQuoteInput {
    pub order_id: Option<Uuid>,
    pub lines: Vec<OrderLineInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderQuoteLine {
    pub sku_id: Uuid,
    pub qty: i32,
    #[ts(type = "number")]
    pub price: i64,
    #[ts(type = "number")]
    pub discount: i64,
    pub promo_name: Option<String>,
    #[ts(type = "number")]
    pub amount: i64,
    /// Свободно: остаток без товара других заказов.
    pub free: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderQuote {
    pub lines: Vec<OrderQuoteLine>,
    #[ts(type = "number")]
    pub discount: i64,
    #[ts(type = "number")]
    pub total: i64,
}

/// Сборка: отсканированный штрихкод или отметка строки вручную (товар без штрихкода).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderPick {
    pub code: Option<String>,
    pub line_id: Option<Uuid>,
    /// Для `line_id`: сколько собрано.
    pub picked: Option<i32>,
}

/// `assembling` — «Начать сборку», `assembled` — «Готов к выдаче».
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderStatusInput {
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderPaidInput {
    pub paid: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderCancelInput {
    pub reason_id: Uuid,
    /// Для причины «Другое».
    pub text: Option<String>,
}

/// Условия заказа для чека выдачи: `sales` отдаёт их кассе вместе со скидками.
#[derive(Debug, Clone)]
pub struct OrderTerms {
    pub id: Uuid,
    pub number: i32,
    pub channel: String,
    /// Деньги уже получены безналично.
    pub paid: bool,
    pub total: i64,
    /// В чеке весь заказ целиком.
    pub complete: bool,
    /// В чеке есть хотя бы один товар заказа.
    pub started: bool,
}
