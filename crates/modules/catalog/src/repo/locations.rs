use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

pub struct ZoneRow {
    pub id: Uuid,
    pub letter: String,
    pub name: String,
}

pub async fn zones(conn: &mut PgConnection, store_id: Uuid) -> AppResult<Vec<ZoneRow>> {
    Ok(sqlx::query_as!(
        ZoneRow,
        r#"SELECT id, letter AS "letter!", name FROM location_zones WHERE store_id = $1 ORDER BY letter"#,
        store_id
    )
    .fetch_all(conn)
    .await?)
}

pub async fn zone(conn: &mut PgConnection, store_id: Uuid, id: Uuid) -> AppResult<Option<ZoneRow>> {
    Ok(sqlx::query_as!(
        ZoneRow,
        r#"SELECT id, letter AS "letter!", name FROM location_zones WHERE store_id = $1 AND id = $2"#,
        store_id,
        id
    )
    .fetch_optional(conn)
    .await?)
}

pub async fn insert_zone(
    conn: &mut PgConnection,
    id: Uuid,
    tenant_id: Uuid,
    store_id: Uuid,
    letter: &str,
    name: &str,
    by: Uuid,
) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO location_zones (id, tenant_id, store_id, letter, name, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $6)"#,
        id,
        tenant_id,
        store_id,
        letter,
        name,
        by
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub struct LocationRow {
    pub id: Uuid,
    pub zone_id: Uuid,
    pub code: String,
    pub label_code: String,
    pub rack: i16,
    pub shelf: Option<i16>,
    pub disabled: bool,
    pub description: Option<String>,
    pub last_counted_at: Option<chrono::DateTime<chrono::Utc>>,
    pub label_printed: bool,
}

pub async fn locations(conn: &mut PgConnection, store_id: Uuid) -> AppResult<Vec<LocationRow>> {
    Ok(sqlx::query_as!(
        LocationRow,
        r#"SELECT id, zone_id, code, label_code, rack, shelf, disabled_at IS NOT NULL AS "disabled!", description,
                  last_counted_at, label_printed_at IS NOT NULL AS "label_printed!"
           FROM locations WHERE store_id = $1 ORDER BY rack, shelf NULLS FIRST"#,
        store_id
    )
    .fetch_all(conn)
    .await?)
}

#[allow(clippy::too_many_arguments)]
pub async fn insert_location(
    conn: &mut PgConnection,
    id: Uuid,
    tenant_id: Uuid,
    store_id: Uuid,
    zone_id: Uuid,
    rack: i16,
    shelf: Option<i16>,
    code: &str,
    description: Option<&str>,
    by: Uuid,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"INSERT INTO locations (id, tenant_id, store_id, zone_id, rack, shelf, code, label_code, description,
                                  created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'L' || $7, $8, $9, $9)"#,
        id,
        tenant_id,
        store_id,
        zone_id,
        rack,
        shelf,
        code,
        description,
        by
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn location_store(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar!("SELECT store_id FROM locations WHERE id = $1", id)
        .fetch_optional(conn)
        .await?)
}

pub async fn products_on(conn: &mut PgConnection, id: Uuid) -> AppResult<i64> {
    Ok(sqlx::query_scalar!(
        r#"SELECT count(DISTINCT p.id) AS "n!" FROM products p LEFT JOIN skus s ON s.product_id = p.id
           WHERE (p.location_id = $1 OR s.location_id = $1) AND p.archived_at IS NULL"#,
        id
    )
    .fetch_one(conn)
    .await?)
}

pub async fn disable(conn: &mut PgConnection, id: Uuid, by: Uuid) -> AppResult<bool> {
    let r = sqlx::query!(
        r#"UPDATE locations SET disabled_at = now(), updated_at = now(), updated_by = $2, version = version + 1
           WHERE id = $1 AND disabled_at IS NULL"#,
        id,
        by
    )
    .execute(conn)
    .await?;
    Ok(r.rows_affected() == 1)
}

/// Убранное место с тем же кодом возвращается в работу вместо ошибки «уже есть» (замечание 293).
pub async fn restore_disabled(
    conn: &mut PgConnection,
    store_id: Uuid,
    code: &str,
    description: Option<&str>,
    by: Uuid,
) -> AppResult<Option<(Uuid, Option<chrono::DateTime<chrono::Utc>>, bool)>> {
    Ok(
        sqlx::query_as::<_, (Uuid, Option<chrono::DateTime<chrono::Utc>>, bool)>(
            r#"UPDATE locations SET disabled_at = NULL, description = COALESCE($3, description),
                  updated_at = now(), updated_by = $4, version = version + 1
           WHERE store_id = $1 AND code = $2 AND disabled_at IS NOT NULL
           RETURNING id, last_counted_at, label_printed_at IS NOT NULL"#,
        )
        .bind(store_id)
        .bind(code)
        .bind(description)
        .bind(by)
        .fetch_optional(conn)
        .await?,
    )
}

/// Правка места: код и метка собираются заново; метку нужно напечатать снова.
#[allow(clippy::too_many_arguments)]
pub async fn update_location(
    conn: &mut PgConnection,
    id: Uuid,
    zone_id: Uuid,
    rack: i16,
    shelf: Option<i16>,
    code: &str,
    description: Option<&str>,
    by: Uuid,
) -> Result<bool, sqlx::Error> {
    let r = sqlx::query!(
        r#"UPDATE locations SET zone_id = $2, rack = $3, shelf = $4, code = $5, description = $6,
                  label_printed_at = CASE WHEN label_code = 'L' || $5 THEN label_printed_at END, label_code = 'L' || $5,
                  updated_at = now(), updated_by = $7, version = version + 1
           WHERE id = $1 AND disabled_at IS NULL"#,
        id,
        zone_id,
        rack,
        shelf,
        code,
        description,
        by
    )
    .execute(conn)
    .await?;
    Ok(r.rows_affected() == 1)
}

pub async fn mark_labels_printed(conn: &mut PgConnection, store_id: Uuid, ids: &[Uuid]) -> AppResult<u64> {
    Ok(sqlx::query!(
        "UPDATE locations SET label_printed_at = now() WHERE store_id = $1 AND id = ANY($2)",
        store_id,
        ids
    )
    .execute(conn)
    .await?
    .rows_affected())
}
