//! Модуль `search` (ТЗ §3.7, §9.10; ADR-0056): общий поиск в верхней полосе по всем данным программы с учётом прав роли.
//! Своих таблиц нет — модуль только читает.

mod module;
mod query;
mod repo;
mod routes;
mod services;

use platform::Routes;

pub use module::MANIFEST;

pub fn routes() -> Routes {
    routes::routes()
}
