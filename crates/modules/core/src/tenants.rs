//! Тенанты и магазины. В этапе 1 магазин создаёт исполнитель командой сервера;
//! самостоятельная регистрация — модуль billing, этап 2 (ТЗ 2.2 п. 2.14).

use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repo;

pub struct NewTenant<'a> {
    pub name: &'a str,
    pub legal_form: &'a str,
    pub legal_name: &'a str,
    pub tax_id: &'a str,
    pub tax_id_type: &'a str,
    pub timezone: &'a str,
    pub currency: &'a str,
    pub country_code: &'a str,
    pub store_name: &'a str,
    pub city: &'a str,
}

pub struct CreatedTenant {
    pub tenant_id: Uuid,
    pub store_id: Uuid,
}

/// Создаёт тенанта и его магазин. Транзакция должна быть открыта для `tenant_id`
/// (`Db::tenant_tx(tenant_id)`), иначе политика RLS не пропустит вставку.
pub async fn create(conn: &mut PgConnection, tenant_id: Uuid, t: NewTenant<'_>) -> AppResult<CreatedTenant> {
    let store_id = Uuid::now_v7();
    sqlx::query!(
        r#"INSERT INTO tenants (id, name, legal_form, legal_name, tax_id, tax_id_type, timezone, currency, country_code)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)"#,
        tenant_id,
        t.name,
        t.legal_form,
        t.legal_name,
        t.tax_id,
        t.tax_id_type,
        t.timezone,
        t.currency,
        t.country_code
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query!(
        "INSERT INTO stores (id, tenant_id, name, city) VALUES ($1, $2, $3, $4)",
        store_id,
        tenant_id,
        t.store_name,
        t.city
    )
    .execute(&mut *conn)
    .await?;
    Ok(CreatedTenant { tenant_id, store_id })
}

pub async fn store_name(conn: &mut PgConnection, store_id: Uuid) -> AppResult<String> {
    Ok(repo::store_name(conn, store_id).await?.unwrap_or_default())
}

/// Единственный магазин тенанта в этапе 1 (ТЗ 6.1 «Магазин»).
pub async fn main_store(conn: &mut PgConnection) -> AppResult<Option<Uuid>> {
    repo::first_store(conn).await
}

/// Магазины тенанта: код, название, город. В этапе 1 он один.
pub async fn stores(conn: &mut PgConnection) -> AppResult<Vec<(Uuid, String, String)>> {
    Ok(
        sqlx::query_as("SELECT id, name, city FROM stores ORDER BY created_at, id")
            .fetch_all(conn)
            .await?,
    )
}

/// Базовая валюта учёта тенанта (ISO 4217, ТЗ 6.1).
pub async fn currency(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<String> {
    repo::tenant_currency(conn, tenant_id)
        .await?
        .ok_or(platform::AppError::NotFound)
}
