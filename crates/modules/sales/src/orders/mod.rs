//! Заказы онлайн (ТЗ §6.6, §7.2, §9.3; ADR-0072): заказ заводит сотрудник, товар зарезервирован до выдачи или отмены,
//! выдача — чеком в кассе. Кассу модуль не вызывает: заказ закрывается по событию `pos.check.created`.

mod repo;
mod routes;
mod sale;
mod services;

pub use repo::{erase_again, erased};
pub(crate) use routes::routes;
pub(crate) use sale::for_sale;
pub use services::handlers;
pub(crate) use services::{erase_expired, erase_of_customer, has_active};
