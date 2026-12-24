//! Акции: таблицы `promotions` и `promotion_items`, список, карточка, создание, правка, досрочное завершение, скидки чека.

mod discounts;
mod repo;
pub(crate) mod routes;
mod services;

pub use discounts::PromoDiscounts;
pub(crate) use discounts::for_goods;
