//! Устройства магазина: личные и общие (ADR-0107), «Отвязать этот компьютер» — кто может и когда.

use chrono::Utc;
use contracts::Permission;
use contracts::api::{DeleteRoleRequest, DeviceOwnerRequest, DeviceTillRequest, StoreDevice};
use module_core::{audit, devices};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repo;

/// Войти на личном устройстве может только его владелец.
pub(super) async fn may_enter(conn: &mut PgConnection, device_id: Uuid, user_id: Uuid) -> AppResult<()> {
    match devices::owner(conn, device_id).await? {
        Some(owner) if owner != user_id => Err(AppError::Validation(i18n::tr("device-personal").into())),
        _ => Ok(()),
    }
}

/// Действующий сотрудник, которому отдают устройство.
pub(super) async fn employee(conn: &mut PgConnection, user_id: Uuid) -> AppResult<()> {
    match repo::user_auth(conn, user_id).await? {
        Some(u) if u.access_closed_at.is_none() => Ok(()),
        _ => Err(AppError::Validation(i18n::tr("confirm-employee-not-found").into())),
    }
}

async fn shift_open(conn: &mut PgConnection, device_id: Uuid) -> AppResult<bool> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS (SELECT FROM shifts WHERE device_id = $1 AND status = 'open')")
            .bind(device_id)
            .fetch_one(conn)
            .await?,
    )
}

pub async fn list(db: &Db, ctx: &Ctx) -> AppResult<Vec<StoreDevice>> {
    let here = ctx.device()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = devices::active(&mut tx, here.store_id).await?;
    let open: Vec<Uuid> = sqlx::query_scalar("SELECT device_id FROM shifts WHERE status = 'open'")
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|d| StoreDevice {
            this: d.id == here.device_id,
            device_id: d.id,
            name: d.name,
            platform: d.platform,
            owner_user_id: d.owner_user_id,
            last_seen_at: d.last_seen_at.map(|t| t.to_rfc3339()),
            shift_open: open.contains(&d.id),
            own_till: d.own_till,
        })
        .collect())
}

/// Сделать устройство личным или общим — на сервере учёта, с PIN-кодом или бейджем того, у кого есть право «Устройства».
/// Открытая смена отдельной кассы — на чьё-то имя: сначала её закрывают; общей смене это не мешает (ADR-0141). Ключ Face ID прежнего владельца удаляется, уведомления на
/// заблокированный экран ему больше не отправляются (`notify_push_pending`).
pub async fn set_owner(db: &Db, ctx: &Ctx, device_id: Uuid, req: &DeviceOwnerRequest) -> AppResult<()> {
    let by = req.confirmation.as_ref();
    let who = super::confirm::confirm_by_any(db, ctx, Permission::SettingsDevices, by, Utc::now()).await?;
    // Чьё устройство — всегда с кодом, как и подключение: на личном входят по Face ID (ADR-0119).
    if who.by == audit::Confirmed::None {
        return Err(AppError::ConfirmRequired);
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let own_shift: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT FROM shifts WHERE device_id = $1 AND status = 'open' AND own_till)")
            .bind(device_id)
            .fetch_one(&mut *tx)
            .await?;
    if own_shift {
        return Err(AppError::Validation(i18n::tr("device-owner-shift").into()));
    }
    if let Some(user) = req.owner_user_id {
        employee(&mut tx, user).await?;
    }
    let was = devices::owner(&mut tx, device_id).await?;
    devices::set_owner(&mut tx, device_id, req.owner_user_id, who.user_id).await?;
    let changes: Vec<audit::Change> = audit::Change::new(
        "device_owner",
        owner_name(&mut tx, was).await?,
        owner_name(&mut tx, req.owner_user_id).await?,
    )
    .into_iter()
    .collect();
    sqlx::query("DELETE FROM face_keys WHERE device_id = $1 AND user_id IS DISTINCT FROM $2")
        .bind(device_id)
        .bind(req.owner_user_id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(who.user_id),
            device_id: ctx.device_id,
            entity: "devices",
            entity_id: device_id,
            action: audit::Action::Update,
            confirmed_by: who.by,
            diff: Some(serde_json::json!({ "owner_user_id": req.owner_user_id, "changes": changes })),
            comment: Some(if req.owner_user_id.is_some() {
                i18n::tr("device-made-personal")
            } else {
                i18n::tr("device-made-shared")
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Касса на устройстве: отдельная или общая (ADR-0141) — на сервере учёта. Открытая смена остаётся какой была, новая
/// настройка — со следующей.
pub async fn set_till(db: &Db, ctx: &Ctx, device_id: Uuid, req: &DeviceTillRequest) -> AppResult<()> {
    let by = req.confirmation.as_ref();
    let who = super::confirm::confirm_by_any(db, ctx, Permission::SettingsDevices, by, Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let was = devices::set_own_till(&mut tx, device_id, req.own_till, who.user_id).await?;
    let word = |own: bool| {
        Some(
            (if own {
                i18n::tr("device-till-own")
            } else {
                i18n::tr("device-till-shared")
            })
            .to_owned(),
        )
    };
    if let Some(change) = audit::Change::new("device_till", word(was), word(req.own_till)) {
        audit::record(
            &mut tx,
            audit::Entry {
                tenant_id: ctx.tenant_id,
                user_id: Some(who.user_id),
                device_id: ctx.device_id,
                entity: "devices",
                entity_id: device_id,
                action: audit::Action::Update,
                confirmed_by: who.by,
                diff: Some(serde_json::json!({ "own_till": req.own_till, "changes": [change] })),
                comment: None,
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

async fn owner_name(conn: &mut PgConnection, user: Option<Uuid>) -> AppResult<Option<String>> {
    let Some(user) = user else { return Ok(None) };
    Ok(crate::repo::user_profile(conn, user)
        .await?
        .map(|u| super::display_name(&u.first_name, u.last_name.as_deref())))
}

/// Отвязать другое устройство магазина, в том числе потерянное (ADR-0109): войти с него больше нельзя. Открытая на нём
/// смена остаётся, её продолжают на другом устройстве (ADR-0082). Устройство владельца магазина отвязывает он сам.
pub async fn revoke(db: &Db, ctx: &Ctx, device_id: Uuid, req: &DeleteRoleRequest) -> AppResult<()> {
    if ctx.device()?.device_id == device_id {
        return Err(AppError::Validation(i18n::tr("device-unlink-here").into()));
    }
    let by = req.confirmation.as_ref();
    let who = super::confirm::confirm_by_any(db, ctx, Permission::SettingsDevices, by, Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if let Some(owner) = devices::owner(&mut tx, device_id).await?
        && super::authz::is_owner(&mut tx, owner).await?
        && !super::authz::is_owner(&mut tx, who.user_id).await?
    {
        return Err(AppError::Validation(i18n::tr("device-unlink-of-owner").into()));
    }
    let name = devices::revoke(&mut tx, device_id, who.user_id).await?;
    sqlx::query("DELETE FROM face_keys WHERE device_id = $1")
        .bind(device_id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(who.user_id),
            device_id: ctx.device_id,
            entity: "devices",
            entity_id: device_id,
            action: audit::Action::Update,
            confirmed_by: who.by,
            diff: Some(serde_json::json!({ "revoked": true, "name": name })),
            comment: Some(i18n::tr("device-unlinked-remotely")),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// PIN-код владельца (§8.3; замечание 5 к b1.5) и закрытая смена: открытую на отвязанном компьютере уже не закрыть, и
/// она не даёт восстановить магазин из копии (замечание 624).
pub async fn confirm_unlink(db: &Db, ctx: &Ctx, req: &DeleteRoleRequest) -> AppResult<super::confirm::Confirmer> {
    let device = ctx.device()?.device_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let open = shift_open(&mut tx, device).await?;
    tx.commit().await?;
    if open {
        return Err(AppError::Validation(i18n::tr("device-unlink-shift").into()));
    }
    super::confirm::confirm_by_owner(db, ctx, req.confirmation.as_ref(), i18n::tr("device-unlink-owner-only")).await
}
