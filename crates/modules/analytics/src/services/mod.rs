//! Сборка показателей: запросы — `repo`, правила — `domain::analytics`, прибыль — `module_money::services::gross`.

pub mod home;
pub mod reports;

use chrono::{Datelike, Days, Months, NaiveDate, NaiveDateTime, Timelike};
use contracts::analytics::{Chart, ChartPoint, Metric, ProfitKpi, SalesKpi, Span};
use contracts::stock::QtyByUnit;
use domain::analytics::{change_bp, ratio};
use module_money::services::gross::{Range, gross};
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::period::{Slice, Step, Window};
use crate::repo::{self as r, Scope};

fn metric(value: i64, before: Option<i64>) -> Metric {
    Metric {
        value,
        delta: before.map(|b| value - b),
        change_bp: before.and_then(|b| change_bp(value, b)),
    }
}

/// Доля: разница — в пунктах, изменение в процентах от процентов не показывается.
fn points(value: Option<i64>, before: Option<i64>) -> Option<Metric> {
    value.map(|v| Metric {
        value: v,
        delta: before.map(|b| v - b),
        change_bp: None,
    })
}

fn small(v: i64) -> i32 {
    i32::try_from(v).unwrap_or(i32::MAX)
}

struct Sales {
    kpi: SalesKpi,
    /// Вернули от проданного.
    returns: Option<Metric>,
}

async fn sales(conn: &mut PgConnection, x: Scope<'_>, w: &Window, seller: Option<Uuid>) -> AppResult<Sales> {
    let numbers = module_core::settings::numbers(&mut *conn).await?;
    let now = r::totals(&mut *conn, x, w.now, seller).await?;
    let units = r::units(&mut *conn, x, w.now, seller).await?;
    let before = match w.before {
        Some(b) => Some((
            r::totals(&mut *conn, x, b, seller).await?,
            r::units(conn, x, b, seller).await?,
        )),
        None => None,
    };
    let sold = |u: &[r::Units]| u.iter().map(|u| u.sold - u.returned).sum::<i64>();
    let share = |u: &[r::Units]| {
        ratio(
            u.iter().map(|u| u.returned).sum(),
            10_000,
            u.iter().map(|u| u.sold).sum(),
        )
    };
    let average = |t: &r::Totals| ratio(t.full, 1, t.checks).map(|v| numbers.rounded(v));
    Ok(Sales {
        kpi: SalesKpi {
            revenue: metric(now.revenue, before.as_ref().map(|b| b.0.revenue)),
            sold: metric(sold(&units), before.as_ref().map(|b| sold(&b.1))),
            sold_units: units
                .iter()
                .filter(|u| u.sold != u.returned)
                .map(|u| QtyByUnit {
                    unit_code: u.unit_code.clone(),
                    qty: small(u.sold - u.returned),
                })
                .collect(),
            checks: metric(now.checks, before.as_ref().map(|b| b.0.checks)),
            average: average(&now).map(|v| metric(v, before.as_ref().and_then(|b| average(&b.0)))),
        },
        returns: points(share(&units), before.as_ref().and_then(|b| share(&b.1))),
    })
}

fn range<'a>(x: Scope<'a>, d: Slice) -> Range<'a> {
    Range {
        store: x.store,
        from: d.from,
        to: d.to,
        channel: x.channel,
    }
}

/// Прибыль — та же, что в «Деньгах» (ADR-0067): формула одна.
async fn profit(conn: &mut PgConnection, x: Scope<'_>, w: &Window) -> AppResult<ProfitKpi> {
    let now = gross(&mut *conn, range(x, w.now)).await?;
    let before = match w.before {
        Some(b) => Some(gross(conn, range(x, b)).await?),
        None => None,
    };
    Ok(ProfitKpi {
        gross: metric(now.gross, before.as_ref().map(|b| b.gross)),
        margin: points(now.margin_bp, before.as_ref().and_then(|b| b.margin_bp)),
        without_cost: now.without_cost.iter().map(|(_, v)| v).sum(),
    })
}

/// Часы, которые видны всегда, — как в макете Main.
const HOURS: std::ops::RangeInclusive<u32> = 10..=20;

async fn chart(conn: &mut PgConnection, x: Scope<'_>, w: &Window) -> AppResult<Chart> {
    let now = r::chart(&mut *conn, x, w.now, w.step).await?;
    let before = match w.before {
        Some(b) => Some((b.from, r::chart(conn, x, b, w.step).await?)),
        None => None,
    };
    let sum = |rows: &[(NaiveDateTime, i64)], from: NaiveDateTime, i: i64| {
        rows.iter()
            .filter(|(t, _)| place(w.step, from, *t) == i)
            .map(|(_, v)| v)
            .sum::<i64>()
    };
    let last = place(w.step, w.now.from, w.now.to - chrono::Duration::seconds(1));
    let mut places: Vec<i64> = (0..=last).collect();
    if w.step == Step::Hour {
        let hours = now
            .iter()
            .chain(before.iter().flat_map(|b| &b.1))
            .map(|(t, _)| t.hour());
        let (lo, hi) = hours.fold((*HOURS.start(), *HOURS.end()), |(a, b), h| (a.min(h), b.max(h)));
        places.retain(|h| (i64::from(lo)..=i64::from(hi)).contains(h));
    }
    Ok(Chart {
        step: w.step.code().into(),
        points: places
            .into_iter()
            .map(|i| ChartPoint {
                key: key(w.step, w.now.from, i),
                value: sum(&now, w.now.from, i),
                before: before.as_ref().map(|(from, rows)| sum(rows, *from, i)),
                current: w.live.is_some_and(|t| place(w.step, w.now.from, t) == i),
            })
            .collect(),
    })
}

/// Который по счёту час, день или месяц от начала отрезка.
fn place(step: Step, from: NaiveDateTime, t: NaiveDateTime) -> i64 {
    match step {
        Step::Hour => i64::from(t.hour()),
        Step::Day => (t.date() - from.date()).num_days(),
        Step::Month => i64::from(t.year() - from.year()) * 12 + i64::from(t.month0()) - i64::from(from.month0()),
    }
}

fn key(step: Step, from: NaiveDateTime, i: i64) -> String {
    let first: NaiveDate = from.date();
    let n = u32::try_from(i).unwrap_or(0);
    match step {
        Step::Hour => i.to_string(),
        Step::Day => first.checked_add_days(Days::new(n.into())).unwrap_or(first).to_string(),
        Step::Month => first
            .checked_add_months(Months::new(n))
            .unwrap_or(first)
            .format("%Y-%m")
            .to_string(),
    }
}

fn span(w: &Window) -> Span {
    w.span()
}
