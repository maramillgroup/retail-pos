//! «Прибыль и убытки» по месяцам и закрытие месяца (ТЗ §7.4, §9.5; ADR-0067, вопросы 164–166).
//! Закрытый месяц показывается таким, каким его закрыли (`pnl_snapshot`).

use std::collections::BTreeMap;

use chrono::{DateTime, Datelike, Days, NaiveDate, NaiveTime, Utc};
use contracts::Permission;
use contracts::money::{MonthClose, MonthReopen, ProfitExpense, ProfitMonth, ProfitQuery, ProfitReport};
use domain::pnl::{PeriodTotals, compute};
use domain::{Currency, Money};
use module_core::audit::Action;
use module_sync::local::Settled;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::json;
use sqlx::PgConnection;
use uuid::Uuid;

use super::{first_day, invalid, lock, month_text, parse_date, parse_month, plus_months, record};
use crate::repo as r;

pub(super) fn money_err(e: domain::MoneyError) -> AppError {
    AppError::Validation(e.to_string())
}

/// Доля в сотых процента; `None`, если делить не на что или выручка отрицательная (замечание 711).
fn share_bp(part: i64, whole: i64, cur: Currency) -> AppResult<Option<i64>> {
    if whole <= 0 {
        return Ok(None);
    }
    Ok(Some(
        Money::new(part, cur)
            .mul_div_round(10_000, whole)
            .map_err(money_err)?
            .amount(),
    ))
}

/// Месяц, посчитанный по документам.
pub(crate) async fn month(conn: &mut PgConnection, store: Uuid, m: NaiveDate) -> AppResult<ProfitMonth> {
    let next = plus_months(m, 1);
    let g = super::gross::parts(
        &mut *conn,
        r::Range {
            store,
            from: m.and_time(NaiveTime::MIN),
            to: next.and_time(NaiveTime::MIN),
            channel: None,
        },
    )
    .await?;
    let f = r::Filter {
        month: Some(m),
        writeoffs: true,
        ..Default::default()
    };
    let mut writeoffs = 0i64;
    let mut by_category: BTreeMap<(String, Uuid), i64> = BTreeMap::new();
    let mut add = |id: Uuid, name: String, amount: i64| *by_category.entry((name, id)).or_default() += amount;
    for x in r::rows(&mut *conn, store, &f).await? {
        if matches!(x.source.as_str(), "writeoff" | "inventory") {
            writeoffs += x.amount;
        } else if x.receipt_id.is_none()
            && let Some(id) = x.category_id
        {
            add(id, x.category, x.amount);
        }
    }
    for (id, name, amount) in r::residuals(conn, store, m).await? {
        add(id, name, amount);
    }
    let expenses: Vec<ProfitExpense> = by_category
        .into_iter()
        .filter(|(_, amount)| *amount != 0)
        .map(|((name, category_id), amount)| ProfitExpense {
            category_id,
            name,
            amount,
        })
        .collect();
    let parts = Parts {
        sales: g.sales,
        returns: g.returns,
        cogs: g.cogs,
        without_cost: g.without_cost.iter().map(|(_, v)| v).sum(),
        writeoffs,
        expenses,
    };
    let (n, discounts) = r::sale_checks(conn, store, m, next).await?;
    with_checks(build(month_text(m), parts)?, n, discounts)
}

/// Любые дни (ADR-0132): выручка, себестоимость, валовая прибыль и списания. Расходы относятся к месяцу целиком, поэтому
/// расходов и чистой прибыли здесь нет — они остаются нулём. `to` не входит.
async fn days(conn: &mut PgConnection, store: Uuid, from: NaiveDate, to: NaiveDate) -> AppResult<ProfitMonth> {
    let range = r::Range {
        store,
        from: from.and_time(NaiveTime::MIN),
        to: to.and_time(NaiveTime::MIN),
        channel: None,
    };
    let g = super::gross::parts(&mut *conn, range).await?;
    let parts = Parts {
        sales: g.sales,
        returns: g.returns,
        cogs: g.cogs,
        without_cost: g.without_cost.iter().map(|(_, v)| v).sum(),
        writeoffs: r::writeoffs(&mut *conn, store, from, to).await?,
        expenses: vec![],
    };
    let (n, discounts) = r::sale_checks(conn, store, from, to).await?;
    let mut v = with_checks(build(String::new(), parts)?, n, discounts)?;
    v.net = 0;
    v.net_margin_bp = None;
    Ok(v)
}

/// Свои даты «ГГГГ-ММ-ДД..ГГГГ-ММ-ДД»: первый день и день после последнего; порядок дней не важен.
fn parse_days(a: &str, b: &str) -> AppResult<(NaiveDate, NaiveDate)> {
    let (a, b) = (parse_date(a)?, parse_date(b)?);
    let last = a.max(b);
    Ok((a.min(b), last.checked_add_days(Days::new(1)).unwrap_or(last)))
}

/// Месяцы отрезка, если он состоит из целых месяцев.
fn whole_months(from: NaiveDate, to: NaiveDate) -> Option<Vec<NaiveDate>> {
    (from.day() == 1 && to.day() == 1).then(|| (0..).map(|i| plus_months(from, i)).take_while(|m| *m < to).collect())
}

/// Число чеков, средний чек (выручка на чек) и скидки — рядом с прибылью (вопрос 166).
fn with_checks(mut v: ProfitMonth, checks: i64, discounts: i64) -> AppResult<ProfitMonth> {
    v.checks = checks;
    v.discounts = discounts;
    v.avg_check = match checks {
        0 => None,
        n => Some(
            Money::new(v.revenue, Currency::KZT)
                .mul_div_round(1, n)
                .map_err(money_err)?
                .amount(),
        ),
    };
    Ok(v)
}

struct Parts {
    sales: i64,
    returns: i64,
    cogs: i64,
    without_cost: i64,
    writeoffs: i64,
    expenses: Vec<ProfitExpense>,
}

fn build(month: String, p: Parts) -> AppResult<ProfitMonth> {
    let cur = Currency::KZT;
    let m = |v| Money::new(v, cur);
    let expenses_total: i64 = p.expenses.iter().map(|e| e.amount).sum();
    let x = compute(&PeriodTotals {
        sales: m(p.sales),
        returns: m(p.returns),
        sales_cost: m(p.cogs),
        without_cost: m(p.without_cost),
        expenses: m(expenses_total),
        writeoffs: m(p.writeoffs),
        ..PeriodTotals::zero(cur)
    })
    .map_err(money_err)?;
    Ok(ProfitMonth {
        month,
        sales: p.sales,
        returns: p.returns,
        revenue: x.revenue.amount(),
        cogs: x.cogs.amount(),
        without_cost: p.without_cost,
        gross: x.gross_profit.amount(),
        gross_margin_bp: x.gross_margin_bp,
        expenses: p.expenses,
        expenses_total,
        writeoffs: p.writeoffs,
        net: x.net_profit.amount(),
        net_margin_bp: share_bp(x.net_profit.amount(), x.revenue.amount(), cur)?,
        checks: 0,
        discounts: 0,
        avg_check: None,
        closed_at: None,
    })
}

/// Итог нескольких месяцев: суммы складываются, проценты считаются заново.
fn total(months: &[ProfitMonth]) -> AppResult<ProfitMonth> {
    let sum = |f: fn(&ProfitMonth) -> i64| months.iter().map(f).sum::<i64>();
    let mut expenses: BTreeMap<(String, Uuid), i64> = BTreeMap::new();
    for e in months.iter().flat_map(|m| &m.expenses) {
        *expenses.entry((e.name.clone(), e.category_id)).or_default() += e.amount;
    }
    let v = build(
        String::new(),
        Parts {
            sales: sum(|m| m.sales),
            returns: sum(|m| m.returns),
            cogs: sum(|m| m.cogs),
            without_cost: sum(|m| m.without_cost),
            writeoffs: sum(|m| m.writeoffs),
            expenses: expenses
                .into_iter()
                .map(|((name, category_id), amount)| ProfitExpense {
                    category_id,
                    name,
                    amount,
                })
                .collect(),
        },
    )?;
    with_checks(v, sum(|m| m.checks), sum(|m| m.discounts))
}

struct Book {
    store: Uuid,
    closings: Vec<r::Closing>,
}

impl Book {
    async fn month(&self, conn: &mut PgConnection, m: NaiveDate) -> AppResult<ProfitMonth> {
        let Some(c) = self.closings.iter().find(|c| c.month == m) else {
            return month(conn, self.store, m).await;
        };
        let mut v: ProfitMonth =
            serde_json::from_value(c.pnl_snapshot.clone()).map_err(|e| AppError::Internal(e.to_string()))?;
        v.closed_at = Some(c.closed_at.to_rfc3339());
        Ok(v)
    }

    /// Следующий по порядку незакрытый месяц, если он закончился.
    async fn next(&self, conn: &mut PgConnection, today: NaiveDate) -> AppResult<Option<NaiveDate>> {
        let next = match self.closings.last() {
            Some(c) => Some(plus_months(c.month, 1)),
            None => r::first_month(conn, self.store).await?,
        };
        Ok(next.filter(|m| *m < first_day(today)))
    }
}

async fn report_in(conn: &mut PgConnection, store: Uuid, q: &ProfitQuery) -> AppResult<ProfitReport> {
    let today = r::today(&mut *conn).await?;
    let this = first_day(today);
    let book = Book {
        store,
        closings: r::closings(&mut *conn, store).await?,
    };
    let asked = q.period.as_deref().unwrap_or_default();
    let own = asked.split_once("..").map(|(a, b)| parse_days(a, b)).transpose()?;
    let whole = own.map(|(from, to)| whole_months(from, to));
    let partial = own.filter(|_| whole == Some(None));
    // Один целый месяц своими датами — тот же месяц, что и из списка: со сравнением.
    let (asked, whole) = match whole.flatten() {
        Some(w) if w.len() == 1 => (w.first().copied().map(month_text).unwrap_or_default(), None),
        w => (asked.to_owned(), w),
    };
    let (period, compare): (Vec<NaiveDate>, Vec<NaiveDate>) = match asked.as_str() {
        "quarter" => {
            let since = plus_months(this, -((this.month0() % 3) as i32));
            (
                (0..3).map(|i| plus_months(since, i)).filter(|m| *m <= this).collect(),
                vec![],
            )
        }
        "year" => (
            (0..=this.month0() as i32)
                .rev()
                .map(|i| plus_months(this, -i))
                .collect(),
            vec![],
        ),
        _ if partial.is_some() => (vec![], vec![]),
        m if m.contains("..") => {
            // До первого документа магазина и после текущего месяца показывать нечего.
            let since = r::first_month(&mut *conn, store).await?.unwrap_or(this);
            let whole = whole.unwrap_or_default();
            let last = whole.last().copied().unwrap_or(this);
            let mut shown: Vec<NaiveDate> = whole.into_iter().filter(|m| (since..=this).contains(m)).collect();
            if shown.is_empty() {
                shown.push(last);
            }
            (shown, vec![])
        }
        m => {
            let m = if m.is_empty() { this } else { parse_month(m)? };
            let other = match q.compare.as_deref().unwrap_or("prev2") {
                "none" => vec![],
                "year_ago" => vec![plus_months(m, -12)],
                _ => vec![plus_months(m, -2), plus_months(m, -1)],
            };
            (vec![m], other)
        }
    };
    let mut months = Vec::new();
    for m in &compare {
        months.push(book.month(&mut *conn, *m).await?);
    }
    let mut chosen = Vec::new();
    for m in &period {
        chosen.push(book.month(&mut *conn, *m).await?);
    }
    let mut total = match partial {
        Some((from, to)) => {
            let v = days(&mut *conn, store, from, to).await?;
            chosen.push(v.clone());
            v
        }
        None => total(&chosen)?,
    };
    let revenue_change_bp = match period.as_slice() {
        [m] => {
            let before = book.month(&mut *conn, plus_months(*m, -1)).await?.revenue;
            if before > 0 {
                share_bp(total.revenue - before, before, Currency::KZT)?
            } else {
                None
            }
        }
        _ => None,
    };
    months.extend(chosen);
    // Средний чек — с теми же знаками, что у цен магазина (замечание 593).
    let numbers = module_core::settings::numbers(&mut *conn).await?;
    for m in months.iter_mut().chain([&mut total]) {
        m.avg_check = m.avg_check.map(|v| numbers.rounded(v));
    }
    let next = book.next(&mut *conn, today).await?;
    let close_payroll = match next {
        Some(m) => r::payroll_left(conn, m).await?.map(str::to_owned),
        None => None,
    };
    Ok(ProfitReport {
        months,
        total,
        partial: partial.is_some(),
        revenue_change_bp,
        can_close: next.map(month_text),
        close_payroll,
        can_reopen: book.closings.last().map(|c| month_text(c.month)),
    })
}

pub async fn report(db: &Db, ctx: &Ctx, q: &ProfitQuery) -> AppResult<ProfitReport> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let v = report_in(&mut tx, ctx.device()?.store_id, q).await?;
    tx.commit().await?;
    Ok(v)
}

fn of(m: NaiveDate) -> ProfitQuery {
    ProfitQuery {
        period: Some(month_text(m)),
        compare: None,
    }
}

/// У закрытого месяца данные всех компьютеров магазина: позже они в снимок уже не попали бы.
pub async fn settled(conn: &mut PgConnection, store: Uuid, m: NaiveDate) -> AppResult<()> {
    let end: DateTime<Utc> = sqlx::query_scalar("SELECT $1::date::timestamp AT TIME ZONE timezone FROM tenants")
        .bind(plus_months(m, 1))
        .fetch_one(&mut *conn)
        .await?;
    match module_sync::local::settled(conn, store, end).await? {
        Settled::Yes => Ok(()),
        Settled::NotHere => invalid(i18n::tr("month-close-online")),
        Settled::Other(name) => Err(AppError::Validation(i18n::t!("month-close-other", name = name))),
    }
}

/// Закрыть месяц: только закончившийся, по порядку и при связи (вопрос 164).
pub async fn close(db: &Db, ctx: &Ctx, text: &str, i: &MonthClose) -> AppResult<ProfitReport> {
    let m = parse_month(text)?;
    let by = module_auth::confirm(
        db,
        ctx,
        Permission::MoneyMonthClose,
        i.confirmation.as_ref(),
        Utc::now(),
    )
    .await?;
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let today = r::today(&mut tx).await?;
    if m >= first_day(today) {
        return invalid(i18n::tr("month-close-not-ended"));
    }
    settled(&mut tx, store, m).await?;
    lock(&mut tx, store).await?;
    let book = Book {
        store,
        closings: r::closings(&mut tx, store).await?,
    };
    if book.closings.iter().any(|c| c.month == m) {
        return invalid(i18n::tr("month-close-already"));
    }
    match book.next(&mut tx, today).await? {
        Some(next) if next != m => {
            return Err(AppError::Validation(i18n::t!(
                "month-close-order",
                month = next.format("%m.%Y").to_string()
            )));
        }
        None => return invalid(i18n::tr("month-close-empty")),
        _ => {}
    }
    // Смена, открытая в этом месяце, ещё может получить чеки задним числом только своим закрытием — деньги не сверены.
    let open: Option<i32> = sqlx::query_scalar(
        "SELECT s.number FROM shifts s JOIN tenants t ON t.id = s.tenant_id
         WHERE s.store_id = $1 AND s.status = 'open' AND (s.opened_at AT TIME ZONE t.timezone)::date < $2 LIMIT 1",
    )
    .bind(store)
    .bind(plus_months(m, 1))
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(n) = open {
        return Err(AppError::Validation(i18n::t!(
            "month-close-shift",
            n = contracts::numbering::text(n)
        )));
    }
    let pnl = month(&mut tx, store, m).await?;
    let snapshot = serde_json::to_value(&pnl).map_err(|e| AppError::Internal(e.to_string()))?;
    sqlx::query(
        "INSERT INTO month_closings (store_id, month, tenant_id, closed_at, closed_by, pnl_snapshot)
         VALUES ($1, $2, $3, now(), $4, $5)",
    )
    .bind(store)
    .bind(m)
    .bind(ctx.tenant_id)
    .bind(ctx.user()?)
    .bind(snapshot)
    .execute(&mut *tx)
    .await?;
    let diff = json!({ "month": text, "net": pnl.net });
    record(&mut tx, ctx, "month_closings", store, Action::Post, by, diff, None).await?;
    let v = report_in(&mut tx, store, &of(m)).await?;
    tx.commit().await?;
    Ok(v)
}

/// Открыть последний закрытый месяц — с причиной (вопрос 164).
pub async fn reopen(db: &Db, ctx: &Ctx, text: &str, i: &MonthReopen) -> AppResult<ProfitReport> {
    let m = parse_month(text)?;
    let reason = i.reason.trim();
    if reason.is_empty() || reason.chars().count() > 500 {
        return invalid(i18n::tr("month-reopen-reason"));
    }
    let by = module_auth::confirm(
        db,
        ctx,
        Permission::MoneyMonthClose,
        i.confirmation.as_ref(),
        Utc::now(),
    )
    .await?;
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    settled(&mut tx, store, m).await?;
    lock(&mut tx, store).await?;
    if r::closings(&mut tx, store).await?.last().map(|c| c.month) != Some(m) {
        return invalid(i18n::tr("month-reopen-last"));
    }
    sqlx::query("DELETE FROM month_closings WHERE store_id = $1 AND month = $2")
        .bind(store)
        .bind(m)
        .execute(&mut *tx)
        .await?;
    let diff = json!({ "month": text });
    record(
        &mut tx,
        ctx,
        "month_closings",
        store,
        Action::Unpost,
        by,
        diff,
        Some(reason),
    )
    .await?;
    let v = report_in(&mut tx, store, &of(m)).await?;
    tx.commit().await?;
    Ok(v)
}
