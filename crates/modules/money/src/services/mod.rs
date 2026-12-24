pub mod expenses;
pub mod gross;
pub mod payroll;
pub mod profit;

use chrono::{Datelike, Months, NaiveDate};
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repo as r;

pub(crate) fn invalid<T>(text: &str) -> AppResult<T> {
    Err(AppError::Validation(text.into()))
}

pub(crate) fn first_day(d: NaiveDate) -> NaiveDate {
    d.with_day(1).unwrap_or(d)
}

pub(crate) fn plus_months(m: NaiveDate, n: i32) -> NaiveDate {
    let k = Months::new(n.unsigned_abs());
    if n < 0 {
        m.checked_sub_months(k)
    } else {
        m.checked_add_months(k)
    }
    .unwrap_or(m)
}

pub(crate) fn month_text(m: NaiveDate) -> String {
    m.format("%Y-%m").to_string()
}

pub(crate) fn parse_date(s: &str) -> AppResult<NaiveDate> {
    NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d")
        .ok()
        .filter(|d| (2000..=2100).contains(&d.year()))
        .ok_or_else(|| AppError::Validation(i18n::tr("expense-date").into()))
}

pub(crate) fn parse_month(s: &str) -> AppResult<NaiveDate> {
    parse_date(&format!("{}-01", s.trim())).map_err(|_| AppError::Validation(i18n::tr("month-format").into()))
}

/// Закрытие месяца и всё, что меняет его суммы, — по очереди: одна блокировка на магазин до конца транзакции.
pub(crate) async fn lock(conn: &mut PgConnection, store: Uuid) -> AppResult<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('money:' || $1::text, 0))")
        .bind(store)
        .execute(conn)
        .await?;
    Ok(())
}

pub(crate) async fn is_closed(conn: &mut PgConnection, store: Uuid, month: NaiveDate) -> AppResult<bool> {
    Ok(r::closings(conn, store).await?.iter().any(|c| c.month == month))
}

pub(crate) async fn ensure_open(conn: &mut PgConnection, store: Uuid, month: NaiveDate) -> AppResult<()> {
    if is_closed(conn, store, month).await? {
        return Err(AppError::Validation(i18n::t!(
            "month-closed-expense",
            month = month.format("%m.%Y").to_string()
        )));
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn record(
    conn: &mut PgConnection,
    ctx: &Ctx,
    entity: &str,
    id: Uuid,
    action: Action,
    confirmed_by: Confirmed,
    diff: serde_json::Value,
    comment: Option<&str>,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity,
            entity_id: id,
            action,
            confirmed_by,
            diff: Some(diff),
            comment,
        },
    )
    .await
}
