//! Публичный API склада для «Денег»: доставка, привязанная к проведённой приёмке, — в себестоимость её партий
//! (ТЗ §7.3; ADR-0067). Расчёт — `domain::stock::Ledger::allocate_delivery`.

use chrono::NaiveDate;
use domain::Money;
use domain::stock::StockError;
use platform::{AppError, AppResult, Ctx};
use sqlx::PgConnection;
use uuid::Uuid;

use super::posting::{Posting, batch_uuid, currency, domain_err};
use crate::repo::ledger as reg;

pub struct Delivery {
    /// Дата приёмки: в её месяц идёт неделимый остаток.
    pub receipt_date: NaiveDate,
    /// Доля на уже проданные единицы.
    pub to_cogs: i64,
    /// Неделимый остаток (решение Г1 от 02.12.2026).
    pub residual: i64,
}

pub async fn allocate(
    conn: &mut PgConnection,
    ctx: &Ctx,
    store: Uuid,
    receipt: Uuid,
    expense: Uuid,
    amount: i64,
) -> AppResult<Delivery> {
    let doc: Option<(NaiveDate, String)> = sqlx::query_as(
        "SELECT doc_date, currency FROM documents
         WHERE id = $1 AND store_id = $2 AND doc_type = 'receipt' AND status = 'posted' FOR UPDATE",
    )
    .bind(receipt)
    .bind(store)
    .fetch_optional(&mut *conn)
    .await?;
    let (receipt_date, code) = doc.ok_or_else(|| AppError::Validation(i18n::tr("delivery-receipt-posted").into()))?;
    let cur = currency(&code)?;
    let p = Posting {
        ctx,
        doc: receipt,
        store,
        currency: cur,
        at: super::drafts::now_micros(),
        by: ctx.user()?,
        source_type: "document",
    };
    let rows = reg::batches_of_receipt(conn, receipt).await?;
    let old: Vec<i64> = rows.iter().map(|b| b.unit_extra).collect();
    let (mut ledger, _) = p.ledger_from(rows);
    let a = ledger
        .allocate_delivery(receipt.as_u128(), Money::new(amount, cur))
        .map_err(|e| match e {
            // Закупка не указана ни у одной строки: делить не на что.
            StockError::NothingToAllocate => AppError::Validation(i18n::tr("delivery-no-cost").into()),
            other => domain_err(other),
        })?;
    for (b, before) in ledger.batches().iter().zip(old) {
        let batch = batch_uuid(b.id);
        let extra = b.unit_extra.amount() - before;
        sqlx::query(
            "INSERT INTO batch_deliveries (expense_id, batch_id, tenant_id, unit_extra, qty, at) VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(expense)
        .bind(batch)
        .bind(ctx.tenant_id)
        .bind(extra)
        .bind(super::posting::qty32(b.qty_left)?)
        .bind(p.at)
        .execute(&mut *conn)
        .await?;
        reg::add_unit_extra(conn, batch, extra).await?;
    }
    Ok(Delivery {
        receipt_date,
        to_cogs: a.to_cogs.amount(),
        residual: a.rounding_residual.amount(),
    })
}

/// Товар приёмки не двигался с привязки доставки — её можно исправить или убрать (ADR-0067, вопрос 163).
pub async fn untouched(conn: &mut PgConnection, expense: Uuid) -> AppResult<bool> {
    let same: Vec<bool> = sqlx::query_scalar(
        "SELECT b.qty_left = d.qty AND NOT EXISTS (SELECT 1 FROM stock_moves m WHERE m.batch_id = d.batch_id AND m.at > d.at)
         FROM batch_deliveries d JOIN batches b ON b.id = d.batch_id
         WHERE d.expense_id = $1 ORDER BY b.id FOR UPDATE OF b",
    )
    .bind(expense)
    .fetch_all(conn)
    .await?;
    Ok(same.into_iter().all(|s| s))
}

/// Убрать доставку расхода из себестоимости партий (после [`untouched`]).
pub async fn release(conn: &mut PgConnection, expense: Uuid) -> AppResult<()> {
    let shares: Vec<(Uuid, i64)> =
        sqlx::query_as("DELETE FROM batch_deliveries WHERE expense_id = $1 RETURNING batch_id, unit_extra")
            .bind(expense)
            .fetch_all(&mut *conn)
            .await?;
    for (batch, extra) in shares {
        reg::add_unit_extra(conn, batch, -extra).await?;
    }
    Ok(())
}
