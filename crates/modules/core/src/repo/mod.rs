//! Запросы к таблицам модуля core. Другие модули сюда не обращаются.

use chrono::{DateTime, Utc};
use sqlx::PgConnection;
use uuid::Uuid;

use platform::AppResult;

pub struct DeviceRow {
    pub tenant_id: Uuid,
    pub store_id: Uuid,
    pub token_hash: String,
    pub revoked_at: Option<DateTime<Utc>>,
}

pub async fn device_lookup(conn: &mut PgConnection, device_id: Uuid) -> AppResult<Option<DeviceRow>> {
    let row = sqlx::query!(
        r#"SELECT tenant_id AS "tenant_id!", store_id AS "store_id!", token_hash AS "token_hash!", revoked_at
           FROM core_device_lookup($1)"#,
        device_id
    )
    .fetch_optional(conn)
    .await?;
    Ok(row.map(|r| DeviceRow {
        tenant_id: r.tenant_id,
        store_id: r.store_id,
        token_hash: r.token_hash,
        revoked_at: r.revoked_at,
    }))
}

pub async fn touch_device(conn: &mut PgConnection, device_id: Uuid) -> AppResult<()> {
    sqlx::query!("UPDATE devices SET last_seen_at = now() WHERE id = $1", device_id)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn revoke_device(conn: &mut PgConnection, device_id: Uuid) -> AppResult<()> {
    sqlx::query!(
        "UPDATE devices SET revoked_at = now(), updated_at = now() WHERE id = $1 AND revoked_at IS NULL",
        device_id
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn active_device_store(conn: &mut PgConnection, device_id: Uuid) -> AppResult<Option<Uuid>> {
    let row = sqlx::query!(
        "SELECT store_id FROM devices WHERE id = $1 AND revoked_at IS NULL",
        device_id
    )
    .fetch_optional(conn)
    .await?;
    Ok(row.map(|r| r.store_id))
}

pub async fn used_series(conn: &mut PgConnection, store_id: Uuid) -> AppResult<Vec<String>> {
    let rows = sqlx::query!("SELECT receipt_series FROM devices WHERE store_id = $1", store_id)
        .fetch_all(conn)
        .await?;
    Ok(rows.into_iter().map(|r| r.receipt_series).collect())
}

#[allow(clippy::too_many_arguments)]
pub async fn insert_device(
    conn: &mut PgConnection,
    id: Uuid,
    tenant_id: Uuid,
    store_id: Uuid,
    name: &str,
    platform: &str,
    app_version: &str,
    token_hash: &str,
    series: &str,
    by: Uuid,
) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO devices (id, tenant_id, store_id, name, platform, app_version, token_hash, receipt_series, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)"#,
        id, tenant_id, store_id, name, platform, app_version, token_hash, series, by
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn store_name(conn: &mut PgConnection, store_id: Uuid) -> AppResult<Option<String>> {
    let row = sqlx::query!("SELECT name FROM stores WHERE id = $1", store_id)
        .fetch_optional(conn)
        .await?;
    Ok(row.map(|r| r.name))
}

pub async fn first_store(conn: &mut PgConnection) -> AppResult<Option<Uuid>> {
    let row = sqlx::query!("SELECT id FROM stores ORDER BY created_at, id LIMIT 1")
        .fetch_optional(conn)
        .await?;
    Ok(row.map(|r| r.id))
}

pub async fn tenant_currency(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<Option<String>> {
    let row = sqlx::query!("SELECT currency FROM tenants WHERE id = $1", tenant_id)
        .fetch_optional(conn)
        .await?;
    Ok(row.map(|r| r.currency))
}
