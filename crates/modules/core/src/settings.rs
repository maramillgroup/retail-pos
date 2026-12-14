//! Настройки магазина (ТЗ 6.2 `settings`): ключ → JSON. Другие модули читают и пишут свои ключи только через
//! эти функции; таблица принадлежит `core` (ТЗ 3.7).

use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

/// Значение ключа или `None`.
pub async fn get(conn: &mut PgConnection, key: &str) -> AppResult<Option<serde_json::Value>> {
    Ok(sqlx::query_scalar!("SELECT value FROM settings WHERE key = $1", key)
        .fetch_optional(conn)
        .await?)
}

/// Записывает значение ключа (создаёт или заменяет) в магазине `tenant_id`.
pub async fn put(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    key: &str,
    value: &serde_json::Value,
    by: Uuid,
) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO settings (tenant_id, key, value, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $4)
           ON CONFLICT (tenant_id, key) DO UPDATE
           SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by, version = settings.version + 1"#,
        tenant_id,
        key,
        value,
        by
    )
    .execute(conn)
    .await?;
    Ok(())
}
