//! Модуль `auth` (ТЗ 3.7, 4.3, 5.1). Публичный интерфейс: права сотрудника для проверки доступа,
//! создание встроенных ролей и сотрудников, выпуск бейджа.

mod module;
pub mod pin;
mod repo;
mod routes;
pub mod services;

use platform::Routes;
use platform::migrate::ModuleMigrations;

pub use module::MANIFEST;
pub use services::authz::{granted, is_owner};
pub use services::confirm::{Confirmer, confirm, confirm_by_any};
pub use services::roles::{create_builtin_roles, set_initial_name as set_initial_role_name};
pub use services::staff::{NewUser, create_user, issue_badge};

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}
