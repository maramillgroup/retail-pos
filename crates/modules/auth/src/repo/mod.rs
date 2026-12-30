//! Запросы к таблицам модуля auth: roles, role_permissions, users, badges.

use chrono::{DateTime, Utc};
use sqlx::PgConnection;
use uuid::Uuid;

use contracts::Permission;
use platform::AppResult;

#[derive(Clone)]
pub struct OwnerLogin {
    pub tenant_id: Uuid,
    pub user_id: Uuid,
    pub password_hash: Option<String>,
    pub access_closed_at: Option<DateTime<Utc>>,
}

/// Владелец в каждом из своих магазинов, первый созданный — первым.
pub async fn owners_by_email(conn: &mut PgConnection, email: &str) -> AppResult<Vec<OwnerLogin>> {
    let rows = sqlx::query!(
        r#"SELECT tenant_id AS "tenant_id!", user_id AS "user_id!", password_hash, access_closed_at
           FROM auth_owner_lookup($1)"#,
        email
    )
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| OwnerLogin {
            tenant_id: r.tenant_id,
            user_id: r.user_id,
            password_hash: r.password_hash,
            access_closed_at: r.access_closed_at,
        })
        .collect())
}

pub struct UserAuth {
    pub id: Uuid,
    pub pin_hash: String,
    pub pin_temporary: bool,
    pub pin_failed_count: i16,
    pub pin_locked_until: Option<DateTime<Utc>>,
    pub access_closed_at: Option<DateTime<Utc>>,
}

pub async fn user_auth(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Option<UserAuth>> {
    let row = sqlx::query_as!(
        UserAuth,
        r#"SELECT id, pin_hash, pin_temporary, pin_failed_count, pin_locked_until, access_closed_at
           FROM users WHERE id = $1 FOR UPDATE"#,
        user_id
    )
    .fetch_optional(conn)
    .await?;
    Ok(row)
}

pub async fn user_by_active_badge(conn: &mut PgConnection, code: &str) -> AppResult<Option<Uuid>> {
    let row = sqlx::query!(
        "SELECT user_id FROM badges WHERE code = $1 AND revoked_at IS NULL",
        code
    )
    .fetch_optional(conn)
    .await?;
    Ok(row.map(|r| r.user_id))
}

pub async fn record_pin_failure(
    conn: &mut PgConnection,
    user_id: Uuid,
    count: i16,
    locked_until: Option<DateTime<Utc>>,
) -> AppResult<()> {
    sqlx::query!(
        "UPDATE users SET pin_failed_count = $2, pin_locked_until = $3, updated_at = now(), version = version + 1 WHERE id = $1",
        user_id,
        count,
        locked_until
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn reset_pin_failures(conn: &mut PgConnection, user_id: Uuid) -> AppResult<()> {
    sqlx::query!(
        "UPDATE users SET pin_failed_count = 0, pin_locked_until = NULL WHERE id = $1 AND (pin_failed_count <> 0 OR pin_locked_until IS NOT NULL)",
        user_id
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn set_pin(conn: &mut PgConnection, user_id: Uuid, pin_hash: &str, temporary: bool) -> AppResult<()> {
    sqlx::query!(
        r#"UPDATE users SET pin_hash = $2, pin_temporary = $3, pin_failed_count = 0, pin_locked_until = NULL,
                            updated_at = now(), updated_by = $1, version = version + 1
           WHERE id = $1"#,
        user_id,
        pin_hash,
        temporary
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// E-mail владельца — с ним задан и пароль; у других сотрудников его нет.
pub async fn own_email(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Option<String>> {
    Ok(
        sqlx::query_scalar::<_, Option<String>>("SELECT email::text FROM users WHERE id = $1")
            .bind(user_id)
            .fetch_optional(conn)
            .await?
            .flatten(),
    )
}

pub async fn set_password(conn: &mut PgConnection, user_id: Uuid, password_hash: &str) -> AppResult<()> {
    sqlx::query(
        "UPDATE users SET password_hash = $2, updated_at = now(), updated_by = $1, version = version + 1 WHERE id = $1",
    )
    .bind(user_id)
    .bind(password_hash)
    .execute(conn)
    .await?;
    Ok(())
}

pub struct LockUser {
    pub id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    pub role_name: String,
}

pub async fn active_users(conn: &mut PgConnection) -> AppResult<Vec<LockUser>> {
    let rows = sqlx::query_as!(
        LockUser,
        r#"SELECT u.id, u.first_name, u.last_name, r.name AS role_name
           FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.access_closed_at IS NULL ORDER BY u.first_name, u.last_name, u.id"#
    )
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

#[derive(sqlx::FromRow)]
pub struct ConfirmUser {
    pub id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
    pub role_name: String,
    pub owner: bool,
    pub rights: Vec<String>,
    pub discount_max_bp: Option<i32>,
    pub return_max: Option<i64>,
}

/// Действующие сотрудники и какие из прав `codes` у них есть.
pub async fn confirm_people(conn: &mut PgConnection, codes: &[&str]) -> AppResult<Vec<ConfirmUser>> {
    Ok(sqlx::query_as(
        "SELECT u.id, u.first_name, u.last_name, r.name AS role_name, r.code = 'owner' AS owner,
                ARRAY(SELECT p.permission FROM user_rights(u.id) p
                      WHERE p.permission = ANY($1) ORDER BY p.permission) AS rights,
                u.discount_max_bp, u.return_max
         FROM users u JOIN roles r ON r.id = u.role_id
         WHERE u.access_closed_at IS NULL ORDER BY u.first_name, u.last_name, u.id",
    )
    .bind(codes)
    .fetch_all(conn)
    .await?)
}

pub struct UserProfile {
    pub first_name: String,
    pub last_name: Option<String>,
    pub role_name: String,
    pub pin_temporary: bool,
    pub access_closed_at: Option<DateTime<Utc>>,
}

pub async fn user_profile(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Option<UserProfile>> {
    let row = sqlx::query_as!(
        UserProfile,
        r#"SELECT u.first_name, u.last_name, r.name AS role_name, u.pin_temporary, u.access_closed_at
           FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1"#,
        user_id
    )
    .fetch_optional(conn)
    .await?;
    Ok(row)
}

/// Права роли сотрудника с областью: `(код, "own" | "all")`.
pub async fn role_permission_codes(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Vec<(String, String)>> {
    Ok(sqlx::query_as("SELECT permission, scope FROM user_rights($1)")
        .bind(user_id)
        .fetch_all(conn)
        .await?)
}

/// Наибольшая ручная скидка сотрудника, сотые доли процента; `None` — скидка выключена (ADR-0055).
pub async fn discount_max_bp(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Option<i32>> {
    let max: Option<Option<i32>> = sqlx::query_scalar("SELECT discount_max_bp FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_optional(conn)
        .await?;
    Ok(max.flatten())
}

/// Действия кассы, которые сотруднику нельзя и с разрешением: в карточке — «Запрещено», иначе — как у роли (ADR-0119).
pub async fn denied(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Vec<String>> {
    Ok(sqlx::query_scalar(
        "SELECT o.key FROM users u, jsonb_each_text(u.rights) o WHERE u.id = $1 AND o.value = 'deny'
           AND (o.key <> 'pos.discount.manual' OR u.discount_max_bp IS NULL)
         UNION
         SELECT d.code FROM users u JOIN roles r ON r.id = u.role_id, unnest(r.denied) d (code)
         WHERE u.id = $1 AND u.rights ->> d.code IS NULL AND r.code <> 'owner'
           AND (d.code <> 'pos.discount.manual' OR u.discount_max_bp IS NULL)",
    )
    .bind(user_id)
    .fetch_all(conn)
    .await?)
}

/// Права сотрудника, действие по которым он подтверждает PIN-кодом.
pub async fn with_pin(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Vec<String>> {
    Ok(
        sqlx::query_scalar("SELECT permission FROM user_rights($1) WHERE require_pin ORDER BY permission")
            .bind(user_id)
            .fetch_all(conn)
            .await?,
    )
}

/// На своём личном устройстве сотрудник подтверждает, только если это включено у его роли (ADR-0119).
pub async fn free_device(conn: &mut PgConnection, user_id: Uuid, device_id: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM devices d JOIN users u ON u.id = d.owner_user_id JOIN roles r ON r.id = u.role_id
                        WHERE d.id = $2 AND u.id = $1 AND r.confirm_personal IS NOT TRUE)",
    )
    .bind(user_id)
    .bind(device_id)
    .fetch_one(conn)
    .await?)
}

/// Скидка, до которой роль сотрудника кода не спрашивает (ADR-0142).
pub async fn discount_free_bp(conn: &mut PgConnection, user_id: Uuid) -> AppResult<i32> {
    let free: Option<Option<i32>> =
        sqlx::query_scalar("SELECT r.discount_free_bp FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1")
            .bind(user_id)
            .fetch_optional(conn)
            .await?;
    Ok(free.flatten().unwrap_or(0))
}

/// Наибольший возврат без разрешения; `None` — без предела.
pub async fn return_max(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Option<i64>> {
    let max: Option<Option<i64>> = sqlx::query_scalar("SELECT return_max FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_optional(conn)
        .await?;
    Ok(max.flatten())
}

/// Требует ли роль сотрудника бейдж или PIN для действия (`role_permissions.require_pin`).
pub async fn permission_requires_pin(conn: &mut PgConnection, user_id: Uuid, code: &str) -> AppResult<Option<bool>> {
    Ok(
        sqlx::query_scalar("SELECT require_pin FROM user_rights($1) WHERE permission = $2")
            .bind(user_id)
            .bind(code)
            .fetch_optional(conn)
            .await?,
    )
}

/// Новое название роли; `false` — роли нет.
pub async fn rename_role(conn: &mut PgConnection, id: Uuid, name: &str, by: Option<Uuid>) -> Result<bool, sqlx::Error> {
    let r = sqlx::query!(
        "UPDATE roles SET name = $2, updated_at = now(), updated_by = $3, version = version + 1 WHERE id = $1",
        id,
        name,
        by
    )
    .execute(conn)
    .await?;
    Ok(r.rows_affected() == 1)
}

/// Название уже занято другой ролью магазина — без учёта регистра (замечание 47 к b1.2).
pub async fn role_name_taken(conn: &mut PgConnection, name: &str, except: Option<Uuid>) -> AppResult<bool> {
    Ok(sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM roles WHERE app_lower(name) = app_lower($1) AND id IS DISTINCT FROM $2) AS "taken!""#,
        name,
        except
    )
    .fetch_one(conn)
    .await?)
}

/// Сколько сотрудников с этой ролью (в том числе уволенных: запись сотрудника ссылается на роль).
/// Сотрудники с этой ролью, в том числе уволенные: имя, первая буква фамилии и закрыт ли доступ.
pub async fn role_users(conn: &mut PgConnection, id: Uuid) -> AppResult<Vec<(String, Option<String>, bool)>> {
    Ok(sqlx::query_as(
        "SELECT first_name, last_name, access_closed_at IS NOT NULL FROM users WHERE role_id = $1
         ORDER BY access_closed_at IS NOT NULL, first_name, last_name, id",
    )
    .bind(id)
    .fetch_all(conn)
    .await?)
}

pub async fn delete_role(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    sqlx::query!("DELETE FROM roles WHERE id = $1 AND code = 'custom'", id)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn role_name(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<String>> {
    Ok(sqlx::query_scalar!("SELECT name FROM roles WHERE id = $1", id)
        .fetch_optional(conn)
        .await?)
}

pub async fn insert_role(
    conn: &mut PgConnection,
    id: Uuid,
    tenant_id: Uuid,
    code: &str,
    name: &str,
    home_blocks: &[String],
) -> AppResult<()> {
    sqlx::query!(
        "INSERT INTO roles (id, tenant_id, code, name, home_blocks) VALUES ($1, $2, $3, $4, $5)",
        id,
        tenant_id,
        code,
        name,
        home_blocks
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn insert_role_permission(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    role_id: Uuid,
    permission: &str,
    scope: &str,
    require_pin: bool,
) -> AppResult<()> {
    sqlx::query!(
        "INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin) VALUES ($1, $2, $3, $4, $5)",
        tenant_id,
        role_id,
        permission,
        scope,
        require_pin
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn role_id_by_code(conn: &mut PgConnection, code: &str) -> AppResult<Option<Uuid>> {
    let row = sqlx::query!("SELECT id FROM roles WHERE code = $1 ORDER BY created_at LIMIT 1", code)
        .fetch_optional(conn)
        .await?;
    Ok(row.map(|r| r.id))
}

pub struct RoleRow {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    pub permissions: i64,
}

pub async fn roles_with_counts(conn: &mut PgConnection) -> AppResult<Vec<RoleRow>> {
    let rows = sqlx::query_as!(
        RoleRow,
        r#"SELECT r.id, r.code, r.name, count(rp.permission) AS "permissions!"
           FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id
           GROUP BY r.id
           ORDER BY CASE r.code WHEN 'owner' THEN 1 WHEN 'manager' THEN 2 WHEN 'seller' THEN 3 ELSE 4 END, r.name"#
    )
    .fetch_all(conn)
    .await?;
    Ok(rows)
}

#[allow(clippy::too_many_arguments)]
pub async fn insert_user(
    conn: &mut PgConnection,
    id: Uuid,
    tenant_id: Uuid,
    first_name: &str,
    last_name: Option<&str>,
    phone: Option<&str>,
    role_id: Uuid,
    pin_hash: &str,
    email: Option<&str>,
    password_hash: Option<&str>,
) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO users (id, tenant_id, first_name, last_name, phone, role_id, pin_hash, pin_temporary, email, password_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9)"#,
        id,
        tenant_id,
        first_name,
        last_name,
        phone,
        role_id,
        pin_hash,
        email,
        password_hash
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn revoke_badges(conn: &mut PgConnection, user_id: Uuid) -> AppResult<()> {
    sqlx::query!(
        "UPDATE badges SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
        user_id
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn insert_badge(conn: &mut PgConnection, tenant_id: Uuid, user_id: Uuid, code: &str) -> AppResult<()> {
    sqlx::query!(
        "INSERT INTO badges (id, tenant_id, user_id, code) VALUES ($1, $2, $3, $4)",
        Uuid::now_v7(),
        tenant_id,
        user_id,
        code
    )
    .execute(conn)
    .await?;
    Ok(())
}

#[derive(sqlx::FromRow)]
pub struct RoleHead {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    pub home_blocks: Vec<String>,
    /// Уведомления каких ролей можно менять; пусто — всех (ADR-0103).
    pub notify_roles: Option<Vec<Uuid>>,
    /// Действия кассы, которые запрещены и с разрешением (ADR-0119).
    pub denied: Vec<String>,
    pub confirm_personal: bool,
    /// «PIN-код» у ручной скидки: само право — в карточке сотрудника (ADR-0055).
    pub discount_pin: bool,
    /// До какой скидки кода не спрашивают (ADR-0142).
    pub discount_free_bp: i32,
}

/// Подтверждения роли: запрещённые действия, личные устройства и ручная скидка.
pub async fn set_role_confirms(
    conn: &mut PgConnection,
    role_id: Uuid,
    denied: &[String],
    confirm_personal: bool,
    discount_pin: bool,
    discount_free_bp: i32,
) -> AppResult<()> {
    sqlx::query(
        "UPDATE roles SET denied = $2, confirm_personal = $3, discount_pin = $4, discount_free_bp = $5 WHERE id = $1",
    )
    .bind(role_id)
    .bind(denied)
    .bind(confirm_personal)
    .bind(discount_pin)
    .bind(discount_free_bp)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn role_head(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<RoleHead>> {
    Ok(sqlx::query_as(
        "SELECT id, code, name, home_blocks, notify_roles, coalesce(denied, '{}') AS denied,
                coalesce(confirm_personal, false) AS confirm_personal, coalesce(discount_pin, true) AS discount_pin,
                coalesce(discount_free_bp, 0) AS discount_free_bp
         FROM roles WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(conn)
    .await?)
}

/// Права роли целиком (для копирования в новую роль и сохранения): код, область, PIN.
pub async fn role_grants_full(conn: &mut PgConnection, role_id: Uuid) -> AppResult<Vec<(String, String, bool)>> {
    let rows = sqlx::query!(
        "SELECT permission, scope, require_pin FROM role_permissions WHERE role_id = $1",
        role_id
    )
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .filter(|r| !Permission::from_code(&r.permission).is_some_and(Permission::by_employee))
        .map(|r| (r.permission, r.scope, r.require_pin))
        .collect())
}

pub async fn delete_role_permissions(conn: &mut PgConnection, role_id: Uuid) -> AppResult<()> {
    sqlx::query!("DELETE FROM role_permissions WHERE role_id = $1", role_id)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn set_role_home_blocks(
    conn: &mut PgConnection,
    role_id: Uuid,
    blocks: &[String],
    by: Uuid,
) -> AppResult<()> {
    sqlx::query!(
        "UPDATE roles SET home_blocks = $2, updated_at = now(), updated_by = $3, version = version + 1 WHERE id = $1",
        role_id,
        blocks,
        by
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn set_role_notify(conn: &mut PgConnection, role_id: Uuid, roles: Option<&[Uuid]>) -> AppResult<()> {
    sqlx::query!("UPDATE roles SET notify_roles = $2 WHERE id = $1", role_id, roles)
        .execute(conn)
        .await?;
    Ok(())
}

/// Роль сотрудника.
pub async fn user_role(conn: &mut PgConnection, user_id: Uuid) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar!("SELECT role_id FROM users WHERE id = $1", user_id)
        .fetch_optional(conn)
        .await?)
}

/// Попытки регистрации компьютера по ключу e-mail (замечание 223): (неверных подряд, пауза до).
pub async fn register_attempts(conn: &mut PgConnection, key: &str) -> AppResult<(i16, Option<DateTime<Utc>>)> {
    Ok(sqlx::query!(
        "SELECT failed, locked_until FROM register_attempts WHERE email_key = $1",
        key
    )
    .fetch_optional(conn)
    .await?
    .map_or((0, None), |r| (r.failed, r.locked_until)))
}

pub async fn record_register_failure(
    conn: &mut PgConnection,
    key: &str,
    failed: i16,
    locked_until: Option<DateTime<Utc>>,
) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO register_attempts (email_key, failed, locked_until, updated_at) VALUES ($1, $2, $3, now())
           ON CONFLICT (email_key) DO UPDATE SET failed = $2, locked_until = $3, updated_at = now()"#,
        key,
        failed,
        locked_until
    )
    .execute(&mut *conn)
    .await?;
    // Старые записи не копятся: сутки без попыток — удаляются.
    sqlx::query!("DELETE FROM register_attempts WHERE updated_at < now() - interval '1 day'")
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn reset_register_attempts(conn: &mut PgConnection, key: &str) -> AppResult<()> {
    sqlx::query!("DELETE FROM register_attempts WHERE email_key = $1", key)
        .execute(conn)
        .await?;
    Ok(())
}
