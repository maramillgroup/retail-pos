//! Личный телефон сотрудника подключают одноразовым кодом из его карточки, без пароля владельца магазина (ADR-0117).

use chrono::{DateTime, Duration, Utc};
use contracts::Permission;
use contracts::api::{PhoneCode, PhoneCodeConnect, PhoneCodeFor, PhoneCodeRequest, PhoneConnected};
use module_core::audit::{self, Action, Confirmed};
use module_core::{devices, tenants};
use platform::{AppError, AppResult, Ctx, Db, secret};
use sqlx::PgConnection;
use uuid::Uuid;

use super::display_name;
use crate::{pin, repo};

/// Сколько минут действует код.
pub const CODE_MINUTES: i64 = 10;
/// После стольких неверных попыток коды магазина больше не действуют.
const ATTEMPTS: i16 = 5;

fn hash(salt: Uuid, code: &str) -> String {
    platform::files::sha256_hex(format!("{salt}:{code}").as_bytes())
}

/// Код для сотрудника вместо прежнего. Выдаёт сотрудник с правом «Устройства» — и только тому, у кого прав не больше,
/// чем у него: до первого входа с этим кодом задают PIN-код.
pub async fn issue(db: &Db, ctx: &Ctx, req: &PhoneCodeRequest) -> AppResult<PhoneCode> {
    let store_id = ctx.device()?.store_id;
    let by = req.confirmation.as_ref();
    let who = super::confirm::confirm_by_any(db, ctx, Permission::SettingsDevices, by, Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    super::devices::employee(&mut tx, req.user_id).await?;
    not_above(&mut tx, who.user_id, req.user_id).await?;
    let (salt, code) = (Uuid::new_v4(), free_code(&mut tx, req.user_id).await?);
    sqlx::query(
        "INSERT INTO phone_codes (user_id, tenant_id, store_id, salt, code_hash, expires_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (user_id) DO UPDATE
         SET store_id = $3, salt = $4, code_hash = $5, expires_at = $6, created_by = $7, failed = 0",
    )
    .bind(req.user_id)
    .bind(ctx.tenant_id)
    .bind(store_id)
    .bind(salt)
    .bind(hash(salt, &code))
    .bind(Utc::now() + Duration::minutes(CODE_MINUTES))
    .bind(who.user_id)
    .execute(&mut *tx)
    .await?;
    log(
        &mut tx,
        ctx.tenant_id,
        ctx.device_id,
        who.user_id,
        req.user_id,
        who.by,
        "phone_code",
    )
    .await?;
    tx.commit().await?;
    Ok(PhoneCode {
        code,
        minutes: CODE_MINUTES,
    })
}

/// Код отменили: телефон с ним уже не подключить.
pub async fn cancel(db: &Db, ctx: &Ctx, user_id: Uuid) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let done = sqlx::query("UPDATE phone_codes SET expires_at = now() WHERE user_id = $1 AND expires_at > now()")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    if done.rows_affected() > 0 {
        let by = ctx.user()?;
        log(
            &mut tx,
            ctx.tenant_id,
            ctx.device_id,
            by,
            user_id,
            Confirmed::None,
            "phone_code_cancel",
        )
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Телефон владельца магазина подключает только владелец; у остальных прав должно быть не больше, чем у выдавшего.
async fn not_above(conn: &mut PgConnection, by: Uuid, user_id: Uuid) -> AppResult<()> {
    if by == user_id || super::authz::is_owner(conn, by).await? {
        return Ok(());
    }
    let own = repo::role_permission_codes(conn, by).await?;
    let wider = super::authz::is_owner(conn, user_id).await?
        || repo::role_permission_codes(conn, user_id)
            .await?
            .iter()
            .any(|(code, scope)| !own.iter().any(|(c, s)| c == code && (s == "all" || s == scope)));
    if wider {
        return Err(AppError::Validation(i18n::tr("phone-code-wider").into()));
    }
    Ok(())
}

/// Код, которого сейчас нет у другого сотрудника магазина.
async fn free_code(conn: &mut PgConnection, user_id: Uuid) -> AppResult<String> {
    let taken: Vec<(Uuid, String)> =
        sqlx::query_as("SELECT salt, code_hash FROM phone_codes WHERE user_id <> $1 FOR UPDATE")
            .bind(user_id)
            .fetch_all(conn)
            .await?;
    loop {
        let code = format!("{:06}", secret::random_below(1_000_000));
        if !taken.iter().any(|(salt, h)| *h == hash(*salt, &code)) {
            return Ok(code);
        }
    }
}

#[derive(sqlx::FromRow)]
struct Row {
    user_id: Uuid,
    store_id: Uuid,
    salt: Uuid,
    code_hash: String,
    failed: i16,
    expires_at: DateTime<Utc>,
    created_by: Uuid,
}

/// Чей это код. Внутренняя ошибка — отказ: вызывающий фиксирует транзакцию, чтобы неверная попытка посчиталась.
/// Неверный код не говорит, чей он должен был быть, поэтому попытка идёт в счёт всем действующим кодам магазина.
async fn find(conn: &mut PgConnection, code: &str) -> AppResult<Result<Row, AppError>> {
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT user_id, store_id, salt, code_hash, failed, expires_at, created_by FROM phone_codes ORDER BY user_id FOR UPDATE",
    )
    .fetch_all(&mut *conn)
    .await?;
    let code = code.trim();
    let refuse = |text: &str| Ok(Err(AppError::Validation(text.into())));
    if let Some(row) = rows.into_iter().find(|r| r.code_hash == hash(r.salt, code)) {
        if row.failed >= ATTEMPTS || row.expires_at <= Utc::now() {
            return refuse(i18n::tr("phone-code-old"));
        }
        return Ok(Ok(row));
    }
    sqlx::query("UPDATE phone_codes SET failed = failed + 1 WHERE failed < $1 AND expires_at > now()")
        .bind(ATTEMPTS)
        .execute(conn)
        .await?;
    refuse(i18n::tr("phone-code-wrong"))
}

/// Кому подключают телефон. Код остаётся действующим: дальше сотрудник задаёт PIN-код.
pub async fn check(db: &Db, tenant_id: Uuid, code: &str) -> AppResult<PhoneCodeFor> {
    let mut tx = db.tenant_tx(tenant_id).await?;
    let row = match find(&mut tx, code).await? {
        Ok(row) => row,
        Err(e) => {
            tx.commit().await?;
            return Err(e);
        }
    };
    super::devices::employee(&mut tx, row.user_id).await?;
    let user = repo::user_profile(&mut tx, row.user_id)
        .await?
        .ok_or(AppError::NotFound)?;
    let store_name = tenants::store_name(&mut tx, row.store_id).await?;
    tx.commit().await?;
    Ok(PhoneCodeFor {
        store_name,
        display_name: display_name(&user.first_name, user.last_name.as_deref()),
        new_pin: user.pin_temporary,
    })
}

/// Подключить телефон: он сразу личный, код больше не действует. PIN-код задают, только если у сотрудника был временный:
/// свой меняют в «Моём профиле», где нужен прежний.
pub async fn connect(db: &Db, tenant_id: Uuid, req: &PhoneCodeConnect) -> AppResult<PhoneConnected> {
    let platform = match req.platform.as_str() {
        "ios" => "iPhone",
        "android" => "Android",
        _ => return Err(AppError::Validation(i18n::tr("device-platform-unknown").into())),
    };
    let mut tx = db.tenant_tx(tenant_id).await?;
    let row = match find(&mut tx, &req.code).await? {
        Ok(row) => row,
        Err(e) => {
            tx.commit().await?;
            return Err(e);
        }
    };
    let user_id = row.user_id;
    super::devices::employee(&mut tx, user_id).await?;
    let user = repo::user_profile(&mut tx, user_id).await?.ok_or(AppError::NotFound)?;
    if user.pin_temporary {
        let new = req.pin.as_deref().unwrap_or_default();
        if let Some(reason) = pin::reject_reason(new) {
            return Err(AppError::Validation(reason.into()));
        }
        repo::set_pin(&mut tx, user_id, &secret::hash(new)?, false).await?;
    }
    let who = display_name(&user.first_name, user.last_name.as_deref());
    let name: String = format!("{platform} · {who}").chars().take(60).collect();
    let device = devices::register(
        &mut tx,
        devices::NewDevice {
            tenant_id,
            store_id: row.store_id,
            name: &name,
            platform: &req.platform,
            app_version: &req.app_version,
            registered_by: row.created_by,
        },
    )
    .await?;
    devices::set_owner(&mut tx, device.device_id, Some(user_id), row.created_by).await?;
    sqlx::query("UPDATE phone_codes SET expires_at = now() WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id,
            user_id: Some(user_id),
            device_id: Some(device.device_id),
            entity: "devices",
            entity_id: device.device_id,
            action: Action::Create,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "name": name, "platform": req.platform, "owner_user_id": user_id })),
            comment: None,
        },
    )
    .await?;
    log(
        &mut tx,
        tenant_id,
        Some(device.device_id),
        user_id,
        user_id,
        Confirmed::None,
        "phone_connected",
    )
    .await?;
    let about = serde_json::json!({ "device_id": device.device_id, "by_code": true });
    module_core::outbox::publish(&mut tx, tenant_id, contracts::events::DEVICE_REGISTERED, about).await?;
    let store_name = tenants::store_name(&mut tx, row.store_id).await?;
    tx.commit().await?;
    Ok(PhoneConnected {
        device_token: device.token,
        store_name,
        user_id,
    })
}

/// Строка «Истории» в карточке сотрудника.
async fn log(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    device_id: Option<Uuid>,
    by: Uuid,
    user_id: Uuid,
    confirmed_by: Confirmed,
    event: &str,
) -> AppResult<()> {
    let entry = audit::Entry {
        tenant_id,
        user_id: Some(by),
        device_id,
        entity: "users",
        entity_id: user_id,
        action: Action::Update,
        confirmed_by,
        diff: Some(serde_json::json!({ "event": event })),
        comment: None,
    };
    audit::record(conn, entry).await
}
