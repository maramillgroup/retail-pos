//! Модуль `storefront` — этап 2 (ТЗ 3.7, 11). В этапе 1 — заглушка: только миграции своих таблиц (§6.11),
//! без маршрутов, меню и прав (ADR-0007).

use platform::migrate::ModuleMigrations;
use platform::module::Manifest;

pub const MANIFEST: Manifest = Manifest {
    code: "storefront",
    depends_on: &["core"],
    stage: 2,
    permissions: &[],
};

pub fn migrations() -> ModuleMigrations {
    ModuleMigrations::new(MANIFEST.code, sqlx::migrate!("./migrations"))
}
