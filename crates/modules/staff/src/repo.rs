//! Запросы модуля. Учётную запись, PIN-код и бейдж меняет `module_auth`; здесь — чтение и кадровые данные.

use chrono::{DateTime, NaiveDate, Utc};
use platform::AppResult;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

#[derive(Debug, Clone, FromRow)]
pub struct EmployeeRow {
    pub user_id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    pub position: Option<String>,
    pub role_id: Uuid,
    pub role_name: String,
    pub role_code: String,
    /// Есть e-mail для входа — он зарегистрировал магазин.
    pub registered: bool,
    pub phone: Option<String>,
    pub whatsapp: Option<String>,
    pub hired_at: Option<NaiveDate>,
    pub note: Option<String>,
    pub birth_date: Option<NaiveDate>,
    pub personal_tax_id: Option<String>,
    pub discount_max_bp: Option<i32>,
    pub on_shift: bool,
    pub login_at: Option<DateTime<Utc>>,
    pub login_device: Option<String>,
    pub badge_at: Option<DateTime<Utc>>,
    pub pin_temporary: bool,
    pub closed_at: Option<DateTime<Utc>>,
    pub closed_reason: Option<String>,
}

/// Сотрудники магазина: `id` — один сотрудник, без него — все. Последний вход — запись журнала без пометки
/// «вход приостановлен».
pub async fn employees(conn: &mut PgConnection, id: Option<Uuid>) -> AppResult<Vec<EmployeeRow>> {
    Ok(sqlx::query_as::<_, EmployeeRow>(
        "SELECT u.id AS user_id, u.first_name, u.last_name, p.position, u.role_id, r.name AS role_name,
                r.code AS role_code, u.email IS NOT NULL AS registered, u.phone, p.whatsapp, p.hired_at, p.note,
                p.birth_date, p.personal_tax_id,
                u.discount_max_bp,
                EXISTS (SELECT 1 FROM work_marks ss WHERE ss.user_id = u.id AND ss.ended_at IS NULL) AS on_shift,
                l.at AS login_at, d.name AS login_device, b.issued_at AS badge_at, u.pin_temporary,
                u.access_closed_at AS closed_at, u.access_closed_reason AS closed_reason
         FROM users u
         JOIN roles r ON r.id = u.role_id
         LEFT JOIN staff_profiles p ON p.user_id = u.id
         LEFT JOIN badges b ON b.user_id = u.id AND b.revoked_at IS NULL
         LEFT JOIN LATERAL (
             SELECT a.at, a.device_id FROM audit_log a
             WHERE a.tenant_id = u.tenant_id AND a.entity = 'users' AND a.entity_id = u.id
               AND a.action = 'login' AND a.comment IS NULL
             ORDER BY a.at DESC LIMIT 1
         ) l ON true
         LEFT JOIN devices d ON d.id = l.device_id
         WHERE $1::uuid IS NULL OR u.id = $1
         ORDER BY u.first_name, u.last_name NULLS FIRST, u.id",
    )
    .bind(id)
    .fetch_all(conn)
    .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct RoleRow {
    pub id: Uuid,
    pub code: String,
    pub name: String,
}

/// Роли: встроенные — владелец, управляющий, продавец, затем свои по названию.
pub async fn roles(conn: &mut PgConnection) -> AppResult<Vec<RoleRow>> {
    Ok(sqlx::query_as::<_, RoleRow>(
        "SELECT id, code, name FROM roles
         ORDER BY array_position(ARRAY['owner', 'manager', 'seller', 'custom'], code), name",
    )
    .fetch_all(conn)
    .await?)
}

/// Кадровые данные. `personal` — (дата рождения, ИИН); `None` — без права на личные данные, прежние значения остаются.
pub struct Profile<'a> {
    pub position: Option<&'a str>,
    pub hired_at: Option<NaiveDate>,
    pub whatsapp: Option<&'a str>,
    pub note: Option<&'a str>,
    pub personal: Option<(Option<NaiveDate>, Option<&'a str>)>,
}

pub async fn save_profile(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    user_id: Uuid,
    p: &Profile<'_>,
    by: Uuid,
) -> AppResult<()> {
    let (birth_date, tax_id) = p.personal.unwrap_or((None, None));
    sqlx::query(
        "INSERT INTO staff_profiles AS s (user_id, tenant_id, position, hired_at, whatsapp, note, birth_date,
                                          personal_tax_id, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
         ON CONFLICT (user_id) DO UPDATE
         SET position = EXCLUDED.position, hired_at = EXCLUDED.hired_at, whatsapp = EXCLUDED.whatsapp,
             note = EXCLUDED.note,
             birth_date = CASE WHEN $10 THEN EXCLUDED.birth_date ELSE s.birth_date END,
             personal_tax_id = CASE WHEN $10 THEN EXCLUDED.personal_tax_id ELSE s.personal_tax_id END,
             updated_at = now(), updated_by = EXCLUDED.updated_by, version = s.version + 1",
    )
    .bind(user_id)
    .bind(tenant_id)
    .bind(p.position)
    .bind(p.hired_at)
    .bind(p.whatsapp)
    .bind(p.note)
    .bind(birth_date)
    .bind(tax_id)
    .bind(by)
    .bind(p.personal.is_some())
    .execute(conn)
    .await?;
    Ok(())
}

#[derive(Debug, Clone, FromRow)]
pub struct MonthRow {
    pub month: String,
    pub today: String,
    pub sales: i64,
    pub checks: i32,
}

/// Продажи текущего месяца по времени магазина за вычетом возвратов и чеки продаж.
pub async fn month(conn: &mut PgConnection, user_id: Uuid) -> AppResult<MonthRow> {
    Ok(sqlx::query_as::<_, MonthRow>(
        "WITH m AS (
             SELECT t.id, to_char(now() AT TIME ZONE t.timezone, 'YYYY-MM') AS month,
                    to_char(now() AT TIME ZONE t.timezone, 'YYYY-MM-DD') AS today,
                    date_trunc('month', now() AT TIME ZONE t.timezone) AT TIME ZONE t.timezone AS since
             FROM tenants t JOIN users u ON u.tenant_id = t.id WHERE u.id = $1
         ), c AS (
             SELECT coalesce(sum(CASE WHEN k.kind = 'sale' THEN w.amount ELSE -w.amount END), 0)::bigint AS sales,
                    (count(*) FILTER (WHERE k.kind = 'sale'))::int AS checks
             FROM pos_checks k JOIN pos_check_sellers w ON w.check_id = k.id, m
             WHERE w.user_id = $1 AND k.status <> 'held' AND k.at >= m.since
         )
         SELECT m.month, m.today, c.sales, c.checks FROM m, c",
    )
    .bind(user_id)
    .fetch_one(conn)
    .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct ShiftRow {
    pub shift_id: Uuid,
    pub started_at: DateTime<Utc>,
    pub ended_at: Option<DateTime<Utc>>,
    pub minutes: i32,
    pub checks: i32,
    pub sales: i64,
}

/// Смены сотрудника, новые сверху. Несколько отметок в одной смене — одна строка, время складывается.
pub async fn shifts(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Vec<ShiftRow>> {
    Ok(sqlx::query_as::<_, ShiftRow>(
        "WITH w AS (
             SELECT ss.shift_id, min(ss.started_at) AS started_at,
                    CASE WHEN bool_or(ss.ended_at IS NULL) THEN NULL ELSE max(ss.ended_at) END AS ended_at,
                    (sum(EXTRACT(EPOCH FROM coalesce(ss.ended_at, now()) - ss.started_at)) / 60)::int AS minutes
             FROM shift_staff ss WHERE ss.user_id = $1 GROUP BY ss.shift_id
         ), c AS (
             SELECT k.shift_id, (count(*) FILTER (WHERE k.kind = 'sale'))::int AS checks,
                    sum(CASE WHEN k.kind = 'sale' THEN p.amount ELSE -p.amount END)::bigint AS sales
             FROM pos_checks k JOIN pos_check_sellers p ON p.check_id = k.id
             WHERE p.user_id = $1 AND k.status <> 'held' GROUP BY k.shift_id
         )
         SELECT w.shift_id, w.started_at, w.ended_at, w.minutes, coalesce(c.checks, 0) AS checks,
                coalesce(c.sales, 0) AS sales
         FROM w LEFT JOIN c USING (shift_id)
         ORDER BY w.started_at DESC LIMIT 1000",
    )
    .bind(user_id)
    .fetch_all(conn)
    .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct EventRow {
    pub at: DateTime<Utc>,
    pub author: String,
    pub confirmed_by: String,
    pub diff: Option<serde_json::Value>,
}

/// История карточки. Смена своего PIN-кода пишется модулем auth без подробностей — у неё `diff` пуст. Входы,
/// выходы, неверные PIN-коды и печать списков в историю сотрудника не входят: они в «Персонал › История» (ADR-0135).
pub async fn events(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Vec<EventRow>> {
    Ok(sqlx::query_as::<_, EventRow>(
        "SELECT a.at, coalesce(concat_ws(' ', u.first_name, u.last_name), '') AS author,
                CASE WHEN a.diff->>'face' = 'true' THEN 'face' ELSE a.confirmed_by END AS confirmed_by,
                NULLIF(a.diff - 'role', '{}') AS diff
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.entity = 'users' AND a.entity_id = $1
           AND (a.diff->>'event' NOT IN ('pin_wrong', 'logout', 'pause')
                OR (a.action = 'update' AND COALESCE(a.diff, '{}') - 'role' = '{}'))
         ORDER BY a.at DESC, a.id DESC LIMIT 1000",
    )
    .bind(user_id)
    .fetch_all(conn)
    .await?)
}
