//! Что меняет табель и зарплату: исправление дня, схема оплаты, выплата, премия, удержание, закрытие месяца.
//! Закрытый месяц не меняется; выплаты за него остаются возможны — это погашение долга.

use chrono::{Days, NaiveDate, NaiveTime, Utc};
use contracts::Permission;
use contracts::staff::{
    EmployeeChange, PayInput, PayScheme, PayrollReopen, StaffConfirm, Timesheet, TimesheetFix, TimesheetFixInput,
};
use module_auth::Confirmer;
use module_core::audit::{Action, Confirmed};
use module_money::services::payroll as money;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::json;
use sqlx::PgConnection;
use uuid::Uuid;

use super::calc::{self, Book};
use super::repo::{self as r, EntryFilter, SchemeRow};
use super::{first_day, month_text, parse_day, parse_month, person, timesheet_in};
use crate::services::log;

const PAY: Permission = Permission::StaffPayrollPay;
/// Одна сумма — до 100 млн, как у расхода.
const MAX_AMOUNT: i64 = 10_000_000_000;

fn refuse<T>(why: &str) -> AppResult<T> {
    Err(AppError::Validation(why.into()))
}

fn change(field: &str, old: Option<String>, new: Option<String>) -> EmployeeChange {
    EmployeeChange {
        field: field.into(),
        old,
        new,
    }
}

async fn ensure_open(conn: &mut PgConnection, day: NaiveDate) -> AppResult<()> {
    match closed(conn, day).await? {
        Some(why) => Err(AppError::Validation(why)),
        None => Ok(()),
    }
}

/// Месяц этого дня закрыт — или закрыт более поздний: открывают и закрывают по порядку.
async fn closed(conn: &mut PgConnection, day: NaiveDate) -> AppResult<Option<String>> {
    let month = first_day(day);
    Ok(r::closings(conn)
        .await?
        .last()
        .filter(|c| c.month >= month)
        .map(|_| i18n::t!("payroll-month-closed", month = month.format("%m.%Y").to_string())))
}

async fn employee(conn: &mut PgConnection, user: Uuid) -> AppResult<r::Person> {
    r::people(conn)
        .await?
        .into_iter()
        .find(|p| p.user_id == user)
        .ok_or(AppError::NotFound)
}

/// Почему день табеля нельзя исправить.
pub(super) async fn day_locked(conn: &mut PgConnection, day: NaiveDate, working: bool) -> AppResult<Option<String>> {
    if day > r::today(&mut *conn).await? {
        return Ok(Some(i18n::tr("timesheet-future").into()));
    }
    if let Some(why) = closed(conn, day).await? {
        return Ok(Some(why));
    }
    Ok(working.then(|| i18n::tr("timesheet-still-working").into()))
}

fn time(v: Option<&str>) -> AppResult<NaiveTime> {
    v.and_then(|v| NaiveTime::parse_from_str(v.trim(), "%H:%M").ok())
        .ok_or_else(|| AppError::Validation(i18n::tr("timesheet-time").into()))
}

fn day_text(kind: &str, from: Option<NaiveTime>, to: Option<NaiveTime>) -> String {
    match (from, to) {
        (Some(a), Some(b)) => format!("{}–{}", a.format("%H:%M"), b.format("%H:%M")),
        _ => kind.to_owned(),
    }
}

async fn check_day(conn: &mut PgConnection, user: Uuid, day: NaiveDate) -> AppResult<Vec<r::MarkRow>> {
    employee(&mut *conn, user).await?;
    let marks = r::marks(&mut *conn, user, day).await?;
    match day_locked(conn, day, marks.iter().any(|m| m.to.is_none())).await? {
        Some(why) => Err(AppError::Validation(why)),
        None => Ok(marks),
    }
}

/// Исправить день: время, больничный, отгул или вернуть отметки кассы. Отметки не меняются, причина — в истории.
pub async fn fix_day(db: &Db, ctx: &Ctx, user: Uuid, day: &str, b: &TimesheetFixInput) -> AppResult<()> {
    let by = ctx.user()?;
    let day = parse_day(day)?;
    let f: &TimesheetFix = &b.fix;
    let reason = f.reason.trim();
    if reason.is_empty() || reason.chars().count() > 300 {
        return refuse(i18n::tr("timesheet-reason"));
    }
    let (from, to) = match f.kind.as_str() {
        "work" => {
            let (from, to) = (time(f.from.as_deref())?, time(f.to.as_deref())?);
            if to <= from {
                return refuse(i18n::tr("timesheet-order"));
            }
            (Some(from), Some(to))
        }
        "sick" | "off" | "marks" => (None, None),
        _ => return refuse(i18n::tr("timesheet-kind")),
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    check_day(&mut tx, user, day).await?;
    tx.commit().await?;
    let confirmed = module_auth::confirm(db, ctx, PAY, b.confirmation.as_ref(), Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    r::lock(&mut tx).await?;
    let marks = check_day(&mut tx, user, day).await?;
    let from_marks = || {
        let all: Vec<String> = marks
            .iter()
            .map(|m| format!("{}–{}", m.from, m.to.as_deref().unwrap_or("")))
            .collect();
        (!all.is_empty()).then(|| all.join(", "))
    };
    let old = r::fixes(&mut tx, Some(user), day, day)
        .await?
        .pop()
        .map_or_else(from_marks, |x| Some(day_text(&x.kind, x.started_at, x.ended_at)));
    let new = if f.kind == "marks" {
        r::drop_fix(&mut tx, user, day).await?;
        from_marks()
    } else {
        let fix = r::SaveFix {
            tenant: ctx.tenant_id,
            user,
            day,
            kind: &f.kind,
            from,
            to,
            reason,
            by,
        };
        r::save_fix(&mut tx, &fix).await?;
        Some(day_text(&f.kind, from, to))
    };
    let changes = [change("day", None, Some(day.to_string())), change("work", old, new)];
    let diff = json!({ "event": "timesheet", "changes": changes, "reason": reason });
    log(&mut tx, ctx, user, Action::Update, confirmed, diff).await?;
    tx.commit().await?;
    Ok(())
}

/// Свою оплату меняет только владелец — как и скидку (ADR-0055).
async fn not_own(conn: &mut PgConnection, by: Uuid, user: Uuid) -> AppResult<()> {
    if by == user && !module_auth::is_owner(conn, by).await? {
        return refuse(i18n::tr("payroll-own-scheme"));
    }
    Ok(())
}

fn checked(user: Uuid, b: &PayScheme) -> AppResult<SchemeRow> {
    let sums = [b.shift_rate, b.hour_rate, b.monthly_salary, b.plan_amount, b.plan_bonus];
    if sums.iter().flatten().any(|v| *v <= 0 || *v > MAX_AMOUNT) {
        return refuse(i18n::tr("payroll-amount"));
    }
    let percents = [b.percent_bp, b.plan_percent_bp, b.goods_percent_bp];
    if percents.iter().flatten().any(|v| !(1..=10_000).contains(v)) {
        return refuse(i18n::tr("payroll-percent"));
    }
    if !matches!(b.percent_base.as_str(), "own" | "store") {
        return refuse(i18n::tr("payroll-percent"));
    }
    if [b.shift_rate, b.hour_rate, b.monthly_salary]
        .iter()
        .all(Option::is_none)
        && [b.percent_bp, b.goods_percent_bp].iter().all(Option::is_none)
        && b.plan_amount.is_none()
    {
        return refuse(i18n::tr("payroll-scheme-empty"));
    }
    if b.plan_amount.is_none() && (b.plan_bonus.is_some() || b.plan_percent_bp.is_some()) {
        return refuse(i18n::tr("payroll-plan-required"));
    }
    if b.plan_percent_bp.is_some_and(|p| p <= b.percent_bp.unwrap_or(0)) {
        return refuse(i18n::tr("payroll-plan-percent"));
    }
    if b.goods_percent_bp.is_some() == b.goods_categories.is_empty() {
        return refuse(i18n::tr("payroll-goods"));
    }
    Ok(SchemeRow {
        id: b.id,
        user_id: user,
        valid_from: parse_day(&b.valid_from)?,
        shift_rate: b.shift_rate,
        hour_rate: b.hour_rate,
        monthly_salary: b.monthly_salary,
        percent_bp: b.percent_bp,
        percent_base: b.percent_base.clone(),
        plan_amount: b.plan_amount,
        plan_bonus: b.plan_bonus,
        plan_percent_bp: b.plan_percent_bp,
        goods_percent_bp: b.goods_percent_bp,
        goods_categories: b.goods_categories.clone(),
    })
}

/// Условия оплаты для «Истории» персонала (ADR-0135); нет схемы — пусто.
async fn scheme_terms(conn: &mut PgConnection, s: Option<&r::SchemeRow>) -> AppResult<serde_json::Value> {
    let Some(s) = s else { return Ok(serde_json::Value::Null) };
    let goods: Vec<String> = sqlx::query_scalar("SELECT name FROM categories WHERE id = ANY($1) ORDER BY name")
        .bind(&s.goods_categories)
        .fetch_all(conn)
        .await?;
    Ok(json!({
        "shift_rate": s.shift_rate, "hour_rate": s.hour_rate, "monthly_salary": s.monthly_salary,
        "percent_bp": s.percent_bp, "percent_base": s.percent_bp.map(|_| &s.percent_base), "plan_amount": s.plan_amount,
        "plan_bonus": s.plan_bonus, "plan_percent_bp": s.plan_percent_bp, "goods_percent_bp": s.goods_percent_bp,
        "goods_categories": goods,
    }))
}

/// Новая схема с даты начала (ТЗ §9.7); прежняя действует до неё. С той же датой — вместо прежней.
pub async fn save_scheme(db: &Db, ctx: &Ctx, user: Uuid, b: &PayScheme) -> AppResult<()> {
    let by = ctx.user()?;
    let s = checked(user, b)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    r::lock(&mut tx).await?;
    employee(&mut tx, user).await?;
    not_own(&mut tx, by, user).await?;
    let known = r::schemes(&mut tx, None).await?;
    if let Some(same) = known.iter().find(|x| x.id == s.id) {
        // Повторная отправка — схема уже записана.
        return if same.user_id == user {
            Ok(())
        } else {
            Err(AppError::NotFound)
        };
    }
    ensure_open(&mut tx, s.valid_from).await?;
    let today = r::today(&mut tx).await?;
    if s.valid_from > today.checked_add_days(Days::new(366)).unwrap_or(today) {
        return refuse(i18n::tr("payroll-scheme-date"));
    }
    if r::unknown_categories(&mut tx, &s.goods_categories).await? {
        return refuse(i18n::tr("payroll-goods"));
    }
    r::save_scheme(&mut tx, ctx.tenant_id, &s, by).await?;
    let changes = [change("valid_from", None, Some(s.valid_from.to_string()))];
    let was = known
        .iter()
        .rfind(|x| x.user_id == user && x.valid_from <= s.valid_from);
    let was = scheme_terms(&mut tx, was).await?;
    let terms = module_core::audit::changes(&was, &scheme_terms(&mut tx, Some(&s)).await?)?;
    let diff = json!({ "event": "scheme", "changes": changes, "terms": terms });
    log(&mut tx, ctx, user, Action::Update, Confirmed::None, diff).await?;
    tx.commit().await?;
    Ok(())
}

/// Убрать ошибочную схему: снова действует предыдущая.
pub async fn delete_scheme(db: &Db, ctx: &Ctx, user: Uuid, id: Uuid) -> AppResult<()> {
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    r::lock(&mut tx).await?;
    not_own(&mut tx, by, user).await?;
    let schemes = r::schemes(&mut tx, Some(user)).await?;
    let s = schemes.iter().find(|s| s.id == id).ok_or(AppError::NotFound)?;
    ensure_open(&mut tx, s.valid_from).await?;
    r::drop_scheme(&mut tx, id).await?;
    let changes = [change("valid_from", Some(s.valid_from.to_string()), None)];
    let terms = module_core::audit::changes(&scheme_terms(&mut tx, Some(s)).await?, &serde_json::Value::Null)?;
    let diff = json!({ "event": "scheme_delete", "changes": changes, "terms": terms });
    log(&mut tx, ctx, user, Action::Update, Confirmed::None, diff).await?;
    tx.commit().await?;
    Ok(())
}

async fn check_pay(conn: &mut PgConnection, b: &PayInput) -> AppResult<(r::Person, NaiveDate, NaiveDate)> {
    let who = employee(&mut *conn, b.user_id).await?;
    if b.amount <= 0 {
        return refuse(i18n::tr("sum-above-zero"));
    }
    if b.amount > MAX_AMOUNT {
        return refuse(i18n::tr("payroll-amount"));
    }
    let note = b.comment.as_deref().map_or(0, |c| c.trim().chars().count());
    // У выплаты примечание идёт в расход вместе с именем, поэтому короче.
    if note > 200 {
        return refuse(i18n::tr("payroll-comment"));
    }
    let month = parse_month(&b.month)?;
    let today = r::today(&mut *conn).await?;
    if month > today {
        return refuse(i18n::tr("payroll-future"));
    }
    match b.kind.as_str() {
        "pay" if matches!(b.method.as_deref(), Some("cash" | "own" | "bank")) => {}
        "pay" => return refuse(i18n::tr("expense-method")),
        "bonus" | "deduction" => {
            if note == 0 {
                return refuse(i18n::tr("payroll-reason"));
            }
            ensure_open(conn, month).await?;
        }
        _ => return refuse(i18n::tr("payroll-kind")),
    }
    Ok((who, month, today))
}

/// Выплатить, начислить премию или удержать. Выплата — расход «Зарплата» (ТЗ §7.2); больше начисленного — аванс.
pub async fn pay(db: &Db, ctx: &Ctx, b: &PayInput) -> AppResult<()> {
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let known = EntryFilter {
        id: Some(b.id),
        ..EntryFilter::default()
    };
    if !r::entries(&mut tx, &known).await?.is_empty() {
        return Ok(());
    }
    check_pay(&mut tx, b).await?;
    let cash = b.kind == "pay" && b.method.as_deref() == Some("cash");
    if cash {
        module_money::services::payroll::can_pay_cash(&mut tx, ctx, b.amount).await?;
    }
    tx.commit().await?;
    // Деньги из кассы может подтвердить и другой сотрудник с правом, остальное — только вошедший.
    let who = if cash {
        module_auth::confirm_by_any(db, ctx, PAY, b.confirmation.as_ref(), Utc::now()).await?
    } else {
        Confirmer {
            by: module_auth::confirm(db, ctx, PAY, b.confirmation.as_ref(), Utc::now()).await?,
            user_id: by,
        }
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    r::lock(&mut tx).await?;
    if !r::entries(&mut tx, &known).await?.is_empty() {
        return Ok(());
    }
    let (employee, month, today) = check_pay(&mut tx, b).await?;
    let comment = b.comment.as_deref().map(str::trim).filter(|c| !c.is_empty());
    let kind = match b.kind.as_str() {
        "pay" if today <= calc::last_day(month) => "advance",
        "pay" => "payout",
        other => other,
    };
    let mut entry = r::NewEntry {
        id: b.id,
        tenant: ctx.tenant_id,
        user: b.user_id,
        month,
        date: today,
        kind,
        amount: if kind == "bonus" { b.amount } else { -b.amount },
        base: None,
        method: None,
        comment,
        expense: None,
        by,
    };
    if b.kind == "pay" {
        let method = b.method.as_deref().unwrap_or_default();
        let name = person(Some(&employee.first_name), employee.last_name.as_deref());
        let note = [name.as_deref(), comment]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · ");
        let payout = money::Payout {
            id: b.id,
            month,
            amount: b.amount,
            method,
            comment: &note,
        };
        money::pay(&mut tx, ctx, &payout, who).await?;
        entry.method = Some(method);
        entry.expense = Some(b.id);
    }
    r::insert_entry(&mut tx, &entry).await?;
    let changes = [change("amount", None, Some(entry.amount.to_string()))];
    let diff = json!({ "event": kind, "changes": changes, "reason": comment, "approved_by": who.user_id });
    log(&mut tx, ctx, b.user_id, Action::Create, who.by, diff).await?;
    if b.kind == "pay" {
        let about = json!({ "entry_id": b.id });
        module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::SALARY_PAID, about).await?;
    }
    tx.commit().await?;
    Ok(())
}

async fn check_cancel(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<r::EntryRow> {
    let filter = EntryFilter {
        id: Some(id),
        ..EntryFilter::default()
    };
    let e = r::entries(&mut *conn, &filter)
        .await?
        .pop()
        .filter(|e| !calc::is_counted(&e.kind))
        .ok_or(AppError::NotFound)?;
    if e.till {
        return refuse(i18n::tr("payroll-till"));
    }
    match e.expense_id {
        Some(x) => {
            if let Some(why) = money::locked(conn, ctx, x).await? {
                return Err(AppError::Validation(why));
            }
        }
        None => ensure_open(conn, e.month).await?,
    }
    Ok(e)
}

/// Отменить выплату, премию или удержание; расход удаляется, наличные возвращаются в кассу.
pub async fn cancel(db: &Db, ctx: &Ctx, id: Uuid, b: &StaffConfirm) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    check_cancel(&mut tx, ctx, id).await?;
    tx.commit().await?;
    let confirmed = module_auth::confirm(db, ctx, PAY, b.confirmation.as_ref(), Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    r::lock(&mut tx).await?;
    let e = check_cancel(&mut tx, ctx, id).await?;
    r::delete_entry(&mut tx, id).await?;
    if let Some(x) = e.expense_id {
        money::cancel(&mut tx, ctx, x).await?;
    }
    let changes = [change("amount", Some(e.amount.to_string()), None)];
    let diff = json!({ "event": "pay_cancel", "changes": changes, "kind": e.kind, "reason": e.comment });
    log(&mut tx, ctx, e.user_id, Action::Delete, confirmed, diff).await?;
    tx.commit().await?;
    Ok(())
}

async fn month_log(
    conn: &mut PgConnection,
    ctx: &Ctx,
    month: NaiveDate,
    action: Action,
    by: Confirmed,
    reason: Option<&str>,
) -> AppResult<()> {
    module_core::audit::record(
        conn,
        module_core::audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "payroll_closings",
            entity_id: ctx.tenant_id,
            action,
            confirmed_by: by,
            diff: Some(json!({ "month": month_text(month) })),
            comment: reason,
        },
    )
    .await
}

/// Закрыть месяц: начисления записываются и больше не пересчитываются. Только закончившийся, по порядку и при связи.
pub async fn close(db: &Db, ctx: &Ctx, text: &str, b: &StaffConfirm) -> AppResult<Timesheet> {
    let by = ctx.user()?;
    let month = parse_month(text)?;
    let confirmed = module_auth::confirm(db, ctx, PAY, b.confirmation.as_ref(), Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    r::lock(&mut tx).await?;
    let book = Book::load(&mut tx, ctx.tenant_id).await?;
    if month >= first_day(book.today) {
        return refuse(i18n::tr("month-close-not-ended"));
    }
    money::settled(&mut tx, ctx.device()?.store_id, month).await?;
    if book.closed(month).is_some() {
        return refuse(i18n::tr("month-close-already"));
    }
    match book.first_open() {
        Some(next) if next < month => {
            return Err(AppError::Validation(i18n::t!(
                "month-close-order",
                month = next.format("%m.%Y").to_string()
            )));
        }
        Some(next) if next == month => {}
        _ => return refuse(i18n::tr("payroll-close-empty")),
    }
    if let Some(n) = r::open_shift_before(&mut tx, calc::next_month(month)).await? {
        return Err(AppError::Validation(i18n::t!(
            "month-close-shift",
            n = contracts::numbering::text(n)
        )));
    }
    for (user, m) in book.month(&mut tx, month).await? {
        for l in m.lines.iter().filter(|l| l.amount != 0) {
            let entry = r::NewEntry {
                id: Uuid::now_v7(),
                tenant: ctx.tenant_id,
                user,
                month,
                date: calc::last_day(month),
                kind: &l.kind,
                amount: l.amount,
                base: Some(l.json()),
                method: None,
                comment: None,
                expense: None,
                by,
            };
            r::insert_entry(&mut tx, &entry).await?;
        }
    }
    r::insert_closing(&mut tx, ctx.tenant_id, month, by).await?;
    month_log(&mut tx, ctx, month, Action::Post, confirmed, None).await?;
    let v = timesheet_in(&mut tx, ctx, Some(month)).await?;
    tx.commit().await?;
    Ok(v)
}

/// Открыть последний закрытый месяц — с причиной.
pub async fn reopen(db: &Db, ctx: &Ctx, text: &str, b: &PayrollReopen) -> AppResult<Timesheet> {
    let month = parse_month(text)?;
    let reason = b.reason.trim();
    if reason.is_empty() || reason.chars().count() > 500 {
        return refuse(i18n::tr("month-reopen-reason"));
    }
    let confirmed = module_auth::confirm(db, ctx, PAY, b.confirmation.as_ref(), Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    money::settled(&mut tx, ctx.device()?.store_id, month).await?;
    r::lock(&mut tx).await?;
    if r::closings(&mut tx).await?.last().map(|c| c.month) != Some(month) {
        return refuse(i18n::tr("month-reopen-last"));
    }
    r::reopen(&mut tx, month).await?;
    month_log(&mut tx, ctx, month, Action::Unpost, confirmed, Some(reason)).await?;
    let v = timesheet_in(&mut tx, ctx, Some(month)).await?;
    tx.commit().await?;
    Ok(v)
}
