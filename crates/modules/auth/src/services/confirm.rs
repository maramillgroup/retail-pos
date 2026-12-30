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
use contracts::api::{ConfirmPerson, Confirmation};
use module_core::audit::Confirmed;
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repo;
use crate::services::authz::{requires_pin, session_needs_pin};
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
    let required = session_needs_pin(&mut tx, ctx, permission)
        .await?
        .ok_or(AppError::Forbidden)?;
    if !required {
        tx.commit().await?;
        return Ok(Confirmed::None);
    }
    let c = given(confirmation).ok_or(AppError::ConfirmRequired)?;
    if let Confirmation::Pin {
        user_id: Some(other), ..
    } = c
        && *other != user_id
    {
        return Err(AppError::Validation(i18n::tr("confirm-own-pin").into()));
    }
    let who = check(&mut tx, ctx, c, user_id, now).await;
    tx.commit().await?;
    let who = who?;
    if who.user_id != user_id {
        return Err(AppError::Validation(i18n::tr("confirm-badge-foreign").into()));
    }
    Ok(who.by)
}

/// Свой PIN-код для изменения собственного входа (Face ID, ADR-0096): нужен всегда, права роли ни при чём.
pub(super) async fn own_pin(db: &Db, ctx: &Ctx, pin: &str, now: DateTime<Utc>) -> AppResult<()> {
    let user_id = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let own = Confirmation::Pin {
        pin: pin.to_owned(),
        user_id: Some(user_id),
    };
    let who = check(&mut tx, ctx, &own, user_id, now).await;
    tx.commit().await?;
    who.map(|_| ())
}

/// Вошедший подтверждает сам, всегда — кодом, бейджем или Face ID: он отвечает за другого (ADR-0121).
pub(super) async fn own(
    db: &Db,
    ctx: &Ctx,
    confirmation: Option<&Confirmation>,
    now: DateTime<Utc>,
) -> AppResult<Confirmer> {
    let user_id = ctx.user()?;
    let c = given(confirmation).ok_or(AppError::ConfirmRequired)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let who = check(&mut tx, ctx, c, user_id, now).await;
    tx.commit().await?;
    let who = who?;
    if who.user_id == user_id {
        Ok(who)
    } else {
        Err(AppError::Validation(i18n::tr("confirm-own-pin").into()))
    }
}

/// Права действий, которые за вошедшего подтверждает другой сотрудник.
const BY_ANY: [Permission; 12] = [
    Permission::PosSell,
    Permission::PosShiftOpenClose,
    Permission::PosShiftStaffEnd,
    Permission::PosReturn,
    Permission::PosDiscountManual,
    Permission::PosCashInOut,
    Permission::PosCashOut,
    Permission::PosSellNoStock,
    Permission::PosLineRemove,
    Permission::StockInventoryCount,
    Permission::StaffPayrollPay,
    Permission::SettingsDevices,
];

/// Действующие сотрудники и что из [`BY_ANY`] им разрешено.
pub async fn people(db: &Db, ctx: &Ctx) -> AppResult<Vec<ConfirmPerson>> {
    let codes: Vec<&str> = BY_ANY.iter().map(|p| p.code()).collect();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = repo::confirm_people(&mut tx, &codes).await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|u| ConfirmPerson {
            user_id: u.id,
            display_name: super::display_name(&u.first_name, u.last_name.as_deref()),
            role_name: u.role_name,
            is_owner: u.owner,
            rights: u.rights,
            discount_max_bp: u.discount_max_bp,
            return_max: u.return_max,
        })
        .collect())
}

/// Окно без PIN-кода присылает пустой PIN — это «без подтверждения».
fn given(c: Option<&Confirmation>) -> Option<&Confirmation> {
    c.filter(|c| !matches!(c, Confirmation::Pin { pin, .. } if pin.is_empty()))
}

/// Подтверждение любым сотрудником, у которого есть право (с отметкой «PIN» или без). Без подтверждения — только своё
/// действие, если у роли для него «PIN-код» выключен (ADR-0119). Запрещённое вошедшему не разрешит и другой сотрудник.
pub async fn confirm_by_any(
    db: &Db,
    ctx: &Ctx,
    permission: Permission,
    confirmation: Option<&Confirmation>,
    now: DateTime<Utc>,
) -> AppResult<Confirmer> {
    let session_user = ctx.user()?;
    if permission.askable() {
        let mut tx = db.tenant_tx(ctx.tenant_id).await?;
        let denied = repo::denied(&mut tx, session_user).await?;
        tx.commit().await?;
        if denied.iter().any(|c| c == permission.code()) {
            return Err(AppError::Validation(i18n::tr("confirm-denied").into()));
        }
    }
    let Some(c) = given(confirmation) else {
        let mut tx = db.tenant_tx(ctx.tenant_id).await?;
        // Кто на смене, кто продал и кто считает — это о человеке, а не о действии: без кода не узнать.
        let free = permission.confirmable() && session_needs_pin(&mut tx, ctx, permission).await? == Some(false);
        tx.commit().await?;
        return if free {
            Ok(Confirmer {
                by: Confirmed::None,
                user_id: session_user,
            })
        } else {
            Err(AppError::ConfirmRequired)
        };
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let who = check(&mut tx, ctx, c, session_user, now).await;
    tx.commit().await?;
    let who = who?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let has = requires_pin(&mut tx, who.user_id, permission).await?;
    tx.commit().await?;
    if has.is_none() {
        return Err(AppError::Validation(i18n::tr("confirm-no-right").into()));
    }
    Ok(who)
}

/// Как [`confirm_by_any`], но разрешить могли и с телефона (ADR-0121). Действие обязано вызвать `spend_ask` в своей
/// транзакции: иначе одним ответом воспользуются дважды.
pub async fn confirm_or_asked(
    db: &Db,
    ctx: &Ctx,
    permission: Permission,
    confirmation: Option<&Confirmation>,
    now: DateTime<Utc>,
) -> AppResult<Confirmer> {
    let Some(Confirmation::Asked { ask }) = confirmation else {
        return confirm_by_any(db, ctx, permission, confirmation, now).await;
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let who = super::asks::allowed(&mut tx, ctx, *ask, permission, now).await?;
    tx.commit().await?;
    Ok(who)
}

/// Подтверждение владельцем — его PIN-кодом или бейджем, даже если он уже вошёл. Подтвердил другой сотрудник — отказ с
/// текстом `refusal`.
pub async fn confirm_by_owner(
    db: &Db,
    ctx: &Ctx,
    confirmation: Option<&Confirmation>,
    refusal: &str,
) -> AppResult<Confirmer> {
    let who = confirm_by_any(db, ctx, Permission::SettingsCompany, confirmation, Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let owner = super::authz::is_owner(&mut tx, who.user_id).await?;
    tx.commit().await?;
    if owner {
        Ok(who)
    } else {
        Err(AppError::Validation(refusal.into()))
    }
}

/// Кто это — по бейджу или PIN-коду любого действующего сотрудника: право не нужно (отметка на смене, ADR-0128). Без
/// подтверждения — вошедший.
pub async fn confirm_anyone(db: &Db, ctx: &Ctx, confirmation: Option<&Confirmation>) -> AppResult<Confirmer> {
    let session_user = ctx.user()?;
    let Some(c) = given(confirmation) else {
        return Ok(Confirmer {
            by: Confirmed::None,
            user_id: session_user,
        });
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let who = check(&mut tx, ctx, c, session_user, Utc::now()).await;
    tx.commit().await?;
    who
}

/// Действие над сотрудником `subject`: подтверждает он сам либо сотрудник с правом `permission` — своим PIN-кодом или
/// бейджем, кто бы ни вошёл (ADR-0098). Без подтверждения — только о себе на своём личном устройстве (ADR-0119);
/// подтвердил кто-то третий — отказ `refusal`.
pub async fn confirm_by_self_or(
    db: &Db,
    ctx: &Ctx,
    subject: Uuid,
    permission: Permission,
    confirmation: Option<&Confirmation>,
    refusal: &str,
) -> AppResult<Confirmer> {
    let session_user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let Some(c) = given(confirmation) else {
        // На своём личном устройстве о себе подтверждают, только если это включено у роли (ADR-0119).
        let free = subject == session_user && repo::free_device(&mut tx, session_user, ctx.device()?.device_id).await?;
        tx.commit().await?;
        return if free {
            Ok(Confirmer {
                by: Confirmed::None,
                user_id: session_user,
            })
        } else {
            Err(AppError::ConfirmRequired)
        };
    };
    let who = check(&mut tx, ctx, c, session_user, Utc::now()).await;
    tx.commit().await?;
    let who = who?;
    if who.user_id == subject {
        return Ok(who);
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let has = requires_pin(&mut tx, who.user_id, permission).await?;
    tx.commit().await?;
    match has {
        Some(_) => Ok(who),
        None => Err(AppError::Validation(refusal.into())),
    }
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
                .filter(|u| u.access_closed_at.is_none());
            let Some(user) = user else {
                return Err(AppError::Validation(i18n::tr("confirm-employee-not-found").into()));
            };
            // «Проверка без PIN-кодов» (ADR-0079): подходит любой код; кто подтверждает и его право — как всегда.
            if ctx.pin_free {
                return Ok(Confirmer {
                    by: Confirmed::Pin,
                    user_id: id,
                });
            }
            if let Err(e) = pin_attempt(conn, ctx.tenant_id, ctx.device_id, &user, pin, now).await? {
                return Err(match e {
                    AppError::WrongPin => AppError::ConfirmWrongPin,
                    other => other,
                });
            }
            // PIN-код верный, но временный: сказать, что сделать, а не «неверный» (замечание 466).
            if user.pin_temporary {
                return Err(AppError::Validation(i18n::tr("confirm-pin-temporary").into()));
            }
            Ok(Confirmer {
                by: Confirmed::Pin,
                user_id: id,
            })
        }
        // Ответ с телефона действует только там, где его ждут (`confirm_or_asked`).
        Confirmation::Asked { .. } => Err(AppError::ConfirmRequired),
        Confirmation::Face { code } => {
            let id = super::face::confirmed(conn, ctx, code, session_user, now)
                .await?
                .ok_or_else(|| AppError::Validation(i18n::tr("face-confirm-failed").into()))?;
            Ok(Confirmer {
                by: Confirmed::Face,
                user_id: id,
            })
        }
        Confirmation::Badge { code } => {
            let id = repo::user_by_active_badge(conn, &code.trim().to_ascii_uppercase())
                .await?
                .ok_or_else(|| AppError::Validation(i18n::tr("badge-invalid").into()))?;
            let active = repo::user_auth(conn, id)
                .await?
                .is_some_and(|u| u.access_closed_at.is_none());
            if !active {
                return Err(AppError::Validation(i18n::tr("badge-invalid").into()));
            }
            Ok(Confirmer {
                by: Confirmed::Badge,
                user_id: id,
            })
        }
    }
}
