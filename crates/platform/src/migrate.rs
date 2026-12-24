//! Миграции модулей. У каждого модуля свой каталог `migrations/` (ТЗ 3.8);
//! номера версий не пересекаются: `<номер модуля><4 цифры>` (ADR-0009).

use std::sync::OnceLock;

use sqlx::PgPool;
use sqlx::migrate::Migrator;

use crate::error::AppResult;

pub struct ModuleMigrations {
    pub module: &'static str,
    pub migrator: Migrator,
}

impl ModuleMigrations {
    /// Мигратор модуля видит в общей таблице версии других модулей и пропускает их.
    pub fn new(module: &'static str, mut migrator: Migrator) -> Self {
        migrator.set_ignore_missing(true);
        ModuleMigrations { module, migrator }
    }
}

static KNOWN: OnceLock<u32> = OnceLock::new();

/// Запомнить, сколько миграций в этой сборке: по этому числу компьютер узнаёт, что сервер учёта старше его.
pub fn remember(modules: &[ModuleMigrations]) {
    KNOWN.get_or_init(|| {
        let n = modules
            .iter()
            .flat_map(|m| m.migrator.iter())
            .filter(|m| !m.migration_type.is_down_migration());
        u32::try_from(n.count()).unwrap_or(u32::MAX)
    });
}

/// Сколько миграций в этой сборке.
pub fn known() -> u32 {
    KNOWN.get().copied().unwrap_or_default()
}

/// Применяет миграции модулей по порядку зависимостей.
pub async fn run_all(pool: &PgPool, modules: &[ModuleMigrations]) -> AppResult<()> {
    for m in modules {
        tracing::info!(module = m.module, "applying migrations");
        m.migrator.run(pool).await?;
    }
    Ok(())
}

/// Откатывает все миграции модулей в обратном порядке (проверка обратимости, ТЗ 4.2).
pub async fn undo_all(pool: &PgPool, modules: &[ModuleMigrations]) -> AppResult<()> {
    for m in modules.iter().rev() {
        tracing::info!(module = m.module, "reverting migrations");
        m.migrator.undo(pool, 0).await?;
    }
    Ok(())
}
