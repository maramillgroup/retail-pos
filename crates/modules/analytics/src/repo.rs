//! Запросы модуля — только чтение чеков, смен, документов и остатков магазина (ТЗ §3.7). Отложенный чек — не продажа.
//! `$2` — начало, `$3` — конец (не входит) по часам магазина, `$4` — канал продажи.

use chrono::{DateTime, NaiveDateTime, Utc};
use platform::AppResult;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use crate::period::{Slice, Step};

#[derive(Clone, Copy)]
pub struct Scope<'a> {
    pub store: Uuid,
    pub channel: Option<&'a str>,
}

/// Чеки отрезка: `t` — магазин, `c` — чек, `s` — плюс у продажи и минус у возврата.
macro_rules! checks {
    ($select:literal, $join:literal, $rest:literal) => {
        concat!(
            "SELECT ",
            $select,
            " FROM pos_checks c JOIN tenants t ON t.id = c.tenant_id
              CROSS JOIN LATERAL (SELECT CASE c.kind WHEN 'sale' THEN 1 ELSE -1 END AS s) sign ",
            $join,
            " WHERE c.store_id = $1 AND c.status <> 'held' AND c.at >= $2::timestamp AT TIME ZONE t.timezone
                AND c.at < $3::timestamp AT TIME ZONE t.timezone AND ($4::text IS NULL OR c.channel = $4) ",
            $rest
        )
    };
}

/// Сейчас по часам магазина.
pub async fn now(conn: &mut PgConnection) -> AppResult<NaiveDateTime> {
    Ok(
        sqlx::query_scalar("SELECT now() AT TIME ZONE timezone FROM tenants WHERE id = app_tenant()")
            .fetch_one(conn)
            .await?,
    )
}

#[derive(FromRow, Default, Clone, Copy)]
pub struct Totals {
    /// У сотрудника общий чек (ADR-0080) — его долей.
    pub revenue: i64,
    /// Те же чеки целиком: по ним средний чек.
    pub full: i64,
    pub checks: i64,
}

/// Выручка (продажи − возвраты) и число чеков продажи; `seller` — только его.
pub async fn totals(conn: &mut PgConnection, x: Scope<'_>, d: Slice, seller: Option<Uuid>) -> AppResult<Totals> {
    let sql = if seller.is_some() {
        checks!(
            "coalesce(sum(s * w.amount), 0)::bigint AS revenue, coalesce(sum(s * c.total), 0)::bigint AS full,
             count(*) FILTER (WHERE c.kind = 'sale') AS checks",
            "JOIN pos_check_sellers w ON w.check_id = c.id",
            "AND w.user_id = $5"
        )
    } else {
        checks!(
            "coalesce(sum(s * c.total), 0)::bigint AS revenue, coalesce(sum(s * c.total), 0)::bigint AS full,
             count(*) FILTER (WHERE c.kind = 'sale') AS checks",
            "",
            "AND $5::uuid IS NULL"
        )
    };
    Ok(sqlx::query_as(sql)
        .bind(x.store)
        .bind(d.from)
        .bind(d.to)
        .bind(x.channel)
        .bind(seller)
        .fetch_one(conn)
        .await?)
}

#[derive(FromRow)]
pub struct Units {
    pub unit_code: String,
    pub sold: i64,
    pub returned: i64,
}

pub async fn units(conn: &mut PgConnection, x: Scope<'_>, d: Slice, seller: Option<Uuid>) -> AppResult<Vec<Units>> {
    Ok(sqlx::query_as(checks!(
        "p.unit_code, coalesce(sum(l.qty) FILTER (WHERE c.kind = 'sale'), 0)::bigint AS sold,
         coalesce(sum(l.qty) FILTER (WHERE c.kind = 'return'), 0)::bigint AS returned",
        "JOIN pos_check_lines l ON l.check_id = c.id JOIN skus k ON k.id = l.sku_id JOIN products p ON p.id = k.product_id",
        "AND ($5::uuid IS NULL OR c.seller_id = $5
              OR (c.share_by IS NOT NULL AND c.id IN (SELECT w.check_id FROM pos_check_sellers w WHERE w.user_id = $5)))
         GROUP BY p.unit_code ORDER BY 2 DESC, 1"
    ))
    .bind(x.store)
    .bind(d.from)
    .bind(d.to)
    .bind(x.channel)
    .bind(seller)
    .fetch_all(conn)
    .await?)
}

/// Выручка по часам, дням или месяцам: начало шага и сумма.
pub async fn chart(
    conn: &mut PgConnection,
    x: Scope<'_>,
    d: Slice,
    step: Step,
) -> AppResult<Vec<(NaiveDateTime, i64)>> {
    Ok(sqlx::query_as(checks!(
        "date_trunc($5, c.at AT TIME ZONE t.timezone), sum(s * c.total)::bigint",
        "",
        "GROUP BY 1 ORDER BY 1"
    ))
    .bind(x.store)
    .bind(d.from)
    .bind(d.to)
    .bind(x.channel)
    .bind(step.code())
    .fetch_all(conn)
    .await?)
}

/// Выручка по видам товара.
pub async fn by_type(conn: &mut PgConnection, x: Scope<'_>, d: Slice) -> AppResult<Vec<(String, i64)>> {
    Ok(sqlx::query_as(checks!(
        "coalesce(y.name, g.name), sum(s * l.amount)::bigint",
        "JOIN pos_check_lines l ON l.check_id = c.id JOIN skus k ON k.id = l.sku_id JOIN products p ON p.id = k.product_id
         JOIN categories g ON g.id = p.category_id LEFT JOIN product_types y ON y.id = p.type_id",
        "GROUP BY 1 ORDER BY 2 DESC, 1"
    ))
    .bind(x.store)
    .bind(d.from)
    .bind(d.to)
    .bind(x.channel)
    .fetch_all(conn)
    .await?)
}

/// Деньги по способу оплаты за вычетом возвращённых.
pub async fn by_payment(conn: &mut PgConnection, x: Scope<'_>, d: Slice) -> AppResult<Vec<(String, i64)>> {
    Ok(sqlx::query_as(checks!(
        "m.method, sum(s * m.amount)::bigint",
        "JOIN pos_check_payments m ON m.check_id = c.id",
        "GROUP BY 1 ORDER BY 2 DESC, 1"
    ))
    .bind(x.store)
    .bind(d.from)
    .bind(d.to)
    .bind(x.channel)
    .fetch_all(conn)
    .await?)
}

pub async fn by_channel(conn: &mut PgConnection, x: Scope<'_>, d: Slice) -> AppResult<Vec<(String, i64)>> {
    Ok(sqlx::query_as(checks!(
        "c.channel, sum(s * c.total)::bigint",
        "",
        "GROUP BY 1 ORDER BY 2 DESC, 1"
    ))
    .bind(x.store)
    .bind(d.from)
    .bind(d.to)
    .bind(x.channel)
    .fetch_all(conn)
    .await?)
}

/// Чеков продажи по дням недели (1 — понедельник) и часам.
pub async fn heat(conn: &mut PgConnection, x: Scope<'_>, d: Slice) -> AppResult<Vec<(i32, i32, i64)>> {
    Ok(sqlx::query_as(checks!(
        "extract(isodow FROM c.at AT TIME ZONE t.timezone)::int, extract(hour FROM c.at AT TIME ZONE t.timezone)::int, count(*)",
        "",
        "AND c.kind = 'sale' GROUP BY 1, 2"
    ))
    .bind(x.store)
    .bind(d.from)
    .bind(d.to)
    .bind(x.channel)
    .fetch_all(conn)
    .await?)
}

/// В скольких разных датах каждого дня недели (1 — понедельник) были продажи.
pub async fn sale_dates(conn: &mut PgConnection, x: Scope<'_>, d: Slice) -> AppResult<Vec<(i32, i64)>> {
    Ok(sqlx::query_as(checks!(
        "extract(isodow FROM c.at AT TIME ZONE t.timezone)::int, count(DISTINCT (c.at AT TIME ZONE t.timezone)::date)",
        "",
        "AND c.kind = 'sale' GROUP BY 1"
    ))
    .bind(x.store)
    .bind(d.from)
    .bind(d.to)
    .bind(x.channel)
    .fetch_all(conn)
    .await?)
}

#[derive(FromRow)]
pub struct Product {
    pub id: Uuid,
    pub name: String,
    pub article: String,
    pub category: String,
    pub unit_code: String,
    pub sold: i64,
    pub revenue: i64,
    pub cost: i64,
    pub left: i64,
}

/// Проданное за отрезок по товарам за вычетом возвратов, больше выручка — выше.
pub async fn products(conn: &mut PgConnection, x: Scope<'_>, d: Slice) -> AppResult<Vec<Product>> {
    Ok(sqlx::query_as(checks!(
        "p.id, p.name, p.article, coalesce(y.name, g.name) AS category, p.unit_code,
         sum(s * l.qty)::bigint AS sold, sum(s * l.amount)::bigint AS revenue, sum(s * l.cost_amount)::bigint AS cost,
         (SELECT coalesce(sum(b.qty), 0) FROM stock_balances b JOIN skus z ON z.id = b.sku_id
          WHERE z.product_id = p.id AND b.store_id = $1)::bigint AS \"left\"",
        "JOIN pos_check_lines l ON l.check_id = c.id JOIN skus k ON k.id = l.sku_id JOIN products p ON p.id = k.product_id
         JOIN categories g ON g.id = p.category_id LEFT JOIN product_types y ON y.id = p.type_id",
        "GROUP BY p.id, y.name, g.name ORDER BY revenue DESC, sold DESC, p.name, p.id"
    ))
    .bind(x.store)
    .bind(d.from)
    .bind(d.to)
    .bind(x.channel)
    .fetch_all(conn)
    .await?)
}

/// Принято и продано за всё время по товарам: «Распродано из принятого».
pub async fn sell_through(conn: &mut PgConnection, store: Uuid, ids: &[Uuid]) -> AppResult<Vec<(Uuid, i64, i64)>> {
    Ok(sqlx::query_as(
        "SELECT p.id,
                (SELECT coalesce(sum(b.qty_in), 0) FROM batches b JOIN skus k ON k.id = b.sku_id
                 WHERE k.product_id = p.id AND b.store_id = $1)::bigint,
                (SELECT coalesce(sum(-m.qty), 0) FROM stock_moves m JOIN skus k ON k.id = m.sku_id
                 WHERE k.product_id = p.id AND m.store_id = $1 AND m.source_type IN ('pos_sale', 'pos_return'))::bigint
         FROM unnest($2::uuid[]) AS p(id)",
    )
    .bind(store)
    .bind(ids)
    .fetch_all(conn)
    .await?)
}

/// Себестоимость остатка по товарам.
pub async fn stock_costs(conn: &mut PgConnection, store: Uuid) -> AppResult<Vec<(Uuid, i64)>> {
    Ok(sqlx::query_as(
        "SELECT k.product_id, sum(b.cost_amount)::bigint FROM stock_balances b JOIN skus k ON k.id = b.sku_id
         WHERE b.store_id = $1 GROUP BY 1",
    )
    .bind(store)
    .fetch_all(conn)
    .await?)
}

/// Себестоимость остатка партий по сроку с приёмки: до 30, 31–60, 61–90 и больше 90 дней.
pub async fn stock_ages(conn: &mut PgConnection, store: Uuid) -> AppResult<(i64, i64, i64, i64)> {
    Ok(sqlx::query_as(
        "SELECT coalesce(sum(v) FILTER (WHERE d <= 30), 0)::bigint, coalesce(sum(v) FILTER (WHERE d BETWEEN 31 AND 60), 0)::bigint,
                coalesce(sum(v) FILTER (WHERE d BETWEEN 61 AND 90), 0)::bigint, coalesce(sum(v) FILTER (WHERE d > 90), 0)::bigint
         FROM (SELECT b.qty_left * b.unit_cost_total AS v,
                      (now() AT TIME ZONE t.timezone)::date - (b.received_at AT TIME ZONE t.timezone)::date AS d
               FROM batches b JOIN tenants t ON t.id = b.tenant_id WHERE b.store_id = $1 AND b.qty_left > 0) x",
    )
    .bind(store)
    .fetch_one(conn)
    .await?)
}

/// На сколько изменилась себестоимость остатка с начала отрезка и с его конца — до сих пор.
pub async fn stock_cost_since(conn: &mut PgConnection, store: Uuid, d: Slice) -> AppResult<(i64, i64)> {
    Ok(sqlx::query_as(
        "SELECT coalesce(sum(m.cost_amount), 0)::bigint,
                coalesce(sum(m.cost_amount) FILTER (WHERE m.at >= $3::timestamp AT TIME ZONE t.timezone), 0)::bigint
         FROM stock_moves m JOIN tenants t ON t.id = m.tenant_id
         WHERE m.store_id = $1 AND m.at >= $2::timestamp AT TIME ZONE t.timezone",
    )
    .bind(store)
    .bind(d.from)
    .bind(d.to)
    .fetch_one(conn)
    .await?)
}

#[derive(FromRow)]
pub struct Size {
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub unit_code: String,
    pub type_name: String,
    pub scale_id: Uuid,
    pub scale: String,
    pub label: String,
    pub sold: i64,
    pub left: i64,
}

/// Размеры товаров: продано за отрезок и осталось; без продаж и остатка — не нужны.
pub async fn sizes(conn: &mut PgConnection, x: Scope<'_>, d: Slice) -> AppResult<Vec<Size>> {
    let sql = format!(
        "SELECT p.id AS product_id, p.name, p.article, p.unit_code, coalesce(y.name, g.name) AS type_name, a.id AS scale_id,
                a.name AS scale, v.label, coalesce(o.sold, 0)::bigint AS sold, coalesce(b.qty, 0)::bigint AS \"left\"
         FROM skus k JOIN size_values v ON v.id = k.size_value_id JOIN size_scales a ON a.id = v.scale_id
              JOIN products p ON p.id = k.product_id JOIN categories g ON g.id = p.category_id
              LEFT JOIN product_types y ON y.id = p.type_id
              LEFT JOIN stock_balances b ON b.sku_id = k.id AND b.store_id = $1
              LEFT JOIN ({}) o ON o.sku_id = k.id
         WHERE coalesce(o.sold, 0) <> 0 OR coalesce(b.qty, 0) <> 0
         ORDER BY a.name, a.id, v.sort_order, v.label, p.name, p.id",
        checks!(
            "l.sku_id, sum(s * l.qty) AS sold",
            "JOIN pos_check_lines l ON l.check_id = c.id",
            "GROUP BY l.sku_id"
        )
    );
    Ok(sqlx::query_as(&sql)
        .bind(x.store)
        .bind(d.from)
        .bind(d.to)
        .bind(x.channel)
        .fetch_all(conn)
        .await?)
}

#[derive(FromRow)]
pub struct Seller {
    pub user_id: Option<Uuid>,
    pub name: Option<String>,
    pub checks: i64,
    pub returns: i64,
    pub revenue: i64,
    pub full: i64,
    pub units: i64,
    pub subtotal: i64,
    pub discount: i64,
}

/// Чеки по продавцам; возврат — на продавца исходного чека (замечание 428). Общий чек (ADR-0080) — у каждого участника:
/// выручка — его доля, остальное — по чеку целиком.
pub async fn sellers(conn: &mut PgConnection, x: Scope<'_>, d: Slice) -> AppResult<Vec<Seller>> {
    Ok(sqlx::query_as(checks!(
        "w.user_id, concat_ws(' ', u.first_name, nullif(u.last_name, '')) AS name,
         count(*) FILTER (WHERE c.kind = 'sale') AS checks, count(*) FILTER (WHERE c.kind = 'return') AS returns,
         sum(s * w.amount)::bigint AS revenue, sum(s * c.total)::bigint AS full,
         coalesce(sum((SELECT sum(l.qty) FROM pos_check_lines l WHERE l.check_id = c.id)) FILTER (WHERE c.kind = 'sale'), 0)::bigint AS units,
         coalesce(sum(c.subtotal) FILTER (WHERE c.kind = 'sale'), 0)::bigint AS subtotal,
         coalesce(sum(c.discount_total) FILTER (WHERE c.kind = 'sale'), 0)::bigint AS discount",
        "JOIN pos_check_sellers w ON w.check_id = c.id LEFT JOIN users u ON u.id = w.user_id",
        "GROUP BY w.user_id, u.first_name, u.last_name ORDER BY revenue DESC, name"
    ))
    .bind(x.store)
    .bind(d.from)
    .bind(d.to)
    .bind(x.channel)
    .fetch_all(conn)
    .await?)
}

/// Сколько разных смен отработал каждый.
pub async fn shifts_worked(conn: &mut PgConnection, store: Uuid, d: Slice) -> AppResult<Vec<(Uuid, String, i64)>> {
    Ok(sqlx::query_as(
        "SELECT u.id, concat_ws(' ', u.first_name, nullif(u.last_name, '')), count(DISTINCT w.shift_id)
         FROM shift_staff w JOIN shifts h ON h.id = w.shift_id JOIN users u ON u.id = w.user_id JOIN tenants t ON t.id = w.tenant_id
         WHERE h.store_id = $1 AND w.started_at >= $2::timestamp AT TIME ZONE t.timezone
           AND w.started_at < $3::timestamp AT TIME ZONE t.timezone
         GROUP BY u.id ORDER BY 2, 1",
    )
    .bind(store)
    .bind(d.from)
    .bind(d.to)
    .fetch_all(conn)
    .await?)
}

#[derive(FromRow)]
pub struct Shift {
    pub id: Uuid,
    pub device_id: Uuid,
    pub device: String,
    pub opened_at: DateTime<Utc>,
}

pub async fn open_shifts(conn: &mut PgConnection, store: Uuid) -> AppResult<Vec<Shift>> {
    Ok(sqlx::query_as(
        "SELECT h.id, h.device_id, d.name AS device, h.opened_at FROM shifts h JOIN devices d ON d.id = h.device_id
         WHERE h.store_id = $1 AND h.status = 'open' ORDER BY h.opened_at",
    )
    .bind(store)
    .fetch_all(conn)
    .await?)
}

/// Заказы онлайн, которые ещё не выданы и не отменены (ADR-0072).
pub async fn active_orders(conn: &mut PgConnection, store: Uuid) -> AppResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT count(*) FROM orders WHERE store_id = $1 AND status IN ('new', 'assembling', 'assembled')",
    )
    .bind(store)
    .fetch_one(conn)
    .await?)
}

pub async fn last_closed(conn: &mut PgConnection, store: Uuid) -> AppResult<Option<DateTime<Utc>>> {
    Ok(
        sqlx::query_scalar("SELECT max(closed_at) FROM shifts WHERE store_id = $1 AND status = 'closed'")
            .bind(store)
            .fetch_one(conn)
            .await?,
    )
}

#[derive(FromRow)]
pub struct OnShift {
    pub user_id: Uuid,
    pub name: String,
    pub started_at: DateTime<Utc>,
    pub checks: i64,
    pub revenue: i64,
}

/// Кто сейчас на смене и сколько продал за неё; общие продажи (ADR-0080) — доля с касс всего магазина.
pub async fn on_shift(conn: &mut PgConnection, store: Uuid) -> AppResult<Vec<OnShift>> {
    Ok(sqlx::query_as(
        "SELECT u.id AS user_id, concat_ws(' ', u.first_name, nullif(u.last_name, '')) AS name, w.started_at,
                count(c.id) FILTER (WHERE c.kind = 'sale') AS checks,
                coalesce(sum(CASE c.kind WHEN 'sale' THEN c.amount ELSE -c.amount END), 0)::bigint AS revenue
         FROM shift_staff w JOIN shifts h ON h.id = w.shift_id JOIN users u ON u.id = w.user_id
              LEFT JOIN (SELECT k.id, k.kind, k.shift_id, k.share_by, p.user_id, p.amount
                         FROM pos_checks k JOIN shifts o ON o.id = k.shift_id JOIN pos_check_sellers p ON p.check_id = k.id
                         WHERE o.store_id = $1 AND o.status = 'open' AND k.status <> 'held') c
                     ON c.user_id = u.id AND (c.share_by IS NOT NULL OR c.shift_id = h.id)
         WHERE h.store_id = $1 AND h.status = 'open' AND w.ended_at IS NULL
         GROUP BY u.id, w.id
         UNION ALL
         -- На смене, но не в кассе: склад и те, кто пришёл до её открытия (ADR-0128).
         SELECT u.id, concat_ws(' ', u.first_name, nullif(u.last_name, '')), w.started_at, 0, 0
         FROM work_marks w JOIN users u ON u.id = w.user_id
         WHERE w.shift_id IS NULL AND w.ended_at IS NULL AND u.access_closed_at IS NULL
         ORDER BY started_at, user_id",
    )
    .bind(store)
    .fetch_all(conn)
    .await?)
}

#[derive(FromRow)]
pub struct Event {
    pub at: DateTime<Utc>,
    pub kind: String,
    pub id: Uuid,
    pub number: Option<i32>,
    pub who: Option<String>,
    pub amount: Option<i64>,
    pub qty: Option<i64>,
    pub note: Option<String>,
}

/// Что видит сотрудник в «Последних событиях».
pub struct See {
    /// Чеки; `own` — только этого сотрудника.
    pub checks: bool,
    pub own: Option<Uuid>,
    pub shifts: bool,
    /// Виды складских документов.
    pub documents: Vec<String>,
}

/// Десять последних событий магазина (ТЗ §9.2): чеки, смены, проведённые документы.
pub async fn events(conn: &mut PgConnection, store: Uuid, see: &See) -> AppResult<Vec<Event>> {
    Ok(sqlx::query_as(
        "SELECT e.at, e.kind, e.id, e.number, nullif(concat_ws(' ', u.first_name, nullif(u.last_name, '')), '') AS who, e.amount, e.qty, e.note
         FROM (
            (SELECT c.at, c.kind, c.id, c.number, coalesce(c.seller_id, c.cashier_id) AS user_id,
                    CASE c.kind WHEN 'sale' THEN c.total ELSE -c.total END AS amount,
                    (SELECT sum(l.qty) FROM pos_check_lines l WHERE l.check_id = c.id)::bigint AS qty, NULL::text AS note
             FROM pos_checks c
             WHERE $2 AND c.store_id = $1 AND c.status <> 'held' AND ($3::uuid IS NULL OR c.seller_id = $3 OR c.cashier_id = $3
                    OR (c.share_by IS NOT NULL AND c.id IN (SELECT w.check_id FROM pos_check_sellers w WHERE w.user_id = $3)))
             ORDER BY c.at DESC LIMIT 10)
            UNION ALL
            (SELECT h.opened_at, 'shift_open', h.id, h.number, h.opened_by, h.cash_start, NULL, NULL
             FROM shifts h WHERE $4 AND h.store_id = $1 ORDER BY h.opened_at DESC LIMIT 10)
            UNION ALL
            (SELECT h.closed_at, 'shift_close', h.id, h.number, h.closed_by, NULL, NULL, NULL
             FROM shifts h WHERE $4 AND h.store_id = $1 AND h.closed_at IS NOT NULL ORDER BY h.closed_at DESC LIMIT 10)
            UNION ALL
            (SELECT d.posted_at, d.doc_type, d.id, d.number, d.posted_by, NULL,
                    d.total_qty::bigint, p.name
             FROM documents d LEFT JOIN suppliers p ON p.id = d.supplier_id
             WHERE d.store_id = $1 AND d.status = 'posted' AND d.parent_doc_id IS NULL AND d.doc_type = ANY($5)
             ORDER BY d.posted_at DESC LIMIT 10)
         ) e LEFT JOIN users u ON u.id = e.user_id ORDER BY e.at DESC, e.id LIMIT 10",
    )
    .bind(store)
    .bind(see.checks)
    .bind(see.own)
    .bind(see.shifts)
    .bind(&see.documents)
    .fetch_all(conn)
    .await?)
}
