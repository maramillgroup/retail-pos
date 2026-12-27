//! Запросы к таблицам `promotions` и `promotion_items`.

use chrono::{DateTime, NaiveDate, Utc};
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

/// Проверенные поля акции — для записи.
#[derive(Clone, PartialEq, Eq)]
pub struct PromoData {
    pub name: String,
    pub kind: String,
    pub percent_bp: Option<i32>,
    pub money: Option<i64>,
    pub check_from: Option<i64>,
    pub window_days: Option<i16>,
    pub signup_days: Option<i16>,
    pub scope: String,
    pub starts_on: NaiveDate,
    pub ends_on: Option<NaiveDate>,
}

#[derive(sqlx::FromRow)]
pub struct PromoDb {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub percent_bp: Option<i32>,
    pub money: Option<i64>,
    pub check_from: Option<i64>,
    pub window_days: Option<i16>,
    pub signup_days: Option<i16>,
    pub scope: String,
    pub starts_on: NaiveDate,
    pub ends_on: Option<NaiveDate>,
    pub archived_at: Option<DateTime<Utc>>,
    pub version: i32,
    pub products: i64,
    pub author_first: String,
    pub author_last: Option<String>,
}

impl PromoDb {
    pub fn data(&self) -> PromoData {
        PromoData {
            name: self.name.clone(),
            kind: self.kind.clone(),
            percent_bp: self.percent_bp,
            money: self.money,
            check_from: self.check_from,
            window_days: self.window_days,
            signup_days: self.signup_days,
            scope: self.scope.clone(),
            starts_on: self.starts_on,
            ends_on: self.ends_on,
        }
    }
}

/// Акции магазина, новые сверху; `id` — одна.
pub async fn promos(conn: &mut PgConnection, id: Option<Uuid>) -> AppResult<Vec<PromoDb>> {
    Ok(sqlx::query_as(
        "SELECT p.id, p.name, p.kind, p.percent_bp, p.money, p.check_from, p.window_days, p.signup_days, p.scope,
                p.starts_on, p.ends_on, p.archived_at, p.version,
                (SELECT count(*) FROM promotion_items i WHERE i.promotion_id = p.id) AS products,
                u.first_name AS author_first, u.last_name AS author_last
         FROM promotions p JOIN users u ON u.id = p.created_by
         WHERE $1::uuid IS NULL OR p.id = $1
         ORDER BY p.starts_on DESC, p.id DESC",
    )
    .bind(id)
    .fetch_all(conn)
    .await?)
}

pub async fn items(conn: &mut PgConnection, id: Uuid) -> AppResult<Vec<Uuid>> {
    Ok(
        sqlx::query_scalar("SELECT product_id FROM promotion_items WHERE promotion_id = $1 ORDER BY product_id")
            .bind(id)
            .fetch_all(conn)
            .await?,
    )
}

/// Акции, которые действуют в этот день, старшие — первыми.
pub async fn active(conn: &mut PgConnection, today: NaiveDate) -> AppResult<Vec<PromoDb>> {
    Ok(promos(conn, None)
        .await?
        .into_iter()
        .rev()
        .filter(|p| p.archived_at.is_none() && p.starts_on <= today && p.ends_on.is_none_or(|e| e >= today))
        .collect())
}

/// Какие из товаров входят в эти акции: `(акция, товар)`.
pub async fn items_of(conn: &mut PgConnection, promos: &[Uuid], products: &[Uuid]) -> AppResult<Vec<(Uuid, Uuid)>> {
    Ok(sqlx::query_as(
        "SELECT promotion_id, product_id FROM promotion_items WHERE promotion_id = ANY($1) AND product_id = ANY($2)",
    )
    .bind(promos)
    .bind(products)
    .fetch_all(conn)
    .await?)
}

pub async fn insert(conn: &mut PgConnection, tenant: Uuid, id: Uuid, d: &PromoData, by: Uuid) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO promotions (id, tenant_id, name, kind, percent_bp, money, check_from, window_days, signup_days,
                                 scope, starts_on, ends_on, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)",
    )
    .bind(id)
    .bind(tenant)
    .bind(&d.name)
    .bind(&d.kind)
    .bind(d.percent_bp)
    .bind(d.money)
    .bind(d.check_from)
    .bind(d.window_days)
    .bind(d.signup_days)
    .bind(&d.scope)
    .bind(d.starts_on)
    .bind(d.ends_on)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(())
}

/// Правка: вид не меняется; 0 строк — акцию уже изменили или завершили.
pub async fn update(conn: &mut PgConnection, id: Uuid, version: i32, d: &PromoData, by: Uuid) -> AppResult<u64> {
    Ok(sqlx::query(
        "UPDATE promotions SET name = $3, percent_bp = $4, money = $5, check_from = $6, window_days = $7,
                signup_days = $8, scope = $9, starts_on = $10, ends_on = $11, updated_at = now(), updated_by = $12,
                version = version + 1
         WHERE id = $1 AND version = $2 AND archived_at IS NULL",
    )
    .bind(id)
    .bind(version)
    .bind(&d.name)
    .bind(d.percent_bp)
    .bind(d.money)
    .bind(d.check_from)
    .bind(d.window_days)
    .bind(d.signup_days)
    .bind(&d.scope)
    .bind(d.starts_on)
    .bind(d.ends_on)
    .bind(by)
    .execute(conn)
    .await?
    .rows_affected())
}

/// Состав акции: лишние товары убираются, новые добавляются; прежние строки не трогаются. Сколько строк изменилось.
pub async fn set_items(conn: &mut PgConnection, tenant: Uuid, id: Uuid, products: &[Uuid]) -> AppResult<u64> {
    let gone = sqlx::query("DELETE FROM promotion_items WHERE promotion_id = $1 AND product_id <> ALL($2)")
        .bind(id)
        .bind(products)
        .execute(&mut *conn)
        .await?
        .rows_affected();
    let added = sqlx::query(
        "INSERT INTO promotion_items (promotion_id, product_id, tenant_id) SELECT $1, x, $3 FROM unnest($2::uuid[]) x
         ON CONFLICT DO NOTHING",
    )
    .bind(id)
    .bind(products)
    .bind(tenant)
    .execute(conn)
    .await?
    .rows_affected();
    Ok(gone + added)
}

pub async fn finish(conn: &mut PgConnection, id: Uuid, by: Uuid) -> AppResult<u64> {
    Ok(sqlx::query(
        "UPDATE promotions SET archived_at = now(), updated_at = now(), updated_by = $2, version = version + 1
         WHERE id = $1 AND archived_at IS NULL",
    )
    .bind(id)
    .bind(by)
    .execute(conn)
    .await?
    .rows_affected())
}

#[derive(sqlx::FromRow)]
pub struct EventDb {
    pub at: DateTime<Utc>,
    pub event: String,
    pub confirmed_by: String,
    pub fields: Option<serde_json::Value>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
}

pub async fn history(conn: &mut PgConnection, id: Uuid) -> AppResult<Vec<EventDb>> {
    Ok(sqlx::query_as(
        "SELECT a.at, coalesce(a.diff->>'event', a.action) AS event,
                CASE WHEN a.diff->>'face' = 'true' THEN 'face' ELSE a.confirmed_by END AS confirmed_by, a.diff->'fields' AS fields,
                u.first_name, u.last_name
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.entity = 'promotions' AND a.entity_id = $1 ORDER BY a.at DESC",
    )
    .bind(id)
    .fetch_all(conn)
    .await?)
}
