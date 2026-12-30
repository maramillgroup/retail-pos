//! Публичный API кассы для «Денег» (ТЗ §3.7: в кассовые операции пишет только `pos`; ADR-0067, вопрос 162): расход
//! «из кассы» — изъятие в открытой смене этого компьютера.

use chrono::{NaiveDate, Utc};
use module_auth::Confirmer;
use platform::{AppError, AppResult, Ctx};
use sqlx::PgConnection;
use uuid::Uuid;

use super::{need_shift, tenge};
use crate::repo as r;

/// Строка «Расход исправлен после закрытия» в отчёте смены: сколько на деле ушло на расход и сколько было изъято.
pub(super) fn correction_row(o: &super::CashRow) -> Option<contracts::pos::CashMove> {
    Some(contracts::pos::CashMove {
        at: o.corrected_at?.to_rfc3339(),
        to: None,
        what: i18n::tr("shift-expense-corrected").into(),
        who: super::name(o.corrected_first.clone(), o.corrected_last.clone()),
        reason: i18n::t!(
            "shift-expense-corrected-from",
            old = tenge(o.amount),
            what = o
                .expense
                .clone()
                .or_else(|| o.comment.clone())
                .unwrap_or_else(|| o.reason.clone())
        ),
        // Деньги ушли из кассы — с минусом, как само изъятие.
        amount: -o.corrected_amount?,
        balance: true,
    })
}

/// Наличные в кассе, где работает это устройство; `None` — смена закрыта.
pub async fn cash_now(conn: &mut PgConnection, device: Uuid) -> AppResult<Option<i64>> {
    let Some(s) = r::open_shift(&mut *conn, device).await? else {
        return Ok(None);
    };
    let sums = r::shift_sums(conn, s.id).await?;
    Ok(Some(super::in_till(&s, &sums)))
}

/// Наличные в смене сейчас.
pub async fn cash_of(conn: &mut PgConnection, shift: Uuid) -> AppResult<i64> {
    let s = r::shift(&mut *conn, shift).await?.ok_or(AppError::NotFound)?;
    let sums = r::shift_sums(conn, shift).await?;
    Ok(super::in_till(&s, &sums))
}

/// Наличные для «Расходов»: касса этого компьютера, а если на нём смена закрыта — открытая позже всех в магазине, с
/// номером её смены (замечание 1027). Та же, что в «Финансы › Касса» (замечание 1008).
pub async fn cash_in_store(
    conn: &mut PgConnection,
    store: Uuid,
    device: Uuid,
) -> AppResult<Option<(i64, Option<i32>)>> {
    if let Some(cash) = cash_now(&mut *conn, device).await? {
        return Ok(Some((cash, None)));
    }
    let other: Option<(Uuid, i32)> = sqlx::query_as(
        "SELECT id, number FROM shifts WHERE store_id = $1 AND status = 'open' ORDER BY opened_at DESC LIMIT 1",
    )
    .bind(store)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((shift, number)) = other else {
        return Ok(None);
    };
    Ok(Some((cash_of(conn, shift).await?, Some(number))))
}

/// Можно ли взять столько из кассы: смена открыта и денег хватает. Спрашивают до PIN-кода (замечание 539).
pub async fn can_take(conn: &mut PgConnection, ctx: &Ctx, amount: i64) -> AppResult<()> {
    need_shift(&mut *conn, ctx).await?;
    let have = cash_now(conn, ctx.device()?.device_id).await?.unwrap_or(0);
    if amount > have {
        return Err(AppError::Validation(i18n::t!("cash-out-max", sum = tenge(have))));
    }
    Ok(())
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
    super::hold(&mut *conn, shift.id, true).await?;
    can_take(&mut *conn, ctx, amount).await?;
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
        .execute(&mut *conn)
        .await?;
    let about = serde_json::json!({ "op_id": id });
    module_core::outbox::publish(conn, ctx.tenant_id, contracts::events::CASH_MOVED, about).await?;
    Ok(id)
}

/// Смена, из которой взяли деньги на расход.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Till {
    /// Открыта, и это устройство работает в ней: изъятие можно вернуть или переписать.
    Open,
    /// Открыта в другой кассе.
    Elsewhere,
    /// Закрыта: наличные пересчитаны, изъятие больше не меняется — только [`correct`].
    Closed,
}

pub async fn till(conn: &mut PgConnection, ctx: &Ctx, op: Uuid) -> AppResult<Till> {
    let shift: Option<(String, Uuid)> = sqlx::query_as(
        "SELECT s.status, s.id FROM cash_operations o JOIN shifts s ON s.id = o.shift_id WHERE o.id = $1",
    )
    .bind(op)
    .fetch_optional(&mut *conn)
    .await?;
    let here = match ctx.device_id {
        Some(d) => r::open_shift(conn, d).await?.map(|s| s.id),
        None => None,
    };
    Ok(match shift {
        Some((status, id)) if status == "open" && Some(id) == here => Till::Open,
        Some((status, _)) if status == "open" => Till::Elsewhere,
        _ => Till::Closed,
    })
}

/// Изъятие расхода в уже закрытой смене и его день по часам магазина — даже если расход потом записали не из кассы.
pub async fn closed_op(conn: &mut PgConnection, expense: Uuid) -> AppResult<Option<(Uuid, NaiveDate)>> {
    Ok(sqlx::query_as(
        "SELECT o.id, (o.at AT TIME ZONE t.timezone)::date
         FROM cash_operations o JOIN shifts s ON s.id = o.shift_id JOIN tenants t ON t.id = o.tenant_id
         WHERE o.expense_id = $1 AND s.status <> 'open' ORDER BY o.at DESC LIMIT 1",
    )
    .bind(expense)
    .fetch_optional(conn)
    .await?)
}

/// Поправка после закрытия смены: изъятие, итоги и расхождение смены остаются, исправленная сумма видна рядом.
/// Вернули прежнюю сумму — поправки нет.
pub async fn correct(conn: &mut PgConnection, op: Uuid, amount: i64, by: Uuid) -> AppResult<()> {
    sqlx::query(
        "UPDATE cash_operations SET corrected_amount = nullif($2, amount),
                corrected_at = CASE WHEN amount <> $2 THEN now() END, corrected_by = CASE WHEN amount <> $2 THEN $3 END
         WHERE id = $1 AND coalesce(corrected_amount, amount) <> $2",
    )
    .bind(op)
    .bind(amount)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(())
}

/// Убрать изъятие исправленного или удалённого расхода (смена открыта, [`Till::Open`]); след остаётся в журнале расхода.
pub async fn give_back(conn: &mut PgConnection, op: Uuid) -> AppResult<()> {
    sqlx::query("DELETE FROM cash_operations WHERE id = $1 AND expense_id IS NOT NULL")
        .bind(op)
        .execute(conn)
        .await?;
    Ok(())
}
