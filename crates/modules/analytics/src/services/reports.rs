//! Отчёты «Аналитики» (ТЗ §9.6): Обзор, Товары, Склад, Размеры, Продавцы. Прибыль и себестоимость — только с правом
//! `analytics.view_cost`; без него групп ABC по прибыли нет, товары делятся по выручке.

use std::collections::{BTreeMap, HashMap};

use chrono::Datelike;
use contracts::Permission;
use contracts::analytics::{
    AnalyticsQuery, GoodsReport, GoodsRow, Heat, HeatDay, HeatPeak, IdleRow, OverviewReport, SellerRow, SellersReport,
    ShareRow, SizeRunningOut, SizeScaleReport, SizeStat, SizeType, SizesReport, StockAge, StockCost, StockReport,
};
use contracts::stock::ProductFilter;
use domain::analytics as rules;
use module_money::services::gross::{gross, writeoffs};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use super::{chart, metric, profit, range, sales, small, span};
use crate::period::{Window, resolve};
use crate::repo::{self as r, Scope};

/// Залежался — без продаж 60 дней и больше.
const IDLE_DAYS: i32 = 60;
/// Раскладка закупа — на коробку из 12.
const PACK: i64 = 12;
/// Видов товара в «По категориям», остальные — «Прочее».
const TYPES: usize = 6;

fn see_cost(ctx: &Ctx) -> bool {
    ctx.granted.has(Permission::AnalyticsViewCost)
}

fn scope<'a>(ctx: &Ctx, q: &'a AnalyticsQuery) -> AppResult<Scope<'a>> {
    let channel = q.channel.as_deref().filter(|c| !c.is_empty());
    if channel.is_some_and(|c| !matches!(c, "store" | "site") && !contracts::orders::CHANNELS.contains(&c)) {
        return Err(AppError::Validation(i18n::tr("bad-channel").into()));
    }
    Ok(Scope {
        store: ctx.device()?.store_id,
        channel,
    })
}

async fn window(conn: &mut PgConnection, q: &AnalyticsQuery) -> AppResult<Window> {
    let now = r::now(conn).await?;
    let compare = q.compare.as_deref().filter(|c| !c.is_empty());
    resolve(q.period.as_deref(), q.from.as_deref(), q.to.as_deref(), compare, now)
}

fn shares(rows: Vec<(String, i64)>) -> Vec<ShareRow> {
    let whole: i64 = rows.iter().map(|(_, v)| v).sum();
    rows.into_iter()
        .map(|(key, amount)| ShareRow {
            key,
            amount,
            share_bp: rules::share_bp(amount, whole).unwrap_or(0),
        })
        .collect()
}

/// Первые виды товара и «Прочее» — сумма остальных: вместе всегда выручка периода.
fn with_other(mut rows: Vec<(String, i64)>) -> Vec<(String, i64)> {
    if rows.len() > TYPES + 1 {
        let rest = rows.split_off(TYPES);
        rows.push((String::new(), rest.iter().map(|(_, v)| v).sum()));
    }
    rows
}

fn heat(cells: &[(i32, i32, i64)], dates: &[(i32, i64)]) -> Heat {
    let lo = cells.iter().map(|c| c.1).min().unwrap_or(10).min(10);
    let hi = cells.iter().map(|c| c.1).max().unwrap_or(20).max(20);
    let hours: Vec<i32> = (lo..=hi).collect();
    let grid: Vec<Vec<i64>> = (1..=7)
        .map(|d| {
            hours
                .iter()
                .map(|h| cells.iter().filter(|c| c.0 == d && c.1 == *h).map(|c| c.2).sum())
                .collect()
        })
        .collect();
    let max = grid.iter().flatten().copied().max().unwrap_or(0);
    // Совет — только когда продаж достаточно (замечание 495, ADR-0071 п. 200а).
    let total: i64 = grid.iter().flatten().sum();
    let sold = |x: usize| grid.iter().any(|d| d.get(x).is_some_and(|v| *v > 0));
    let open = (0..hours.len()).filter(|x| sold(*x)).count() * dates.len();
    let peak = rules::peak(&grid).filter(|(d, ..)| {
        let day = small(*d as i64) + 1;
        let seen = dates.iter().find(|x| x.0 == day).map_or(0, |x| x.1);
        rules::peak_is_steady(max, total, i64::try_from(open).unwrap_or(i64::MAX), seen)
    });
    Heat {
        peak: peak.map(|(d, from, to)| HeatPeak {
            day: small(d as i64) + 1,
            from: lo + small(from as i64),
            to: lo + small(to as i64),
        }),
        days: grid
            .into_iter()
            .zip(1..)
            .map(|(checks, day)| HeatDay {
                day,
                levels: checks.iter().map(|v| rules::level(*v, max)).collect(),
                checks,
            })
            .collect(),
        hours,
    }
}

pub async fn overview(db: &Db, ctx: &Ctx, q: &AnalyticsQuery) -> AppResult<OverviewReport> {
    let x = scope(ctx, q)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let w = window(&mut tx, q).await?;
    let s = sales(&mut tx, x, &w, None).await?;
    let v = OverviewReport {
        span: span(&w),
        kpi: s.kpi,
        returns: s.returns,
        profit: if see_cost(ctx) {
            Some(profit(&mut tx, x, &w).await?)
        } else {
            None
        },
        chart: chart(&mut tx, x, &w).await?,
        categories: shares(with_other(r::by_type(&mut tx, x, w.now).await?)),
        heat: heat(
            &r::heat(&mut tx, x, w.now).await?,
            &r::sale_dates(&mut tx, x, w.now).await?,
        ),
        payments: shares(r::by_payment(&mut tx, x, w.now).await?),
        channels: shares(r::by_channel(&mut tx, x, w.now).await?),
    };
    tx.commit().await?;
    Ok(v)
}

pub async fn goods(db: &Db, ctx: &Ctx, q: &AnalyticsQuery) -> AppResult<GoodsReport> {
    let x = scope(ctx, q)?;
    let cost = see_cost(ctx);
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let w = window(&mut tx, q).await?;
    let sold = r::products(&mut tx, x, w.now).await?;
    let g = gross(&mut tx, range(x, w.now)).await?;
    let ids: Vec<Uuid> = sold.iter().map(|p| p.id).collect();
    let through: HashMap<Uuid, (i64, i64)> = r::sell_through(&mut tx, x.store, &ids)
        .await?
        .into_iter()
        .map(|(id, got, sold)| (id, (got, sold)))
        .collect();
    let step = module_core::settings::numbers(&mut tx).await?.revalue_step;
    let frozen: HashMap<Uuid, i64> = r::stock_costs(&mut tx, x.store).await?.into_iter().collect();
    let month = r::now(&mut tx).await?.month();
    tx.commit().await?;

    let unknown: HashMap<Uuid, i64> = g.without_cost.into_iter().collect();
    // Выручка за пары без закупочной цены в прибыль не входит — как в «Деньгах»; весь товар такой — прибыль не известна.
    let profits: Vec<Option<(i64, i64)>> = sold
        .iter()
        .map(|p| {
            let known = p.revenue - unknown.get(&p.id).copied().unwrap_or(0);
            (known != 0 || p.cost != 0 || p.revenue == 0).then_some((known - p.cost, known))
        })
        .collect();
    let by: Vec<Option<i64>> = if cost {
        profits.iter().map(|p| p.map(|p| p.0)).collect()
    } else {
        sold.iter().map(|p| Some(p.revenue)).collect()
    };
    let groups = rules::abc(&by);
    let rows = sold
        .into_iter()
        .zip(profits)
        .zip(groups)
        .map(|((p, profit), group)| {
            let profit = profit.filter(|_| cost);
            GoodsRow {
                product_id: p.id,
                name: p.name,
                article: p.article,
                category: p.category,
                unit_code: p.unit_code,
                group: group.map(|g| g.code().to_owned()),
                sold: p.sold,
                revenue: p.revenue,
                profit: profit.map(|v| v.0),
                margin_bp: profit.and_then(|(v, known)| rules::share_bp(v, known)),
                sell_through_bp: through.get(&p.id).and_then(|(got, sold)| rules::share_bp(*sold, *got)),
                left: p.left,
            }
        })
        .collect();

    let filter = ProductFilter {
        stock: ["in".to_owned()].into_iter().collect(),
        idle_days: Some(IDLE_DAYS),
        ..Default::default()
    };
    let mut idle: Vec<IdleRow> = module_stock::services::products::list(db, ctx, &filter)
        .await?
        .rows
        .into_iter()
        .map(|p| {
            let left = p.sizes.iter().filter(|s| s.qty > 0).count();
            let advice = rules::advice(&p.season, month, p.sizes.len(), left);
            let new_price = rules::sale_price(p.price, advice.percent(), step);
            let frozen = frozen.get(&p.product_id).copied().filter(|v| cost && *v > 0);
            IdleRow {
                product_id: p.product_id,
                name: p.name,
                article: p.article,
                unit_code: p.unit_code,
                days: p.idle_days.unwrap_or(IDLE_DAYS),
                left: p.qty,
                frozen,
                advice: advice.code().into(),
                percent: small(advice.percent()),
                price: p.price,
                new_price,
                below_cost: frozen.is_some_and(|v| new_price * i64::from(p.qty) < v),
            }
        })
        .collect();
    idle.sort_by_key(|i| {
        (
            std::cmp::Reverse(i.frozen.unwrap_or(i.price * i64::from(i.left))),
            i.product_id,
        )
    });
    Ok(GoodsReport {
        span: span(&w),
        by_profit: cost,
        rows,
        delivery: if cost { g.delivery } else { 0 },
        idle_days: IDLE_DAYS,
        idle,
    })
}

pub async fn stock(db: &Db, ctx: &Ctx, q: &AnalyticsQuery) -> AppResult<StockReport> {
    let x = scope(ctx, q)?;
    // Количество и цены продажи — ровно итоги «Склад › Товары».
    let list = module_stock::services::products::list(
        db,
        ctx,
        &ProductFilter {
            stock: ["in".to_owned()].into_iter().collect(),
            ..Default::default()
        },
    )
    .await?;
    let qty: i64 = list.qty.iter().map(|u| i64::from(u.qty)).sum();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let w = window(&mut tx, q).await?;
    let sold: i64 = r::units(&mut tx, x, w.now, None)
        .await?
        .iter()
        .map(|u| u.sold - u.returned)
        .sum();
    let days = days_passed(&w);
    let cost = if see_cost(ctx) {
        Some(stock_cost(&mut tx, x, &w, days).await?)
    } else {
        None
    };
    tx.commit().await?;
    Ok(StockReport {
        span: span(&w),
        qty,
        qty_units: list.qty,
        sale_amount: list.amount,
        days_left: rules::ratio(qty, days, sold).filter(|d| *d >= 0),
        cost,
    })
}

/// Сколько дней периода прошло: свой период может кончаться позже сегодняшнего дня.
fn days_passed(w: &Window) -> i64 {
    match w.live {
        Some(t) => (t.date() - w.now.from.date()).num_days() + 1,
        None => w.days(),
    }
}

async fn stock_cost(conn: &mut PgConnection, x: Scope<'_>, w: &Window, days: i64) -> AppResult<StockCost> {
    let amount: i64 = r::stock_costs(&mut *conn, x.store).await?.iter().map(|(_, v)| v).sum();
    let (a30, a60, a90, more) = r::stock_ages(&mut *conn, x.store).await?;
    let (since_start, since_end) = r::stock_cost_since(&mut *conn, x.store, w.now).await?;
    // Средний остаток — между началом и концом периода (ТЗ §7.4).
    let average = ((amount - since_start) + (amount - since_end)) / 2;
    let g = gross(&mut *conn, range(x, w.now)).await?;
    let cogs = g.revenue - g.without_cost.iter().map(|(_, v)| v).sum::<i64>() - g.gross;
    Ok(StockCost {
        amount,
        turnover_days: rules::ratio(average, days, cogs).filter(|d| *d >= 0),
        writeoffs: writeoffs(conn, range(x, w.now)).await?,
        ages: [("30", a30), ("60", a60), ("90", a90), ("more", more)]
            .map(|(key, amount)| StockAge {
                key: key.into(),
                amount,
            })
            .into(),
        sold_without_stock: a30 + a60 + a90 + more - amount,
    })
}

pub async fn sizes(db: &Db, ctx: &Ctx, q: &AnalyticsQuery) -> AppResult<SizesReport> {
    let x = scope(ctx, q)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let w = window(&mut tx, q).await?;
    let rows = r::sizes(&mut tx, x, w.now).await?;
    tx.commit().await?;

    let mut running_out: Vec<SizeRunningOut> = rows
        .iter()
        .filter(|s| s.sold > 0 && s.left <= 1)
        .map(|s| SizeRunningOut {
            product_id: s.product_id,
            name: s.name.clone(),
            article: s.article.clone(),
            unit_code: s.unit_code.clone(),
            size: s.label.clone(),
            sold: s.sold,
            left: s.left,
        })
        .collect();
    running_out.sort_by_key(|s| (std::cmp::Reverse(s.sold), s.left));

    // Строки идут по шкалам и порядку размеров — порядок сохраняется.
    let mut scales: Vec<(Uuid, Vec<&r::Size>)> = Vec::new();
    for s in &rows {
        match scales.last_mut() {
            Some((id, list)) if *id == s.scale_id => list.push(s),
            _ => scales.push((s.scale_id, vec![s])),
        }
    }
    Ok(SizesReport {
        span: span(&w),
        pack: small(PACK),
        scales: scales.into_iter().filter_map(|(_, list)| scale(&list)).collect(),
        running_out,
    })
}

fn scale(rows: &[&r::Size]) -> Option<SizeScaleReport> {
    let first = rows.first()?;
    let mut labels: Vec<&str> = Vec::new();
    for s in rows {
        if !labels.contains(&s.label.as_str()) {
            labels.push(&s.label);
        }
    }
    let total = |of: &[&r::Size]| -> Vec<(i64, i64)> {
        labels
            .iter()
            .map(|l| {
                of.iter()
                    .filter(|s| s.label == *l)
                    .fold((0, 0), |(sold, left), s| (sold + s.sold, left + s.left))
            })
            .collect()
    };
    let stats = |cells: &[(i64, i64)], pack: &[i64], max: i64| -> Vec<SizeStat> {
        labels
            .iter()
            .zip(cells)
            .enumerate()
            .map(|(i, (label, (sold, left)))| SizeStat {
                label: (*label).to_owned(),
                sold: *sold,
                left: *left,
                level: rules::level(*sold, max),
                pack: pack.get(i).copied().unwrap_or(0),
            })
            .collect()
    };
    let max = |cells: &[(i64, i64)]| cells.iter().map(|c| c.0).max().unwrap_or(0);
    let all = total(rows);
    let pack = rules::pack(&all.iter().map(|c| c.0).collect::<Vec<_>>(), PACK);
    let mut types: BTreeMap<&str, Vec<&r::Size>> = BTreeMap::new();
    for s in rows {
        types.entry(&s.type_name).or_default().push(s);
    }
    let types: Vec<(&str, Vec<(i64, i64)>)> = types.into_iter().map(|(n, list)| (n, total(&list))).collect();
    let hottest = types.iter().map(|(_, c)| max(c)).max().unwrap_or(0);
    Some(SizeScaleReport {
        name: first.scale.clone(),
        unit_code: first.unit_code.clone(),
        sizes: stats(&all, &pack, max(&all)),
        types: types
            .into_iter()
            .map(|(name, cells)| SizeType {
                name: name.to_owned(),
                cells: stats(&cells, &[], hottest),
            })
            .collect(),
    })
}

pub async fn sellers(db: &Db, ctx: &Ctx, q: &AnalyticsQuery) -> AppResult<SellersReport> {
    let x = scope(ctx, q)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let w = window(&mut tx, q).await?;
    let now = r::sellers(&mut tx, x, w.now).await?;
    let before: Option<HashMap<Option<Uuid>, i64>> = match w.before {
        Some(b) => Some(
            r::sellers(&mut tx, x, b)
                .await?
                .into_iter()
                .map(|s| (s.user_id, s.revenue))
                .collect(),
        ),
        None => None,
    };
    let worked = r::shifts_worked(&mut tx, x.store, w.now).await?;
    let numbers = module_core::settings::numbers(&mut tx).await?;
    tx.commit().await?;

    let earlier = |id: Option<Uuid>| before.as_ref().map(|b| b.get(&id).copied().unwrap_or(0));
    let shifts: HashMap<Uuid, i64> = worked.iter().map(|(id, _, n)| (*id, *n)).collect();
    let mut rows: Vec<SellerRow> = now
        .into_iter()
        .map(|s| SellerRow {
            user_id: s.user_id,
            shifts: s.user_id.and_then(|id| shifts.get(&id).copied()).unwrap_or(0),
            name: s.name.unwrap_or_default(),
            checks: s.checks,
            revenue: metric(s.revenue, earlier(s.user_id)),
            average: rules::ratio(s.full, 1, s.checks).map(|v| numbers.rounded(v)),
            per_check: rules::ratio(s.units, 100, s.checks),
            discount_bp: rules::share_bp(s.discount, s.subtotal),
            returns: s.returns,
        })
        .collect();
    // Был на смене, но ничего не продал — тоже строка.
    for (id, name, n) in worked {
        if !rows.iter().any(|x| x.user_id == Some(id)) {
            rows.push(SellerRow {
                user_id: Some(id),
                name,
                shifts: n,
                checks: 0,
                revenue: metric(0, earlier(Some(id))),
                average: None,
                per_check: None,
                discount_bp: None,
                returns: 0,
            });
        }
    }
    Ok(SellersReport { span: span(&w), rows })
}
