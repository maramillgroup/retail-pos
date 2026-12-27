//! Запросы модуля: чтение таблиц `catalog`, `stock`, `pos` и `auth`.

use chrono::{DateTime, NaiveDate, Utc};
use platform::AppResult;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

#[derive(Debug, FromRow)]
pub struct ProductDb {
    pub id: Uuid,
    pub name: String,
    pub article: String,
    pub product_type: Option<String>,
    pub sale_price: i64,
    pub sizes: Vec<String>,
    pub qty: i64,
    pub places: Vec<String>,
    pub found: i64,
}

/// Действующие товары: по тем же словам, что список «Товары», или один товар по `id`. Точный артикул — первым, затем
/// товары в наличии.
pub async fn products(
    conn: &mut PgConnection,
    store: Uuid,
    q: &str,
    id: Option<Uuid>,
    limit: i64,
) -> AppResult<Vec<ProductDb>> {
    Ok(sqlx::query_as(
        "WITH hit AS (
             SELECT p.id, count(*) OVER () AS found,
                    row_number() OVER (ORDER BY app_code(p.article) = app_code($2) DESC,
                        (app_code($2) <> '' AND app_code(p.factory_article) = app_code($2)) DESC,
                        EXISTS (SELECT 1 FROM skus k JOIN stock_balances b ON b.sku_id = k.id
                                WHERE k.product_id = p.id AND b.store_id = $1 AND b.qty > 0) DESC,
                        p.name, p.article) AS place
             FROM products p LEFT JOIN product_types t ON t.id = p.type_id
             WHERE p.draft_doc_id IS NULL AND p.archived_at IS NULL
               AND CASE WHEN $3::uuid IS NULL THEN app_match(concat_ws(' ', p.name, t.name), p.article, p.factory_article, $2)
                        ELSE p.id = $3 END
             ORDER BY place LIMIT $4)
         SELECT p.id, p.name, p.article, t.name AS product_type, p.sale_price, s.sizes, s.qty,
                COALESCE((SELECT array_agg(DISTINCT pl.code ORDER BY pl.code)
                          FROM skus k JOIN locations pl ON pl.id = k.location_id AND pl.store_id = $1
                          WHERE k.product_id = p.id AND k.archived_at IS NULL),
                         array_remove(ARRAY[l.code], NULL)) AS places,
                h.found
         FROM hit h
         JOIN products p ON p.id = h.id
         LEFT JOIN product_types t ON t.id = p.type_id
         LEFT JOIN locations l ON l.id = p.location_id AND l.store_id = $1
         CROSS JOIN LATERAL (
             SELECT COALESCE(array_agg(v.label ORDER BY v.sort_order, k.id) FILTER (WHERE v.label IS NOT NULL), '{}')
                        AS sizes,
                    COALESCE(sum(b.qty), 0)::bigint AS qty
             FROM skus k
             JOIN stock_balances b ON b.sku_id = k.id AND b.store_id = $1 AND b.qty > 0
             LEFT JOIN size_values v ON v.id = k.size_value_id
             WHERE k.product_id = p.id) s
         ORDER BY h.place",
    )
    .bind(store)
    .bind(q)
    .bind(id)
    .bind(limit)
    .fetch_all(conn)
    .await?)
}

#[derive(Debug, FromRow)]
pub struct CheckDb {
    pub id: Uuid,
    pub kind: String,
    pub number: Option<i32>,
    pub at: DateTime<Utc>,
    pub total: i64,
    pub shared: bool,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
    pub found: i64,
}

pub struct CheckFilter<'a> {
    pub kinds: &'a [&'a str],
    pub number: Option<i32>,
    /// Слова — в имени продавца.
    pub words: Option<&'a str>,
    /// Право «свои»: только чеки, где он продавец или кассир.
    pub own: Option<Uuid>,
}

/// Проведённые чеки магазина, новые сверху.
pub async fn checks(conn: &mut PgConnection, store: Uuid, f: &CheckFilter<'_>, limit: i64) -> AppResult<Vec<CheckDb>> {
    Ok(sqlx::query_as(
        "SELECT c.id, c.kind, c.number, c.at, c.total, c.share_by IS NOT NULL AS shared, u.first_name, u.last_name, count(*) OVER () AS found
         FROM pos_checks c LEFT JOIN users u ON u.id = c.seller_id
         WHERE c.store_id = $1 AND c.status <> 'held' AND c.kind = ANY($2::text[])
           AND ($3::int IS NULL OR number_is(c.number, $3))
           AND ($4::text IS NULL OR app_match(concat_ws(' ', u.first_name, u.last_name), '', $4))
           AND ($5::uuid IS NULL OR c.seller_id = $5 OR c.cashier_id = $5
                OR (c.share_by IS NOT NULL AND c.id IN (SELECT w.check_id FROM pos_check_sellers w WHERE w.user_id = $5)))
         ORDER BY c.at DESC LIMIT $6",
    )
    .bind(store)
    .bind(f.kinds)
    .bind(f.number)
    .bind(f.words)
    .bind(f.own)
    .bind(limit)
    .fetch_all(conn)
    .await?)
}

#[derive(Debug, FromRow)]
pub struct OrderDb {
    pub id: Uuid,
    pub number: i32,
    pub created_at: DateTime<Utc>,
    pub contact_name: Option<String>,
    pub total: i64,
    pub status: String,
    pub found: i64,
}

pub struct OrderFilter<'a> {
    pub number: Option<i32>,
    /// Слова — в имени получателя.
    pub words: Option<&'a str>,
    /// Цифры телефона получателя.
    pub phone: Option<&'a str>,
}

/// Заказы магазина, новые сверху. Проведён чек — заказ выдан, даже если событие ещё не разобрано.
pub async fn orders(conn: &mut PgConnection, store: Uuid, f: &OrderFilter<'_>, limit: i64) -> AppResult<Vec<OrderDb>> {
    Ok(sqlx::query_as(
        "SELECT o.id, o.number, o.created_at, o.contact_name, o.total, count(*) OVER () AS found,
                CASE WHEN EXISTS (SELECT 1 FROM pos_checks c
                                  WHERE c.order_id = o.id AND c.kind = 'sale' AND c.status <> 'held')
                     THEN 'issued' ELSE o.status END AS status
         FROM orders o
         WHERE o.store_id = $1
           AND ((($2::int IS NULL OR number_is(o.number, $2))
                 AND ($3::text IS NULL OR app_match(o.contact_name, '', $3)))
                OR strpos(o.contact_phone, $4) > 0)
         ORDER BY o.created_at DESC LIMIT $5",
    )
    .bind(store)
    .bind(f.number)
    .bind(f.words)
    .bind(f.phone)
    .bind(limit)
    .fetch_all(conn)
    .await?)
}

#[derive(Debug, FromRow)]
pub struct DocumentDb {
    pub id: Uuid,
    pub doc_type: String,
    pub number: Option<i32>,
    pub doc_date: NaiveDate,
    pub status: String,
    pub supplier: Option<String>,
    pub reason: Option<String>,
    /// Всего найдено документов этого вида.
    pub found: i64,
}

/// Документы склада: не больше `limit` каждого вида, новые сверху. Слова — в поставщике и причине; комментарии и
/// строки документов — этап 2 (ТЗ §9.10).
pub async fn documents(
    conn: &mut PgConnection,
    store: Uuid,
    types: &[&str],
    number: Option<i32>,
    words: Option<&str>,
    limit: i64,
) -> AppResult<Vec<DocumentDb>> {
    Ok(sqlx::query_as(
        "SELECT x.id, x.doc_type, x.number, x.doc_date, x.status, x.supplier, x.reason, x.found
         FROM (SELECT d.id, d.doc_type, d.number, d.doc_date, d.created_at, d.status, s.name AS supplier,
                      r.name AS reason, count(*) OVER (PARTITION BY d.doc_type) AS found,
                      row_number() OVER (PARTITION BY d.doc_type ORDER BY d.doc_date DESC, d.created_at DESC) AS place
               FROM documents d
               LEFT JOIN suppliers s ON s.id = d.supplier_id
               LEFT JOIN reasons r ON r.id = d.reason_id
               WHERE d.store_id = $1 AND d.doc_type = ANY($2::text[]) AND d.number IS NOT NULL
                 AND ($3::int IS NULL OR number_is(d.number, $3))
                 AND ($4::text IS NULL OR app_match(concat_ws(' ', s.name, r.name), '', $4))) x
         WHERE x.place <= $5
         ORDER BY x.doc_date DESC, x.created_at DESC",
    )
    .bind(store)
    .bind(types)
    .bind(number)
    .bind(words)
    .bind(limit)
    .fetch_all(conn)
    .await?)
}

#[derive(Debug, FromRow)]
pub struct EmployeeDb {
    pub id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    pub phone: Option<String>,
    pub position: Option<String>,
    pub role: String,
    pub closed: bool,
}

/// Сотрудники: с открытым доступом — первыми.
pub async fn employees(conn: &mut PgConnection) -> AppResult<Vec<EmployeeDb>> {
    Ok(sqlx::query_as(
        "SELECT u.id, u.first_name, u.last_name, u.phone, p.position, r.name AS role,
                u.access_closed_at IS NOT NULL AS closed
         FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN staff_profiles p ON p.user_id = u.id
         ORDER BY closed, u.first_name, u.last_name NULLS FIRST, u.id",
    )
    .fetch_all(conn)
    .await?)
}
