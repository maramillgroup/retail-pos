//! Учётные записи сотрудников и бейджи (ТЗ 6.2, 9.7). Кадровые данные — модуль staff.

use contracts::RoleCode;
use platform::{AppError, AppResult, secret};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::{pin, repo};

pub struct NewUser<'a> {
    pub tenant_id: Uuid,
    pub first_name: &'a str,
    pub last_name: Option<&'a str>,
    pub phone: Option<&'a str>,
    pub role: RoleCode,
    /// Только у владельца: вход на новом устройстве (ТЗ 4.3).
    pub email: Option<&'a str>,
    pub password: Option<&'a str>,
}

/// Самый короткий пароль владельца.
pub(crate) const PASSWORD_MIN: usize = 10;

pub struct CreatedUser {
    pub user_id: Uuid,
    /// Временный PIN: показывается один раз, при входе требуется сменить.
    pub temporary_pin: String,
}

pub async fn create_user(conn: &mut PgConnection, u: NewUser<'_>) -> AppResult<CreatedUser> {
    let first = u.first_name.trim();
    if first.is_empty() || first.chars().count() > 60 {
        return Err(AppError::Validation(i18n::tr("staff-name-length").into()));
    }
    if u.email.is_some() != u.password.is_some() {
        return Err(AppError::Validation(i18n::tr("staff-email-with-password").into()));
    }
    if u.email.is_some() && u.role != RoleCode::Owner {
        return Err(AppError::Validation(i18n::tr("staff-email-owner-only").into()));
    }
    if u.password.is_some_and(|p| p.chars().count() < PASSWORD_MIN) {
        return Err(AppError::Validation(i18n::tr("staff-password-length").into()));
    }
    let role_id = repo::role_id_by_code(conn, u.role.as_str())
        .await?
        .ok_or(AppError::NotFound)?;
    let temporary_pin = pin::temporary();
    let pin_hash = secret::hash(&temporary_pin)?;
    let password_hash = u.password.map(secret::hash).transpose()?;
    let user_id = Uuid::now_v7();
    repo::insert_user(
        &mut *conn,
        user_id,
        u.tenant_id,
        first,
        u.last_name,
        u.phone,
        role_id,
        &pin_hash,
        u.email,
        password_hash.as_deref(),
    )
    .await?;
    sqlx::query("UPDATE users SET discount_max_bp = $2 WHERE id = $1")
        .bind(user_id)
        .bind(default_discount(u.role.as_str()))
        .execute(conn)
        .await?;
    Ok(CreatedUser { user_id, temporary_pin })
}

/// Ручная скидка нового сотрудника по коду роли (вопрос 116): владелец — без предела, управляющий — до 10 %,
/// продавец и роли, созданные магазином, — выключена.
pub fn default_discount(role_code: &str) -> Option<i32> {
    match role_code {
        "owner" => Some(10_000),
        "manager" => Some(1_000),
        _ => None,
    }
}

/// Имя, телефон, роль и ручная скидка сотрудника — учётная часть карточки (ТЗ 9.7). Значения проверяет модуль staff.
pub struct Account<'a> {
    pub first_name: &'a str,
    pub last_name: Option<&'a str>,
    pub phone: Option<&'a str>,
    pub role_id: Uuid,
    /// Наибольшая ручная скидка, сотые доли процента; `None` — выключена (ADR-0055).
    pub discount_max_bp: Option<i32>,
}

/// Телефон у сотрудников магазина не повторяется: понятный отказ вместо ошибки базы.
fn phone_taken(e: sqlx::Error) -> AppError {
    if e.as_database_error().is_some_and(|d| d.is_unique_violation()) {
        return AppError::Validation(i18n::tr("staff-phone-taken").into());
    }
    e.into()
}

/// Новый сотрудник с временным PIN-кодом, без входа по e-mail (карточка «Новый сотрудник»).
pub async fn create_employee(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    a: &Account<'_>,
    by: Uuid,
) -> AppResult<CreatedUser> {
    let temporary_pin = pin::temporary();
    let user_id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO users (id, tenant_id, first_name, last_name, phone, role_id, pin_hash, pin_temporary, created_by, updated_by,
                            discount_max_bp)
         VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $8, $9)",
    )
    .bind(user_id)
    .bind(tenant_id)
    .bind(a.first_name)
    .bind(a.last_name)
    .bind(a.phone)
    .bind(a.role_id)
    .bind(secret::hash(&temporary_pin)?)
    .bind(by)
    .bind(a.discount_max_bp)
    .execute(conn)
    .await
    .map_err(phone_taken)?;
    Ok(CreatedUser { user_id, temporary_pin })
}

pub async fn update_employee(conn: &mut PgConnection, user_id: Uuid, a: &Account<'_>, by: Uuid) -> AppResult<()> {
    sqlx::query(
        "UPDATE users SET first_name = $2, last_name = $3, phone = $4, role_id = $5, discount_max_bp = $7,
                          updated_at = now(), updated_by = $6, version = version + 1
         WHERE id = $1",
    )
    .bind(user_id)
    .bind(a.first_name)
    .bind(a.last_name)
    .bind(a.phone)
    .bind(a.role_id)
    .bind(by)
    .bind(a.discount_max_bp)
    .execute(conn)
    .await
    .map_err(phone_taken)?;
    Ok(())
}

/// Сброс PIN-кода: новый временный возвращается один раз, прежний не работает, пауза после ошибок снята.
pub async fn reset_pin(conn: &mut PgConnection, user_id: Uuid, by: Uuid) -> AppResult<String> {
    let temporary_pin = pin::temporary();
    repo::set_pin(conn, user_id, &secret::hash(&temporary_pin)?, true).await?;
    touch(conn, user_id, by).await?;
    Ok(temporary_pin)
}

/// Закрытие доступа: PIN-код и бейдж перестают работать сразу — права проверяются на каждом запросе.
pub async fn close_access(conn: &mut PgConnection, user_id: Uuid, reason: &str, by: Uuid) -> AppResult<()> {
    sqlx::query("UPDATE users SET access_closed_at = now(), access_closed_reason = $2 WHERE id = $1")
        .bind(user_id)
        .bind(reason)
        .execute(&mut *conn)
        .await?;
    repo::revoke_badges(conn, user_id).await?;
    touch(conn, user_id, by).await
}

/// Открытие доступа: новый временный PIN-код; прежний бейдж остаётся отключённым.
pub async fn open_access(conn: &mut PgConnection, user_id: Uuid, by: Uuid) -> AppResult<String> {
    sqlx::query("UPDATE users SET access_closed_at = NULL, access_closed_reason = NULL WHERE id = $1")
        .bind(user_id)
        .execute(&mut *conn)
        .await?;
    reset_pin(conn, user_id, by).await
}

/// Кто изменил учётную запись.
async fn touch(conn: &mut PgConnection, user_id: Uuid, by: Uuid) -> AppResult<()> {
    sqlx::query("UPDATE users SET updated_at = now(), updated_by = $2 WHERE id = $1")
        .bind(user_id)
        .bind(by)
        .execute(conn)
        .await?;
    Ok(())
}

/// Выпускает новый бейдж; прежний перестаёт работать (ТЗ 9.7 «Напечатать бейдж»).
pub async fn issue_badge(conn: &mut PgConnection, tenant_id: Uuid, user_id: Uuid) -> AppResult<String> {
    repo::revoke_badges(conn, user_id).await?;
    let code = badge_code();
    repo::insert_badge(conn, tenant_id, user_id, &code).await?;
    Ok(code)
}

/// Code128: «B» + 11 случайных символов 0–9, A–Z (ТЗ 7.7).
fn badge_code() -> String {
    const ALPHABET: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let mut code = String::from("B");
    for _ in 0..11 {
        let i = secret::random_below(ALPHABET.len() as u32) as usize;
        code.push(char::from(ALPHABET[i]));
    }
    code
}

#[cfg(test)]
mod tests {
    use super::badge_code;

    #[test]
    fn badge_code_format() {
        let c = badge_code();
        assert_eq!(c.len(), 12);
        assert!(c.starts_with('B'));
        assert!(c[1..].bytes().all(|b| b.is_ascii_digit() || b.is_ascii_uppercase()));
    }
}
