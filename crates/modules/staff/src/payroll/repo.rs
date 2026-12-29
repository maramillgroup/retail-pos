//! Запросы табеля и зарплаты. Свои таблицы: `pay_schemes`, `timesheet_days`, `payroll_entries`, `payroll_closings`;
//! отметки о работе, чеки и изъятия из кассы — только чтение (ТЗ §3.7). Дни — по часам магазина.

use chrono::{DateTime, NaiveDate, NaiveTime, Utc};
use platform::AppResult;
use serde_json::Value;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

pub async fn today(conn: &mut PgConnection) -> AppResult<NaiveDate> {
    Ok(
        sqlx::query_scalar("SELECT (now() AT TIME ZONE timezone)::date FROM tenants WHERE id = app_tenant()")
            .fetch_one(conn)
            .await?,
    )
}

/// Расчёт, закрытие месяца и всё, что его меняет, — по очереди.
pub async fn lock(conn: &mut PgConnection) -> AppResult<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('payroll:' || app_tenant()::text, 0))")
        .execute(conn)
        .await?;
    Ok(())
}

#[derive(FromRow, Clone)]
pub struct Person {
    pub user_id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    pub role_id: Uuid,
    pub role_name: String,
    pub is_owner: bool,
    pub position: Option<String>,
    pub hired_at: Option<NaiveDate>,
    /// День закрытия доступа: с него оклад не идёт.
    pub closed_on: Option<NaiveDate>,
}

pub async fn people(conn: &mut PgConnection) -> AppResult<Vec<Person>> {
    Ok(sqlx::query_as(
        "SELECT u.id AS user_id, u.first_name, u.last_name, u.role_id, r.name AS role_name, r.code = 'owner' AS is_owner,
                p.position, p.hired_at, (u.access_closed_at AT TIME ZONE t.timezone)::date AS closed_on
         FROM users u JOIN roles r ON r.id = u.role_id JOIN tenants t ON t.id = u.tenant_id
              LEFT JOIN staff_profiles p ON p.user_id = u.id
         ORDER BY u.first_name, u.last_name NULLS FIRST, u.id",
    )
    .fetch_all(conn)
    .await?)
}

/// Отработанное по отметкам на смене за день, в котором сотрудник начал работу. Без связи он мог быть на смене сразу на
/// двух кассах (ADR-0063): общее время считается один раз.
#[derive(FromRow)]
pub struct WorkRow {
    pub user_id: Uuid,
    pub day: NaiveDate,
    pub minutes: i32,
    pub open: bool,
}

pub async fn work(conn: &mut PgConnection, from: NaiveDate, to: NaiveDate) -> AppResult<Vec<WorkRow>> {
    Ok(sqlx::query_as(
        "WITH m AS (
            SELECT s.user_id, (s.started_at AT TIME ZONE t.timezone)::date AS day, s.started_at, s.ended_at
            FROM work_marks s JOIN tenants t ON t.id = s.tenant_id
            WHERE s.started_at >= $1::timestamp AT TIME ZONE t.timezone
              AND s.started_at < ($2::date + 1)::timestamp AT TIME ZONE t.timezone
         ), d AS (
            SELECT user_id, day, bool_or(ended_at IS NULL) AS open,
                   range_agg(tstzrange(started_at, greatest(coalesce(ended_at, now()), started_at))) AS spans
            FROM m GROUP BY 1, 2
         )
         SELECT d.user_id, d.day, d.open,
                (coalesce((SELECT sum(extract(epoch FROM upper(x) - lower(x))) FROM unnest(d.spans) x), 0) / 60)::int AS minutes
         FROM d",
    )
    .bind(from)
    .bind(to)
    .fetch_all(conn)
    .await?)
}

#[derive(FromRow)]
pub struct MarkRow {
    pub from: String,
    pub to: Option<String>,
}

pub async fn marks(conn: &mut PgConnection, user: Uuid, day: NaiveDate) -> AppResult<Vec<MarkRow>> {
    Ok(sqlx::query_as(
        "SELECT to_char(s.started_at AT TIME ZONE t.timezone, 'HH24:MI') AS from,
                to_char(s.ended_at AT TIME ZONE t.timezone, CASE WHEN (s.ended_at AT TIME ZONE t.timezone)::date > $2
                        THEN 'DD.MM.YYYY HH24:MI' ELSE 'HH24:MI' END) AS to
         FROM work_marks s JOIN tenants t ON t.id = s.tenant_id
         WHERE s.user_id = $1 AND (s.started_at AT TIME ZONE t.timezone)::date = $2 ORDER BY s.started_at",
    )
    .bind(user)
    .bind(day)
    .fetch_all(conn)
    .await?)
}

#[derive(FromRow, Clone)]
pub struct FixRow {
    pub user_id: Uuid,
    pub day: NaiveDate,
    pub kind: String,
    pub started_at: Option<NaiveTime>,
    pub ended_at: Option<NaiveTime>,
    pub reason: String,
    pub updated_at: DateTime<Utc>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
}

/// Исправленные дни; `user` пусто — всех сотрудников.
pub async fn fixes(
    conn: &mut PgConnection,
    user: Option<Uuid>,
    from: NaiveDate,
    to: NaiveDate,
) -> AppResult<Vec<FixRow>> {
    Ok(sqlx::query_as(
        "SELECT d.user_id, d.day, d.kind, d.started_at, d.ended_at, d.reason, d.updated_at, u.first_name, u.last_name
         FROM timesheet_days d LEFT JOIN users u ON u.id = d.updated_by
         WHERE d.day BETWEEN $1 AND $2 AND ($3::uuid IS NULL OR d.user_id = $3)",
    )
    .bind(from)
    .bind(to)
    .bind(user)
    .fetch_all(conn)
    .await?)
}

pub struct SaveFix<'a> {
    pub tenant: Uuid,
    pub user: Uuid,
    pub day: NaiveDate,
    pub kind: &'a str,
    pub from: Option<NaiveTime>,
    pub to: Option<NaiveTime>,
    pub reason: &'a str,
    pub by: Uuid,
}

pub async fn save_fix(conn: &mut PgConnection, f: &SaveFix<'_>) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO timesheet_days (user_id, day, tenant_id, kind, started_at, ended_at, reason, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (user_id, day) DO UPDATE SET kind = $4, started_at = $5, ended_at = $6, reason = $7,
                updated_by = $8, updated_at = now()",
    )
    .bind(f.user)
    .bind(f.day)
    .bind(f.tenant)
    .bind(f.kind)
    .bind(f.from)
    .bind(f.to)
    .bind(f.reason)
    .bind(f.by)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn drop_fix(conn: &mut PgConnection, user: Uuid, day: NaiveDate) -> AppResult<()> {
    sqlx::query("DELETE FROM timesheet_days WHERE user_id = $1 AND day = $2")
        .bind(user)
        .bind(day)
        .execute(conn)
        .await?;
    Ok(())
}

/// Продажи продавца за день по категориям, возвраты — с минусом у того же продавца. Общая продажа (ADR-0080) —
/// долями у всех, кто работал в этот день.
#[derive(FromRow)]
pub struct SaleRow {
    pub seller_id: Option<Uuid>,
    pub day: NaiveDate,
    pub category_id: Uuid,
    pub amount: i64,
}

pub async fn sales(conn: &mut PgConnection, from: NaiveDate, to: NaiveDate) -> AppResult<Vec<SaleRow>> {
    Ok(sqlx::query_as(
        "SELECT w.user_id AS seller_id, (c.at AT TIME ZONE t.timezone)::date AS day, p.category_id,
                sum(CASE WHEN c.kind = 'sale' THEN 1 ELSE -1 END * share_of(l.amount, w.k, w.n))::bigint AS amount
         FROM pos_checks c JOIN tenants t ON t.id = c.tenant_id JOIN pos_check_sellers w ON w.check_id = c.id
              JOIN pos_check_lines l ON l.check_id = c.id
              JOIN skus k ON k.id = l.sku_id JOIN products p ON p.id = k.product_id
         WHERE c.status <> 'held' AND c.at >= $1::timestamp AT TIME ZONE t.timezone
           AND c.at < ($2::date + 1)::timestamp AT TIME ZONE t.timezone
         GROUP BY 1, 2, 3",
    )
    .bind(from)
    .bind(to)
    .fetch_all(conn)
    .await?)
}

#[derive(FromRow, Clone)]
pub struct SchemeRow {
    pub id: Uuid,
    pub user_id: Uuid,
    pub valid_from: NaiveDate,
    pub shift_rate: Option<i64>,
    pub hour_rate: Option<i64>,
    pub monthly_salary: Option<i64>,
    pub percent_bp: Option<i32>,
    pub percent_base: String,
    pub plan_amount: Option<i64>,
    pub plan_bonus: Option<i64>,
    pub plan_percent_bp: Option<i32>,
    pub goods_percent_bp: Option<i32>,
    pub goods_categories: Vec<Uuid>,
}

/// Схемы по дате начала; две с одной датой (с двух компьютеров) — последней идёт записанная позже.
pub async fn schemes(conn: &mut PgConnection, user: Option<Uuid>) -> AppResult<Vec<SchemeRow>> {
    Ok(sqlx::query_as(
        "SELECT id, user_id, valid_from, shift_rate, hour_rate, monthly_salary, percent_bp, percent_base, plan_amount,
                plan_bonus, plan_percent_bp, goods_percent_bp, goods_categories
         FROM pay_schemes WHERE $1::uuid IS NULL OR user_id = $1 ORDER BY valid_from, created_at, id",
    )
    .bind(user)
    .fetch_all(conn)
    .await?)
}

/// Записать схему вместо другой с той же датой начала.
pub async fn save_scheme(conn: &mut PgConnection, tenant: Uuid, s: &SchemeRow, by: Uuid) -> AppResult<()> {
    sqlx::query("DELETE FROM pay_schemes WHERE user_id = $1 AND valid_from = $2 AND id <> $3")
        .bind(s.user_id)
        .bind(s.valid_from)
        .bind(s.id)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "INSERT INTO pay_schemes (id, tenant_id, user_id, valid_from, shift_rate, hour_rate, monthly_salary, percent_bp,
                                  percent_base, plan_amount, plan_bonus, plan_percent_bp, goods_percent_bp,
                                  goods_categories, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) ON CONFLICT (id) DO NOTHING",
    )
    .bind(s.id)
    .bind(tenant)
    .bind(s.user_id)
    .bind(s.valid_from)
    .bind(s.shift_rate)
    .bind(s.hour_rate)
    .bind(s.monthly_salary)
    .bind(s.percent_bp)
    .bind(&s.percent_base)
    .bind(s.plan_amount)
    .bind(s.plan_bonus)
    .bind(s.plan_percent_bp)
    .bind(s.goods_percent_bp)
    .bind(&s.goods_categories)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn drop_scheme(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    sqlx::query("DELETE FROM pay_schemes WHERE id = $1")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn unknown_categories(conn: &mut PgConnection, ids: &[Uuid]) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM unnest($1::uuid[]) x WHERE x NOT IN (SELECT id FROM categories))",
    )
    .bind(ids)
    .fetch_one(conn)
    .await?)
}

/// Запись зарплаты или изъятие «аванс или зарплата» в кассе (`till`), сумма — со знаком.
#[derive(FromRow, Clone)]
pub struct EntryRow {
    pub id: Uuid,
    pub user_id: Uuid,
    pub month: NaiveDate,
    pub date: NaiveDate,
    pub kind: String,
    pub amount: i64,
    pub base: Option<Value>,
    pub method: Option<String>,
    pub comment: Option<String>,
    pub author_first: Option<String>,
    pub author_last: Option<String>,
    pub expense_id: Option<Uuid>,
    pub till: bool,
}

#[derive(Default)]
pub struct EntryFilter {
    pub id: Option<Uuid>,
    pub user: Option<Uuid>,
    /// Месяцы от и до включительно.
    pub from: Option<NaiveDate>,
    pub to: Option<NaiveDate>,
}

pub async fn entries(conn: &mut PgConnection, f: &EntryFilter) -> AppResult<Vec<EntryRow>> {
    Ok(sqlx::query_as(
        "WITH a AS (
            SELECT e.id, e.user_id, e.month, e.entry_date AS date, e.kind, e.amount, e.base, e.method, e.comment,
                   u.first_name AS author_first, u.last_name AS author_last, e.expense_id, false AS till, e.created_at AS at
            FROM payroll_entries e LEFT JOIN users u ON u.id = e.created_by
            UNION ALL
            SELECT o.id, o.staff_id, date_trunc('month', o.at AT TIME ZONE t.timezone)::date, (o.at AT TIME ZONE t.timezone)::date,
                   'advance', -o.amount, NULL, 'cash', o.comment, u.first_name, u.last_name, NULL, true, o.at
            FROM cash_operations o JOIN tenants t ON t.id = o.tenant_id LEFT JOIN users u ON u.id = o.user_id
            WHERE o.staff_id IS NOT NULL AND o.kind = 'out' AND o.expense_id IS NULL
         )
         SELECT * FROM a
         WHERE ($1::uuid IS NULL OR id = $1) AND ($2::uuid IS NULL OR user_id = $2)
           AND ($3::date IS NULL OR month >= $3) AND ($4::date IS NULL OR month <= $4)
         ORDER BY date DESC, at DESC, id",
    )
    .bind(f.id)
    .bind(f.user)
    .bind(f.from)
    .bind(f.to)
    .fetch_all(conn)
    .await?)
}

pub struct NewEntry<'a> {
    pub id: Uuid,
    pub tenant: Uuid,
    pub user: Uuid,
    pub month: NaiveDate,
    pub date: NaiveDate,
    pub kind: &'a str,
    pub amount: i64,
    pub base: Option<Value>,
    pub method: Option<&'a str>,
    pub comment: Option<&'a str>,
    pub expense: Option<Uuid>,
    pub by: Uuid,
}

pub async fn insert_entry(conn: &mut PgConnection, e: &NewEntry<'_>) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO payroll_entries (id, tenant_id, user_id, month, entry_date, kind, amount, base, method, comment,
                                      expense_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
    )
    .bind(e.id)
    .bind(e.tenant)
    .bind(e.user)
    .bind(e.month)
    .bind(e.date)
    .bind(e.kind)
    .bind(e.amount)
    .bind(&e.base)
    .bind(e.method)
    .bind(e.comment)
    .bind(e.expense)
    .bind(e.by)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn delete_entry(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    sqlx::query("DELETE FROM payroll_entries WHERE id = $1")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(())
}

#[derive(FromRow, Clone)]
pub struct Closing {
    pub month: NaiveDate,
    pub closed_at: DateTime<Utc>,
}

pub async fn closings(conn: &mut PgConnection) -> AppResult<Vec<Closing>> {
    Ok(
        sqlx::query_as("SELECT month, closed_at FROM payroll_closings ORDER BY month")
            .fetch_all(conn)
            .await?,
    )
}

pub async fn insert_closing(conn: &mut PgConnection, tenant: Uuid, month: NaiveDate, by: Uuid) -> AppResult<()> {
    sqlx::query("INSERT INTO payroll_closings (tenant_id, month, closed_by) VALUES ($1, $2, $3)")
        .bind(tenant)
        .bind(month)
        .bind(by)
        .execute(conn)
        .await?;
    Ok(())
}

/// Открыть месяц: начисления снова считаются по табелю; премии, удержания и выплаты остаются.
pub async fn reopen(conn: &mut PgConnection, month: NaiveDate) -> AppResult<()> {
    sqlx::query("DELETE FROM payroll_entries WHERE month = $1 AND base IS NOT NULL")
        .bind(month)
        .execute(&mut *conn)
        .await?;
    sqlx::query("DELETE FROM payroll_closings WHERE month = $1")
        .bind(month)
        .execute(conn)
        .await?;
    Ok(())
}

/// Незакрытая смена, начатая до этого дня.
pub async fn open_shift_before(conn: &mut PgConnection, day: NaiveDate) -> AppResult<Option<i32>> {
    Ok(sqlx::query_scalar(
        "SELECT s.number FROM shifts s JOIN tenants t ON t.id = s.tenant_id
         WHERE s.status = 'open' AND (s.opened_at AT TIME ZONE t.timezone)::date < $1 LIMIT 1",
    )
    .bind(day)
    .fetch_optional(conn)
    .await?)
}
