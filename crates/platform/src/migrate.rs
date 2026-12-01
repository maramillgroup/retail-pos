//! Миграции модулей. У каждого модуля свой каталог `migrations/` (ТЗ 3.8);
//! номера версий не пересекаются: `<номер модуля><4 цифры>` (ADR-0009).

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
