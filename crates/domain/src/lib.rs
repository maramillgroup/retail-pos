//! Чистая логика учёта (ТЗ 3.6, 3.8): без БД, сети и страновой специфики.
//! Один и тот же код работает на сервере и в офлайн-кассе.

pub mod analytics;
pub mod barcode;
pub mod money;
pub mod payroll;
pub mod pnl;
pub mod pos;
pub mod pricing;
pub mod promo;
pub mod sizes;
pub mod stock;

pub use money::{Currency, Money, MoneyError};
