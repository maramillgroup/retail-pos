//! Модуль `analytics` (ТЗ §3.7, §5.3, §7.4, §9.2, §9.6; ADR-0071): «Главная» по ролям и отчёты «Аналитики».
//! Только чтение и без своих таблиц: каждый показатель считается по тем же документам, что и раздел, из которого он
//! взят, поэтому расходиться им нечем. Прибыль — из модуля `money`, список товаров — из `stock`.

mod module;
mod period;
mod repo;
mod routes;
pub mod services;

use platform::Routes;

pub use module::MANIFEST;

pub fn routes() -> Routes {
    routes::routes()
}

pub fn home_routes() -> Routes {
    routes::home_routes()
}
