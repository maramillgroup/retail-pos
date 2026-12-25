//! Проданное без остатка — по партиям, которые пришли позже (ТЗ §7.3, ADR-0091). Работает только сервер учёта: у него
//! движения всех компьютеров магазина, а программа на ПК без связи держит оценку по последней партии.

use domain::stock::assign_open;
use platform::{AppError, AppResult};
use sqlx::PgConnection;
use uuid::Uuid;

use super::recount::recount;
use crate::repo::ledger as reg;

/// Строка чека продажи с новой себестоимостью.
pub struct Recosted {
    pub line_id: Uuid,
    pub cost: i64,
}

fn qty32(q: i64) -> AppResult<i32> {
    i32::try_from(q).map_err(|e| AppError::Internal(e.to_string()))
}

/// Отнести продажи варианта без партии к партиям с остатком. Месяц продажи закрыт — себестоимость чека прежняя, разницу
/// «Прибыль» показывает в месяце приёмки (`late_delivery`).
pub async fn settle(conn: &mut PgConnection, store: Uuid, sku: Uuid) -> AppResult<Vec<Recosted>> {
    // Блокировка — как у проведения; готовые остатки до чтения — по движениям.
    recount(conn, &[sku]).await?;
    let sales = reg::open_sales(conn, store, sku).await?;
    let mut open = vec![0; sales.len()];
    // Возвращённое — с конца строки чека, как и при возврате.
    let mut back: std::collections::HashMap<Uuid, i64> = sales.iter().map(|s| (s.line_id, s.returned)).collect();
    for (s, o) in sales.iter().zip(open.iter_mut()).rev() {
        let qty = i64::from(s.qty);
        let returned = back.get(&s.line_id).copied().unwrap_or(0).min(qty);
        if let Some(left) = back.get_mut(&s.line_id) {
            *left -= returned;
        }
        *o = qty - returned;
    }
    let batches = reg::batches_left(conn, store, sku).await?;
    let left: Vec<i64> = batches.iter().map(|b| i64::from(b.1)).collect();
    let parts = assign_open(&open, &left);
    let mut lines: Vec<Uuid> = Vec::new();
    for (i, s) in sales.iter().enumerate() {
        let mine: Vec<(usize, i64)> = parts.iter().filter(|p| p.0 == i).map(|p| (p.1, p.2)).collect();
        if mine.is_empty() {
            continue;
        }
        let day = reg::local_date(conn, store, s.at).await?;
        let closed = reg::month_closed(conn, store, day).await?;
        let mut rest_qty = i64::from(s.qty);
        let mut rest_cost = s.cost_amount;
        for (b, qty) in mine {
            let (batch, _, unit) = batches[b];
            // Прежняя себестоимость этих единиц; у последней части — весь остаток суммы.
            let before = if qty == rest_qty {
                rest_cost
            } else {
                rest_cost / rest_qty * qty
            };
            let cost = if closed { before } else { unit * qty };
            if qty == rest_qty {
                reg::assign_move(conn, s.id, qty32(qty)?, Some(batch), cost).await?;
            } else {
                reg::split_move(conn, s.id, qty32(qty)?, Some(batch), cost).await?;
                reg::assign_move(conn, s.id, qty32(rest_qty - qty)?, None, rest_cost - before).await?;
            }
            rest_qty -= qty;
            rest_cost -= before;
        }
        if !closed && !lines.contains(&s.line_id) {
            lines.push(s.line_id);
        }
    }
    if parts.is_empty() {
        return Ok(Vec::new());
    }
    recount(conn, &[sku]).await?;
    let mut out = Vec::with_capacity(lines.len());
    for line_id in lines {
        out.push(Recosted {
            line_id,
            cost: reg::line_cost(conn, line_id).await?,
        });
    }
    Ok(out)
}
