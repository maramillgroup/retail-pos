//! Запросы модуля: свои таблицы `expenses`, `expense_plans`, `expense_plan_months`,
//! `month_closings`; чеки, изъятия и списания — только чтение (ТЗ §3.7).

use chrono::{DateTime, NaiveDate, NaiveDateTime, Utc};
use platform::AppResult;
use serde_json::Value;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

/// Сегодня по часам магазина.
pub async fn today(conn: &mut PgConnection) -> AppResult<NaiveDate> {
    Ok(
        sqlx::query_scalar("SELECT (now() AT TIME ZONE timezone)::date FROM tenants WHERE id = app_tenant()")
            .fetch_one(conn)
            .await?,
    )
}

#[derive(FromRow, Clone)]
pub struct Row {
    pub id: Uuid,
    pub source: String,
    pub date: NaiveDate,
    pub month: NaiveDate,
    pub category_id: Option<Uuid>,
    pub category: String,
    pub amount: i64,
    pub method: Option<String>,
    pub comment: Option<String>,
    pub receipt_id: Option<Uuid>,
    pub receipt_number: Option<i32>,
    pub receipt_date: Option<NaiveDate>,
    pub supplier: Option<String>,
    pub source_number: Option<i32>,
    pub source_id: Option<Uuid>,
    pub author_first: Option<String>,
    pub author_last: Option<String>,
    pub photo_id: Option<Uuid>,
}

#[derive(Default)]
pub struct Filter<'a> {
    pub id: Option<Uuid>,
    pub from: Option<NaiveDate>,
    pub to: Option<NaiveDate>,
    pub month: Option<NaiveDate>,
    /// Пусто — любые.
    pub categories: &'a [Uuid],
    pub methods: &'a [String],
    pub q: Option<&'a str>,
    /// Списания — себестоимость товара: только с правом видеть закупочные цены (решение 112).
    pub writeoffs: bool,
}

/// Расходы трёх источников одним списком: записанные в «Деньгах», изъятия из кассы под статью, списания.
pub async fn rows(conn: &mut PgConnection, store: Uuid, f: &Filter<'_>) -> AppResult<Vec<Row>> {
    Ok(sqlx::query_as(
        "WITH a AS (
            SELECT e.id, e.source, e.expense_date AS date, e.for_month AS month, c.id AS category_id, c.name AS category,
                   e.amount, e.method, e.comment, d.id AS receipt_id, d.number AS receipt_number, d.doc_date AS receipt_date,
                   s.name AS supplier, NULL::int AS source_number, NULL::uuid AS source_id,
                   u.first_name AS author_first, u.last_name AS author_last, e.attachment_file_id AS photo_id, e.created_at AS at
            FROM expenses e JOIN expense_categories c ON c.id = e.category_id
                 LEFT JOIN documents d ON d.id = e.receipt_doc_id LEFT JOIN suppliers s ON s.id = d.supplier_id
                 LEFT JOIN users u ON u.id = e.created_by
            WHERE e.store_id = $1
            UNION ALL
            SELECT o.id, 'cash_out', (o.at AT TIME ZONE t.timezone)::date, date_trunc('month', o.at AT TIME ZONE t.timezone)::date,
                   c.id, c.name, o.amount, 'cash',
                   concat_ws(' · ', w.first_name || coalesce(' ' || left(w.last_name, 1) || '.', ''), coalesce(o.comment, r.name)), NULL, NULL, NULL, NULL,
                   sh.number, sh.id, u.first_name, u.last_name, NULL, o.at
            FROM cash_operations o JOIN reasons r ON r.id = o.reason_id JOIN expense_categories c ON c.id = r.expense_category_id
                 JOIN shifts sh ON sh.id = o.shift_id JOIN tenants t ON t.id = o.tenant_id LEFT JOIN users u ON u.id = o.user_id
                 LEFT JOIN users w ON w.id = o.staff_id
            WHERE o.kind = 'out' AND o.expense_id IS NULL AND sh.store_id = $1
            UNION ALL
            SELECT d.id, CASE WHEN d.parent_doc_id IS NULL THEN 'writeoff' ELSE 'inventory' END, d.doc_date,
                   date_trunc('month', d.doc_date)::date, c.id, coalesce(c.name, $10), d.total_cost, NULL,
                   (SELECT string_agg(DISTINCT coalesce(l.reason_text, rs.name), ', ')
                    FROM document_lines l LEFT JOIN reasons rs ON rs.id = l.reason_id WHERE l.document_id = d.id),
                   NULL, NULL, NULL, NULL, coalesce(p.number, d.number), coalesce(p.id, d.id), u.first_name, u.last_name, NULL, d.posted_at
            FROM documents d LEFT JOIN documents p ON p.id = d.parent_doc_id
                 LEFT JOIN expense_categories c ON c.pnl_group = 'writeoff' AND c.is_system
                 LEFT JOIN users u ON u.id = d.posted_by
            WHERE $9 AND d.store_id = $1 AND d.doc_type = 'writeoff' AND d.status = 'posted' AND d.total_cost > 0
         )
         SELECT * FROM a
         WHERE ($2::uuid IS NULL OR id = $2) AND ($3::date IS NULL OR date >= $3) AND ($4::date IS NULL OR date <= $4)
           AND ($5::date IS NULL OR month = $5) AND (cardinality($6::uuid[]) = 0 OR category_id = ANY($6))
           AND (cardinality($7::text[]) = 0 OR method = ANY($7))
           AND ($8::text IS NULL OR app_match(concat_ws(' ', category, comment, supplier), '', $8))
         ORDER BY date DESC, at DESC, id",
    )
    .bind(store)
    .bind(f.id)
    .bind(f.from)
    .bind(f.to)
    .bind(f.month)
    .bind(f.categories)
    .bind(f.methods)
    .bind(f.q)
    .bind(f.writeoffs)
    .bind(i18n::tr("doc-writeoff"))
    .fetch_all(conn)
    .await?)
}

/// Расход, записанный в «Деньгах», — с блокировкой до конца транзакции.
#[derive(FromRow, Clone)]
pub struct Stored {
    pub id: Uuid,
    pub expense_date: NaiveDate,
    pub for_month: NaiveDate,
    pub category_id: Uuid,
    pub amount: i64,
    pub method: String,
    pub cash_operation_id: Option<Uuid>,
    pub receipt_doc_id: Option<Uuid>,
    pub residual_month: Option<NaiveDate>,
    pub delivery_residual: i64,
    pub source: String,
    pub version: i32,
}

pub async fn stored(conn: &mut PgConnection, store: Uuid, id: Uuid) -> AppResult<Option<Stored>> {
    Ok(sqlx::query_as(
        "SELECT id, expense_date, for_month, category_id, amount, method, cash_operation_id, receipt_doc_id, residual_month,
                delivery_residual, source, version
         FROM expenses WHERE id = $1 AND store_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(store)
    .fetch_optional(conn)
    .await?)
}

pub struct Save<'a> {
    pub id: Uuid,
    pub tenant: Uuid,
    pub store: Uuid,
    pub user: Uuid,
    pub date: NaiveDate,
    pub month: NaiveDate,
    pub category: Uuid,
    pub amount: i64,
    pub method: &'a str,
    pub cash_op: Option<Uuid>,
    pub receipt: Option<Uuid>,
    pub to_cogs: i64,
    pub residual: i64,
    pub residual_month: Option<NaiveDate>,
    pub comment: Option<&'a str>,
    pub photo: Option<Uuid>,
    pub currency: &'a str,
    /// `manual` / `payroll` и запись зарплаты, из которой создан.
    pub source: &'a str,
    pub source_id: Option<Uuid>,
}

/// Новый расход или новая версия прежнего.
pub async fn save(conn: &mut PgConnection, s: &Save<'_>) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO expenses (id, tenant_id, store_id, expense_date, for_month, category_id, amount, method, cash_operation_id,
                               receipt_doc_id, delivery_to_cogs, delivery_residual, residual_month, comment,
                               attachment_file_id, currency, created_by, updated_by, source, source_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17, $18, $19)
         ON CONFLICT (id) DO UPDATE SET expense_date = $4, for_month = $5, category_id = $6, amount = $7, method = $8,
                cash_operation_id = $9, receipt_doc_id = $10, delivery_to_cogs = $11, delivery_residual = $12,
                residual_month = $13, comment = $14, attachment_file_id = $15, updated_by = $17, updated_at = now(),
                version = expenses.version + 1",
    )
    .bind(s.id)
    .bind(s.tenant)
    .bind(s.store)
    .bind(s.date)
    .bind(s.month)
    .bind(s.category)
    .bind(s.amount)
    .bind(s.method)
    .bind(s.cash_op)
    .bind(s.receipt)
    .bind(s.to_cogs)
    .bind(s.residual)
    .bind(s.residual_month)
    .bind(s.comment)
    .bind(s.photo)
    .bind(s.currency)
    .bind(s.user)
    .bind(s.source)
    .bind(s.source_id)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn delete(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    sqlx::query("DELETE FROM expenses WHERE id = $1")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(())
}

#[derive(FromRow)]
pub struct EventRow {
    pub at: DateTime<Utc>,
    pub action: String,
    pub first: Option<String>,
    pub last: Option<String>,
    pub diff: Option<Value>,
}

pub async fn events(conn: &mut PgConnection, id: Uuid) -> AppResult<Vec<EventRow>> {
    Ok(sqlx::query_as(
        "SELECT a.at, a.action, u.first_name AS first, u.last_name AS last, a.diff
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.entity = 'expenses' AND a.entity_id = $1 ORDER BY a.at DESC",
    )
    .bind(id)
    .fetch_all(conn)
    .await?)
}

/// Проведённые приёмки, к которым можно привязать доставку, новые сверху.
pub async fn receipts(conn: &mut PgConnection, store: Uuid) -> AppResult<Vec<(Uuid, i32, NaiveDate, Option<String>)>> {
    Ok(sqlx::query_as(
        "SELECT d.id, d.number, d.doc_date, s.name FROM documents d LEFT JOIN suppliers s ON s.id = d.supplier_id
         WHERE d.store_id = $1 AND d.doc_type = 'receipt' AND d.status = 'posted' ORDER BY d.doc_date DESC, d.number DESC LIMIT 200",
    )
    .bind(store)
    .fetch_all(conn)
    .await?)
}

#[derive(FromRow)]
pub struct Plan {
    pub id: Uuid,
    pub category_id: Uuid,
    pub category: String,
    pub amount: i64,
    pub method: String,
    pub comment: Option<String>,
    pub day: i16,
    pub since: NaiveDate,
}

pub async fn plans(conn: &mut PgConnection, store: Uuid) -> AppResult<Vec<Plan>> {
    Ok(sqlx::query_as(
        "SELECT p.id, p.category_id, c.name AS category, p.amount, p.method, p.comment, p.day, p.since
         FROM expense_plans p JOIN expense_categories c ON c.id = p.category_id
         WHERE p.store_id = $1 AND p.stopped_at IS NULL ORDER BY p.day, c.name",
    )
    .bind(store)
    .fetch_all(conn)
    .await?)
}

/// На какие месяцы напоминание уже отвечено.
pub async fn plan_done(conn: &mut PgConnection, store: Uuid) -> AppResult<Vec<(Uuid, NaiveDate)>> {
    Ok(sqlx::query_as(
        "SELECT m.plan_id, m.month FROM expense_plan_months m JOIN expense_plans p ON p.id = m.plan_id WHERE p.store_id = $1",
    )
    .bind(store)
    .fetch_all(conn)
    .await?)
}

/// Ответ на напоминание; `false` — за этот месяц уже ответили.
pub async fn answer_plan(
    conn: &mut PgConnection,
    tenant: Uuid,
    plan: Uuid,
    month: NaiveDate,
    expense: Option<Uuid>,
) -> AppResult<bool> {
    Ok(sqlx::query(
        "INSERT INTO expense_plan_months (plan_id, month, tenant_id, expense_id)
         SELECT id, $2, $3, $4 FROM expense_plans WHERE id = $1 ON CONFLICT DO NOTHING",
    )
    .bind(plan)
    .bind(month)
    .bind(tenant)
    .bind(expense)
    .execute(conn)
    .await?
    .rows_affected()
        > 0)
}

#[derive(FromRow)]
pub struct Closing {
    pub month: NaiveDate,
    pub closed_at: DateTime<Utc>,
    pub pnl_snapshot: Value,
}

pub async fn closings(conn: &mut PgConnection, store: Uuid) -> AppResult<Vec<Closing>> {
    Ok(
        sqlx::query_as("SELECT month, closed_at, pnl_snapshot FROM month_closings WHERE store_id = $1 ORDER BY month")
            .bind(store)
            .fetch_all(conn)
            .await?,
    )
}

/// Самый ранний месяц, в котором в магазине что-то было.
pub async fn first_month(conn: &mut PgConnection, store: Uuid) -> AppResult<Option<NaiveDate>> {
    Ok(sqlx::query_scalar(
        "SELECT date_trunc('month', min(d))::date FROM (
            SELECT min((c.at AT TIME ZONE t.timezone)::date) AS d FROM pos_checks c JOIN tenants t ON t.id = c.tenant_id
             WHERE c.store_id = $1 AND c.status <> 'held'
            UNION ALL SELECT min(for_month) FROM expenses WHERE store_id = $1
            UNION ALL SELECT min(doc_date) FROM documents WHERE store_id = $1 AND status = 'posted') x",
    )
    .bind(store)
    .fetch_one(conn)
    .await?)
}

#[derive(FromRow)]
pub struct Checks {
    pub sales: i64,
    pub returns: i64,
    pub sales_cost: i64,
    pub returns_cost: i64,
}

/// Отрезок по часам магазина: `from` входит, `to` — нет; `channel` — только продажи этого канала.
#[derive(Clone, Copy)]
pub struct Range<'a> {
    pub store: Uuid,
    pub from: NaiveDateTime,
    pub to: NaiveDateTime,
    pub channel: Option<&'a str>,
}

/// Чеки за отрезок (ТЗ §7.4).
pub async fn checks(conn: &mut PgConnection, r: Range<'_>) -> AppResult<Checks> {
    Ok(sqlx::query_as(
        "SELECT coalesce(sum(c.total) FILTER (WHERE c.kind = 'sale'), 0)::bigint AS sales,
                coalesce(sum(c.total) FILTER (WHERE c.kind = 'return'), 0)::bigint AS returns,
                coalesce(sum(c.cost_total) FILTER (WHERE c.kind = 'sale'), 0)::bigint AS sales_cost,
                coalesce(sum(c.cost_total) FILTER (WHERE c.kind = 'return'), 0)::bigint AS returns_cost
         FROM pos_checks c JOIN tenants t ON t.id = c.tenant_id
         WHERE c.store_id = $1 AND c.status <> 'held' AND c.at >= $2::timestamp AT TIME ZONE t.timezone
           AND c.at < $3::timestamp AT TIME ZONE t.timezone AND ($4::text IS NULL OR c.channel = $4)",
    )
    .bind(r.store)
    .bind(r.from)
    .bind(r.to)
    .bind(r.channel)
    .fetch_one(conn)
    .await?)
}

/// Чеков продажи за дни и скидки в них; `to` не входит.
pub async fn sale_checks(
    conn: &mut PgConnection,
    store: Uuid,
    from: NaiveDate,
    to: NaiveDate,
) -> AppResult<(i64, i64)> {
    Ok(sqlx::query_as(
        "SELECT count(*), coalesce(sum(c.discount_total), 0)::bigint FROM pos_checks c JOIN tenants t ON t.id = c.tenant_id
         WHERE c.store_id = $1 AND c.kind = 'sale' AND c.status <> 'held' AND c.at >= $2::timestamp AT TIME ZONE t.timezone
           AND c.at < $3::timestamp AT TIME ZONE t.timezone",
    )
    .bind(store)
    .bind(from)
    .bind(to)
    .fetch_one(conn)
    .await?)
}

/// Выручка за пары из партий «закупка не указана» (ADR-0028 п. 4) по товарам, возвраты — с минусом.
pub async fn without_cost(conn: &mut PgConnection, r: Range<'_>) -> AppResult<Vec<(Uuid, i64)>> {
    Ok(sqlx::query_as(
        "SELECT k.product_id, sum(round(l.amount::numeric * -m.qty / l.qty))::bigint
         FROM pos_checks c JOIN tenants t ON t.id = c.tenant_id JOIN pos_check_lines l ON l.check_id = c.id
              JOIN skus k ON k.id = l.sku_id
              JOIN stock_moves m ON m.source_line_id = l.id JOIN batches b ON b.id = m.batch_id
         WHERE NOT b.cost_known AND c.store_id = $1 AND c.status <> 'held' AND c.at >= $2::timestamp AT TIME ZONE t.timezone
           AND c.at < $3::timestamp AT TIME ZONE t.timezone AND ($4::text IS NULL OR c.channel = $4)
         GROUP BY k.product_id",
    )
    .bind(r.store)
    .bind(r.from)
    .bind(r.to)
    .bind(r.channel)
    .fetch_all(conn)
    .await?)
}

/// Доля доставки на уже проданное — в себестоимость. День — дата расхода внутри месяца, к которому он отнесён: дни
/// складываются в месяц, а месяц совпадает с «Прибылью» (ADR-0071). Доставка от канала продажи не зависит.
pub async fn delivery_to_cogs(conn: &mut PgConnection, store: Uuid, from: NaiveDate, to: NaiveDate) -> AppResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT coalesce(sum(delivery_to_cogs), 0)::bigint FROM expenses
         WHERE store_id = $1 AND delivery_to_cogs > 0
           AND least(greatest(expense_date, for_month), (for_month + interval '1 month - 1 day')::date) >= $2
           AND least(greatest(expense_date, for_month), (for_month + interval '1 month - 1 day')::date) < $3",
    )
    .bind(store)
    .bind(from)
    .bind(to)
    .fetch_one(conn)
    .await?)
}

/// Доставка на пары, которые другой компьютер продал или списал, ещё не зная о ней (ADR-0067): в расходе при привязке их
/// доли нет, в продаже — тоже. Относится ко дню последней доставки партии (день — как в `delivery_to_cogs`); доставку уже
/// убрали — ко дню последней продажи. Продажу закрытого месяца отнесли к партии, которая пришла позже (ADR-0091): чек
/// прежний, разница себестоимости — в день приёмки. `to` не входит; дни складываются в месяц.
pub async fn late_delivery(conn: &mut PgConnection, store: Uuid, from: NaiveDate, to: NaiveDate) -> AppResult<i64> {
    Ok(sqlx::query_scalar(
        "WITH seen AS (
             SELECT b.id, sum(m.qty::bigint * b.unit_cost_total - m.cost_amount) AS missing,
                    max(greatest(m.at, b.received_at)) FILTER (WHERE m.qty < 0) AS at
             FROM batches b JOIN stock_moves m ON m.batch_id = b.id
             WHERE b.store_id = $1 AND m.cost_amount <> m.qty::bigint * b.unit_cost_total GROUP BY b.id),
         bound AS (
             SELECT d.batch_id AS id, sum(d.qty::bigint * d.unit_extra) AS left_cost,
                    max(least(greatest(e.expense_date, e.for_month), (e.for_month + interval '1 month - 1 day')::date)) AS day
             FROM batch_deliveries d JOIN expenses e ON e.id = d.expense_id WHERE e.store_id = $1 GROUP BY d.batch_id),
         late AS (
             SELECT coalesce(bound.left_cost, 0) - coalesce(seen.missing, 0) AS amount,
                    coalesce(bound.day, (SELECT (seen.at AT TIME ZONE t.timezone)::date
                                         FROM stores s JOIN tenants t ON t.id = s.tenant_id WHERE s.id = $1)) AS day
             FROM seen FULL JOIN bound USING (id))
         SELECT coalesce(sum(amount), 0)::bigint FROM late WHERE day >= $2 AND day < $3",
    )
    .bind(store)
    .bind(from)
    .bind(to)
    .fetch_one(conn)
    .await?)
}

/// Себестоимость проведённых списаний (с недостачами) по дате документа; `to` не входит.
pub async fn writeoffs(conn: &mut PgConnection, store: Uuid, from: NaiveDate, to: NaiveDate) -> AppResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT coalesce(sum(total_cost), 0)::bigint FROM documents
         WHERE store_id = $1 AND doc_type = 'writeoff' AND status = 'posted' AND doc_date >= $2 AND doc_date < $3",
    )
    .bind(store)
    .bind(from)
    .bind(to)
    .fetch_one(conn)
    .await?)
}

/// Неделимые остатки доставки месяца по статьям расходов.
pub async fn residuals(conn: &mut PgConnection, store: Uuid, month: NaiveDate) -> AppResult<Vec<(Uuid, String, i64)>> {
    Ok(sqlx::query_as(
        "SELECT c.id, c.name, sum(e.delivery_residual)::bigint FROM expenses e JOIN expense_categories c ON c.id = e.category_id
         WHERE e.store_id = $1 AND e.residual_month = $2 GROUP BY c.id, c.name HAVING sum(e.delivery_residual) <> 0",
    )
    .bind(store)
    .bind(month)
    .fetch_all(conn)
    .await?)
}

/// Зарплата месяца перед его закрытием (таблицы модуля staff, только чтение): `open` — схемы оплаты есть, а месяц зарплаты
/// не закрыт; `unpaid` — закрыт, но кому-то должны. Зарплату в программе не считают — `None`.
pub async fn payroll_left(conn: &mut PgConnection, month: NaiveDate) -> AppResult<Option<&'static str>> {
    let (closed, used, unpaid): (bool, bool, bool) = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM payroll_closings WHERE month = $1),
                EXISTS (SELECT 1 FROM pay_schemes WHERE valid_from < ($1::date + interval '1 month')::date),
                EXISTS (SELECT 1 FROM payroll_entries WHERE month <= $1 GROUP BY user_id HAVING sum(amount) > 0)",
    )
    .bind(month)
    .fetch_one(conn)
    .await?;
    Ok(match (closed, used, unpaid) {
        (false, true, _) => Some("open"),
        (true, _, true) => Some("unpaid"),
        _ => None,
    })
}
