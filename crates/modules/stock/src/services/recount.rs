//! Остатки и партии по движениям (ADR-0063): движения приходят с нескольких компьютеров, готовый остаток не копируется.

use std::collections::HashMap;

use domain::stock::{CountedBatch, left_by_moves};
use platform::{AppError, AppResult};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repo::ledger as reg;

/// Пересчитать `stock_balances`, `batches.qty_left` и `batches.unit_extra` вариантов по `stock_moves` в текущей транзакции. Строки
/// блокируются до пересчёта: проведение на самом сервере в это время ждёт.
pub async fn recount(conn: &mut PgConnection, skus: &[Uuid]) -> AppResult<()> {
    if skus.is_empty() {
        return Ok(());
    }
    reg::lock_counted(conn, skus).await?;
    let mut by_sku: HashMap<(Uuid, Uuid), Vec<reg::CountedRow>> = HashMap::new();
    for r in reg::batches_by_moves(conn, skus).await? {
        by_sku.entry((r.store_id, r.sku_id)).or_default().push(r);
    }
    for rows in by_sku.values() {
        let counted: Vec<CountedBatch> = rows
            .iter()
            .map(|r| CountedBatch {
                qty_in: i64::from(r.qty_in),
                by_moves: r.by_moves,
            })
            .collect();
        for (r, left) in rows.iter().zip(left_by_moves(&counted)) {
            let left = i32::try_from(left).map_err(|e| AppError::Internal(e.to_string()))?;
            if left != r.qty_left {
                reg::set_qty_left(conn, r.id, left).await?;
            }
        }
    }
    reg::extras_by_deliveries(conn, skus).await?;
    reg::balances_by_moves(conn, skus).await
}

/// То же и для партий, у которых изменилась доставка: `batches` — их id (ADR-0067).
pub async fn recount_with(conn: &mut PgConnection, mut skus: Vec<Uuid>, batches: &[Uuid]) -> AppResult<()> {
    if !batches.is_empty() {
        skus.extend(reg::skus_of_batches(conn, batches).await?);
    }
    skus.sort_unstable();
    skus.dedup();
    recount(conn, &skus).await
}
