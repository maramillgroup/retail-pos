//! «Настройки › PIN и защита» (ТЗ 9.9; ADR-0068): автоблокировка, пауза после неверных PIN-кодов и действия, которые
//! подтверждают бейджем или PIN-кодом. Одни на магазин, для всех ролей.

use std::collections::HashMap;

use contracts::Permission;
use contracts::api::{SaveSecuritySettings, SecurityOverview, SecuritySettings};
use module_core::settings;
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;

const KEY: &str = "security";

/// Действия, у которых подтверждение включается и выключается, и право каждого. У «Удаления товара из чека» своего
/// права нет: подтверждает любой, кто может продавать.
const SWITCHABLE: &[(&str, Option<Permission>)] = &[
    ("unpost", Some(Permission::StockUnpost)),
    ("return", Some(Permission::PosReturn)),
    ("cash", Some(Permission::PosCashInOut)),
    ("discount", Some(Permission::PosDiscountManual)),
    ("remove_line", None),
    ("shift", Some(Permission::PosShiftOpenClose)),
    ("receipt", Some(Permission::StockReceiptPost)),
    ("writeoff", Some(Permission::StockWriteoffPost)),
    ("inventory", Some(Permission::StockInventoryPost)),
    ("price", Some(Permission::StockRevaluePost)),
];
/// Минуты автоблокировки; 0 — не блокировать.
const AUTOLOCK: [i32; 5] = [0, 5, 15, 30, 60];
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
    })
}

/// Действующие настройки с правкой.
fn changed(was: &SecuritySettings, p: &SaveSecuritySettings) -> SecuritySettings {
    let mut confirm = p.confirm.clone().unwrap_or_else(|| was.confirm.clone());
    for (code, on) in &p.switch {
        confirm.retain(|c| c != code);
        if *on {
            confirm.push(code.clone());
        }
    }
    SecuritySettings {
        autolock_min: p.autolock_min.unwrap_or(was.autolock_min),
        lock_after_shift: p.lock_after_shift.unwrap_or(was.lock_after_shift),
        pin_attempts: p.pin_attempts.unwrap_or(was.pin_attempts),
        pin_pause_min: p.pin_pause_min.unwrap_or(was.pin_pause_min),
        confirm,
    }
}

pub async fn save(db: &Db, ctx: &Ctx, p: &SaveSecuritySettings) -> AppResult<SecuritySettings> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    settings::lock(&mut tx, ctx.tenant_id, KEY).await?;
    let was = load(&mut tx).await?;
    let s = changed(&was, p);
    let known = AUTOLOCK.contains(&s.autolock_min)
        && PAUSES.contains(&(s.pin_attempts, s.pin_pause_min))
        && s.confirm
            .iter()
            .chain(p.switch.keys())
            .all(|c| SWITCHABLE.iter().any(|(k, _)| k == c));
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
            diff: Some(serde_json::json!({ "security": { "from": was, "to": s } })),
            comment: Some(i18n::tr("security-title")),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(s)
}

/// Включено ли подтверждение действия `code` в «PIN и защите» (у «Удаления товара из чека» своего права нет).
pub async fn confirm_on(conn: &mut PgConnection, code: &str) -> AppResult<bool> {
    Ok(load(conn).await?.confirm.iter().any(|c| c == code))
}

/// Подтверждать ли действие по праву; `None` — это право не из списка, решает роль.
pub(crate) async fn confirms(conn: &mut PgConnection, permission: Permission) -> AppResult<Option<bool>> {
    let Some((code, _)) = SWITCHABLE.iter().find(|(_, p)| *p == Some(permission)) else {
        return Ok(None);
    };
    Ok(Some(load(conn).await?.confirm.iter().any(|c| c == code)))
}

/// То же для всех действий списка: код права → подтверждать ли («Роли и права» показывают «PIN»).
pub(crate) async fn switched(conn: &mut PgConnection) -> AppResult<HashMap<&'static str, bool>> {
    let on = load(conn).await?.confirm;
    Ok(SWITCHABLE
        .iter()
        .filter_map(|(code, p)| Some((p.as_ref()?.code(), on.iter().any(|c| c == code))))
        .collect())
}
