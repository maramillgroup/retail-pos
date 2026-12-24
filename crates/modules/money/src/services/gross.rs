//! Валовая прибыль за любой отрезок — для «Главной» и «Аналитики» (ADR-0071). Та же формула и те же запросы, что у
//! «Прибыли»: целый месяц здесь и там совпадает до тиына.

use chrono::{Days, NaiveDate, NaiveDateTime, NaiveTime};
use domain::pnl::{PeriodTotals, compute};
use domain::{Currency, Money};
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

use super::profit::money_err;
use crate::repo as r;
pub use crate::repo::Range;

pub(super) struct Parts {
    pub sales: i64,
    pub returns: i64,
    pub cogs: i64,
    pub delivery: i64,
    pub without_cost: Vec<(Uuid, i64)>,
}

/// День после последнего, который попал в отрезок: неполный день считается целиком.
fn day_after(to: NaiveDateTime) -> NaiveDate {
    if to.time() == NaiveTime::MIN {
        to.date()
    } else {
        to.date().checked_add_days(Days::new(1)).unwrap_or(to.date())
    }
}

pub(super) async fn parts(conn: &mut PgConnection, range: Range<'_>) -> AppResult<Parts> {
    let c = r::checks(&mut *conn, range).await?;
    let delivery = if range.channel.is_none() {
        let (from, to) = (range.from.date(), day_after(range.to));
        r::delivery_to_cogs(&mut *conn, range.store, from, to).await?
            + r::late_delivery(&mut *conn, range.store, from, to).await?
    } else {
        0
    };
    Ok(Parts {
        sales: c.sales,
        returns: c.returns,
        cogs: c.sales_cost - c.returns_cost + delivery,
        delivery,
        without_cost: r::without_cost(conn, range).await?,
    })
}

pub struct Gross {
    pub sales: i64,
    pub returns: i64,
    pub revenue: i64,
    pub gross: i64,
    /// Сотые доли процента; `None` — выручки нет.
    pub margin_bp: Option<i64>,
    /// Доставка в себестоимости проданного: на товары не разложена.
    pub delivery: i64,
    /// Выручка за товар без закупочной цены по товарам — в прибыль не входит.
    pub without_cost: Vec<(Uuid, i64)>,
}

/// Выручка и валовая прибыль за отрезок.
pub async fn gross(conn: &mut PgConnection, range: Range<'_>) -> AppResult<Gross> {
    let p = parts(conn, range).await?;
    let cur = Currency::KZT;
    let m = |v| Money::new(v, cur);
    let x = compute(&PeriodTotals {
        sales: m(p.sales),
        returns: m(p.returns),
        sales_cost: m(p.cogs),
        without_cost: m(p.without_cost.iter().map(|(_, v)| v).sum()),
        ..PeriodTotals::zero(cur)
    })
    .map_err(money_err)?;
    Ok(Gross {
        sales: p.sales,
        returns: p.returns,
        revenue: x.revenue.amount(),
        gross: x.gross_profit.amount(),
        margin_bp: x.gross_margin_bp,
        delivery: p.delivery,
        without_cost: p.without_cost,
    })
}

/// Себестоимость списаний за дни отрезка — как строка «Списания» в «Прибыли».
pub async fn writeoffs(conn: &mut PgConnection, range: Range<'_>) -> AppResult<i64> {
    r::writeoffs(conn, range.store, range.from.date(), day_after(range.to)).await
}
