//! Запросы к `customers` и `customer_consents`; чеки покупателя — чтение таблиц `pos`.

use chrono::{DateTime, NaiveDate, Utc};
use platform::AppResult;
use serde_json::Value;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use super::BirthdayInfo;

pub async fn birthday_info(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<BirthdayInfo>> {
    Ok(sqlx::query_as(
        "SELECT c.birth_date, c.registered_at, c.last_birthday_discount_at
         FROM customers c WHERE c.id = $1 AND c.anonymized_at IS NULL",
    )
    .bind(id)
    .fetch_optional(conn)
    .await?)
}

pub async fn set_birthday_discount(conn: &mut PgConnection, id: Uuid, date: NaiveDate) -> AppResult<()> {
    sqlx::query("UPDATE customers SET last_birthday_discount_at = $2, updated_at = now() WHERE id = $1")
        .bind(id)
        .bind(date)
        .execute(conn)
        .await?;
    Ok(())
}

/// Имя и телефон — для общего поиска.
#[derive(Debug, Clone, FromRow)]
pub struct Person {
    pub id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    pub phone: String,
}

pub async fn people(conn: &mut PgConnection) -> AppResult<Vec<Person>> {
    Ok(sqlx::query_as(
        "SELECT id, first_name, last_name, phone FROM customers WHERE anonymized_at IS NULL
         ORDER BY last_name NULLS LAST, first_name, id",
    )
    .fetch_all(conn)
    .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct CustomerRow {
    pub id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    pub phone: String,
    pub birth_date: Option<NaiveDate>,
    pub sizes: Value,
    pub city: Option<String>,
    pub email: Option<String>,
    pub preferences: Option<String>,
    pub registered_at: DateTime<Utc>,
    pub source: String,
    pub last_birthday_discount_at: Option<NaiveDate>,
    pub marketing: bool,
    pub purchases: i64,
    pub total: i64,
    pub returns: i64,
    pub last_purchase_at: Option<DateTime<Utc>>,
}

/// Действующие покупатели, новые сверху; `id` — один. Покупка — чек продажи, в котором возвращено не всё; сумма — за
/// вычетом возвратов.
pub async fn customers(conn: &mut PgConnection, id: Option<Uuid>) -> AppResult<Vec<CustomerRow>> {
    Ok(sqlx::query_as(
        "WITH k AS (
             SELECT c.customer_id, c.kind, c.at, c.total,
                    c.kind = 'sale' AND EXISTS (SELECT 1 FROM pos_check_lines l
                                                WHERE l.check_id = c.id AND l.returned_qty < l.qty) AS bought
             FROM pos_checks c
             WHERE c.customer_id IS NOT NULL AND c.status <> 'held' AND ($1::uuid IS NULL OR c.customer_id = $1)
         ), p AS (
             SELECT customer_id, count(*) FILTER (WHERE bought) AS purchases,
                    sum(CASE WHEN kind = 'sale' THEN total ELSE -total END)::bigint AS total,
                    count(*) FILTER (WHERE kind = 'return') AS returns, max(at) FILTER (WHERE bought) AS last_at
             FROM k GROUP BY customer_id
         )
         SELECT c.id, c.first_name, c.last_name, c.phone, c.birth_date, c.sizes, c.city, c.email, c.preferences,
                c.registered_at, c.source, c.last_birthday_discount_at,
                coalesce((SELECT m.granted FROM customer_consents m WHERE m.customer_id = c.id AND m.kind = 'marketing'
                          ORDER BY m.at DESC, m.id DESC LIMIT 1), false) AS marketing,
                coalesce(p.purchases, 0) AS purchases, coalesce(p.total, 0) AS total, coalesce(p.returns, 0) AS returns,
                p.last_at AS last_purchase_at
         FROM customers c LEFT JOIN p ON p.customer_id = c.id
         WHERE c.anonymized_at IS NULL AND ($1::uuid IS NULL OR c.id = $1)
         ORDER BY c.registered_at DESC, c.id",
    )
    .bind(id)
    .fetch_all(conn)
    .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct FoundRow {
    pub id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    pub phone: String,
    pub birth_date: Option<NaiveDate>,
    pub sizes: Value,
}

/// Для кассы: по концу телефона или один по `id`.
pub async fn find(conn: &mut PgConnection, tail: Option<&str>, id: Option<Uuid>) -> AppResult<Vec<FoundRow>> {
    Ok(sqlx::query_as(
        "SELECT c.id, c.first_name, c.last_name, c.phone, c.birth_date, c.sizes
         FROM customers c
         WHERE c.anonymized_at IS NULL AND (c.id = $2 OR ($2::uuid IS NULL AND c.phone LIKE '%' || $1))
         ORDER BY c.last_name NULLS LAST, c.first_name, c.id LIMIT 10",
    )
    .bind(tail)
    .bind(id)
    .fetch_all(conn)
    .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct ScaleRow {
    pub id: Uuid,
    pub name: String,
    pub values: Vec<String>,
}

pub async fn scales(conn: &mut PgConnection) -> AppResult<Vec<ScaleRow>> {
    Ok(sqlx::query_as(
        "SELECT s.id, s.name, array_agg(v.label ORDER BY v.sort_order, v.label) AS values
         FROM size_scales s JOIN size_values v ON v.scale_id = s.id
         GROUP BY s.id, s.name ORDER BY s.name",
    )
    .fetch_all(conn)
    .await?)
}

/// Версия правил, на которую дано последнее согласие.
pub async fn rules_of(conn: &mut PgConnection, id: Uuid) -> AppResult<String> {
    Ok(sqlx::query_scalar(
        "SELECT coalesce((SELECT rules_version FROM customer_consents
                          WHERE customer_id = $1 AND kind = 'pd_processing' ORDER BY at DESC, id DESC LIMIT 1), '')",
    )
    .bind(id)
    .fetch_one(conn)
    .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct PurchaseRow {
    pub line_id: Uuid,
    pub check_id: Uuid,
    pub kind: String,
    pub number: Option<i32>,
    pub at: DateTime<Utc>,
    pub product_id: Uuid,
    pub name: String,
    pub size: Option<String>,
    pub qty: i32,
    pub discount: i64,
    pub amount: i64,
}

pub async fn purchases(conn: &mut PgConnection, id: Uuid) -> AppResult<Vec<PurchaseRow>> {
    Ok(sqlx::query_as(
        "SELECT l.id AS line_id, c.id AS check_id, c.kind, c.number, c.at, p.id AS product_id, p.name, v.label AS size,
                l.qty, l.discount_amount AS discount, l.amount
         FROM pos_checks c JOIN pos_check_lines l ON l.check_id = c.id JOIN skus s ON s.id = l.sku_id
         JOIN products p ON p.id = s.product_id LEFT JOIN size_values v ON v.id = s.size_value_id
         WHERE c.customer_id = $1 AND c.status <> 'held'
         ORDER BY c.at DESC, c.id, l.line_no LIMIT 1000",
    )
    .bind(id)
    .fetch_all(conn)
    .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct EventRow {
    pub at: DateTime<Utc>,
    pub author: Option<String>,
    pub confirmed_by: String,
    pub diff: Option<Value>,
}

/// История карточки; просмотры в неё не входят.
pub async fn events(conn: &mut PgConnection, id: Uuid) -> AppResult<Vec<EventRow>> {
    Ok(sqlx::query_as(
        "SELECT a.at, CASE WHEN u.id IS NOT NULL THEN concat_ws(' ', u.first_name, u.last_name) END AS author,
                CASE WHEN a.diff->>'face' = 'true' THEN 'face' ELSE a.confirmed_by END AS confirmed_by, a.diff
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.entity = 'customers' AND a.entity_id = $1 AND jsonb_exists(a.diff, 'event')
         ORDER BY a.at DESC, a.id DESC LIMIT 1000",
    )
    .bind(id)
    .fetch_all(conn)
    .await?)
}

/// Поля анкеты после проверки.
#[derive(Debug, Clone, PartialEq)]
pub struct Fields {
    pub first_name: String,
    pub last_name: Option<String>,
    pub phone: String,
    pub birth_date: Option<NaiveDate>,
    pub sizes: Value,
    pub city: Option<String>,
    pub email: Option<String>,
    pub preferences: Option<String>,
}

/// `false` — такой телефон уже зарегистрирован.
pub async fn insert(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    id: Uuid,
    f: &Fields,
    source: &str,
    at: DateTime<Utc>,
) -> AppResult<bool> {
    if phone_taken(conn, &f.phone, id).await? {
        return Ok(false);
    }
    sqlx::query(
        "INSERT INTO customers (id, tenant_id, phone, last_name, first_name, birth_date, sizes, preferences,
                                registered_at, source, city, email)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
    )
    .bind(id)
    .bind(tenant_id)
    .bind(&f.phone)
    .bind(&f.last_name)
    .bind(&f.first_name)
    .bind(f.birth_date)
    .bind(&f.sizes)
    .bind(&f.preferences)
    .bind(at)
    .bind(source)
    .bind(&f.city)
    .bind(&f.email)
    .execute(conn)
    .await?;
    Ok(true)
}

/// Телефон уже у другого покупателя магазина. До конца транзакции этот номер никто другой не займёт.
pub async fn phone_taken(conn: &mut PgConnection, phone: &str, except: Uuid) -> AppResult<bool> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('customer:' || app_tenant()::text || $1, 0))")
        .bind(phone)
        .execute(&mut *conn)
        .await?;
    Ok(
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM customers WHERE phone = $1 AND id <> $2)")
            .bind(phone)
            .bind(except)
            .fetch_one(conn)
            .await?,
    )
}

pub async fn update(conn: &mut PgConnection, id: Uuid, f: &Fields, by: Uuid) -> AppResult<()> {
    sqlx::query(
        "UPDATE customers SET phone = $2, last_name = $3, first_name = $4, birth_date = $5, sizes = $6,
                preferences = $7, city = $9, email = $10, updated_at = now(), updated_by = $8,
                version = version + 1
         WHERE id = $1",
    )
    .bind(id)
    .bind(&f.phone)
    .bind(&f.last_name)
    .bind(&f.first_name)
    .bind(f.birth_date)
    .bind(&f.sizes)
    .bind(&f.preferences)
    .bind(by)
    .bind(&f.city)
    .bind(&f.email)
    .execute(conn)
    .await?;
    Ok(())
}

/// Стереть личные данные: покупки остаются в отчётах без имени и телефона. `false` — стирать уже нечего.
pub async fn erase(conn: &mut PgConnection, id: Uuid, by: Option<Uuid>) -> AppResult<bool> {
    let done = sqlx::query(
        "UPDATE customers SET phone = NULL, last_name = NULL, first_name = NULL, birth_date = NULL, sizes = '{}',
                city = NULL, email = NULL, preferences = NULL, anonymized_at = now(), updated_at = now(),
                updated_by = $2, version = version + 1
         WHERE id = $1 AND anonymized_at IS NULL",
    )
    .bind(id)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

pub struct Consent<'a> {
    pub kind: &'a str,
    pub granted: bool,
    pub at: DateTime<Utc>,
    pub rules_version: &'a str,
    pub ip: Option<std::net::IpAddr>,
    pub user_agent: Option<&'a str>,
}

pub async fn add_consent(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    customer_id: Uuid,
    c: &Consent<'_>,
) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO customer_consents (id, tenant_id, customer_id, kind, granted, at, rules_version, ip, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::inet, $9)",
    )
    .bind(Uuid::now_v7())
    .bind(tenant_id)
    .bind(customer_id)
    .bind(c.kind)
    .bind(c.granted)
    .bind(c.at)
    .bind(c.rules_version)
    .bind(c.ip.map(|ip| ip.to_string()))
    .bind(c.user_agent)
    .execute(conn)
    .await?;
    Ok(())
}

/// Магазин по коду страницы регистрации.
pub async fn tenant_by_code(conn: &mut PgConnection, code: &str) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar("SELECT sales_signup_tenant($1)")
        .bind(code)
        .fetch_one(conn)
        .await?)
}

pub async fn signup_code(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<String> {
    Ok(sqlx::query_scalar("SELECT sales_signup_code($1)")
        .bind(tenant_id)
        .fetch_one(conn)
        .await?)
}

/// Название магазина и оператор данных: наименование, БИН/ИИН, адрес.
pub async fn shop(conn: &mut PgConnection) -> AppResult<(String, String)> {
    Ok(sqlx::query_as(
        "SELECT s.name, concat_ws(', ', t.legal_name, t.tax_id, s.address)
         FROM stores s JOIN tenants t ON t.id = s.tenant_id ORDER BY s.created_at, s.id LIMIT 1",
    )
    .fetch_one(conn)
    .await?)
}

/// Логотип того же магазина (ADR-0089).
pub async fn shop_logo(conn: &mut PgConnection) -> AppResult<Option<Uuid>> {
    Ok(
        sqlx::query_scalar("SELECT logo_file_id FROM stores ORDER BY created_at, id LIMIT 1")
            .fetch_one(conn)
            .await?,
    )
}

/// Сколько анкет прислали за час с этого адреса: с отказом и с регистрацией.
pub async fn attempts(conn: &mut PgConnection, ip: std::net::IpAddr) -> AppResult<(i64, i64)> {
    sqlx::query("DELETE FROM signup_attempts WHERE at < now() - interval '1 hour'")
        .execute(&mut *conn)
        .await?;
    Ok(sqlx::query_as(
        "SELECT count(*) FILTER (WHERE NOT registered), count(*) FILTER (WHERE registered)
             FROM signup_attempts WHERE ip = $1::inet",
    )
    .bind(ip.to_string())
    .fetch_one(conn)
    .await?)
}

pub async fn add_attempt(conn: &mut PgConnection, ip: std::net::IpAddr, registered: bool) -> AppResult<()> {
    sqlx::query("INSERT INTO signup_attempts (ip, registered) VALUES ($1::inet, $2)")
        .bind(ip.to_string())
        .bind(registered)
        .execute(conn)
        .await?;
    Ok(())
}

/// Покупатели всех магазинов, чей срок хранения вышел: магазин и покупатель.
pub async fn expired(conn: &mut PgConnection) -> AppResult<Vec<(Uuid, Uuid)>> {
    Ok(
        sqlx::query_as("SELECT tenant_id, customer_id FROM sales_expired_customers()")
            .fetch_all(conn)
            .await?,
    )
}
