//! Публичный API «Денег» для зарплаты (ТЗ §7.2, §9.7; ADR-0070): выплата сотруднику — расход по статье «Зарплата».
//! Права и PIN-код проверяет `staff`; исправить такой расход можно только отменой выплаты.

use chrono::NaiveDate;
use module_auth::Confirmer;
use module_pos::services::expenses as till;
use platform::{AppError, AppResult, Ctx};
use sqlx::PgConnection;
use uuid::Uuid;

pub use super::profit::settled;
use super::{expenses, first_day, invalid, is_closed, lock};
use crate::repo as r;

pub struct Payout<'a> {
    /// Запись зарплаты; у расхода — тот же номер: повторная отправка не создаёт второго.
    pub id: Uuid,
    pub month: NaiveDate,
    pub amount: i64,
    /// `cash` / `own` / `bank` — как у расхода.
    pub method: &'a str,
    /// Кому и примечание.
    pub comment: &'a str,
}

/// Хватит ли в кассе на выплату наличными — до PIN-кода (замечание 539).
pub async fn can_pay_cash(conn: &mut PgConnection, ctx: &Ctx, amount: i64) -> AppResult<()> {
    till::can_take(conn, ctx, amount).await
}

/// Записать выплату в расходы; возвращает дату выплаты. Месяц в «Деньгах» закрыт — расход относится к текущему.
pub async fn pay(conn: &mut PgConnection, ctx: &Ctx, p: &Payout<'_>, who: Confirmer) -> AppResult<NaiveDate> {
    let store = ctx.device()?.store_id;
    lock(&mut *conn, store).await?;
    let today = r::today(&mut *conn).await?;
    let month = if is_closed(&mut *conn, store, p.month).await? {
        first_day(today)
    } else {
        p.month
    };
    let categories = module_catalog::expense_categories(&mut *conn).await?;
    let category = categories
        .iter()
        .filter(|c| c.group == "payroll")
        .min_by_key(|c| c.hidden)
        .map(|c| c.id)
        .ok_or_else(|| AppError::Validation(i18n::tr("expense-category-required").into()))?;
    let cash_op = match p.method {
        "cash" => Some(till::take(&mut *conn, ctx, p.id, category, p.amount, p.comment, who).await?),
        "own" | "bank" => None,
        _ => return invalid(i18n::tr("expense-method")),
    };
    let currency = module_core::tenants::currency(&mut *conn, ctx.tenant_id).await?;
    r::save(
        conn,
        &r::Save {
            id: p.id,
            tenant: ctx.tenant_id,
            store,
            user: ctx.user()?,
            date: today,
            month,
            category,
            amount: p.amount,
            method: p.method,
            cash_op,
            receipt: None,
            to_cogs: 0,
            residual: 0,
            residual_month: None,
            comment: Some(p.comment),
            photo: None,
            currency: &currency,
            source: "payroll",
            source_id: Some(p.id),
        },
    )
    .await?;
    Ok(today)
}

/// Почему выплату нельзя отменить: месяц закрыт или закрыта смена, из которой взяли деньги. Пусто — можно.
pub async fn locked(conn: &mut PgConnection, ctx: &Ctx, expense: Uuid) -> AppResult<Option<String>> {
    let store = ctx.device()?.store_id;
    let s = r::stored(&mut *conn, store, expense).await?.ok_or(AppError::NotFound)?;
    expenses::fixed(conn, ctx, store, &s).await
}

/// Отменить выплату после [`locked`]: расход удаляется, деньги возвращаются в кассу.
pub async fn cancel(conn: &mut PgConnection, ctx: &Ctx, expense: Uuid) -> AppResult<()> {
    let store = ctx.device()?.store_id;
    lock(&mut *conn, store).await?;
    let s = r::stored(&mut *conn, store, expense).await?.ok_or(AppError::NotFound)?;
    if let Some(why) = expenses::fixed(&mut *conn, ctx, store, &s).await? {
        return Err(AppError::Validation(why));
    }
    r::delete(&mut *conn, expense).await?;
    if let Some(op) = s.cash_operation_id {
        till::give_back(conn, op).await?;
    }
    Ok(())
}
