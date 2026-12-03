//! Подтверждение важного действия (ТЗ 4.3, 5.2; ADR-0012).
//!
//! - [`confirm`] — сотрудник сессии сам подтверждает своё действие, если у его роли право отмечено
//!   «PIN» (`role_permissions.require_pin`): складские документы.
//! - [`confirm_by_any`] — действие подтверждает любой сотрудник, у которого есть право, — своим PIN
//!   или бейджем: касса, продажа при нулевом остатке — PIN управляющего (веха В2).
//!
//! Обе функции проверяют подтверждение до транзакции действия: счётчик неверных PIN сохраняется,
//! даже если действие не выполнится.

use chrono::{DateTime, Utc};
use contracts::Permission;
use contracts::api::Confirmation;
use module_core::audit::Confirmed;
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repo;
use crate::services::login::pin_attempt;

/// Кто и чем подтвердил действие — для аудита.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Confirmer {
    pub by: Confirmed,
    pub user_id: Uuid,
}

/// Подтверждение сотрудником сессии. Возвращает, чем подтверждено (`None` — не требовалось).
pub async fn confirm(
    db: &Db,
    ctx: &Ctx,
    permission: Permission,
    confirmation: Option<&Confirmation>,
    now: DateTime<Utc>,
) -> AppResult<Confirmed> {
    let user_id = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let required = repo::permission_requires_pin(&mut tx, user_id, permission.code())
        .await?
        .ok_or(AppError::Forbidden)?;
    if !required {
        tx.commit().await?;
        return Ok(Confirmed::None);
    }
    let c = confirmation.ok_or(AppError::ConfirmRequired)?;
    if let Confirmation::Pin {
        user_id: Some(other), ..
    } = c
        && *other != user_id
    {
        return Err(AppError::Validation("Подтвердите своим PIN-кодом".into()));
    }
    let who = check(&mut tx, ctx, c, user_id, now).await;
    tx.commit().await?;
    let who = who?;
    if who.user_id != user_id {
        return Err(AppError::Validation(
            "Бейдж не найден или принадлежит другому сотруднику".into(),
        ));
    }
    Ok(who.by)
}

/// Подтверждение любым сотрудником, у которого есть право (с отметкой «PIN» или без).
/// Подтверждение обязательно всегда.
pub async fn confirm_by_any(
    db: &Db,
    ctx: &Ctx,
    permission: Permission,
    confirmation: Option<&Confirmation>,
    now: DateTime<Utc>,
) -> AppResult<Confirmer> {
    let session_user = ctx.user()?;
    let c = confirmation.ok_or(AppError::ConfirmRequired)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let who = check(&mut tx, ctx, c, session_user, now).await;
    tx.commit().await?;
    let who = who?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let has = repo::permission_requires_pin(&mut tx, who.user_id, permission.code()).await?;
    tx.commit().await?;
    if has.is_none() {
        return Err(AppError::Validation(
            "У этого сотрудника нет права подтвердить действие".into(),
        ));
    }
    Ok(who)
}

/// Проверка PIN (с учётом паузы после неверных) или бейджа. Результат — кто подтвердил.
/// Внешняя ошибка — только сбой БД; отказ — во внутреннем результате, чтобы вызывающий
/// зафиксировал счётчик неверных PIN.
async fn check(
    conn: &mut PgConnection,
    ctx: &Ctx,
    c: &Confirmation,
    session_user: Uuid,
    now: DateTime<Utc>,
) -> AppResult<Confirmer> {
    match c {
        Confirmation::Pin { pin, user_id } => {
            let id = user_id.unwrap_or(session_user);
            let user = repo::user_auth(conn, id)
                .await?
                .filter(|u| u.access_closed_at.is_none() && !u.pin_temporary);
            let Some(user) = user else {
                return Err(AppError::Validation(
                    "Сотрудник не найден или ещё не сменил временный PIN".into(),
                ));
            };
            if let Err(e) = pin_attempt(conn, ctx.tenant_id, ctx.device_id, &user, pin, now).await? {
                return Err(match e {
                    AppError::WrongPin => AppError::ConfirmWrongPin,
                    other => other,
                });
            }
            Ok(Confirmer {
                by: Confirmed::Pin,
                user_id: id,
            })
        }
        Confirmation::Badge { code } => {
            let id = repo::user_by_active_badge(conn, code.trim())
                .await?
                .ok_or_else(|| AppError::Validation("Бейдж не найден или не действует".into()))?;
            let active = repo::user_auth(conn, id)
                .await?
                .is_some_and(|u| u.access_closed_at.is_none());
            if !active {
                return Err(AppError::Validation("Бейдж не найден или не действует".into()));
            }
            Ok(Confirmer {
                by: Confirmed::Badge,
                user_id: id,
            })
        }
    }
}
