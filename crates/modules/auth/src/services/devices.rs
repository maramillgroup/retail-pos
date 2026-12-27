//! «Отвязать этот компьютер»: кто может и когда.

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
    super::confirm::confirm_by_owner(db, ctx, req.confirmation.as_ref(), i18n::tr("device-unlink-owner-only")).await?;
    Ok(())
}
