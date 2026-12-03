//! Подтверждение важного действия (ТЗ 4.3, 5.2): если у роли сотрудника право отмечено «PIN»
//! (`role_permissions.require_pin`), действие выполняется только с его PIN или бейджем.

use chrono::{DateTime, Utc};
use contracts::Permission;
use contracts::api::Confirmation;
use module_core::audit::Confirmed;
use platform::{AppError, AppResult, Ctx, Db};

use crate::repo;
use crate::services::login::pin_attempt;

/// Проверяет подтверждение до транзакции действия: счётчик неверных PIN сохраняется,
/// даже если действие не выполнится. Возвращает, чем подтверждено, — для аудита.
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
    let confirmed = match confirmation {
        None => return Err(AppError::ConfirmRequired),
        Some(Confirmation::Pin { pin }) => {
            let user = repo::user_auth(&mut tx, user_id).await?.ok_or(AppError::Unauthorized)?;
            if let Err(e) = pin_attempt(&mut tx, ctx.tenant_id, ctx.device_id, &user, pin, now).await? {
                tx.commit().await?;
                return Err(match e {
                    AppError::WrongPin => AppError::ConfirmWrongPin,
                    other => other,
                });
            }
            Confirmed::Pin
        }
        Some(Confirmation::Badge { code }) => {
            if repo::user_by_active_badge(&mut tx, code.trim()).await? != Some(user_id) {
                return Err(AppError::Validation(
                    "Бейдж не найден или принадлежит другому сотруднику".into(),
                ));
            }
            Confirmed::Badge
        }
    };
    tx.commit().await?;
    Ok(confirmed)
}
