//! Модуль `sales` (ТЗ §3.7, §6.6, §9.3): покупатели и согласия (`customers`, ADR-0066), акции, заказы онлайн.
//! Чеки — таблицы `pos`: здесь они только читаются, `sales` от `pos` не зависит.

pub mod customers;
mod module;

use platform::Routes;
use platform::migrate::ModuleMigrations;

pub use module::MANIFEST;

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

/// Маршруты `/api/v1/sales`.
pub fn routes() -> Routes {
    customers::routes(Routes::new())
}

/// Маршруты `/api/v1/public` — без входа, только на сервере учёта.
pub fn public_routes() -> Routes {
    customers::public_routes()
}
