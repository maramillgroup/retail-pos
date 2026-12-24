//! Запросы к `orders`, `order_lines`, `order_counters`; товары, места и чек выдачи — только чтение.

use chrono::{DateTime, NaiveDate, Utc};
use platform::AppResult;
use serde_json::Value;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

/// Заказы меняют остаток, доступный другим: сохранение заказов магазина идёт по одному.
pub async fn lock_store(conn: &mut PgConnection, store: Uuid) -> AppResult<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('orders:' || $1::text, 0))")
        .bind(store)
        .execute(conn)
        .await?;
    Ok(())
}

/// Следующий номер заказа: у каждого компьютера свой счёт (ADR-0063).
pub async fn next_number(conn: &mut PgConnection, tenant: Uuid, store: Uuid) -> AppResult<i32> {
    Ok(sqlx::query_scalar(
        "INSERT INTO order_counters (tenant_id, store_id, node, last) VALUES ($1, $2, node_no(), 1)
         ON CONFLICT (store_id, node) DO UPDATE SET last = order_counters.last + 1
         RETURNING node * 1000000 + last",
    )
    .bind(tenant)
    .bind(store)
    .fetch_one(conn)
    .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct OrderRow {
    pub id: Uuid,
    pub number: i32,
    pub created_at: DateTime<Utc>,
    pub channel: String,
    pub customer_id: Option<Uuid>,
    pub contact_name: Option<String>,
    pub contact_phone: Option<String>,
    pub delivery_kind: String,
    pub delivery_address: Option<String>,
    pub comment: Option<String>,
    /// С учётом чека: выдан, как только проведён чек, даже если событие ещё не разобрано.
    pub status: String,
    pub paid_at: Option<DateTime<Utc>>,
    /// Считается по чеку выдачи и возвратам, а не хранится: на другом компьютере ответ тот же (замечание 484).
    pub payment: String,
    pub total: i64,
    pub cancel_reason: Option<String>,
    pub version: i32,
    pub author: Option<String>,
    pub check_id: Option<Uuid>,
    pub check_number: Option<i32>,
    pub check_at: Option<DateTime<Utc>>,
    pub check_total: Option<i64>,
    pub short: bool,
    pub goods: Value,
}

/// Заказы магазина, новые сверху; `id` — один, дни — по часам магазина.
pub async fn orders(
    conn: &mut PgConnection,
    store: Uuid,
    id: Option<Uuid>,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
) -> AppResult<Vec<OrderRow>> {
    Ok(sqlx::query_as(
        "SELECT o.id, o.number, o.created_at, o.channel, o.customer_id, o.contact_name, o.contact_phone, o.delivery_kind,
                o.delivery_address, o.comment, CASE WHEN c.id IS NULL THEN o.status ELSE 'issued' END AS status,
                o.paid_at,
                CASE WHEN c.id IS NULL THEN CASE WHEN o.paid_at IS NULL THEN 'unpaid' ELSE 'paid' END
                     ELSE (SELECT CASE WHEN coalesce(sum(x.returned_qty), 0) = 0 THEN 'paid'
                                       WHEN sum(x.returned_qty) < sum(x.qty) THEN 'part_returned' ELSE 'returned' END
                           FROM pos_check_lines x
                           WHERE x.check_id = c.id
                             AND x.sku_id IN (SELECT l.sku_id FROM order_lines l WHERE l.order_id = o.id)) END AS payment,
                o.total, o.cancel_reason, o.version,
                CASE WHEN u.id IS NOT NULL THEN concat_ws(' ', u.first_name, u.last_name) END AS author,
                c.id AS check_id, c.number AS check_number, c.at AS check_at, c.total AS check_total,
                EXISTS (SELECT 1 FROM order_shortages s WHERE s.order_id = o.id) AS short,
                coalesce((SELECT jsonb_agg(jsonb_build_object('name', p.name, 'size', v.label, 'qty', l.qty) ORDER BY l.line_no)
                          FROM order_lines l JOIN skus k ON k.id = l.sku_id JOIN products p ON p.id = k.product_id
                          LEFT JOIN size_values v ON v.id = k.size_value_id WHERE l.order_id = o.id), '[]') AS goods
         FROM orders o JOIN tenants t ON t.id = o.tenant_id
         LEFT JOIN users u ON u.id = o.created_by
         LEFT JOIN LATERAL (SELECT k.id, k.number, k.at, k.total FROM pos_checks k
                            WHERE k.order_id = o.id AND k.kind = 'sale' AND k.status <> 'held'
                            ORDER BY k.at, k.id LIMIT 1) c ON true
         WHERE o.store_id = $1 AND ($2::uuid IS NULL OR o.id = $2)
           AND ($3::date IS NULL OR (o.created_at AT TIME ZONE t.timezone)::date >= $3)
           AND ($4::date IS NULL OR (o.created_at AT TIME ZONE t.timezone)::date <= $4)
         ORDER BY o.created_at DESC, o.id DESC",
    )
    .bind(store)
    .bind(id)
    .bind(from)
    .bind(to)
    .fetch_all(conn)
    .await?)
}

/// Заказ этого магазина с блокировкой до конца транзакции: проверка и правка — без чужих изменений между ними.
pub async fn lock(conn: &mut PgConnection, store: Uuid, id: Uuid) -> AppResult<Option<OrderRow>> {
    let found: Option<Uuid> = sqlx::query_scalar("SELECT id FROM orders WHERE id = $1 AND store_id = $2 FOR UPDATE")
        .bind(id)
        .bind(store)
        .fetch_optional(&mut *conn)
        .await?;
    match found {
        Some(id) => Ok(orders(conn, store, Some(id), None, None).await?.pop()),
        None => Ok(None),
    }
}

pub async fn exists(conn: &mut PgConnection, id: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM orders WHERE id = $1)")
        .bind(id)
        .fetch_one(conn)
        .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct LineRow {
    pub id: Uuid,
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub size: Option<String>,
    pub place: Option<String>,
    pub photo_file_id: Option<Uuid>,
    pub qty: i32,
    pub price: i64,
    pub discount: i64,
    pub promotion_id: Option<Uuid>,
    pub promo_name: Option<String>,
    pub picked: i32,
    pub have: Option<i32>,
}

pub async fn lines(conn: &mut PgConnection, order: Uuid) -> AppResult<Vec<LineRow>> {
    Ok(sqlx::query_as(
        "SELECT l.id, l.sku_id, k.product_id, p.name, p.article, v.label AS size, pl.code AS place,
                (SELECT ph.file_id FROM product_photos ph WHERE ph.product_id = p.id ORDER BY ph.position LIMIT 1) AS photo_file_id,
                l.qty, l.price, l.discount, l.promotion_id, l.promo_name, l.picked,
                (SELECT s.have FROM order_shortages s WHERE s.order_id = l.order_id AND s.sku_id = l.sku_id) AS have
         FROM order_lines l JOIN skus k ON k.id = l.sku_id JOIN products p ON p.id = k.product_id
         LEFT JOIN size_values v ON v.id = k.size_value_id
         LEFT JOIN locations pl ON pl.id = k.location_id
         WHERE l.order_id = $1 ORDER BY l.line_no",
    )
    .bind(order)
    .fetch_all(conn)
    .await?)
}

/// Поля заказа после проверки.
#[derive(Debug, Clone)]
pub struct Fields {
    pub channel: String,
    pub customer_id: Option<Uuid>,
    pub contact_name: String,
    pub contact_phone: String,
    pub delivery_kind: String,
    pub delivery_address: Option<String>,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Copy)]
pub struct NewOrder {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub store_id: Uuid,
    pub number: i32,
    pub paid: bool,
    pub total: i64,
    pub by: Uuid,
}

pub async fn insert(conn: &mut PgConnection, o: &NewOrder, f: &Fields) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO orders (id, tenant_id, store_id, number, channel, customer_id, contact_name, contact_phone,
                             delivery_kind, delivery_address, comment, status, paid_at, total, created_at, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'new', CASE WHEN $12 THEN now() END, $13, now(), $14, $14)",
    )
    .bind(o.id)
    .bind(o.tenant_id)
    .bind(o.store_id)
    .bind(o.number)
    .bind(&f.channel)
    .bind(f.customer_id)
    .bind(&f.contact_name)
    .bind(&f.contact_phone)
    .bind(&f.delivery_kind)
    .bind(&f.delivery_address)
    .bind(&f.comment)
    .bind(o.paid)
    .bind(o.total)
    .bind(o.by)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn update(conn: &mut PgConnection, id: Uuid, f: &Fields, total: i64, by: Uuid) -> AppResult<()> {
    sqlx::query(
        "UPDATE orders SET channel = $2, customer_id = $3, contact_name = $4, contact_phone = $5, delivery_kind = $6,
                delivery_address = $7, comment = $8, total = $9, updated_at = now(), updated_by = $10, version = version + 1
         WHERE id = $1",
    )
    .bind(id)
    .bind(&f.channel)
    .bind(f.customer_id)
    .bind(&f.contact_name)
    .bind(&f.contact_phone)
    .bind(&f.delivery_kind)
    .bind(&f.delivery_address)
    .bind(&f.comment)
    .bind(total)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(())
}

#[derive(Debug, Clone)]
pub struct NewLine {
    pub sku_id: Uuid,
    pub qty: i32,
    pub price: i64,
    pub discount: i64,
    pub promotion_id: Option<Uuid>,
    pub promo_name: Option<String>,
    pub picked: i32,
}

/// Состав заказа целиком: прежние строки заменяются.
pub async fn replace_lines(conn: &mut PgConnection, tenant: Uuid, order: Uuid, lines: &[NewLine]) -> AppResult<()> {
    sqlx::query("DELETE FROM order_lines WHERE order_id = $1")
        .bind(order)
        .execute(&mut *conn)
        .await?;
    for (i, l) in lines.iter().enumerate() {
        sqlx::query(
            "INSERT INTO order_lines (id, tenant_id, order_id, line_no, sku_id, qty, price, discount, promotion_id,
                                      promo_name, picked)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
        )
        .bind(Uuid::now_v7())
        .bind(tenant)
        .bind(order)
        .bind(i16::try_from(i + 1).unwrap_or(i16::MAX))
        .bind(l.sku_id)
        .bind(l.qty)
        .bind(l.price)
        .bind(l.discount)
        .bind(l.promotion_id)
        .bind(&l.promo_name)
        .bind(l.picked)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

pub async fn set_status(conn: &mut PgConnection, id: Uuid, status: &str, by: Uuid) -> AppResult<()> {
    sqlx::query(
        "UPDATE orders SET status = $2, updated_at = now(), updated_by = $3, version = version + 1 WHERE id = $1",
    )
    .bind(id)
    .bind(status)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn set_paid(conn: &mut PgConnection, id: Uuid, paid: bool, by: Uuid) -> AppResult<()> {
    sqlx::query(
        "UPDATE orders SET paid_at = CASE WHEN $2 THEN now() END, updated_at = now(), updated_by = $3, version = version + 1
         WHERE id = $1",
    )
    .bind(id)
    .bind(paid)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn set_picked(conn: &mut PgConnection, line: Uuid, picked: i32) -> AppResult<()> {
    sqlx::query("UPDATE order_lines SET picked = $2 WHERE id = $1")
        .bind(line)
        .bind(picked)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn cancel(conn: &mut PgConnection, id: Uuid, reason: &str, by: Uuid) -> AppResult<()> {
    sqlx::query(
        "UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2, updated_at = now(),
                updated_by = $3, version = version + 1
         WHERE id = $1",
    )
    .bind(id)
    .bind(reason)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(())
}

#[derive(Debug, Clone, FromRow)]
pub struct Issued {
    pub order_id: Uuid,
    pub tenant_id: Uuid,
    pub cashier_id: Uuid,
    pub device_id: Uuid,
}

/// Проведён чек выдачи: заказ выдан — кем, когда и каким чеком. `None` — чек без заказа или заказ уже закрыт.
pub async fn issue_by_check(conn: &mut PgConnection, check: Uuid) -> AppResult<Option<Issued>> {
    Ok(sqlx::query_as(
        "UPDATE orders o SET status = 'issued', check_id = c.id, issued_at = c.at, updated_at = now(),
                updated_by = c.cashier_id, version = o.version + 1
         FROM pos_checks c
         WHERE c.id = $1 AND c.kind = 'sale' AND c.status <> 'held' AND o.id = c.order_id AND o.status <> 'issued'
         RETURNING o.id AS order_id, o.tenant_id, c.cashier_id, c.device_id",
    )
    .bind(check)
    .fetch_optional(conn)
    .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct EventRow {
    pub at: DateTime<Utc>,
    pub event: String,
    pub author: Option<String>,
}

pub async fn events(conn: &mut PgConnection, id: Uuid) -> AppResult<Vec<EventRow>> {
    Ok(sqlx::query_as(
        "SELECT a.at, a.diff ->> 'event' AS event,
                CASE WHEN u.id IS NOT NULL THEN concat_ws(' ', u.first_name, u.last_name) END AS author
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.entity = 'orders' AND a.entity_id = $1 AND jsonb_exists(a.diff, 'event')
         ORDER BY a.at DESC, a.id DESC LIMIT 1000",
    )
    .bind(id)
    .fetch_all(conn)
    .await?)
}

/// Покупатель с этим телефоном — чек выдачи попадёт в его покупки.
pub async fn customer_by_phone(conn: &mut PgConnection, phone: &str) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar(
        "SELECT id FROM customers WHERE phone = $1 AND anonymized_at IS NULL ORDER BY registered_at, id LIMIT 1",
    )
    .bind(phone)
    .fetch_optional(conn)
    .await?)
}

/// Невыданный заказ покупателя — номер самого раннего.
pub async fn active_of(conn: &mut PgConnection, customer: Uuid) -> AppResult<Option<i32>> {
    Ok(sqlx::query_scalar(
        "SELECT o.number FROM orders o
         WHERE (o.customer_id = $1 OR o.contact_phone = (SELECT phone FROM customers WHERE id = $1))
           AND EXISTS (SELECT 1 FROM stock_reserves r WHERE r.order_id = o.id)
         ORDER BY o.created_at LIMIT 1",
    )
    .bind(customer)
    .fetch_optional(conn)
    .await?)
}

const ERASE: &str =
    "UPDATE orders SET contact_name = NULL, contact_phone = NULL, delivery_address = NULL, comment = NULL,
        anonymized_at = now(), updated_at = now(), version = version + 1";

/// Контакты во всех заказах покупателя — и в тех, что записаны на его телефон до регистрации.
pub async fn erase_of_customer(conn: &mut PgConnection, customer: Uuid) -> AppResult<()> {
    sqlx::query(&format!(
        "{ERASE} WHERE anonymized_at IS NULL
         AND (customer_id = $1 OR contact_phone = (SELECT phone FROM customers WHERE id = $1))"
    ))
    .bind(customer)
    .execute(conn)
    .await?;
    Ok(())
}

/// Заказы магазина, из которых личные данные уже стёрты: восстановление из копии должно стереть их снова.
pub async fn erased(conn: &mut PgConnection, tenant: Uuid) -> AppResult<Vec<Uuid>> {
    Ok(
        sqlx::query_scalar("SELECT id FROM orders WHERE tenant_id = $1 AND anonymized_at IS NOT NULL")
            .bind(tenant)
            .fetch_all(conn)
            .await?,
    )
}

/// После загрузки копии: стереть данные в заказах `ids` и в заказах покупателей, которых удалили по просьбе.
pub async fn erase_again(conn: &mut PgConnection, tenant: Uuid, ids: &[Uuid]) -> AppResult<()> {
    sqlx::query(&format!(
        "{ERASE} WHERE tenant_id = $1 AND anonymized_at IS NULL
         AND (id = ANY($2) OR customer_id IN (SELECT id FROM customers WHERE tenant_id = $1 AND anonymized_at IS NOT NULL))"
    ))
    .bind(tenant)
    .bind(ids)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn erase(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    sqlx::query(&format!("{ERASE} WHERE id = $1 AND anonymized_at IS NULL"))
        .bind(id)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn expired(conn: &mut PgConnection) -> AppResult<Vec<(Uuid, Uuid)>> {
    Ok(sqlx::query_as("SELECT tenant_id, order_id FROM sales_expired_orders()")
        .fetch_all(conn)
        .await?)
}
