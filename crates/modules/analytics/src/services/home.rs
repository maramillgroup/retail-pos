//! «Главная» (ТЗ §5.3, §9.2): блоки по роли и личному выбору (ТЗ 2.13), внутри блоков — по правам сотрудника.

use chrono::SecondsFormat;
use contracts::Permission;
use contracts::analytics::{HomeBlock, HomeEvent, HomeQuery, HomeView, NowInStore, NowShift, NowStaff, TopProduct};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;

use super::{chart, profit, sales, span};
use crate::period::resolve;
use crate::repo::{self as r, Scope};

fn iso(t: chrono::DateTime<chrono::Utc>) -> String {
    t.to_rfc3339_opts(SecondsFormat::Secs, true)
}

/// Личный выбор сотрудника в `user_prefs`: порядок и скрытые блоки, `{"order": […], "hidden": […]}`.
const PREF: &str = "home.blocks";

/// Доступные блоки в порядке сотрудника. Которых в его порядке нет (роль дополнили) — в конце, видны.
fn arrange(allowed: &[&str], own: Option<&serde_json::Value>) -> Vec<HomeBlock> {
    let list = |key: &str| -> Vec<&str> {
        own.and_then(|v| v.get(key)?.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str()).collect())
            .unwrap_or_default()
    };
    let (order, hidden) = (list("order"), list("hidden"));
    let mut codes = allowed.to_vec();
    codes.sort_by_key(|c| order.iter().position(|x| x == c).unwrap_or(usize::MAX));
    codes
        .into_iter()
        .map(|c| HomeBlock {
            code: c.to_owned(),
            on: !hidden.contains(&c),
        })
        .collect()
}

async fn mine(conn: &mut PgConnection, ctx: &Ctx) -> AppResult<Vec<HomeBlock>> {
    let me = ctx.user()?;
    let role = module_auth::home_blocks(&mut *conn, me).await?;
    let allowed: Vec<&str> = module_auth::HOME_BLOCKS
        .iter()
        .copied()
        .filter(|b| role.iter().any(|x| x == b))
        .filter(|b| match *b {
            "profit" => ctx.granted.has(Permission::HomeProfit),
            // Не продаёт — «Моя выручка» всегда была бы нулём (замечание 713).
            "my_sales" => ctx.granted.has(Permission::PosSell),
            _ => true,
        })
        .collect();
    let own = module_core::prefs::value(conn, me, PREF).await?;
    Ok(arrange(&allowed, own.as_ref()))
}

/// Блоки для «Внешнего вида»: что можно показать, что показано и в каком порядке.
pub async fn blocks(db: &Db, ctx: &Ctx) -> AppResult<Vec<HomeBlock>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let list = mine(&mut tx, ctx).await?;
    tx.commit().await?;
    Ok(list)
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
    let shown: Vec<String> = mine(&mut tx, ctx)
        .await?
        .into_iter()
        .filter(|b| b.on)
        .map(|b| b.code)
        .collect();
    let on = |b: &str| shown.iter().any(|x| x == b);
    let v = HomeView {
        span: span(&w),
        notifications: on("attention"),
        kpi: if on("store_kpi") {
            Some(sales(&mut tx, x, &w, None).await?.kpi)
        } else {
            None
        },
        profit: if on("profit") {
            Some(profit(&mut tx, x, &w).await?)
        } else {
            None
        },
        mine: if on("my_sales") {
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
        blocks: shown,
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

#[cfg(test)]
mod tests {
    use super::arrange;
    use serde_json::json;

    fn shown(own: Option<serde_json::Value>) -> Vec<(String, bool)> {
        arrange(&["store_kpi", "revenue_chart", "recent_events"], own.as_ref())
            .into_iter()
            .map(|b| (b.code, b.on))
            .collect()
    }

    #[test]
    fn own_order_first_new_blocks_last_and_garbage_ignored() {
        let list = |x: &[(&str, bool)]| x.iter().map(|(c, on)| ((*c).to_owned(), *on)).collect::<Vec<_>>();
        let default = list(&[("store_kpi", true), ("revenue_chart", true), ("recent_events", true)]);
        assert_eq!(shown(None), default);
        assert_eq!(shown(Some(json!("нет"))), default);
        assert_eq!(shown(Some(json!({ "order": [1, null], "hidden": {} }))), default);
        // «Прибыль» роли недоступна — выбор её не добавляет; график в порядке не назван — в конце.
        assert_eq!(
            shown(Some(
                json!({ "order": ["recent_events", "profit", "store_kpi"], "hidden": ["store_kpi"] })
            )),
            list(&[("recent_events", true), ("store_kpi", false), ("revenue_chart", true)])
        );
    }
}
