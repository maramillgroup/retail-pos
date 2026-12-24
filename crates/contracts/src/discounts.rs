//! Интерфейс скидок чека (ТЗ §3.7, ADR-0007 п. 2): касса отдаёт строки, модуль `sales` решает, какая скидка на каждой.
//! `C` — соединение с базой в транзакции чека, `E` — ошибка: их подставляет `platform`, контракты от базы не зависят.

use std::future::Future;
use std::pin::Pin;

use uuid::Uuid;

use crate::orders::OrderTerms;
use crate::pos::BirthdayOffer;

pub struct DiscountLine {
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub qty: i64,
    pub price: i64,
    /// Ручная скидка на строку, 0 — нет.
    pub manual: i64,
}

pub struct DiscountCart {
    pub currency: String,
    /// Шаг округления цены магазина.
    pub step: i64,
    pub lines: Vec<DiscountLine>,
    pub customer_id: Option<Uuid>,
    /// Сотрудник нажал «Применить» у акции «День рождения».
    pub birthday: bool,
    pub store_id: Uuid,
    /// Заказ онлайн, который выдают этим чеком (ADR-0072).
    pub order_id: Option<Uuid>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DiscountKind {
    Promo,
    Birthday,
    Manual,
}

impl DiscountKind {
    /// Код в `pos_check_lines.discount_kind`.
    pub fn code(self) -> &'static str {
        match self {
            DiscountKind::Promo => "promo",
            DiscountKind::Birthday => "birthday",
            DiscountKind::Manual => "manual",
        }
    }
}

/// Скидка строки: одна, наибольшая (ТЗ §7.5); 0 — без скидки, тогда и вида нет.
#[derive(Debug, Clone, Default)]
pub struct AppliedDiscount {
    pub discount: i64,
    pub kind: Option<DiscountKind>,
    pub promo_id: Option<Uuid>,
    pub promo_name: Option<String>,
    /// Товар заказа продаётся по цене дня заказа; пусто — по цене каталога.
    pub price: Option<i64>,
}

#[derive(Debug, Clone, Default)]
pub struct CartDiscount {
    /// Скидка каждой строки в том же порядке.
    pub lines: Vec<AppliedDiscount>,
    /// Действующая акция «День рождения» и её проверки; нет такой акции — пусто.
    pub birthday: Option<BirthdayOffer>,
    pub order: Option<OrderTerms>,
}

pub type DiscountFuture<'a, T, E> = Pin<Box<dyn Future<Output = Result<T, E>> + Send + 'a>>;

pub trait CartDiscounts<C, E>: Send + Sync {
    fn apply<'a>(&'a self, conn: &'a mut C, cart: &'a DiscountCart) -> DiscountFuture<'a, CartDiscount, E>;

    /// Чек со скидкой ко дню рождения проведён: до следующего дня рождения её больше нет.
    fn birthday_used<'a>(&'a self, conn: &'a mut C, customer_id: Uuid) -> DiscountFuture<'a, (), E>;
}
