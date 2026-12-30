//! «На смене» (ADR-0128): одна отметка для всех сотрудников. У кого есть право продавать, тот сразу числится и в открытой
//! кассе; остальные просто на смене.

use chrono::{DateTime, Utc};
use contracts::pos::{DutyPerson, DutyState, StaffInput};
use module_auth::Confirmer;
use module_core::audit::{Action, Confirmed};
use module_core::links;
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use super::{leave_shift, name, record};
use crate::repo as r;

/// Кто сейчас на смене во всём магазине.
pub async fn state(db: &Db, ctx: &Ctx) -> AppResult<DutyState> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let s = state_in(&mut tx, ctx).await?;
    tx.commit().await?;
    Ok(s)
}

async fn state_in(conn: &mut PgConnection, ctx: &Ctx) -> AppResult<DutyState> {
    let here = r::open_shift(conn, ctx.device()?.device_id).await?.map(|s| s.id);
    let people = r::on_duty(conn, here)
        .await?
        .into_iter()
        .map(|p| DutyPerson {
            user_id: p.user_id,
            name: name(Some(p.first_name), p.last_name),
            role_name: p.role_name,
            started_at: p.started_at.to_rfc3339(),
            in_till: p.here,
            closes_till: p.last_here,
        })
        .collect();
    Ok(DutyState { people })
}

/// «Добавить»: сотрудник подтверждает своим PIN-кодом или бейджем; без подтверждения — вошедший.
pub async fn add(db: &Db, ctx: &Ctx, input: &StaffInput) -> AppResult<DutyState> {
    let who = module_auth::confirm_anyone(db, ctx, input.confirmation.as_ref()).await?;
    let now = Utc::now();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    // Два устройства отмечают одного сотрудника разом — второе узнаёт, что он уже на смене.
    r::lock_person(&mut tx, who.user_id).await?;
    let d = ctx.device()?;
    // Во вчерашнюю кассу не добавляют: сотрудник просто на смене и попадёт в сегодняшнюю, когда её откроют (ADR-0129).
    let own = match r::open_shift(&mut tx, d.device_id).await? {
        Some(s) if r::overdue(&mut tx, s.id).await?.is_none() => Some(s.id),
        _ => None,
    };
    let sells = r::sells(&mut tx, who.user_id).await?;
    if let Some(shift) = own.filter(|_| sells) {
        super::hold(&mut tx, shift, true).await?;
        super::mark(&mut tx, ctx, shift, &who, now).await?;
    } else {
        if r::till_of(&mut tx, who.user_id).await?.is_some() || r::has_duty(&mut tx, who.user_id).await? {
            return Err(AppError::Validation(i18n::tr("seller-already-on").into()));
        }
        // Отмечается с телефона, а касса открыта на компьютере — он сразу числится в ней.
        let till = match sells {
            true => r::shared_till(&mut tx, d.store_id).await?,
            false => None,
        };
        let till = match till {
            Some(shift) if r::overdue(&mut tx, shift).await?.is_some() => None,
            till => till,
        };
        match till {
            Some(shift) => {
                r::start_staff(&mut tx, ctx.tenant_id, shift, who.user_id, now, stored(who.by)).await?;
            }
            None => r::start_duty(&mut tx, ctx.tenant_id, who.user_id, now, stored(who.by)).await?,
        }
        started(&mut tx, ctx, till.unwrap_or(who.user_id), &who).await?;
    }
    let s = state_in(&mut tx, ctx).await?;
    tx.commit().await?;
    Ok(s)
}

/// Другого значения таблица не примет; что подтверждения не было, видно в журнале.
pub(super) fn stored(by: Confirmed) -> &'static str {
    match by {
        Confirmed::None => Confirmed::Pin.as_str(),
        by => by.as_str(),
    }
}

pub(super) async fn started(conn: &mut PgConnection, ctx: &Ctx, entity: Uuid, who: &Confirmer) -> AppResult<()> {
    record(
        conn,
        ctx,
        "shift_staff",
        entity,
        Action::Create,
        who.by,
        serde_json::json!({ "user_id": who.user_id, "started": true }),
    )
    .await
}

/// «Закончить»: подтверждает сам сотрудник или тот, у кого есть право (ADR-0098). Последний, кто числится в кассе, уходит
/// вместе с её закрытием; кто в кассе не числится — когда угодно.
pub async fn end(db: &Db, ctx: &Ctx, user_id: Uuid, input: &StaffInput) -> AppResult<DutyState> {
    let who = module_auth::confirm_by_self_or(
        db,
        ctx,
        user_id,
        contracts::permissions::Permission::PosShiftStaffEnd,
        input.confirmation.as_ref(),
        i18n::tr("staff-end-not-self"),
    )
    .await?;
    let now = Utc::now();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    r::lock_person(&mut tx, user_id).await?;
    let duty = r::end_duty(&mut tx, user_id, now).await? > 0;
    match r::till_of(&mut tx, user_id).await? {
        Some(till) => {
            if only_one(&mut tx, till.shift_id, user_id).await? {
                let here = r::open_shift(&mut tx, ctx.device()?.device_id).await?;
                return Err(AppError::Validation(if here.is_some_and(|s| s.id == till.shift_id) {
                    i18n::tr("staff-end-last").into()
                } else {
                    i18n::t!("staff-end-last-elsewhere", name = till.device)
                }));
            }
            leave_shift(&mut tx, ctx, till.shift_id, user_id, now, &who).await?;
        }
        None if duty => {
            record(
                &mut tx,
                ctx,
                "shift_staff",
                user_id,
                Action::Update,
                who.by,
                serde_json::json!({ "user_id": user_id, "ended": true, "ended_by": who.user_id }),
            )
            .await?;
        }
        None => return Err(AppError::Validation(i18n::tr("seller-not-on").into())),
    }
    let s = state_in(&mut tx, ctx).await?;
    tx.commit().await?;
    Ok(s)
}

/// В кассе больше никого, кроме этого сотрудника. Двое уходят одновременно — второй ждёт первого.
pub(super) async fn only_one(conn: &mut PgConnection, shift: Uuid, user_id: Uuid) -> AppResult<bool> {
    r::lock_shift(conn, shift).await?;
    let on = r::staff(conn, shift).await?;
    Ok(!on.is_empty() && on.iter().all(|s| s.user_id == user_id))
}

/// Сотрудник начинает продавать в смене `shift`, а числится в другой кассе: он переходит сюда, если там остаётся кто-то ещё.
/// `false` — он там последний: сначала нужно закрыть ту кассу.
pub(super) async fn come_here(
    conn: &mut PgConnection,
    ctx: &Ctx,
    shift: Uuid,
    who: &Confirmer,
    now: DateTime<Utc>,
) -> AppResult<bool> {
    let d = ctx.device()?;
    let elsewhere = r::till_of(conn, who.user_id).await?.filter(|t| t.shift_id != shift);
    // Без связи о другой кассе ничего не известно: отметка в ней не мешает работать здесь (ADR-0082).
    let Some(till) = elsewhere else { return Ok(true) };
    if links::cut_off(conn, d.store_id).await? {
        return Ok(true);
    }
    if only_one(conn, till.shift_id, who.user_id).await? {
        return Ok(false);
    }
    leave_shift(conn, ctx, till.shift_id, who.user_id, now, who).await?;
    Ok(true)
}

/// Кассу открыли: кто уже на смене и вправе продавать, числится и в ней. В отдельной кассе личного устройства — только его владелец.
pub(super) async fn join_till(conn: &mut PgConnection, ctx: &Ctx, shift: Uuid, now: DateTime<Utc>) -> AppResult<()> {
    for (user, by) in r::waiting_sellers(conn, ctx.device()?.device_id).await? {
        r::start_staff(conn, ctx.tenant_id, shift, user, now, &by).await?;
    }
    Ok(())
}
