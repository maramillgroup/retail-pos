//! Вход на зарегистрированном компьютере по PIN или бейджу, смена своего PIN,
//! регистрация компьютера владельцем (ТЗ 4.3, 8.8, 9.7).

use chrono::{DateTime, Duration, Utc};
use contracts::api::{
    ChangePasswordRequest, Confirmation, LockScreenUser, LoginResponse, Me, MenuItem, OwnerStore,
    RegisterDeviceRequest, RegisterDeviceResponse, RegisterPeopleRequest,
};
use contracts::menu::visible_sections;
use module_core::audit::{self, Action, Confirmed};
use module_core::{devices, tenants};
use platform::session::SessionKeys;
use platform::{AppError, AppResult, Ctx, Db, DeviceCtx, secret};
use uuid::Uuid;

use super::display_name;
use crate::{pin, repo};

/// Неверных попыток регистрации на один e-mail до паузы и длина паузы (замечание 223).
pub const REGISTER_ATTEMPTS: i16 = 5;
pub const REGISTER_PAUSE_MINUTES: i64 = 15;
/// Неверных попыток со всех адресов за минуту — больше нельзя (перебор адресов).
const REGISTER_GLOBAL_PER_MINUTE: u32 = 60;

static REGISTER_FAILS: std::sync::Mutex<(Option<std::time::Instant>, u32)> = std::sync::Mutex::new((None, 0));
static DUMMY_HASH: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// Неверная попытка со всех адресов за последнюю минуту: `true` — предел превышен.
fn global_fail(add: bool) -> bool {
    let Ok(mut g) = REGISTER_FAILS.lock() else {
        return false;
    };
    let now = std::time::Instant::now();
    if g.0
        .is_none_or(|t| now.duration_since(t) > std::time::Duration::from_secs(60))
    {
        *g = (Some(now), 0);
    }
    if add {
        g.1 += 1;
    }
    g.1 > REGISTER_GLOBAL_PER_MINUTE
}

/// Магазины владельца по его e-mail и паролю, хотя бы один (ТЗ 4.3). Защита от перебора (замечание 223): 5 неверных
/// попыток на один e-mail — пауза 15 минут, со всех адресов — не больше 60 неверных в минуту; ответ и время ответа
/// одинаковые, есть такой владелец или нет (пароль сверяется всегда — с хэшем владельца или с подставным).
async fn owner_by_password(db: &Db, email: &str, password: &str) -> AppResult<Vec<repo::OwnerLogin>> {
    let email = email.trim();
    let key = platform::files::sha256_hex(email.to_lowercase().as_bytes());
    let now = Utc::now();
    if global_fail(false) {
        return Err(AppError::TooMany(i18n::tr("login-too-many").into()));
    }
    let mut tx = db.system_tx().await?;
    let (failed, locked) = repo::register_attempts(&mut tx, &key).await?;
    if let Some(until) = locked.filter(|u| *u > now) {
        return Err(AppError::TooMany(i18n::t!(
            "login-too-many-wrong",
            minutes = platform::error::minutes_up(seconds_left(until, now))
        )));
    }
    let mut owners = repo::owners_by_email(&mut tx, email).await?;
    let dummy = DUMMY_HASH.get_or_init(|| secret::hash("нет такого владельца").unwrap_or_default());
    let hash = super::owner::password_hash(&owners).unwrap_or(dummy);
    let password_ok = secret::verify(password, hash);
    owners.retain(|o| o.access_closed_at.is_none() && o.password_hash.is_some());
    if !password_ok || owners.is_empty() {
        let failed = failed + 1;
        let lock = (failed >= REGISTER_ATTEMPTS).then(|| now + Duration::minutes(REGISTER_PAUSE_MINUTES));
        repo::record_register_failure(&mut tx, &key, if lock.is_some() { 0 } else { failed }, lock).await?;
        tx.commit().await?;
        global_fail(true);
        return Err(AppError::Validation(i18n::tr("login-wrong-password").into()));
    }
    repo::reset_register_attempts(&mut tx, &key).await?;
    tx.commit().await?;
    Ok(owners)
}

/// Магазины владельца по e-mail и паролю — с тем, под кем он в каждом (ADR-0110).
async fn stores_by_password(db: &Db, email: &str, password: &str) -> AppResult<Vec<(repo::OwnerLogin, OwnerStore)>> {
    let mut found = Vec::new();
    for owner in owner_by_password(db, email, password).await? {
        let mut tx = db.tenant_tx(owner.tenant_id).await?;
        let stores = tenants::stores(&mut tx).await?;
        tx.commit().await?;
        found.extend(
            stores
                .into_iter()
                .map(|(store_id, name, city)| (owner.clone(), OwnerStore { store_id, name, city })),
        );
    }
    Ok(found)
}

pub async fn owner_stores(db: &Db, email: &str, password: &str) -> AppResult<Vec<OwnerStore>> {
    let found = stores_by_password(db, email, password).await?;
    Ok(found.into_iter().map(|(_, s)| s).collect())
}

/// Магазин владельца и под кем он в нём.
pub struct OwnerAccess {
    pub tenant_id: Uuid,
    pub user_id: Uuid,
    pub store: OwnerStore,
}

/// Вход владельца по e-mail и паролю без устройства: владелец подключает свой ИИ (ADR-0130).
pub async fn owner_access(db: &Db, email: &str, password: &str) -> AppResult<Vec<OwnerAccess>> {
    let found = stores_by_password(db, email, password).await?;
    Ok(found
        .into_iter()
        .map(|(o, store)| OwnerAccess {
            tenant_id: o.tenant_id,
            user_id: o.user_id,
            store,
        })
        .collect())
}

/// Магазин, который подключают. Их несколько, а какой — не сказано: программа прежней версии, наугад не подключаем.
async fn chosen_store(
    db: &Db,
    email: &str,
    password: &str,
    store_id: Option<Uuid>,
) -> AppResult<(repo::OwnerLogin, Uuid)> {
    let mut found = stores_by_password(db, email, password).await?;
    match store_id {
        Some(id) => found.retain(|(_, s)| s.store_id == id),
        None if found.len() > 1 => return Err(AppError::Validation(i18n::tr("register-choose-store").into())),
        None => {}
    }
    let (owner, store) = found.pop().ok_or(AppError::NotFound)?;
    Ok((owner, store.store_id))
}

/// Сотрудники, из которых владелец магазина выбирает, чьё подключается устройство (ADR-0107).
pub async fn register_people(db: &Db, req: &RegisterPeopleRequest) -> AppResult<Vec<LockScreenUser>> {
    let (owner, _) = chosen_store(db, &req.email, &req.password, req.store_id).await?;
    let mut tx = db.tenant_tx(owner.tenant_id).await?;
    let mut users = repo::active_users(&mut tx).await?;
    tx.commit().await?;
    // Свой телефон подключает чаще всего сам владелец магазина — он первый и выбран сразу (ADR-0113).
    users.sort_by_key(|u| u.id != owner.user_id);
    Ok(users.into_iter().map(lock_user).collect())
}

/// Регистрация компьютера или телефона по e-mail и паролю владельца (ТЗ 4.3).
pub async fn register_device(db: &Db, req: &RegisterDeviceRequest) -> AppResult<RegisterDeviceResponse> {
    let (owner, store_id) = chosen_store(db, &req.email, &req.password, req.store_id).await?;
    let mut tx = db.tenant_tx(owner.tenant_id).await?;
    let device = devices::register(
        &mut tx,
        devices::NewDevice {
            tenant_id: owner.tenant_id,
            store_id,
            name: &req.device_name,
            platform: &req.platform,
            app_version: &req.app_version,
            registered_by: owner.user_id,
        },
    )
    .await?;
    if let Some(user) = req.owner_user_id {
        super::devices::employee(&mut tx, user).await?;
        devices::set_owner(&mut tx, device.device_id, Some(user), owner.user_id).await?;
    }
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: owner.tenant_id,
            user_id: Some(owner.user_id),
            device_id: Some(device.device_id),
            entity: "devices",
            entity_id: device.device_id,
            action: Action::Create,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "name": req.device_name.trim(), "platform": req.platform, "owner_user_id": req.owner_user_id })),
            comment: None,
        },
    )
    .await?;
    let about = serde_json::json!({ "device_id": device.device_id });
    module_core::outbox::publish(&mut tx, owner.tenant_id, contracts::events::DEVICE_REGISTERED, about).await?;
    let store_name = tenants::store_name(&mut tx, store_id).await?;
    tx.commit().await?;
    Ok(RegisterDeviceResponse {
        device_id: device.device_id,
        device_token: device.token,
        store_name,
    })
}

fn lock_user(u: repo::LockUser) -> LockScreenUser {
    LockScreenUser {
        user_id: u.id,
        display_name: display_name(&u.first_name, u.last_name.as_deref()),
        role_name: u.role_name,
        own_device: false,
        face: false,
    }
}

/// Кто может войти: на общем устройстве — все действующие сотрудники, на личном — только его владелец (ADR-0107).
pub async fn lock_screen_users(db: &Db, device: DeviceCtx) -> AppResult<Vec<LockScreenUser>> {
    let mut tx = db.tenant_tx(device.tenant_id).await?;
    let owner = devices::owner(&mut tx, device.device_id).await?;
    let users = repo::active_users(&mut tx).await?;
    let face = super::face::owner(&mut tx, device.device_id).await?;
    tx.commit().await?;
    Ok(users
        .into_iter()
        .filter(|u| owner.is_none_or(|o| o == u.id))
        .map(|u| LockScreenUser {
            own_device: owner.is_some(),
            face: face == Some(u.id),
            ..lock_user(u)
        })
        .collect())
}

/// Вход по PIN. При «Проверке без PIN-кодов» (ADR-0079) PIN не сверяется и временный менять не просят. После 5 неверных PIN — пауза 5 минут (ТЗ 4.3).
pub async fn login_pin(
    db: &Db,
    keys: &SessionKeys,
    ctx: &Ctx,
    user_id: Uuid,
    entered: &str,
    now: DateTime<Utc>,
) -> AppResult<LoginResponse> {
    let device = ctx.device()?;
    let mut tx = db.tenant_tx(device.tenant_id).await?;
    super::devices::may_enter(&mut tx, device.device_id, user_id).await?;
    let user = repo::user_auth(&mut tx, user_id).await?.ok_or(AppError::WrongPin)?;
    if user.access_closed_at.is_some() {
        return Err(AppError::WrongPin);
    }
    if ctx.pin_free {
        return finish_login(tx, keys, device, user.id, false, (Confirmed::None, None), now).await;
    }
    if let Err(e) = pin_attempt(&mut tx, device.tenant_id, Some(device.device_id), &user, entered, now).await? {
        tx.commit().await?;
        return Err(e);
    }
    finish_login(
        tx,
        keys,
        device,
        user.id,
        user.pin_temporary,
        (Confirmed::Pin, None),
        now,
    )
    .await
}

/// Проверка введённого PIN со счётчиком ошибок: после 5 неверных — пауза 5 минут (ТЗ 4.3).
/// Внешняя ошибка — сбой БД; внутренняя — отказ (`WrongPin` или `Locked`). При отказе вызывающий
/// фиксирует транзакцию, чтобы счётчик ошибок сохранился.
pub(crate) async fn pin_attempt(
    tx: &mut sqlx::PgConnection,
    tenant_id: Uuid,
    device_id: Option<Uuid>,
    user: &repo::UserAuth,
    entered: &str,
    now: DateTime<Utc>,
) -> AppResult<Result<(), AppError>> {
    if let Some(until) = user.pin_locked_until.filter(|u| *u > now) {
        return Ok(Err(AppError::Locked(seconds_left(until, now))));
    }
    if secret::verify(entered, &user.pin_hash) {
        repo::reset_pin_failures(tx, user.id).await?;
        return Ok(Ok(()));
    }
    let failed = user.pin_failed_count + 1;
    let rules = super::security::load(tx).await?;
    let locked = (failed >= rules.pin_attempts).then(|| now + Duration::minutes(rules.pin_pause_min));
    repo::record_pin_failure(tx, user.id, if locked.is_some() { 0 } else { failed }, locked).await?;
    // Неверный PIN-код подряд — событие для уведомления (ADR-0046, «Персонал»); счётчик — подряд с последнего верного.
    module_core::outbox::publish(
        tx,
        tenant_id,
        "auth.pin_failed",
        serde_json::json!({ "user_id": user.id, "count": failed, "locked": locked.is_some() }),
    )
    .await?;
    // Каждый неверный PIN-код — в журнале (ADR-0135); введённые цифры не записываются. Пауза — отдельной строкой.
    let entry = |action, diff, comment| audit::Entry {
        tenant_id,
        user_id: Some(user.id),
        device_id,
        entity: "users",
        entity_id: user.id,
        action,
        confirmed_by: Confirmed::None,
        diff,
        comment,
    };
    let wrong = serde_json::json!({ "event": "pin_wrong", "count": failed });
    audit::record(tx, entry(Action::Update, Some(wrong), None)).await?;
    if locked.is_some() {
        let text = i18n::t!(
            "login-paused",
            minutes = rules.pin_pause_min,
            count = rules.pin_attempts
        );
        audit::record(
            tx,
            entry(
                Action::Login,
                Some(serde_json::json!({ "event": "pause", "count": failed })),
                Some(&text),
            ),
        )
        .await?;
    }
    Ok(Err(match locked {
        Some(until) => AppError::Locked(seconds_left(until, now)),
        None => AppError::WrongPin,
    }))
}

/// Сколько секунд осталось до конца паузы, с округлением вверх.
fn seconds_left(until: DateTime<Utc>, now: DateTime<Utc>) -> i64 {
    ((until - now).num_milliseconds().max(0) + 999) / 1000
}

/// Вход по бейджу: сканирование кода на экране блокировки (ТЗ 8.8).
pub async fn login_badge(
    db: &Db,
    keys: &SessionKeys,
    ctx: &Ctx,
    code: &str,
    now: DateTime<Utc>,
) -> AppResult<LoginResponse> {
    let device = ctx.device()?;
    let mut tx = db.tenant_tx(device.tenant_id).await?;
    let user_id = repo::user_by_active_badge(&mut tx, &code.trim().to_ascii_uppercase())
        .await?
        .ok_or(AppError::Unauthorized)?;
    let user = repo::user_auth(&mut tx, user_id).await?.ok_or(AppError::Unauthorized)?;
    if user.access_closed_at.is_some() {
        return Err(AppError::Unauthorized);
    }
    super::devices::may_enter(&mut tx, device.device_id, user_id).await?;
    let change = user.pin_temporary && !ctx.pin_free;
    finish_login(tx, keys, device, user.id, change, (Confirmed::Badge, None), now).await
}

/// Сессия на сервере учёта для сотрудника, который только что вошёл на компьютере магазина: под ней компьютер передаёт
/// правки сотрудников, ролей и PIN-кодов. Сам вход уже в журнале компьютера, вторая запись о нём не нужна.
pub async fn computer_session(
    db: &Db,
    keys: &SessionKeys,
    ctx: &Ctx,
    given: &Confirmation,
    now: DateTime<Utc>,
) -> AppResult<LoginResponse> {
    let device = ctx.device()?;
    let mut tx = db.tenant_tx(device.tenant_id).await?;
    if devices::is_phone(&mut tx, device.device_id).await? {
        return Err(AppError::NotFound);
    }
    let user = match given {
        Confirmation::Pin {
            user_id: Some(user_id), ..
        } => repo::user_auth(&mut tx, *user_id).await?,
        Confirmation::Badge { code } => {
            match repo::user_by_active_badge(&mut tx, &code.trim().to_ascii_uppercase()).await? {
                Some(user_id) => repo::user_auth(&mut tx, user_id).await?,
                None => None,
            }
        }
        _ => None,
    };
    let user = user
        .filter(|u| u.access_closed_at.is_none())
        .ok_or(AppError::Unauthorized)?;
    super::devices::may_enter(&mut tx, device.device_id, user.id).await?;
    if let Confirmation::Pin { pin, .. } = given
        && let Err(e) = pin_attempt(&mut tx, device.tenant_id, Some(device.device_id), &user, pin, now).await?
    {
        tx.commit().await?;
        return Err(e);
    }
    tx.commit().await?;
    let (session_token, expires) = keys.issue(device.tenant_id, user.id, device.device_id, now)?;
    Ok(LoginResponse {
        session_token,
        expires_at: expires.to_rfc3339(),
        must_change_pin: user.pin_temporary,
    })
}

/// Сессия и запись в журнал: чем вошёл и пояснение.
pub(super) async fn finish_login(
    mut tx: sqlx::Transaction<'static, sqlx::Postgres>,
    keys: &SessionKeys,
    device: DeviceCtx,
    user_id: Uuid,
    pin_temporary: bool,
    (confirmed_by, comment): (Confirmed, Option<&str>),
    now: DateTime<Utc>,
) -> AppResult<LoginResponse> {
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: device.tenant_id,
            user_id: Some(user_id),
            device_id: Some(device.device_id),
            entity: "users",
            entity_id: user_id,
            action: Action::Login,
            confirmed_by,
            diff: None,
            comment,
        },
    )
    .await?;
    tx.commit().await?;
    let (session_token, expires) = keys.issue(device.tenant_id, user_id, device.device_id, now)?;
    Ok(LoginResponse {
        session_token,
        expires_at: expires.to_rfc3339(),
        must_change_pin: pin_temporary,
    })
}

/// «Заблокировать» и «Сменить сотрудника» — в журнал действий (ADR-0135). Автоблокировку программа не присылает.
pub async fn logout(db: &Db, ctx: &Ctx, kind: &str) -> AppResult<()> {
    if !["lock", "switch"].contains(&kind) {
        return Err(AppError::NotFound);
    }
    let user_id = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(user_id),
            device_id: ctx.device_id,
            entity: "users",
            entity_id: user_id,
            action: Action::Update,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "event": "logout", "kind": kind })),
            comment: None,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn change_pin(db: &Db, ctx: &Ctx, current: &str, new_pin: &str) -> AppResult<()> {
    let user_id = ctx.user()?;
    if let Some(reason) = pin::reject_reason(new_pin) {
        return Err(AppError::Validation(reason.into()));
    }
    if current == new_pin {
        return Err(AppError::Validation(i18n::tr("pin-same-as-current").into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let user = repo::user_auth(&mut tx, user_id).await?.ok_or(AppError::Unauthorized)?;
    if let Err(e) = pin_attempt(&mut tx, ctx.tenant_id, ctx.device_id, &user, current, Utc::now()).await? {
        tx.commit().await?;
        return Err(e);
    }
    repo::set_pin(&mut tx, user_id, &secret::hash(new_pin)?, false).await?;
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(user_id),
            device_id: ctx.device_id,
            entity: "users",
            entity_id: user_id,
            action: Action::Update,
            confirmed_by: Confirmed::Pin,
            diff: None,
            comment: Some(i18n::tr("pin-changed-own")),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Владелец меняет свой пароль, сразу для всех своих магазинов: прежний сверяется так же, как при подключении устройства, — с паузой после неверных.
pub async fn change_password(db: &Db, ctx: &Ctx, req: &ChangePasswordRequest) -> AppResult<()> {
    let user_id = ctx.user()?;
    let new = req.new_password.as_str();
    if new.chars().count() < super::staff::PASSWORD_MIN {
        return Err(AppError::Validation(i18n::tr("staff-password-length").into()));
    }
    if new == req.current_password {
        return Err(AppError::Validation(i18n::tr("password-same").into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let email = repo::own_email(&mut tx, user_id).await?.ok_or(AppError::Forbidden)?;
    tx.commit().await?;
    let owners = owner_by_password(db, &email, &req.current_password)
        .await
        .map_err(|e| match e {
            AppError::Validation(_) => AppError::Validation(i18n::tr("password-wrong").into()),
            e => e,
        })?;
    if !owners.iter().any(|o| o.user_id == user_id) {
        return Err(AppError::Forbidden);
    }
    let hash = secret::hash(new)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let device = ctx.device_id.map(|d| (ctx.tenant_id, d));
    super::owner::set_password(&mut tx, &email, &hash, device, i18n::tr("password-changed")).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn me(db: &Db, ctx: &Ctx) -> AppResult<Me> {
    let user_id = ctx.user()?;
    let device = ctx.device()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let profile = repo::user_profile(&mut tx, user_id)
        .await?
        .ok_or(AppError::Unauthorized)?;
    let store_name = tenants::store_name(&mut tx, device.store_id).await?;
    let (store_logo, store_look) = module_core::logo::of_store(&mut tx, device.store_id).await?;
    let is_owner = super::authz::is_owner(&mut tx, user_id).await?;
    let mut security = super::security::load(&mut tx).await?;
    security.confirm = super::security::confirms(&mut tx, ctx).await?;
    let denied = repo::denied(&mut tx, user_id).await?;
    let return_max = repo::return_max(&mut tx, user_id).await?;
    let discount_free_bp = super::authz::discount_alone_bp(&mut tx, ctx, user_id).await?;
    let own_device = devices::owner(&mut tx, device.device_id).await? == Some(user_id);
    tx.commit().await?;
    let granted = &ctx.granted.permissions;
    Ok(Me {
        user_id,
        display_name: display_name(&profile.first_name, profile.last_name.as_deref()),
        role_name: profile.role_name,
        store_name,
        store_logo,
        store_look,
        permissions: granted.iter().map(|p| p.code().to_owned()).collect(),
        menu: visible_sections(granted)
            .into_iter()
            .map(|s| MenuItem {
                section: s,
                title: s.title().to_owned(),
            })
            .collect(),
        must_change_pin: profile.pin_temporary && !ctx.pin_free,
        is_owner,
        own_device,
        security,
        denied,
        return_max,
        discount_free_bp,
    })
}

pub async fn roles(db: &Db, ctx: &Ctx) -> AppResult<Vec<contracts::api::RoleSummary>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = repo::roles_with_counts(&mut tx).await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|r| contracts::api::RoleSummary {
            role_id: r.id,
            code: r.code,
            name: r.name,
            permissions: usize::try_from(r.permissions).unwrap_or(0),
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::seconds_left;
    use chrono::{Duration, Utc};

    #[test]
    fn time_left_rounds_up() {
        let now = Utc::now();
        assert_eq!(seconds_left(now + Duration::minutes(5), now), 300);
        assert_eq!(seconds_left(now + Duration::milliseconds(1), now), 1);
        assert_eq!(seconds_left(now - Duration::seconds(10), now), 0);
        assert_eq!([300, 61, 1, 0].map(platform::error::minutes_up), [5, 2, 1, 0]);
    }
}
