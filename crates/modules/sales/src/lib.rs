//! Модуль `sales` (ТЗ §3.7, §6.6, §9.3): покупатели и согласия (`customers`, ADR-0066), акции
//! (`promos`, ADR-0065), заказы онлайн (`orders`, ADR-0072).
//! Чеки — таблицы `pos`: здесь они только читаются, `sales` от `pos` не зависит, а скидки чека
//! отдаёт ей через `contracts::discounts` (ADR-0007 п. 2).

pub mod customers;
mod module;
pub mod orders;
mod promos;

use platform::Routes;
use platform::migrate::ModuleMigrations;

pub use module::MANIFEST;
pub use promos::PromoDiscounts;

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

/// Маршруты `/api/v1/sales`.
pub fn routes() -> Routes {
    orders::routes(promos::routes::add(customers::routes(Routes::new())))
}

/// Маршруты `/api/v1/public` — без входа, только на сервере учёта.
pub fn public_routes() -> Routes {
    customers::public_routes()
}
