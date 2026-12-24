//! Табель и зарплата (ТЗ §6.8, §9.7; ADR-0070): что показать. Что меняет данные — [`actions`], расчёт — [`calc`].

pub mod actions;
mod calc;
mod repo;

use std::collections::BTreeMap;

use chrono::{Datelike, NaiveDate};
use contracts::Permission;
use contracts::staff::{
    EmployeePay, PayEntry, PayLine, PayScheme, Timesheet, TimesheetDay, TimesheetDayView, TimesheetFix, TimesheetMark,
    TimesheetQuery, TimesheetRow,
};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use calc::Book;
use repo::{EntryFilter, EntryRow, SchemeRow};

fn first_day(d: NaiveDate) -> NaiveDate {
    d.with_day(1).unwrap_or(d)
}

fn month_text(m: NaiveDate) -> String {
    m.format("%Y-%m").to_string()
}

fn parse_day(s: &str) -> AppResult<NaiveDate> {
    NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d")
        .ok()
        .filter(|d| (2000..=2100).contains(&d.year()))
        .ok_or_else(|| AppError::Validation(i18n::tr("staff-date-format").into()))
}

fn parse_month(s: &str) -> AppResult<NaiveDate> {
    parse_day(&format!("{}-01", s.trim())).map_err(|_| AppError::Validation(i18n::tr("month-format").into()))
}

fn person(first: Option<&str>, last: Option<&str>) -> Option<String> {
    let first = first?;
    Some(match last.and_then(|l| l.chars().next()) {
        Some(i) => format!("{first} {i}."),
        None => first.to_owned(),
    })
}

/// Табель и начисления всех сотрудников, а не только свои.
pub fn sees_all(ctx: &Ctx) -> bool {
    ctx.granted.has(Permission::StaffTimesheetView) && ctx.granted.all(Permission::StaffTimesheetView)
}

fn scheme(s: &SchemeRow) -> PayScheme {
    PayScheme {
        id: s.id,
        valid_from: s.valid_from.to_string(),
        shift_rate: s.shift_rate,
        hour_rate: s.hour_rate,
        monthly_salary: s.monthly_salary,
        percent_bp: s.percent_bp,
        percent_base: s.percent_base.clone(),
        plan_amount: s.plan_amount,
        plan_bonus: s.plan_bonus,
        plan_percent_bp: s.plan_percent_bp,
        goods_percent_bp: s.goods_percent_bp,
        goods_categories: s.goods_categories.clone(),
    }
}

fn entry(e: &EntryRow) -> PayEntry {
    PayEntry {
        id: e.id,
        date: e.date.to_string(),
        month: month_text(e.month),
        kind: e.kind.clone(),
        amount: e.amount,
        method: e.method.clone(),
        comment: e.comment.clone(),
        author: person(e.author_first.as_deref(), e.author_last.as_deref()),
        till: e.till,
    }
}

pub async fn timesheet(db: &Db, ctx: &Ctx, q: &TimesheetQuery) -> AppResult<Timesheet> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let month = q
        .month
        .as_deref()
        .filter(|m| !m.is_empty())
        .map(parse_month)
        .transpose()?;
    let v = timesheet_in(&mut tx, ctx, month).await?;
    tx.commit().await?;
    Ok(v)
}

async fn timesheet_in(conn: &mut PgConnection, ctx: &Ctx, month: Option<NaiveDate>) -> AppResult<Timesheet> {
    let book = Book::load(&mut *conn, ctx.tenant_id).await?;
    let m = month.unwrap_or_else(|| first_day(book.today));
    let mut months = book.month(&mut *conn, m).await?;
    let all = sees_all(ctx);
    let can_close = book.first_open().filter(|x| *x < first_day(book.today));
    let can_close_check = match can_close.filter(|_| all) {
        Some(x) => {
            let days = book.month(&mut *conn, x).await?;
            let n = days
                .values()
                .flat_map(|p| p.days.values())
                .filter(|d| d.check())
                .count();
            i32::try_from(n).unwrap_or(i32::MAX)
        }
        None => 0,
    };
    let carry = book.carry(conn, m).await?;
    let end = calc::last_day(m);
    let mut rows = Vec::new();
    for p in &book.people {
        if !all && ctx.user_id != Some(p.user_id) {
            continue;
        }
        let x = months.remove(&p.user_id).unwrap_or_default();
        let carry = carry.get(&p.user_id).copied().unwrap_or(0);
        let schemes = book.schemes_of(p.user_id);
        // Владелец, ушедшие и ещё не принятые — только если в месяце что-то было или есть долг.
        let expected = !p.is_owner && p.closed_on.is_none_or(|c| c >= m) && p.hired_at.is_none_or(|h| h <= end);
        if all && !expected && x.is_empty() && carry == 0 && !(p.is_owner && !schemes.is_empty()) {
            continue;
        }
        let (accrued, paid) = (x.accrued(), x.paid());
        rows.push(TimesheetRow {
            user_id: p.user_id,
            name: [Some(p.first_name.as_str()), p.last_name.as_deref()]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" "),
            role_id: p.role_id,
            role_name: p.role_name.clone(),
            position: p.position.clone(),
            shifts: x.shifts(),
            minutes: x.minutes(),
            scheme: calc::scheme_on(&schemes, end.min(book.today.max(m))).map(scheme),
            lines: x
                .lines
                .iter()
                .map(|l| PayLine {
                    kind: l.kind.clone(),
                    rate: l.rate,
                    base: l.base,
                    amount: l.amount,
                })
                .collect(),
            entries: x.entries.iter().map(entry).collect(),
            days: x
                .days
                .into_iter()
                .map(|(date, d)| TimesheetDay {
                    date: date.to_string(),
                    check: d.check(),
                    kind: d.kind,
                    minutes: d.minutes,
                    open: d.open,
                    corrected: d.corrected,
                })
                .collect(),
            carry,
            accrued,
            paid,
            due: carry + accrued - paid,
        });
    }
    Ok(Timesheet {
        month: month_text(m),
        today: book.today.to_string(),
        rows,
        closed_at: book.closed(m).map(|c| c.closed_at.to_rfc3339()),
        can_close: can_close.map(month_text),
        can_close_check,
        can_reopen: book.closings.last().map(|c| month_text(c.month)),
    })
}

/// Схема на сегодня и «К выплате» — для списка сотрудников.
pub async fn brief(conn: &mut PgConnection, ctx: &Ctx) -> AppResult<BTreeMap<Uuid, (Option<PayScheme>, i64)>> {
    let book = Book::load(&mut *conn, ctx.tenant_id).await?;
    let m = first_day(book.today);
    let months = book.month(&mut *conn, m).await?;
    let carry = book.carry(conn, m).await?;
    Ok(book
        .people
        .iter()
        .map(|p| {
            let now = months.get(&p.user_id).map_or(0, |x| x.accrued() - x.paid());
            let due = carry.get(&p.user_id).copied().unwrap_or(0) + now;
            let today = calc::scheme_on(&book.schemes_of(p.user_id), book.today).map(scheme);
            (p.user_id, (today, due))
        })
        .collect())
}

/// Смены и минуты текущего месяца по табелю и зарплата — для карточки.
pub async fn card(conn: &mut PgConnection, ctx: &Ctx, user: Uuid) -> AppResult<(i32, i32, EmployeePay)> {
    let book = Book::load(&mut *conn, ctx.tenant_id).await?;
    let m = first_day(book.today);
    let x = book.month(&mut *conn, m).await?.remove(&user).unwrap_or_default();
    let carry = book.carry(&mut *conn, m).await?.get(&user).copied().unwrap_or(0);
    let filter = EntryFilter {
        user: Some(user),
        ..EntryFilter::default()
    };
    // Начисление закрытого месяца — одной строкой, последним днём месяца.
    let mut closed: BTreeMap<NaiveDate, i64> = BTreeMap::new();
    let mut entries = Vec::new();
    for e in repo::entries(conn, &filter).await? {
        if calc::is_counted(&e.kind) {
            *closed.entry(e.month).or_default() += e.amount;
        } else {
            entries.push(entry(&e));
        }
    }
    entries.extend(closed.into_iter().map(|(m, amount)| PayEntry {
        id: Uuid::nil(),
        date: calc::last_day(m).to_string(),
        month: month_text(m),
        kind: "accrual".into(),
        amount,
        method: None,
        comment: None,
        author: None,
        till: false,
    }));
    entries.sort_by(|a, b| b.date.cmp(&a.date));
    let (accrued, paid) = (x.accrued(), x.paid());
    let mut schemes: Vec<PayScheme> = book.schemes_of(user).into_iter().map(scheme).collect();
    schemes.reverse();
    Ok((
        x.shifts(),
        x.minutes(),
        EmployeePay {
            accrued,
            paid,
            due: carry + accrued - paid,
            schemes,
            entries,
        },
    ))
}

pub async fn day(db: &Db, ctx: &Ctx, user: Uuid, day: &str) -> AppResult<TimesheetDayView> {
    if !sees_all(ctx) && ctx.user_id != Some(user) {
        return Err(AppError::Forbidden);
    }
    let day = parse_day(day)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let marks = repo::marks(&mut tx, user, day).await?;
    let fix = repo::fixes(&mut tx, Some(user), day, day).await?.pop();
    let locked = actions::day_locked(&mut tx, day, marks.iter().any(|m| m.to.is_none())).await?;
    tx.commit().await?;
    let hm = |t: chrono::NaiveTime| t.format("%H:%M").to_string();
    Ok(TimesheetDayView {
        marks: marks
            .into_iter()
            .map(|m| TimesheetMark { from: m.from, to: m.to })
            .collect(),
        fixed_by: fix
            .as_ref()
            .and_then(|f| person(f.first_name.as_deref(), f.last_name.as_deref())),
        fixed_at: fix.as_ref().map(|f| f.updated_at.to_rfc3339()),
        fix: fix.map(|f| TimesheetFix {
            kind: f.kind,
            from: f.started_at.map(hm),
            to: f.ended_at.map(hm),
            reason: f.reason,
        }),
        locked,
    })
}
