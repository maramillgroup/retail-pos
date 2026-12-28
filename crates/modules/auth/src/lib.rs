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
pub use repo::discount_max_bp;
pub use services::authz::{granted, home_blocks, is_owner, role_name};
pub use services::confirm::{Confirmer, confirm, confirm_by_any, confirm_by_owner, confirm_by_self_or};
pub use services::roles::{create_builtin_roles, within_own};
pub use services::security::confirm_on;
pub use services::staff::{
    Account, CreatedUser, NewUser, close_access, create_employee, create_user, default_discount, issue_badge,
    open_access, reset_pin, update_employee,
};

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}

pub fn routes() -> Routes {
    routes::routes()
}
