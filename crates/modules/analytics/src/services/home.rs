//! «Главная» (ТЗ §5.3, §9.2): блоки по роли, внутри блоков — по правам сотрудника.

use chrono::SecondsFormat;
use contracts::Permission;
use contracts::analytics::{HomeEvent, HomeQuery, HomeView, NowInStore, NowShift, NowStaff, TopProduct};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;

use super::{chart, profit, sales, span};
use crate::period::resolve;
use crate::repo::{self as r, Scope};

fn iso(t: chrono::DateTime<chrono::Utc>) -> String {
    t.to_rfc3339_opts(SecondsFormat::Secs, true)
}

pub async fn view(db: &Db, ctx: &Ctx, q: &HomeQuery) -> AppResult<HomeView> {
    let period = match q.period.as_deref().unwrap_or("day") {
        "day" => "today",
        "week" => "week",
        "month" => "",
        _ => return Err(AppError::Validation(i18n::tr("bad-period").into())),
    };
    let x = Scope {
        store: ctx.device()?.store_id,
        channel: None,
    };
    let me = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let w = resolve(Some(period), None, None, None, r::now(&mut tx).await?)?;
    let blocks = module_auth::home_blocks(&mut tx, me).await?;
    let on = |b: &str| blocks.iter().any(|x| x == b);
    let v = HomeView {
        span: span(&w),
        notifications: on("attention"),
        kpi: if on("store_kpi") {
            Some(sales(&mut tx, x, &w, None).await?.kpi)
        } else {
            None
        },
        profit: if on("profit") && ctx.granted.has(Permission::HomeProfit) {
            Some(profit(&mut tx, x, &w).await?)
        } else {
            None
        },
        // Не продаёт — «Моя выручка» всегда была бы нулём (замечание 713).
        mine: if on("my_sales") && ctx.granted.has(Permission::PosSell) {
            Some(sales(&mut tx, x, &w, Some(me)).await?.kpi)
        } else {
            None
        },
        chart: if on("revenue_chart") {
            Some(chart(&mut tx, x, &w).await?)
        } else {
            None
        },
        now: if on("now_in_store") {
            Some(now(&mut tx, ctx, x).await?)
        } else {
            None
        },
        top: if on("top_products") {
            Some(
                r::products(&mut tx, x, w.now)
                    .await?
                    .into_iter()
                    .filter(|p| p.sold > 0)
                    .take(5)
                    .map(|p| TopProduct {
                        product_id: p.id,
                        name: p.name,
                        unit_code: p.unit_code,
                        sold: p.sold,
                        revenue: p.revenue,
                        left: p.left,
                    })
                    .collect(),
            )
        } else {
            None
        },
        events: if on("recent_events") {
            Some(events(&mut tx, ctx, x).await?)
        } else {
            None
        },
    };
    tx.commit().await?;
    Ok(v)
}

async fn now(conn: &mut PgConnection, ctx: &Ctx, x: Scope<'_>) -> AppResult<NowInStore> {
    let cash = ctx.granted.has(Permission::MoneyCashView);
    let all = ctx.granted.all(Permission::SalesReceiptsView);
    let mut shifts = Vec::new();
    for s in r::open_shifts(&mut *conn, x.store).await? {
        shifts.push(NowShift {
            id: s.id,
            device: s.device,
            opened_at: iso(s.opened_at),
            cash: if cash {
                module_pos::services::expenses::cash_now(&mut *conn, s.device_id).await?
            } else {
                None
            },
        });
    }
    let staff = r::on_shift(&mut *conn, x.store)
        .await?
        .into_iter()
        .map(|p| {
            // Продажи коллег — тем, кто видит все чеки; свои — всегда.
            let see = all || ctx.user_id == Some(p.user_id);
            NowStaff {
                user_id: p.user_id,
                name: p.name,
                started_at: iso(p.started_at),
                checks: see.then_some(p.checks),
                revenue: see.then_some(p.revenue),
            }
        })
        .collect();
    let closed_at = if shifts.is_empty() {
        r::last_closed(&mut *conn, x.store).await?.map(iso)
    } else {
        None
    };
    let orders = if ctx.granted.has(Permission::SalesOrdersManage) {
        Some(r::active_orders(conn, x.store).await?)
    } else {
        None
    };
    Ok(NowInStore {
        shifts,
        closed_at,
        staff,
        orders,
    })
}

async fn events(conn: &mut PgConnection, ctx: &Ctx, x: Scope<'_>) -> AppResult<Vec<HomeEvent>> {
    use Permission as P;
    let g = &ctx.granted;
    let documents = [
        ("receipt", P::StockReceiptDraft),
        ("writeoff", P::StockWriteoffDraft),
        ("inventory", P::StockInventoryCount),
        ("revalue", P::StockRevalueDraft),
    ];
    let see = r::See {
        checks: g.has(P::SalesReceiptsView),
        own: if g.all(P::SalesReceiptsView) { None } else { ctx.user_id },
        shifts: g.has(P::MoneyCashView),
        documents: documents
            .into_iter()
            .filter(|(_, p)| g.all(*p))
            .map(|(k, _)| k.to_owned())
            .collect(),
    };
    Ok(r::events(conn, x.store, &see)
        .await?
        .into_iter()
        .map(|e| HomeEvent {
            at: iso(e.at),
            kind: e.kind,
            id: e.id,
            number: e.number,
            who: e.who,
            amount: e.amount,
            qty: e.qty,
            note: e.note,
        })
        .collect())
}
