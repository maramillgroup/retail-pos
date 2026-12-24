//! Модуль `staff` (ТЗ §6.8, §9.7; ADR-0050): карточки сотрудников, выпуск бейджей и временных PIN-кодов, закрытие
//! доступа. Учётная запись, PIN-код и бейдж — таблицы `auth`; здесь — кадровые данные и правила, кто что меняет.
//! Табель, схемы оплаты, начисления и выплаты — [`payroll`] (ADR-0070).

mod module;
mod payroll;
mod repo;
mod routes;
mod services;

use platform::Routes;
use platform::migrate::ModuleMigrations;

pub use module::MANIFEST;

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}
