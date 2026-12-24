//! Публичный API кассы для «Денег» (ТЗ §3.7: в кассовые операции пишет только `pos`; ADR-0067, вопрос 162): расход
//! «из кассы» — изъятие в открытой смене этого компьютера.

use chrono::Utc;
use module_auth::Confirmer;
use platform::{AppError, AppResult, Ctx};
use sqlx::PgConnection;
use uuid::Uuid;

use super::{need_shift, tenge};
use crate::repo as r;

/// Наличные в кассе этого компьютера; `None` — смена закрыта.
pub async fn cash_now(conn: &mut PgConnection, device: Uuid) -> AppResult<Option<i64>> {
    let Some(s) = r::open_shift(&mut *conn, device).await? else {
        return Ok(None);
    };
    let sums = r::shift_sums(conn, s.id).await?;
    Ok(Some(
        s.cash_start + sums.sales_cash - sums.returns_cash + sums.cash_in - sums.cash_out,
    ))
}

/// Изъятие под расход: не больше, чем есть в кассе. Причина — та, что ведёт в статью расхода, иначе «другое».
pub async fn take(
    conn: &mut PgConnection,
    ctx: &Ctx,
    expense: Uuid,
    category: Uuid,
    amount: i64,
    note: &str,
    who: Confirmer,
) -> AppResult<Uuid> {
    let shift = need_shift(&mut *conn, ctx).await?;
    let have = cash_now(&mut *conn, ctx.device()?.device_id).await?.unwrap_or(0);
    if amount > have {
        return Err(AppError::Validation(i18n::t!("cash-out-max", sum = tenge(have))));
    }
    let reason: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM reasons WHERE operation = 'cash_out' AND (expense_category_id = $1 OR name = 'другое')
         ORDER BY expense_category_id IS NULL, name LIMIT 1",
    )
    .bind(category)
    .fetch_optional(&mut *conn)
    .await?;
    let reason = reason.ok_or_else(|| AppError::Validation(i18n::tr("reason-required").into()))?;
    let id = Uuid::now_v7();
    let note: String = note.chars().take(300).collect();
    r::insert_cash_op(
        &mut *conn,
        id,
        ctx.tenant_id,
        shift.id,
        "out",
        amount,
        reason,
        Some(&note),
        who.user_id,
        who.by.as_str(),
        Utc::now(),
    )
    .await?;
    sqlx::query("UPDATE cash_operations SET expense_id = $2 WHERE id = $1")
        .bind(id)
        .bind(expense)
        .execute(conn)
        .await?;
    Ok(id)
}

/// Изъятие расхода можно вернуть: его смена открыта на этом компьютере.
pub async fn can_return(conn: &mut PgConnection, ctx: &Ctx, op: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM cash_operations o JOIN shifts s ON s.id = o.shift_id
                        WHERE o.id = $1 AND s.status = 'open' AND s.device_id = $2)",
    )
    .bind(op)
    .bind(ctx.device_id)
    .fetch_one(conn)
    .await?)
}

/// Убрать изъятие исправленного или удалённого расхода (после [`can_return`]); след остаётся в журнале расхода.
pub async fn give_back(conn: &mut PgConnection, op: Uuid) -> AppResult<()> {
    sqlx::query("DELETE FROM cash_operations WHERE id = $1 AND expense_id IS NOT NULL")
        .bind(op)
        .execute(conn)
        .await?;
    Ok(())
}
