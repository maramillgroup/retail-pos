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
        r#"INSERT INTO devices (id, tenant_id, store_id, name, platform, app_version, token_hash, receipt_series, number, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                   (SELECT COALESCE(max(number), 0) + 1 FROM devices WHERE store_id = $3), $9, $9)"#,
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

pub struct CompanyRow {
    pub name: String,
    pub tax_id: String,
    pub address: Option<String>,
    pub timezone: String,
    pub ui_lang: String,
    pub new_product_gender: Option<String>,
    pub city: String,
    pub legal_name: String,
}

pub async fn company(conn: &mut PgConnection, tenant_id: Uuid, store_id: Uuid) -> AppResult<Option<CompanyRow>> {
    Ok(sqlx::query_as!(
        CompanyRow,
        r#"SELECT s.name, t.tax_id, s.address, t.timezone, t.ui_lang, s.new_product_gender, s.city, t.legal_name
           FROM tenants t JOIN stores s ON s.tenant_id = t.id
           WHERE t.id = $1 AND s.id = $2"#,
        tenant_id,
        store_id
    )
    .fetch_optional(conn)
    .await?)
}

pub async fn save_company(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    store_id: Uuid,
    c: &contracts::api::CompanyInput,
    by: Uuid,
) -> AppResult<()> {
    sqlx::query!(
        "UPDATE stores SET name = $2, address = $3, new_product_gender = $5, updated_at = now(), updated_by = $4 WHERE id = $1",
        store_id,
        c.name,
        c.address,
        by,
        c.new_product_gender
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query!(
        "UPDATE tenants SET tax_id = $2, timezone = $3, updated_at = now(), updated_by = $4 WHERE id = $1",
        tenant_id,
        c.tax_id,
        c.timezone,
        by
    )
    .execute(&mut *conn)
    .await?;
    Ok(())
}
