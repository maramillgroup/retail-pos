//! Запросы к таблицам модуля pos: shifts, shift_staff, pos_counters, pos_checks, pos_check_lines,
//! pos_check_payments, pos_approvals, cash_operations. Имена сотрудников и товаров — только для показа (чтение, как в stock).

use chrono::{DateTime, Utc};
use contracts::pos::CheckOrder;
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

/// Следующий номер смены или чека: у каждого компьютера свой счёт (ADR-0063; без пропусков при откате транзакции).
pub async fn next_number(conn: &mut PgConnection, tenant_id: Uuid, store_id: Uuid, kind: &str) -> AppResult<i32> {
    Ok(sqlx::query_scalar!(
        r#"INSERT INTO pos_counters (tenant_id, store_id, kind, node, last) VALUES ($1, $2, $3, node_no(), 1)
           ON CONFLICT (store_id, kind, node) DO UPDATE SET last = pos_counters.last + 1
           RETURNING node * 1000000 + last AS "number!""#,
        tenant_id,
        store_id,
        kind
    )
    .fetch_one(conn)
    .await?)
}

pub struct ShiftRow {
    pub id: Uuid,
    /// Где смену открыли или продолжили.
    pub device_id: Uuid,
    pub number: i32,
    pub opened_at: DateTime<Utc>,
    pub opened_by_first: String,
    pub opened_by_last: Option<String>,
    pub status: String,
    pub cash_start: i64,
    pub cash_counted: Option<i64>,
    /// Расхождение с учётом чеков, пришедших после закрытия.
    pub cash_diff: Option<i64>,
    /// На сколько они изменили наличные «по программе» (ADR-0082).
    pub late_cash: i64,
    pub z_sum: Option<i64>,
}

/// Две смены в одной кассе не открываются одновременно: до конца транзакции остальные ждут. Общая касса — одна на магазин.
pub async fn lock_register(conn: &mut PgConnection, device_id: Uuid) -> AppResult<()> {
    sqlx::query(
        "SELECT pg_advisory_xact_lock(hashtextextended('shift:' || CASE WHEN own_till THEN id ELSE store_id END::text, 0))
         FROM devices WHERE id = $1",
    )
    .bind(device_id)
    .execute(conn)
    .await?;
    Ok(())
}

/// Открытая смена, в которой работает устройство (ADR-0141): общая — одна на магазин, у отдельной кассы — своя. Обычно
/// она одна. Две бывают, если без связи открыли свою: сначала — открытая здесь, из них — открытая позже; после её
/// закрытия продолжается другая. Кассу сделали отдельной при открытой здесь смене — смена остаётся до закрытия. Без связи чужую вчерашнюю смену не ждут: закрыта ли она, здесь не узнать.
pub async fn open_shift(conn: &mut PgConnection, device_id: Uuid) -> AppResult<Option<ShiftRow>> {
    let found = sqlx::query_as!(
        ShiftRow,
        r#"SELECT s.id, s.device_id, s.number, s.opened_at, u.first_name AS opened_by_first,
                  u.last_name AS opened_by_last, s.status, s.cash_start, s.cash_counted,
                  s.cash_diff - s.late_cash AS cash_diff, s.late_cash, s.z_sum
           FROM devices me JOIN shifts s ON s.store_id = me.store_id JOIN users u ON u.id = s.opened_by
           WHERE me.id = $1 AND s.status = 'open'
             AND (s.device_id = $1 OR NOT s.own_till AND NOT me.own_till)
           ORDER BY s.device_id = $1 DESC, s.opened_at DESC"#,
        device_id
    )
    .fetch_all(&mut *conn)
    .await?;
    for s in found {
        if s.device_id == device_id || overdue(conn, s.id).await?.is_none() || !cut_off(conn, device_id).await? {
            return Ok(Some(s));
        }
    }
    Ok(None)
}

async fn cut_off(conn: &mut PgConnection, device_id: Uuid) -> AppResult<bool> {
    let store: Uuid = sqlx::query_scalar("SELECT store_id FROM devices WHERE id = $1")
        .bind(device_id)
        .fetch_one(&mut *conn)
        .await?;
    module_core::links::cut_off(conn, store).await
}

/// Смену не закроют, пока идёт операция; `false` — её уже закрыли на другом устройстве. `alone` — операция меняет
/// наличные или состав смены: такие идут по одной.
pub async fn hold_open(conn: &mut PgConnection, shift_id: Uuid, alone: bool) -> AppResult<bool> {
    let sql = match alone {
        true => "SELECT status FROM shifts WHERE id = $1 FOR UPDATE",
        false => "SELECT status FROM shifts WHERE id = $1 FOR SHARE",
    };
    let status: Option<String> = sqlx::query_scalar(sql).bind(shift_id).fetch_optional(conn).await?;
    Ok(status.as_deref() == Some("open"))
}

pub async fn shift(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<ShiftRow>> {
    Ok(sqlx::query_as!(
        ShiftRow,
        r#"SELECT s.id, s.device_id, s.number, s.opened_at, u.first_name AS opened_by_first, u.last_name AS opened_by_last,
                  s.status, s.cash_start, s.cash_counted, s.cash_diff - s.late_cash AS cash_diff, s.late_cash, s.z_sum
           FROM shifts s JOIN users u ON u.id = s.opened_by
           WHERE s.id = $1"#,
        id
    )
    .fetch_optional(conn)
    .await?)
}

/// «Размен на завтра» последней закрытой смены этой кассы: общей — в магазине, отдельной — на этом устройстве. Общей
/// смены ещё не было — остаток с компьютера, сначала с этого. Смену потом продолжили на другом компьютере — деньги там.
pub async fn last_cash_next(conn: &mut PgConnection, device_id: Uuid) -> AppResult<Option<i64>> {
    Ok(sqlx::query_scalar!(
        r#"SELECT s.cash_next FROM devices me JOIN shifts s ON s.store_id = me.store_id JOIN devices d ON d.id = s.device_id
           WHERE me.id = $1 AND s.status = 'closed' AND (s.device_id = $1 OR NOT me.own_till)
             AND (s.own_till OR NOT me.own_till)
             AND (NOT s.own_till OR NOT EXISTS (SELECT 1 FROM shift_moves m
                                                WHERE m.from_device_id = s.device_id AND m.at > s.closed_at))
           ORDER BY s.own_till, NOT me.own_till AND d.platform IN ('android', 'ios'), s.device_id = $1 DESC, s.closed_at DESC
           LIMIT 1"#,
        device_id
    )
    .fetch_optional(conn)
    .await?
    .flatten())
}

#[allow(clippy::too_many_arguments)]
pub async fn insert_shift(
    conn: &mut PgConnection,
    id: Uuid,
    tenant_id: Uuid,
    store_id: Uuid,
    device_id: Uuid,
    number: i32,
    at: DateTime<Utc>,
    by: Uuid,
    cash_start: i64,
) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO shifts (id, tenant_id, store_id, device_id, number, opened_at, opened_by, cash_start, status, own_till)
           SELECT $1, $2, $3, d.id, $5, $6, $7, $8, 'open', d.own_till FROM devices d WHERE d.id = $4"#,
        id,
        tenant_id,
        store_id,
        device_id,
        number,
        at,
        by,
        cash_start
    )
    .execute(conn)
    .await?;
    Ok(())
}

#[derive(sqlx::FromRow)]
pub struct StaffRow {
    pub user_id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    pub role_name: String,
    pub started_at: DateTime<Utc>,
}

/// Состав смены меняет один запрос за раз.
pub async fn lock_shift(conn: &mut PgConnection, shift_id: Uuid) -> AppResult<()> {
    sqlx::query("SELECT id FROM shifts WHERE id = $1 FOR UPDATE")
        .bind(shift_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// Продавцы на смене. Доступ закрыли или право продавать убрали на другом компьютере — в составе его уже нет, хотя
/// отметка об окончании работы ещё не пришла (замечание 705).
pub async fn staff(conn: &mut PgConnection, shift_id: Uuid) -> AppResult<Vec<StaffRow>> {
    Ok(sqlx::query_as(
        "SELECT st.user_id, u.first_name, u.last_name, r.name AS role_name, st.started_at
           FROM shift_staff st JOIN users u ON u.id = st.user_id JOIN roles r ON r.id = u.role_id
           WHERE st.shift_id = $1 AND st.ended_at IS NULL AND u.access_closed_at IS NULL
             AND EXISTS (SELECT FROM role_permissions p WHERE p.role_id = u.role_id AND p.permission = 'pos.sell')
           ORDER BY st.started_at",
    )
    .bind(shift_id)
    .fetch_all(conn)
    .await?)
}

/// Вчерашняя смена, которую не закрыли (ADR-0129): открыта в прошлый день магазина, а сейчас уже 06:00 или позже — ночная
/// торговля после полуночи идёт. Ответ — день открытия, «28.12».
pub async fn overdue(conn: &mut PgConnection, shift_id: Uuid) -> AppResult<Option<String>> {
    Ok(sqlx::query_scalar(
        "SELECT to_char(s.opened_at AT TIME ZONE t.timezone, 'DD.MM')
         FROM shifts s JOIN tenants t ON t.id = s.tenant_id
         WHERE s.id = $1 AND s.status = 'open'
           AND (s.opened_at AT TIME ZONE t.timezone)::date < (now() AT TIME ZONE t.timezone)::date
           AND (now() AT TIME ZONE t.timezone)::time >= '06:00'",
    )
    .bind(shift_id)
    .fetch_optional(conn)
    .await?)
}

/// Сотрудник отмечен на этой смене.
pub async fn on_shift(conn: &mut PgConnection, shift_id: Uuid, user_id: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT FROM shift_staff WHERE shift_id = $1 AND user_id = $2 AND ended_at IS NULL)",
    )
    .bind(shift_id)
    .bind(user_id)
    .fetch_one(conn)
    .await?)
}

/// Открытая касса, в которой числится сотрудник.
#[derive(sqlx::FromRow)]
pub struct Till {
    pub shift_id: Uuid,
    pub device: String,
}

pub async fn till_of(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Option<Till>> {
    Ok(sqlx::query_as(
        "SELECT s.id AS shift_id, d.name AS device
         FROM shift_staff st JOIN shifts s ON s.id = st.shift_id JOIN devices d ON d.id = s.device_id
         WHERE st.user_id = $1 AND st.ended_at IS NULL AND s.status = 'open' ORDER BY st.started_at DESC LIMIT 1",
    )
    .bind(user_id)
    .fetch_optional(conn)
    .await?)
}

/// Касса, в которую попадает отметившийся там, где кассы нет: последняя открытая общая смена магазина.
pub async fn shared_till(conn: &mut PgConnection, store: Uuid) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar(
        "SELECT id FROM shifts WHERE store_id = $1 AND status = 'open' AND NOT own_till ORDER BY opened_at DESC LIMIT 1",
    )
    .bind(store)
    .fetch_optional(conn)
    .await?)
}

/// Отметки одного сотрудника меняет один запрос за раз.
pub async fn lock_person(conn: &mut PgConnection, user_id: Uuid) -> AppResult<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('duty:' || $1::text, 0))")
        .bind(user_id)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn sells(conn: &mut PgConnection, user_id: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT FROM users u JOIN role_permissions p ON p.role_id = u.role_id
                        WHERE u.id = $1 AND p.permission = 'pos.sell')",
    )
    .bind(user_id)
    .fetch_one(conn)
    .await?)
}

/// Сотрудник на смене, но ни в какой кассе не числится (ADR-0128).
pub async fn has_duty(conn: &mut PgConnection, user_id: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT FROM work_marks WHERE user_id = $1 AND shift_id IS NULL AND ended_at IS NULL)",
    )
    .bind(user_id)
    .fetch_one(conn)
    .await?)
}

pub async fn start_duty(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    user_id: Uuid,
    at: DateTime<Utc>,
    by: &str,
) -> AppResult<()> {
    end_duty(conn, user_id, at).await?;
    sqlx::query(
        "INSERT INTO duty_marks (id, tenant_id, user_id, started_at, confirmed_by) VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(Uuid::now_v7())
    .bind(tenant_id)
    .bind(user_id)
    .bind(at)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(())
}

/// Закончить отметку вне кассы; забытую с прошлого дня — полуночью того дня. Ответ — сколько сегодняшних закончено.
pub async fn end_duty(conn: &mut PgConnection, user_id: Uuid, at: DateTime<Utc>) -> AppResult<i64> {
    Ok(sqlx::query_scalar(
        "WITH e AS (
             UPDATE duty_marks d SET ended_at = least(greatest($2, d.started_at), x.midnight)
             FROM (SELECT m.id, ((m.started_at AT TIME ZONE t.timezone)::date + 1)::timestamp AT TIME ZONE t.timezone AS midnight
                   FROM duty_marks m JOIN tenants t ON t.id = m.tenant_id
                   WHERE m.user_id = $1 AND m.ended_at IS NULL) x
             WHERE d.id = x.id RETURNING x.midnight > $2 AS today)
         SELECT count(*) FILTER (WHERE today) FROM e",
    )
    .bind(user_id)
    .bind(at)
    .fetch_one(conn)
    .await?)
}

/// Кто на смене и вправе продавать, но ещё не в кассе. В отдельной кассе личного устройства — только его владелец.
pub async fn waiting_sellers(conn: &mut PgConnection, device: Uuid) -> AppResult<Vec<(Uuid, String)>> {
    Ok(sqlx::query_as(
        "SELECT DISTINCT ON (m.user_id) m.user_id, m.confirmed_by
         FROM duty_marks m JOIN users u ON u.id = m.user_id JOIN tenants t ON t.id = m.tenant_id
              JOIN devices d ON d.id = $1
         WHERE m.ended_at IS NULL AND u.access_closed_at IS NULL
           AND (m.started_at AT TIME ZONE t.timezone)::date = (now() AT TIME ZONE t.timezone)::date
           AND (NOT d.own_till OR d.owner_user_id IS NULL OR d.owner_user_id = m.user_id)
           AND EXISTS (SELECT FROM role_permissions p WHERE p.role_id = u.role_id AND p.permission = 'pos.sell')
         ORDER BY m.user_id, m.started_at",
    )
    .bind(device)
    .fetch_all(conn)
    .await?)
}

#[derive(sqlx::FromRow)]
pub struct DutyRow {
    pub user_id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    pub role_name: String,
    pub started_at: DateTime<Utc>,
    pub here: bool,
    pub last_here: bool,
}

/// Все, кто сейчас на смене; `here` — в кассе, в которой работает это устройство (`shift`), `last_here` — последний в ней: он уходит с её закрытием.
pub async fn on_duty(conn: &mut PgConnection, shift: Option<Uuid>) -> AppResult<Vec<DutyRow>> {
    Ok(sqlx::query_as(
        "WITH w AS (
             SELECT m.user_id, m.started_at, m.shift_id,
                    EXISTS (SELECT FROM role_permissions p WHERE p.role_id = u.role_id AND p.permission = 'pos.sell') AS sells
             FROM work_marks m JOIN users u ON u.id = m.user_id LEFT JOIN shifts s ON s.id = m.shift_id
             WHERE m.ended_at IS NULL AND u.access_closed_at IS NULL AND (m.shift_id IS NULL OR s.status = 'open')
         ), on_now AS (SELECT * FROM w WHERE shift_id IS NULL OR sells)
         SELECT o.user_id, u.first_name, u.last_name, r.name AS role_name, min(o.started_at) AS started_at,
                coalesce(bool_or(o.shift_id = $1), false) AS here,
                coalesce(bool_or(o.shift_id = $1 AND NOT EXISTS (
                    SELECT FROM on_now x WHERE x.shift_id = o.shift_id AND x.user_id <> o.user_id)), false) AS last_here
         FROM on_now o JOIN users u ON u.id = o.user_id JOIN roles r ON r.id = u.role_id
         GROUP BY o.user_id, u.first_name, u.last_name, r.name ORDER BY min(o.started_at), o.user_id",
    )
    .bind(shift)
    .fetch_all(conn)
    .await?)
}

/// Отметка на смене. Только с правом продавать: по ней сотрудник участвует в общих продажах (замечание 704). Смену открыл
/// тот, кто не продаёт, — отметки нет.
pub async fn start_staff(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    shift_id: Uuid,
    user_id: Uuid,
    at: DateTime<Utc>,
    by: &str,
) -> AppResult<()> {
    let marked = sqlx::query(
        "INSERT INTO shift_staff (id, tenant_id, shift_id, user_id, started_at, confirmed_by)
         SELECT $1, $2, $3, u.id, $5, $6 FROM users u
         WHERE u.id = $4 AND EXISTS (SELECT FROM role_permissions p
                                     WHERE p.role_id = u.role_id AND p.permission = 'pos.sell')",
    )
    .bind(Uuid::now_v7())
    .bind(tenant_id)
    .bind(shift_id)
    .bind(user_id)
    .bind(at)
    .bind(by)
    .execute(&mut *conn)
    .await?;
    // Был на смене вне кассы — отметка продолжается в кассе той же минутой.
    if marked.rows_affected() > 0 {
        end_duty(conn, user_id, at).await?;
    }
    Ok(())
}

pub async fn end_staff(
    conn: &mut PgConnection,
    shift_id: Uuid,
    user_id: Option<Uuid>,
    at: DateTime<Utc>,
) -> AppResult<u64> {
    Ok(sqlx::query!(
        "UPDATE shift_staff SET ended_at = $3 WHERE shift_id = $1 AND ($2::uuid IS NULL OR user_id = $2) AND ended_at IS NULL",
        shift_id,
        user_id,
        at
    )
    .execute(conn)
    .await?
    .rows_affected())
}

pub struct CheckHead {
    pub id: Uuid,
    pub store_id: Uuid,
    pub device_id: Uuid,
    pub device: String,
    pub shift_id: Uuid,
    pub shift_number: i32,
    pub kind: String,
    pub number: Option<i32>,
    pub at: DateTime<Utc>,
    pub status: String,
    pub cashier_first: String,
    pub cashier_last: Option<String>,
    pub seller_id: Option<Uuid>,
    pub share_by: Option<String>,
    pub seller_first: Option<String>,
    pub seller_last: Option<String>,
    pub original_check_id: Option<Uuid>,
    pub original_number: Option<i32>,
    pub return_reason: Option<String>,
    pub subtotal: i64,
    pub discount_total: i64,
    pub total: i64,
    pub fiscal_number: Option<String>,
    pub customer_id: Option<Uuid>,
    pub customer_first: Option<String>,
    pub customer_last: Option<String>,
}

pub async fn check(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<CheckHead>> {
    Ok(sqlx::query_as!(
        CheckHead,
        r#"SELECT c.id, c.store_id, c.device_id, dv.name AS device, c.shift_id, s.number AS shift_number, c.kind, c.number, c.at, c.status,
                  cu.first_name AS cashier_first, cu.last_name AS cashier_last,
                  c.seller_id, c.share_by, su.first_name AS "seller_first?", su.last_name AS "seller_last?",
                  c.original_check_id, o.number AS "original_number?",
                  COALESCE(c.return_reason_text, rr.name) AS return_reason,
                  c.subtotal, c.discount_total, c.total, c.fiscal_number,
                  c.customer_id, cs.first_name AS "customer_first?", cs.last_name AS "customer_last?"
           FROM pos_checks c
           JOIN shifts s ON s.id = c.shift_id
           JOIN devices dv ON dv.id = c.device_id
           JOIN users cu ON cu.id = c.cashier_id
           LEFT JOIN users su ON su.id = c.seller_id
           LEFT JOIN pos_checks o ON o.id = c.original_check_id
           LEFT JOIN reasons rr ON rr.id = c.return_reason_id
           LEFT JOIN customers cs ON cs.id = c.customer_id
           WHERE c.id = $1"#,
        id
    )
    .fetch_optional(conn)
    .await?)
}

/// Между кем делится общая продажа (ADR-0080).
pub async fn shared_with(conn: &mut PgConnection, check: Uuid) -> AppResult<Vec<String>> {
    Ok(sqlx::query_scalar(
        "SELECT concat_ws(' ', u.first_name, nullif(u.last_name, ''))
         FROM pos_check_sellers w JOIN users u ON u.id = w.user_id WHERE w.check_id = $1 ORDER BY 1",
    )
    .bind(check)
    .fetch_all(conn)
    .await?)
}

pub struct LineRow {
    pub id: Uuid,
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub factory_article: Option<String>,
    pub size_label: Option<String>,
    pub barcode: Option<String>,
    pub qty: i32,
    pub price: i64,
    pub discount_amount: i64,
    pub discount_kind: Option<String>,
    pub promo_name: Option<String>,
    pub amount: i64,
    pub returned_qty: i32,
}

pub async fn lines(conn: &mut PgConnection, check_id: Uuid) -> AppResult<Vec<LineRow>> {
    Ok(sqlx::query_as!(
        LineRow,
        r#"SELECT l.id, l.sku_id, k.product_id, p.name, p.article, p.factory_article, v.label AS "size_label?",
                  (SELECT b.code FROM barcodes b WHERE b.sku_id = l.sku_id ORDER BY b.is_primary DESC LIMIT 1) AS barcode,
                  l.qty, l.price, l.discount_amount, l.discount_kind, pr.name AS "promo_name?", l.amount,
                  l.returned_qty
           FROM pos_check_lines l
           JOIN skus k ON k.id = l.sku_id
           JOIN products p ON p.id = k.product_id
           LEFT JOIN size_values v ON v.id = k.size_value_id
           LEFT JOIN promotions pr ON pr.id = l.promotion_id
           WHERE l.check_id = $1
           ORDER BY l.line_no"#,
        check_id
    )
    .fetch_all(conn)
    .await?)
}

/// Строки возврата: какая строка продажи и сколько вернули.
pub async fn returned_lines(conn: &mut PgConnection, check_id: Uuid) -> AppResult<Vec<(Uuid, i32)>> {
    Ok(sqlx::query_as(
        "SELECT original_line_id, qty FROM pos_check_lines WHERE check_id = $1 AND original_line_id IS NOT NULL",
    )
    .bind(check_id)
    .fetch_all(conn)
    .await?)
}

pub struct PaymentRow {
    pub method: String,
    pub amount: i64,
    pub cash_given: Option<i64>,
    pub change: Option<i64>,
}

pub async fn payments(conn: &mut PgConnection, check_id: Uuid) -> AppResult<Vec<PaymentRow>> {
    Ok(sqlx::query_as!(
        PaymentRow,
        "SELECT method, amount, cash_given, change FROM pos_check_payments WHERE check_id = $1 ORDER BY method",
        check_id
    )
    .fetch_all(conn)
    .await?)
}

pub struct NewCheck<'a> {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub store_id: Uuid,
    pub shift_id: Uuid,
    pub device_id: Uuid,
    pub kind: &'a str,
    pub number: Option<i32>,
    pub at: DateTime<Utc>,
    pub status: &'a str,
    pub cashier_id: Uuid,
    pub seller_id: Option<Uuid>,
    /// Общая продажа (ADR-0080): `day` или `month`; `seller_id` пуст.
    pub share_by: Option<&'a str>,
    pub original_check_id: Option<Uuid>,
    pub return_reason_id: Option<Uuid>,
    pub return_reason_text: Option<&'a str>,
    pub subtotal: i64,
    pub discount_total: i64,
    pub total: i64,
    pub fiscal_number: Option<&'a str>,
    pub currency: &'a str,
    pub customer_id: Option<Uuid>,
    pub order_id: Option<Uuid>,
    pub channel: &'a str,
}

/// Заказ онлайн, выданный чеком: таблица модуля `sales`, здесь только чтение.
pub async fn order_of(conn: &mut PgConnection, check: Uuid) -> AppResult<Option<CheckOrder>> {
    let found: Option<(Uuid, i32, bool, i64)> = sqlx::query_as(
        "SELECT o.id, o.number, o.paid_at IS NOT NULL, o.total
         FROM pos_checks c JOIN orders o ON o.id = c.order_id WHERE c.id = $1",
    )
    .bind(check)
    .fetch_optional(conn)
    .await?;
    Ok(found.map(|(id, number, paid, total)| CheckOrder {
        id,
        number,
        paid,
        total,
    }))
}

/// Заказ ещё не выдан и не отменён; до конца транзакции его никто не изменит.
pub async fn order_waits(conn: &mut PgConnection, order: Uuid) -> AppResult<bool> {
    let open: Option<bool> = sqlx::query_scalar(
        "SELECT o.status NOT IN ('issued', 'cancelled')
                AND NOT EXISTS (SELECT 1 FROM pos_checks c WHERE c.order_id = o.id AND c.kind = 'sale' AND c.status <> 'held')
         FROM orders o WHERE o.id = $1 FOR UPDATE",
    )
    .bind(order)
    .fetch_optional(conn)
    .await?;
    Ok(open.unwrap_or(false))
}

/// Действующий покупатель или `None`, если его данные удалены.
pub async fn known_customer(conn: &mut PgConnection, id: Option<Uuid>) -> AppResult<Option<Uuid>> {
    Ok(
        sqlx::query_scalar("SELECT id FROM customers WHERE id = $1 AND anonymized_at IS NULL")
            .bind(id)
            .fetch_optional(conn)
            .await?,
    )
}

/// Канал возврата — как у чека продажи.
pub async fn insert_check(conn: &mut PgConnection, c: &NewCheck<'_>) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO pos_checks (id, tenant_id, store_id, shift_id, device_id, kind, number, at, status, cashier_id,
                                   seller_id, original_check_id, return_reason_id, return_reason_text, subtotal,
                                   discount_total, total, fiscal_number, currency, customer_id, order_id, channel,
                                   synced_at, share_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21,
                   coalesce((SELECT o.channel FROM pos_checks o WHERE o.id = $12), $22), now(), $23)"#,
        c.id,
        c.tenant_id,
        c.store_id,
        c.shift_id,
        c.device_id,
        c.kind,
        c.number,
        c.at,
        c.status,
        c.cashier_id,
        c.seller_id,
        c.original_check_id,
        c.return_reason_id,
        c.return_reason_text,
        c.subtotal,
        c.discount_total,
        c.total,
        c.fiscal_number,
        c.currency,
        c.customer_id,
        c.order_id,
        c.channel,
        c.share_by
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub struct NewLine<'a> {
    pub id: Uuid,
    pub line_no: i16,
    pub sku_id: Uuid,
    pub qty: i32,
    pub price: i64,
    pub discount: i64,
    pub discount_kind: Option<&'a str>,
    pub promotion_id: Option<Uuid>,
    pub amount: i64,
    pub original_line_id: Option<Uuid>,
    pub no_stock_approved_by: Option<Uuid>,
}

pub async fn insert_line(conn: &mut PgConnection, tenant_id: Uuid, check_id: Uuid, l: &NewLine<'_>) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO pos_check_lines (id, tenant_id, check_id, line_no, sku_id, qty, price, discount_amount,
                                        discount_kind, promotion_id, amount, original_line_id, no_stock_approved_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)"#,
        l.id,
        tenant_id,
        check_id,
        l.line_no,
        l.sku_id,
        l.qty,
        l.price,
        l.discount,
        l.discount_kind,
        l.promotion_id,
        l.amount,
        l.original_line_id,
        l.no_stock_approved_by
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn set_line_cost(conn: &mut PgConnection, id: Uuid, cost: i64) -> AppResult<()> {
    sqlx::query!("UPDATE pos_check_lines SET cost_amount = $2 WHERE id = $1", id, cost)
        .execute(conn)
        .await?;
    Ok(())
}

/// Себестоимость чека, в котором эта строка: сумма строк.
pub async fn set_cost_total_of_line(conn: &mut PgConnection, line: Uuid) -> AppResult<()> {
    sqlx::query(
        "UPDATE pos_checks c SET cost_total = (SELECT coalesce(sum(l.cost_amount), 0) FROM pos_check_lines l WHERE l.check_id = c.id)
         WHERE c.id = (SELECT check_id FROM pos_check_lines WHERE id = $1)",
    )
    .bind(line)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn set_cost_total(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    sqlx::query!(
        "UPDATE pos_checks SET cost_total = (SELECT COALESCE(sum(cost_amount), 0) FROM pos_check_lines WHERE check_id = $1) WHERE id = $1",
        id
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// «Возвращено» по строкам возвратов: два компьютера могли вернуть по одной строке, не зная друг о друге (вопрос 130).
/// Ответ — строки, где вернули больше проданного, и сколько вернули.
pub async fn recount_returned(conn: &mut PgConnection, lines: &[Uuid]) -> AppResult<Vec<(Uuid, i64)>> {
    let rows: Vec<(Uuid, i32, i64)> = sqlx::query_as(
        "SELECT l.id, l.qty, coalesce(sum(b.qty), 0)::bigint FROM pos_check_lines l
         LEFT JOIN pos_check_lines b ON b.original_line_id = l.id
         WHERE l.id = ANY($1) GROUP BY l.id, l.qty",
    )
    .bind(lines)
    .fetch_all(&mut *conn)
    .await?;
    let mut over = Vec::new();
    for (id, sold, back) in rows {
        let returned = i32::try_from(back).unwrap_or(sold).min(sold);
        sqlx::query("UPDATE pos_check_lines SET returned_qty = $2 WHERE id = $1 AND returned_qty <> $2")
            .bind(id)
            .bind(returned)
            .execute(&mut *conn)
            .await?;
        if back > i64::from(sold) {
            over.push((id, back));
        }
    }
    Ok(over)
}

pub async fn add_returned(conn: &mut PgConnection, line_id: Uuid, qty: i32) -> AppResult<()> {
    sqlx::query!(
        "UPDATE pos_check_lines SET returned_qty = returned_qty + $2 WHERE id = $1",
        line_id,
        qty
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Строки прежних возвратов по строке продажи.
pub async fn earlier_returns(conn: &mut PgConnection, sale_line_id: Uuid) -> AppResult<Vec<Uuid>> {
    Ok(sqlx::query_scalar!(
        "SELECT id FROM pos_check_lines WHERE original_line_id = $1",
        sale_line_id
    )
    .fetch_all(conn)
    .await?)
}

pub async fn insert_payment(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    check_id: Uuid,
    method: &str,
    amount: i64,
    cash_given: Option<i64>,
    change: Option<i64>,
) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO pos_check_payments (id, tenant_id, check_id, method, amount, cash_given, change)
           VALUES ($1, $2, $3, $4, $5, $6, $7)"#,
        Uuid::now_v7(),
        tenant_id,
        check_id,
        method,
        amount,
        cash_given,
        change
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Устройство, где чек отложен; `None` — отложенного уже нет. Второй, кто его продолжает, ждёт первого.
pub async fn held_device(conn: &mut PgConnection, id: Uuid, store: Uuid) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar(
        "SELECT device_id FROM pos_checks WHERE id = $1 AND store_id = $2 AND status = 'held' FOR UPDATE",
    )
    .bind(id)
    .bind(store)
    .fetch_optional(conn)
    .await?)
}

/// Все товары отложенного чека уже убраны из него с подтверждением (`removed-lines`) после того, как его отложили.
pub async fn held_emptied(conn: &mut PgConnection, id: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT NOT EXISTS (
             SELECT FROM pos_check_lines l JOIN pos_checks c ON c.id = l.check_id
             WHERE l.check_id = $1
             GROUP BY l.sku_id, c.at
             HAVING sum(l.qty) > (SELECT coalesce(sum((a.diff ->> 'qty')::int), 0) FROM audit_log a
                                  WHERE a.entity = 'pos_checks' AND a.entity_id = $1 AND a.action = 'delete'
                                    AND a.at >= c.at AND a.diff ->> 'removed_sku' = l.sku_id::text))",
    )
    .bind(id)
    .fetch_one(conn)
    .await?)
}

pub async fn delete_held(conn: &mut PgConnection, id: Uuid) -> AppResult<u64> {
    Ok(
        sqlx::query!("DELETE FROM pos_checks WHERE id = $1 AND status = 'held'", id)
            .execute(conn)
            .await?
            .rows_affected(),
    )
}

pub async fn delete_held_of_shift(conn: &mut PgConnection, shift_id: Uuid) -> AppResult<u64> {
    Ok(sqlx::query!(
        "DELETE FROM pos_checks WHERE shift_id = $1 AND status = 'held'",
        shift_id
    )
    .execute(conn)
    .await?
    .rows_affected())
}

pub struct NewApproval<'a> {
    pub check_id: Uuid,
    pub kind: &'a str,
    pub sku_id: Uuid,
    pub qty: i32,
    pub discount: i64,
    pub approved_by: Uuid,
    pub confirmed_by: &'a str,
    pub at: DateTime<Utc>,
}

/// Подтверждение товара чека; новое заменяет прежнее.
pub async fn approve(conn: &mut PgConnection, tenant_id: Uuid, a: &NewApproval<'_>) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO pos_approvals (tenant_id, check_id, kind, sku_id, qty, discount, approved_by, confirmed_by, at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (check_id, kind, sku_id) DO UPDATE
           SET qty = $5, discount = $6, approved_by = $7, confirmed_by = $8, at = $9"#,
        tenant_id,
        a.check_id,
        a.kind,
        a.sku_id,
        a.qty,
        a.discount,
        a.approved_by,
        a.confirmed_by,
        a.at
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub struct ApprovalRow {
    pub kind: String,
    pub sku_id: Uuid,
    pub qty: i32,
    pub discount: i64,
    pub approved_by: Uuid,
    pub confirmed_by: String,
}

pub async fn approvals(conn: &mut PgConnection, check_id: Uuid) -> AppResult<Vec<ApprovalRow>> {
    Ok(sqlx::query_as!(
        ApprovalRow,
        "SELECT kind, sku_id, qty, discount, approved_by, confirmed_by FROM pos_approvals WHERE check_id = $1",
        check_id
    )
    .fetch_all(conn)
    .await?)
}

pub struct SummaryRow {
    pub id: Uuid,
    pub kind: String,
    pub number: Option<i32>,
    pub at: DateTime<Utc>,
    pub status: String,
    pub items: i64,
    pub first: String,
    pub returnable: bool,
    pub total: i64,
    pub cashier_first: String,
    pub cashier_last: Option<String>,
    pub shared: bool,
    pub seller_first: Option<String>,
    pub seller_last: Option<String>,
    pub pay: String,
}

/// Чеки смены: история (проведённые) или отложенные.
pub async fn shift_checks(conn: &mut PgConnection, shift_id: Uuid, held: bool) -> AppResult<Vec<SummaryRow>> {
    Ok(sqlx::query_as!(
        SummaryRow,
        r#"SELECT c.id, c.kind, c.number, c.at, c.status,
                  (SELECT count(*) FROM pos_check_lines l WHERE l.check_id = c.id)::bigint AS "items!",
                  coalesce((SELECT concat_ws(' · ', gp.name, gv.label)
                            FROM pos_check_lines gl JOIN skus gk ON gk.id = gl.sku_id JOIN products gp ON gp.id = gk.product_id
                            LEFT JOIN size_values gv ON gv.id = gk.size_value_id
                            WHERE gl.check_id = c.id ORDER BY gl.line_no LIMIT 1), '') AS "first!",
                  (c.kind = 'sale' AND c.status <> 'held' AND EXISTS (
                      SELECT FROM pos_check_lines rl WHERE rl.check_id = c.id AND rl.qty > rl.returned_qty)) AS "returnable!",
                  c.total, cu.first_name AS cashier_first, cu.last_name AS cashier_last,
                  c.share_by IS NOT NULL AS "shared!", su.first_name AS "seller_first?", su.last_name AS "seller_last?",
                  (SELECT CASE WHEN count(DISTINCT p.method) > 1 THEN 'mixed' ELSE COALESCE(min(p.method), '') END
                   FROM pos_check_payments p WHERE p.check_id = c.id) AS "pay!"
           FROM pos_checks c JOIN users cu ON cu.id = c.cashier_id LEFT JOIN users su ON su.id = c.seller_id
           WHERE c.shift_id = $1 AND (c.status = 'held') = $2
           ORDER BY c.at DESC"#,
        shift_id,
        held
    )
    .fetch_all(conn)
    .await?)
}

pub struct ShiftSums {
    pub sales_count: i64,
    pub sales_total: i64,
    pub returns_total: i64,
    pub sales_cash: i64,
    pub sales_card: i64,
    pub returns_cash: i64,
    pub returns_card: i64,
    pub cash_in: i64,
    pub cash_out: i64,
    /// Из них исправления остатка: излишки и недостачи (замечание 1147).
    pub surplus: i64,
    pub shortage: i64,
    pub held: i64,
}

/// Деньги смены: продажи и возвраты по способам оплаты (сдача — уже за вычетом), внесения и изъятия.
pub async fn shift_sums(conn: &mut PgConnection, shift_id: Uuid) -> AppResult<ShiftSums> {
    Ok(sqlx::query_as!(
        ShiftSums,
        r#"SELECT
             (SELECT count(*) FROM pos_checks WHERE shift_id = $1 AND kind = 'sale' AND status <> 'held') AS "sales_count!",
             (SELECT COALESCE(sum(total), 0) FROM pos_checks WHERE shift_id = $1 AND kind = 'sale' AND status <> 'held')::bigint AS "sales_total!",
             (SELECT COALESCE(sum(total), 0) FROM pos_checks WHERE shift_id = $1 AND kind = 'return')::bigint AS "returns_total!",
             (SELECT COALESCE(sum(p.amount), 0) FROM pos_check_payments p JOIN pos_checks c ON c.id = p.check_id
              WHERE c.shift_id = $1 AND c.kind = 'sale' AND p.method = 'cash')::bigint AS "sales_cash!",
             (SELECT COALESCE(sum(p.amount), 0) FROM pos_check_payments p JOIN pos_checks c ON c.id = p.check_id
              WHERE c.shift_id = $1 AND c.kind = 'sale' AND p.method = 'card')::bigint AS "sales_card!",
             (SELECT COALESCE(sum(p.amount), 0) FROM pos_check_payments p JOIN pos_checks c ON c.id = p.check_id
              WHERE c.shift_id = $1 AND c.kind = 'return' AND p.method = 'cash')::bigint AS "returns_cash!",
             (SELECT COALESCE(sum(p.amount), 0) FROM pos_check_payments p JOIN pos_checks c ON c.id = p.check_id
              WHERE c.shift_id = $1 AND c.kind = 'return' AND p.method = 'card')::bigint AS "returns_card!",
             (SELECT COALESCE(sum(amount), 0) FROM cash_operations WHERE shift_id = $1 AND kind = 'in')::bigint AS "cash_in!",
             (SELECT COALESCE(sum(amount), 0) FROM cash_operations WHERE shift_id = $1 AND kind = 'out')::bigint AS "cash_out!",
             (SELECT COALESCE(sum(amount), 0) FROM cash_operations WHERE shift_id = $1 AND kind = 'in' AND adjustment)::bigint AS "surplus!",
             (SELECT COALESCE(sum(amount), 0) FROM cash_operations WHERE shift_id = $1 AND kind = 'out' AND adjustment)::bigint AS "shortage!",
             (SELECT count(*) FROM pos_checks WHERE shift_id = $1 AND status = 'held') AS "held!""#,
        shift_id
    )
    .fetch_one(conn)
    .await?)
}

/// Уже проведённое внесение или изъятие: вид, сумма, причина.
pub async fn cash_op(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<(String, i64, Option<Uuid>)>> {
    Ok(
        sqlx::query_as("SELECT kind, amount, reason_id FROM cash_operations WHERE id = $1")
            .bind(id)
            .fetch_optional(conn)
            .await?,
    )
}

#[allow(clippy::too_many_arguments)]
pub async fn insert_cash_op(
    conn: &mut PgConnection,
    id: Uuid,
    tenant_id: Uuid,
    shift_id: Uuid,
    kind: &str,
    amount: i64,
    reason_id: Uuid,
    comment: Option<&str>,
    user_id: Uuid,
    confirmed_by: &str,
    at: DateTime<Utc>,
) -> AppResult<bool> {
    Ok(sqlx::query!(
        r#"INSERT INTO cash_operations (id, tenant_id, shift_id, kind, amount, reason_id, comment, user_id, confirmed_by, at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (id) DO NOTHING"#,
        id,
        tenant_id,
        shift_id,
        kind,
        amount,
        reason_id,
        comment,
        user_id,
        confirmed_by,
        at
    )
    .execute(conn)
    .await?
    .rows_affected()
        > 0)
}

/// Операция — исправление остатка, а не внесение или изъятие.
pub async fn mark_adjustment(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    sqlx::query("UPDATE cash_operations SET adjustment = true WHERE id = $1")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(())
}

pub struct CloseShift<'a> {
    pub id: Uuid,
    pub at: DateTime<Utc>,
    pub by: Uuid,
    pub cash_expected: i64,
    pub cash_counted: i64,
    pub cash_diff: i64,
    pub cash_next: i64,
    pub diff_reason_id: Option<Uuid>,
    pub diff_comment: Option<&'a str>,
    pub z_sum: Option<i64>,
    pub z_number: Option<&'a str>,
}

pub async fn close_shift(conn: &mut PgConnection, c: &CloseShift<'_>) -> AppResult<()> {
    sqlx::query!(
        r#"UPDATE shifts SET status = 'closed', closed_at = $2, closed_by = $3, cash_expected = $4, cash_counted = $5,
                  cash_diff = $6, cash_next = $7, diff_reason_id = $8, diff_comment = $9, z_sum = $10, z_number = $11
           WHERE id = $1 AND status = 'open'"#,
        c.id,
        c.at,
        c.by,
        c.cash_expected,
        c.cash_counted,
        c.cash_diff,
        c.cash_next,
        c.diff_reason_id,
        c.diff_comment,
        c.z_sum,
        c.z_number
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Причина из справочника нужного вида (`return`, `cash_in`, `cash_out`, `cash_diff`).
pub async fn reason_of(conn: &mut PgConnection, id: Uuid, operation: &str) -> AppResult<Option<String>> {
    Ok(sqlx::query_scalar!(
        "SELECT name FROM reasons WHERE id = $1 AND operation = $2",
        id,
        operation
    )
    .fetch_optional(conn)
    .await?)
}

pub async fn set_fiscal(conn: &mut PgConnection, id: Uuid, fiscal: Option<&str>) -> AppResult<()> {
    sqlx::query!("UPDATE pos_checks SET fiscal_number = $2 WHERE id = $1", id, fiscal)
        .execute(conn)
        .await?;
    Ok(())
}

/// Чек продажи магазина по номеру (скан штрихкода чека, поиск для возврата).
pub async fn sale_by_number(conn: &mut PgConnection, store_id: Uuid, number: i32) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar!(
        "SELECT id FROM pos_checks WHERE store_id = $1 AND kind = 'sale' AND number_is(number, $2) AND status <> 'held'
         ORDER BY number = $2 DESC, at DESC LIMIT 1",
        store_id,
        number
    )
    .fetch_optional(conn)
    .await?)
}

/// Чеки продажи для возврата: номер — с начала («41» → 41, 410, 418…), точный — первым (замечание 327); дата — уточнитель.
pub async fn search_sales(
    conn: &mut PgConnection,
    store_id: Uuid,
    number: Option<i32>,
    date: Option<chrono::NaiveDate>,
    phone: Option<&str>,
) -> AppResult<Vec<SummaryRow>> {
    Ok(sqlx::query_as!(
        SummaryRow,
        r#"SELECT c.id, c.kind, c.number, c.at, c.status,
                  (SELECT count(*) FROM pos_check_lines l WHERE l.check_id = c.id)::bigint AS "items!",
                  coalesce((SELECT concat_ws(' · ', gp.name, gv.label)
                            FROM pos_check_lines gl JOIN skus gk ON gk.id = gl.sku_id JOIN products gp ON gp.id = gk.product_id
                            LEFT JOIN size_values gv ON gv.id = gk.size_value_id
                            WHERE gl.check_id = c.id ORDER BY gl.line_no LIMIT 1), '') AS "first!",
                  (c.kind = 'sale' AND c.status <> 'held' AND EXISTS (
                      SELECT FROM pos_check_lines rl WHERE rl.check_id = c.id AND rl.qty > rl.returned_qty)) AS "returnable!",
                  c.total, cu.first_name AS cashier_first, cu.last_name AS cashier_last,
                  c.share_by IS NOT NULL AS "shared!", su.first_name AS "seller_first?", su.last_name AS "seller_last?",
                  (SELECT CASE WHEN count(DISTINCT p.method) > 1 THEN 'mixed' ELSE COALESCE(min(p.method), '') END
                   FROM pos_check_payments p WHERE p.check_id = c.id) AS "pay!"
           FROM pos_checks c JOIN users cu ON cu.id = c.cashier_id LEFT JOIN users su ON su.id = c.seller_id
           JOIN tenants t ON t.id = c.tenant_id
           WHERE c.store_id = $1 AND c.kind = 'sale' AND c.status <> 'held'
             AND ($2::int IS NULL OR number_starts(c.number, $2))
             AND ($3::date IS NULL OR (c.at AT TIME ZONE t.timezone)::date = $3)
             AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM customers cs WHERE cs.id = c.customer_id
                                                AND cs.phone LIKE '%' || $4::text))
           ORDER BY number_is(c.number, $2) DESC NULLS LAST, c.at DESC
           LIMIT 100"#,
        store_id,
        number,
        date,
        phone
    )
    .fetch_all(conn)
    .await?)
}

/// Z-отчёт закрытой смены дописывается позже (ADR-0040 п. 1).
pub async fn set_z(
    conn: &mut PgConnection,
    shift_id: Uuid,
    z_sum: Option<i64>,
    z_number: Option<&str>,
) -> AppResult<u64> {
    Ok(sqlx::query!(
        "UPDATE shifts SET z_sum = $2, z_number = $3 WHERE id = $1 AND status = 'closed'",
        shift_id,
        z_sum,
        z_number
    )
    .execute(conn)
    .await?
    .rows_affected())
}

pub struct LinkedRow {
    pub id: Uuid,
    pub number: Option<i32>,
    pub at: DateTime<Utc>,
    pub total: i64,
}

/// Возвраты по чеку продажи (окно чека, замечание 287).
pub async fn returns_of(conn: &mut PgConnection, check_id: Uuid) -> AppResult<Vec<LinkedRow>> {
    Ok(sqlx::query_as!(
        LinkedRow,
        r#"SELECT id, number, at, total FROM pos_checks
           WHERE original_check_id = $1 AND kind = 'return' AND status <> 'held'
           ORDER BY at"#,
        check_id
    )
    .fetch_all(conn)
    .await?)
}

/// Сколько по чеку продажи уже вернули на карту.
pub async fn returned_by_card(conn: &mut PgConnection, sale_id: Uuid) -> AppResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT COALESCE(sum(p.amount), 0)::bigint FROM pos_check_payments p JOIN pos_checks c ON c.id = p.check_id
         WHERE c.original_check_id = $1 AND c.kind = 'return' AND p.method = 'card'",
    )
    .bind(sale_id)
    .fetch_one(conn)
    .await?)
}

#[derive(sqlx::FromRow)]
pub struct EventRow {
    pub at: DateTime<Utc>,
    pub action: String,
    pub confirmed_by: String,
    pub kind: Option<String>,
    pub fiscal_number: Option<String>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
}

/// «История» чека: проведение, № фискального чека, печать копий — из журнала действий.
pub async fn history(conn: &mut PgConnection, check_id: Uuid) -> AppResult<Vec<EventRow>> {
    Ok(sqlx::query_as(
        "SELECT a.at, a.action, CASE WHEN a.diff->>'face' = 'true' THEN 'face' ELSE a.confirmed_by END AS confirmed_by,
                a.diff->>'kind' AS kind, a.diff->>'fiscal_number' AS fiscal_number,
                u.first_name, u.last_name
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.entity = 'pos_checks' AND a.entity_id = $1
           AND (a.action IN ('create', 'print') OR a.diff ? 'fiscal_number')
         ORDER BY a.at",
    )
    .bind(check_id)
    .fetch_all(conn)
    .await?)
}

pub struct PersonRow {
    pub first_name: String,
    pub last_name: Option<String>,
    pub role_name: String,
}

/// Имя и роль сотрудника — для «✓ Имя» в окне открытия смены и выбора продавца бейджем.
pub async fn person(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Option<PersonRow>> {
    Ok(sqlx::query_as!(
        PersonRow,
        r#"SELECT u.first_name, u.last_name, r.name AS role_name
           FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1"#,
        user_id
    )
    .fetch_optional(conn)
    .await?)
}
