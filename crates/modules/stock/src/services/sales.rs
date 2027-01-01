//! Публичный API склада для кассы (ТЗ §3.7, §7.2, §7.3): продажа списывает по партиям FIFO, возврат возвращает в те же
//! партии в обратном порядке. Вызывается модулем pos в его транзакции; движения — с типом `pos_sale` / `pos_return`.

use std::collections::HashMap;

use chrono::{DateTime, Utc};
use domain::Currency;
use domain::stock::{BatchId, Issue, IssuePart, Source, StockError};
use platform::{AppError, AppResult, Ctx};
use sqlx::PgConnection;
use uuid::Uuid;

use super::posting::{Posting, domain_err, sku};
use crate::repo::ledger as reg;

/// Строка продажи: `allow_negative` — продажа без остатка одобрена PIN-кодом (ADR-0038 п. 8).
pub struct SaleLine {
    pub line_id: Uuid,
    pub sku_id: Uuid,
    pub qty: i32,
    pub allow_negative: bool,
}

/// Строка возврата: строка чека продажи и строки её прежних возвратов.
pub struct ReturnLine {
    pub line_id: Uuid,
    pub sku_id: Uuid,
    pub qty: i32,
    pub sale_check_id: Uuid,
    pub sale_line_id: Uuid,
    pub earlier_returns: Vec<Uuid>,
}

/// Размер, которого не хватает: `have` — свободно для этого чека, `reserved` — отложено для заказов онлайн.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Short {
    pub sku_id: Uuid,
    pub have: i32,
    pub need: i32,
    pub reserved: i32,
}

/// Размеры, которых не хватает на складе, — касса спрашивает «Продать всё равно?». Товар заказов онлайн не свободен, пока
/// его не выдали; `order` — заказ, который выдают этим чеком.
pub async fn shortages(
    conn: &mut PgConnection,
    store: Uuid,
    lines: &[(Uuid, i32)],
    order: Option<Uuid>,
) -> AppResult<Vec<Short>> {
    let skus: Vec<Uuid> = lines.iter().map(|(s, _)| *s).collect();
    let free = free(conn, store, &skus, order).await?;
    let mut need: Vec<(Uuid, i32)> = Vec::new();
    for (s, q) in lines {
        match need.iter_mut().find(|(x, _)| x == s) {
            Some(e) => e.1 += q,
            None => need.push((*s, *q)),
        }
    }
    Ok(need
        .into_iter()
        .filter_map(|(sku_id, need)| {
            let f = free.iter().find(|f| f.sku_id == sku_id);
            let (have, reserved) = f.map_or((0, 0), |f| (f.qty, f.reserved));
            (have < need).then_some(Short {
                sku_id,
                have,
                need,
                reserved,
            })
        })
        .collect())
}

/// Свободный остаток размера: на складе минус резерв заказов (ТЗ §7.2).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Free {
    pub sku_id: Uuid,
    pub qty: i32,
    pub reserved: i32,
}

/// Свободные остатки размеров — по одному на каждый из `skus`. Отрицательный остаток резерв не увеличивает: свободно
/// столько, сколько на складе, а если всё отложено — ноль.
pub async fn free(conn: &mut PgConnection, store: Uuid, skus: &[Uuid], order: Option<Uuid>) -> AppResult<Vec<Free>> {
    let have: HashMap<Uuid, i32> = reg::balances(&mut *conn, store, skus)
        .await?
        .into_iter()
        .map(|b| (b.sku_id, b.qty))
        .collect();
    let held = reg::reserved(conn, store, skus, order).await?;
    let mut out: Vec<Free> = Vec::with_capacity(skus.len());
    for id in skus {
        if out.iter().any(|f| f.sku_id == *id) {
            continue;
        }
        let stock = have.get(id).copied().unwrap_or(0);
        let reserved = held.get(id).copied().unwrap_or(0);
        out.push(Free {
            sku_id: *id,
            qty: if stock <= 0 { stock } else { (stock - reserved).max(0) },
            reserved,
        });
    }
    Ok(out)
}

/// Номер полной инвентаризации, которая сейчас идёт — здесь или на другом компьютере (ADR-0062) — и до проведения
/// останавливает кассу. Пусто и тогда, когда касса по настройке магазина продаёт во время счёта (ADR-0147).
pub async fn inventory_running(conn: &mut PgConnection, store: Uuid) -> AppResult<Option<i32>> {
    if !crate::services::inventory::stops_sales(conn).await? {
        return Ok(None);
    }
    let here = crate::repo::inventory::running(conn, store, None)
        .await?
        .into_iter()
        .find(|(_, _, kind)| kind.as_deref() == Some("full"))
        .map(|(_, n, _)| n);
    match here {
        Some(n) => Ok(Some(n)),
        None => module_core::links::full_elsewhere(conn, store).await,
    }
}

/// Продажа: выдача по FIFO; возвращает себестоимость каждой строки.
pub async fn issue_sale(
    conn: &mut PgConnection,
    ctx: &Ctx,
    store: Uuid,
    check_id: Uuid,
    at: DateTime<Utc>,
    currency: Currency,
    lines: &[SaleLine],
) -> AppResult<Vec<(Uuid, i64)>> {
    let p = Posting {
        ctx,
        doc: check_id,
        store,
        currency,
        at,
        by: ctx.user()?,
        source_type: "pos_sale",
    };
    let skus: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
    let (mut ledger, before) = p.ledger(conn, &skus).await?;
    let mut costs = Vec::with_capacity(lines.len());
    for l in lines {
        let source = Source {
            doc: check_id.as_u128(),
            line: l.line_id.as_u128(),
        };
        let issue = ledger
            .issue(source, sku(l.sku_id), i64::from(l.qty), l.allow_negative)
            .map_err(|e| match e {
                StockError::Insufficient { available, requested } => {
                    AppError::Validation(i18n::t!("sale-short", available = available, requested = requested))
                }
                other => domain_err(other),
            })?;
        costs.push((l.line_id, issue.cost(currency).map_err(domain_err)?.amount()));
    }
    p.save_moves(conn, &ledger, 0, &HashMap::new(), &HashMap::new()).await?;
    p.save_batches(conn, &ledger, &before).await?;
    Ok(costs)
}

/// Возврат по чеку: единицы — в партии продажи (сначала последняя); себестоимость — как при продаже.
pub async fn return_sale(
    conn: &mut PgConnection,
    ctx: &Ctx,
    store: Uuid,
    return_check_id: Uuid,
    at: DateTime<Utc>,
    currency: Currency,
    lines: &[ReturnLine],
) -> AppResult<Vec<(Uuid, i64)>> {
    let p = Posting {
        ctx,
        doc: return_check_id,
        store,
        currency,
        at,
        by: ctx.user()?,
        source_type: "pos_return",
    };
    let skus: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
    let (mut ledger, before) = p.ledger(conn, &skus).await?;
    let mut costs = Vec::with_capacity(lines.len());
    for l in lines {
        let sold = Source {
            doc: l.sale_check_id.as_u128(),
            line: l.sale_line_id.as_u128(),
        };
        // Выдача продажи и уже возвращённое — по партиям, из движений.
        let returned: HashMap<Option<Uuid>, i64> = reg::returned_by_batch(conn, &l.earlier_returns)
            .await?
            .into_iter()
            .collect();
        let mut left = returned;
        let mut parts = Vec::new();
        for part in reg::issued_parts_any(conn, l.sale_check_id, l.sale_line_id).await? {
            let qty = i64::from(part.qty);
            let back = left.get(&part.batch_id).copied().unwrap_or(0).min(qty);
            if let Some(v) = left.get_mut(&part.batch_id) {
                *v -= back;
            }
            let unit = match part.batch_id {
                Some(b) => reg::unit_cost_now(conn, b).await?,
                None if qty == 0 => 0,
                None => part.cost_amount / qty,
            };
            parts.push(IssuePart {
                batch: part.batch_id.map(|b| BatchId(b.as_u128())),
                qty,
                unit_cost: domain::Money::new(unit, currency),
                returned: back,
            });
        }
        ledger.load_issue(Issue {
            source: sold,
            sku: sku(l.sku_id),
            parts,
        });
        let source = Source {
            doc: return_check_id.as_u128(),
            line: l.line_id.as_u128(),
        };
        let cost = ledger.restore(sold, source, i64::from(l.qty)).map_err(domain_err)?;
        costs.push((l.line_id, cost.amount()));
    }
    p.save_moves(conn, &ledger, 0, &HashMap::new(), &HashMap::new()).await?;
    p.save_batches(conn, &ledger, &before).await?;
    Ok(costs)
}
