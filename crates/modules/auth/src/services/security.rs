//! «Настройки › Конфиденциальность и безопасность» (ТЗ 9.9; ADR-0068, 0109): автоблокировка и пауза после неверных
//! PIN-кодов, одни на магазин. Что подтверждают PIN-кодом, решает роль (ADR-0119).

use contracts::Permission;
use contracts::api::{SaveSecuritySettings, SecurityOverview, SecuritySettings};
use module_core::settings;
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;

const KEY: &str = "security";

/// Минуты автоблокировки; 0 — не блокировать.
const AUTOLOCK: [i32; 5] = [0, 5, 15, 30, 60];
/// Минуты до блокировки свёрнутой программы на телефоне; 0 — сразу, −1 — не блокировать.
const PHONE_LOCK: [i32; 5] = [-1, 0, 1, 5, 15];
/// Неверных PIN-кодов подряд и пауза после них, минут.
const PAUSES: [(i16, i64); 3] = [(5, 5), (3, 5), (10, 15)];

/// Настройки магазина; не задано — как было до настройки.
pub async fn load(conn: &mut PgConnection) -> AppResult<SecuritySettings> {
    Ok(settings::get(conn, KEY)
        .await?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

pub async fn get(db: &Db, ctx: &Ctx) -> AppResult<SecuritySettings> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let s = load(&mut tx).await?;
    tx.commit().await?;
    Ok(s)
}

/// «Обзор» раздела: что ещё не сделано для защиты магазина.
pub async fn overview(db: &Db, ctx: &Ctx) -> AppResult<SecurityOverview> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let temporary: Vec<(String, Option<String>)> = sqlx::query_as(
        "SELECT first_name, last_name FROM users WHERE pin_temporary AND access_closed_at IS NULL ORDER BY first_name, id",
    )
    .fetch_all(&mut *tx)
    .await?;
    let devices = module_core::devices::active(&mut tx, store).await?;
    let money = [
        Permission::PosReturn,
        Permission::PosCashInOut,
        Permission::PosCashOut,
        Permission::StockUnpost,
    ]
    .map(Permission::code);
    let loose_roles = sqlx::query_scalar(
        "SELECT r.name FROM roles r
         WHERE EXISTS (SELECT FROM role_permissions p
                       WHERE p.role_id = r.id AND NOT p.require_pin AND p.permission = ANY($1))
         ORDER BY r.name",
    )
    .bind(&money[..])
    .fetch_all(&mut *tx)
    .await?;
    let email = crate::repo::own_email(&mut tx, ctx.user()?).await?;
    tx.commit().await?;
    let count = |n: usize| i32::try_from(n).unwrap_or(i32::MAX);
    Ok(SecurityOverview {
        temporary_pins: temporary
            .iter()
            .map(|(first, last)| super::display_name(first, last.as_deref()))
            .collect(),
        devices: count(devices.len()),
        devices_personal: count(devices.iter().filter(|d| d.owner_user_id.is_some()).count()),
        own_password: email.is_some(),
        loose_roles,
    })
}

/// Действующие настройки с правкой.
fn changed(was: &SecuritySettings, p: &SaveSecuritySettings) -> SecuritySettings {
    SecuritySettings {
        autolock_min: p.autolock_min.unwrap_or(was.autolock_min),
        phone_lock_min: p.phone_lock_min.unwrap_or(was.phone_lock_min),
        lock_after_shift: p.lock_after_shift.unwrap_or(was.lock_after_shift),
        pin_attempts: p.pin_attempts.unwrap_or(was.pin_attempts),
        pin_pause_min: p.pin_pause_min.unwrap_or(was.pin_pause_min),
        confirm: was.confirm.clone(),
    }
}

pub async fn save(db: &Db, ctx: &Ctx, p: &SaveSecuritySettings) -> AppResult<SecuritySettings> {
    // Программа прежней версии ещё показывает «Подтверждения» — теперь они у каждой роли (ADR-0119).
    if !p.switch.is_empty() || p.confirm.is_some() {
        return Err(AppError::Validation(i18n::tr("security-confirms-in-roles").into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    settings::lock(&mut tx, ctx.tenant_id, KEY).await?;
    let was = load(&mut tx).await?;
    let s = changed(&was, p);
    let known = AUTOLOCK.contains(&s.autolock_min)
        && PHONE_LOCK.contains(&s.phone_lock_min)
        && PAUSES.contains(&(s.pin_attempts, s.pin_pause_min));
    if !known {
        return Err(AppError::Validation(i18n::tr("security-unknown").into()));
    }
    let v = serde_json::to_value(&s).map_err(|e| AppError::Internal(e.to_string()))?;
    settings::put(&mut tx, ctx.tenant_id, KEY, &v, ctx.user()?).await?;
    module_core::audit::record(
        &mut tx,
        module_core::audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "stores",
            entity_id: ctx.device()?.store_id,
            action: module_core::audit::Action::Update,
            confirmed_by: module_core::audit::Confirmed::None,
            diff: Some(serde_json::json!({ "security": { "from": was, "to": s },
                "changes": module_core::audit::changes(&was, &s)? })),
            comment: Some(i18n::tr("security-title")),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(s)
}

/// Коды окон программы прежней версии и право каждого: по ним она решает, спрашивать ли PIN-код.
const GROUPS: [(&str, Permission); 10] = [
    ("unpost", Permission::StockUnpost),
    ("return", Permission::PosReturn),
    ("cash", Permission::PosCashInOut),
    ("discount", Permission::PosDiscountManual),
    ("remove_line", Permission::PosLineRemove),
    ("shift", Permission::PosShiftOpenClose),
    ("receipt", Permission::StockReceiptPost),
    ("writeoff", Permission::StockWriteoffPost),
    ("inventory", Permission::StockInventoryPost),
    ("price", Permission::StockRevaluePost),
];

/// Что вошедший подтверждает PIN-кодом на этом устройстве (ADR-0119): коды прав и прежние коды окон.
pub(crate) async fn confirms(conn: &mut PgConnection, ctx: &Ctx) -> AppResult<Vec<String>> {
    if super::authz::free_here(&mut *conn, ctx).await? {
        return Ok(Vec::new());
    }
    let mut list = crate::repo::with_pin(conn, ctx.user()?).await?;
    list.retain(|c| Permission::from_code(c).is_some_and(Permission::confirmable));
    let old = GROUPS.iter().filter(|(_, p)| list.iter().any(|c| c == p.code()));
    let old: Vec<String> = old.map(|(g, _)| (*g).to_owned()).collect();
    list.extend(old);
    Ok(list)
}
