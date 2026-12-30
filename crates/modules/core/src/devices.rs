//! Зарегистрированные компьютеры (ТЗ 4.3, 6.2 `devices`).
//! Токен устройства: `<id устройства>.<секрет>`; на сервере хранится только хеш секрета.

use chrono::{DateTime, Utc};
use platform::{AppError, AppResult, Db, DeviceCtx, secret};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repo;

pub struct NewDevice<'a> {
    pub tenant_id: Uuid,
    pub store_id: Uuid,
    pub name: &'a str,
    pub platform: &'a str,
    pub app_version: &'a str,
    pub registered_by: Uuid,
}

pub struct RegisteredDevice {
    pub device_id: Uuid,
    pub token: String,
}

const PLATFORMS: [&str; 4] = ["windows", "macos", "android", "ios"];

/// Регистрирует устройство в транзакции магазина. Вызывать после проверки владельца.
pub async fn register(conn: &mut PgConnection, d: NewDevice<'_>) -> AppResult<RegisteredDevice> {
    let name = d.name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err(AppError::Validation(i18n::tr("device-name-length").into()));
    }
    if !PLATFORMS.contains(&d.platform) {
        return Err(AppError::Validation(i18n::tr("device-platform-unknown").into()));
    }
    // Два устройства подключают одновременно: серии чеков им выбирают по очереди.
    sqlx::query("SELECT id FROM stores WHERE id = $1 FOR UPDATE")
        .bind(d.store_id)
        .execute(&mut *conn)
        .await?;
    let used = repo::used_series(conn, d.store_id).await?;
    let series = next_series(&used).ok_or_else(|| AppError::Validation(i18n::tr("device-series-exhausted").into()))?;
    let device_id = Uuid::now_v7();
    let token_secret = secret::random_token();
    let token_hash = secret::hash(&token_secret)?;
    repo::insert_device(
        conn,
        device_id,
        d.tenant_id,
        d.store_id,
        name,
        d.platform,
        d.app_version,
        &token_hash,
        &series,
        d.registered_by,
    )
    .await?;
    Ok(RegisteredDevice {
        device_id,
        token: format!("{device_id}.{token_secret}"),
    })
}

/// Проверяет токен устройства. Отключённое владельцем устройство не проходит.
pub async fn verify(db: &Db, token: &str) -> AppResult<DeviceCtx> {
    let (id, token_secret) = token.split_once('.').ok_or(AppError::DeviceUnknown)?;
    let device_id = Uuid::parse_str(id).map_err(|_| AppError::DeviceUnknown)?;
    let mut tx = db.system_tx().await?;
    let row = repo::device_lookup(&mut tx, device_id)
        .await?
        .ok_or(AppError::DeviceUnknown)?;
    tx.commit().await?;
    if row.revoked_at.is_some() || !secret::verify(token_secret, &row.token_hash) {
        return Err(AppError::DeviceUnknown);
    }
    let mut tx = db.tenant_tx(row.tenant_id).await?;
    repo::touch_device(&mut tx, device_id).await?;
    tx.commit().await?;
    Ok(DeviceCtx {
        tenant_id: row.tenant_id,
        store_id: row.store_id,
        device_id,
    })
}

/// Телефон: своей базы у него нет, работает прямо на сервере учёта (ADR-0094).
pub async fn is_phone(conn: &mut PgConnection, device_id: Uuid) -> AppResult<bool> {
    Ok(
        sqlx::query_scalar("SELECT platform IN ('android', 'ios') FROM devices WHERE id = $1")
            .bind(device_id)
            .fetch_optional(conn)
            .await?
            .unwrap_or(false),
    )
}

/// «Отвязать этот компьютер» (замечание 38 к b1.3): токен больше не действует; запись — в журнал действий.
/// `by` — кто отвязал и чем подтвердил.
pub async fn unlink(db: &Db, device: DeviceCtx, by: Option<(Uuid, crate::audit::Confirmed)>) -> AppResult<()> {
    let mut tx = db.tenant_tx(device.tenant_id).await?;
    repo::revoke_device(&mut tx, device.device_id).await?;
    crate::audit::record(
        &mut tx,
        crate::audit::Entry {
            tenant_id: device.tenant_id,
            user_id: by.map(|(user, _)| user),
            device_id: Some(device.device_id),
            entity: "devices",
            entity_id: device.device_id,
            action: crate::audit::Action::Update,
            confirmed_by: by.map_or(crate::audit::Confirmed::None, |(_, how)| how),
            diff: Some(serde_json::json!({ "revoked": true })),
            comment: Some(i18n::tr("device-unlinked")),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Отвязать устройство магазина с другого (ADR-0109). Возвращает название; отвязанного или чужого — нет. Запись в журнал
/// действий — у вызывающего: он знает, кто подтвердил.
pub async fn revoke(conn: &mut PgConnection, device_id: Uuid, by: Uuid) -> AppResult<String> {
    sqlx::query_scalar(
        "UPDATE devices SET revoked_at = now(), updated_at = now(), updated_by = $2, version = version + 1
         WHERE id = $1 AND revoked_at IS NULL RETURNING name",
    )
    .bind(device_id)
    .bind(by)
    .fetch_optional(conn)
    .await?
    .ok_or(AppError::NotFound)
}

/// Магазин действующего устройства; для отключённого — ошибка. Личное устройство стало чужим — вход заново.
pub async fn store_of(db: &Db, tenant_id: Uuid, device_id: Uuid, user_id: Uuid) -> AppResult<Uuid> {
    let mut tx = db.tenant_tx(tenant_id).await?;
    let store = repo::active_device_store(&mut tx, device_id).await?;
    let owner = owner(&mut tx, device_id).await?;
    tx.commit().await?;
    if owner.is_some_and(|o| o != user_id) {
        return Err(AppError::Unauthorized);
    }
    store.ok_or(AppError::DeviceUnknown)
}

/// Владелец личного устройства (ADR-0107); `None` — устройство общее.
pub async fn owner(conn: &mut PgConnection, device_id: Uuid) -> AppResult<Option<Uuid>> {
    Ok(
        sqlx::query_scalar::<_, Option<Uuid>>("SELECT owner_user_id FROM devices WHERE id = $1")
            .bind(device_id)
            .fetch_optional(conn)
            .await?
            .flatten(),
    )
}

/// Сделать устройство личным или общим (`None`). Возвращает его название; отвязанного или чужого — нет.
pub async fn set_owner(conn: &mut PgConnection, device_id: Uuid, owner: Option<Uuid>, by: Uuid) -> AppResult<String> {
    sqlx::query_scalar(
        "UPDATE devices SET owner_user_id = $2, updated_at = now(), updated_by = $3, version = version + 1
         WHERE id = $1 AND revoked_at IS NULL RETURNING name",
    )
    .bind(device_id)
    .bind(owner)
    .bind(by)
    .fetch_optional(conn)
    .await?
    .ok_or(AppError::NotFound)
}

/// Касса на устройстве: отдельная или общая с магазином (ADR-0141). Возвращает, какой была; отвязанного — нет.
pub async fn set_own_till(conn: &mut PgConnection, device_id: Uuid, own: bool, by: Uuid) -> AppResult<bool> {
    sqlx::query_scalar(
        "UPDATE devices d SET own_till = $2, updated_at = now(), updated_by = $3, version = d.version + 1
         FROM (SELECT id, own_till FROM devices WHERE id = $1 AND revoked_at IS NULL FOR UPDATE) was
         WHERE d.id = was.id RETURNING was.own_till",
    )
    .bind(device_id)
    .bind(own)
    .bind(by)
    .fetch_optional(conn)
    .await?
    .ok_or(AppError::NotFound)
}

#[derive(sqlx::FromRow)]
pub struct Device {
    pub id: Uuid,
    pub name: String,
    pub platform: String,
    pub owner_user_id: Option<Uuid>,
    /// Отдельная касса (ADR-0141).
    pub own_till: bool,
    /// Есть только на сервере учёта: на компьютере — время начальной копии.
    pub last_seen_at: Option<DateTime<Utc>>,
}

/// Действующие устройства магазина, сначала подключённые раньше.
pub async fn active(conn: &mut PgConnection, store_id: Uuid) -> AppResult<Vec<Device>> {
    Ok(sqlx::query_as(
        "SELECT id, name, platform, owner_user_id, own_till,
                CASE WHEN current_setting('retail.node', true) IS DISTINCT FROM 'local' THEN last_seen_at END AS last_seen_at
         FROM devices WHERE store_id = $1 AND revoked_at IS NULL
         ORDER BY created_at, id",
    )
    .bind(store_id)
    .fetch_all(conn)
    .await?)
}

/// Первая свободная серия номеров офлайн-чеков: AA, AB, … ZZ (ТЗ 6.2, 7.7).
fn next_series(used: &[String]) -> Option<String> {
    (b'A'..=b'Z')
        .flat_map(|a| (b'A'..=b'Z').map(move |b| [a, b]))
        .map(|pair| String::from_utf8_lossy(&pair).into_owned())
        .find(|s| !used.contains(s))
}

#[cfg(test)]
mod tests {
    use super::next_series;

    #[test]
    fn series_are_assigned_in_order_and_reuse_gaps() {
        assert_eq!(next_series(&[]).as_deref(), Some("AA"));
        assert_eq!(next_series(&["AA".into(), "AB".into()]).as_deref(), Some("AC"));
        assert_eq!(next_series(&["AB".into()]).as_deref(), Some("AA"));
        assert_eq!(
            next_series(&["AZ".into(), "AA".into(), "AB".into(), "AC".into()]).as_deref(),
            Some("AD")
        );
    }
}
