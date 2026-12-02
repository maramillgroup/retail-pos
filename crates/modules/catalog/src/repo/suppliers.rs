use contracts::catalog::{SupplierInput, SupplierView};
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

pub async fn list(conn: &mut PgConnection) -> AppResult<Vec<SupplierView>> {
    Ok(sqlx::query_as!(
        SupplierView,
        r#"SELECT id, name, tax_id, contact_name, phone, whatsapp, city, address, payment_delay_days, delivery_terms
           FROM suppliers WHERE archived_at IS NULL ORDER BY name"#
    )
    .fetch_all(conn)
    .await?)
}

pub async fn insert(conn: &mut PgConnection, id: Uuid, tenant_id: Uuid, s: &SupplierInput, by: Uuid) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO suppliers (id, tenant_id, name, tax_id, contact_name, phone, whatsapp, city, address,
                                  payment_delay_days, delivery_terms, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)"#,
        id,
        tenant_id,
        s.name,
        s.tax_id,
        s.contact_name,
        s.phone,
        s.whatsapp,
        s.city,
        s.address,
        s.payment_delay_days,
        s.delivery_terms,
        by
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn update(conn: &mut PgConnection, id: Uuid, s: &SupplierInput, by: Uuid) -> AppResult<bool> {
    let r = sqlx::query!(
        r#"UPDATE suppliers SET name = $2, tax_id = $3, contact_name = $4, phone = $5, whatsapp = $6, city = $7,
                  address = $8, payment_delay_days = $9, delivery_terms = $10,
                  updated_at = now(), updated_by = $11, version = version + 1
           WHERE id = $1 AND archived_at IS NULL"#,
        id,
        s.name,
        s.tax_id,
        s.contact_name,
        s.phone,
        s.whatsapp,
        s.city,
        s.address,
        s.payment_delay_days,
        s.delivery_terms,
        by
    )
    .execute(conn)
    .await?;
    Ok(r.rows_affected() == 1)
}

pub async fn get(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<SupplierView>> {
    Ok(sqlx::query_as!(
        SupplierView,
        r#"SELECT id, name, tax_id, contact_name, phone, whatsapp, city, address, payment_delay_days, delivery_terms
           FROM suppliers WHERE id = $1"#,
        id
    )
    .fetch_optional(conn)
    .await?)
}
