//! «Отвязать этот компьютер»: кто может и когда.

use contracts::Permission;
use contracts::api::DeleteRoleRequest;
use platform::{AppError, AppResult, Ctx, Db};

/// PIN-код владельца (§8.3; замечание 5 к b1.5) и закрытая смена: открытую на отвязанном компьютере уже не закрыть, и
/// она не даёт восстановить магазин из копии (замечание 624).
pub async fn confirm_unlink(db: &Db, ctx: &Ctx, req: &DeleteRoleRequest) -> AppResult<()> {
    let device = ctx.device()?.device_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let open: bool = sqlx::query_scalar("SELECT EXISTS (SELECT FROM shifts WHERE device_id = $1 AND status = 'open')")
        .bind(device)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    if open {
        return Err(AppError::Validation(i18n::tr("device-unlink-shift").into()));
    }
    let who = super::confirm::confirm_by_any(
        db,
        ctx,
        Permission::SettingsCompany,
        req.confirmation.as_ref(),
        chrono::Utc::now(),
    )
    .await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let owner = super::authz::is_owner(&mut tx, who.user_id).await?;
    tx.commit().await?;
    if owner {
        Ok(())
    } else {
        Err(AppError::Validation(i18n::tr("device-unlink-owner-only").into()))
    }
}
