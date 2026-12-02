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

pub struct CreatedUser {
    pub user_id: Uuid,
    /// Временный PIN: показывается один раз, при входе требуется сменить.
    pub temporary_pin: String,
}

pub async fn create_user(conn: &mut PgConnection, u: NewUser<'_>) -> AppResult<CreatedUser> {
    let first = u.first_name.trim();
    if first.is_empty() || first.chars().count() > 60 {
        return Err(AppError::Validation("Имя — от 1 до 60 символов".into()));
    }
    if u.email.is_some() != u.password.is_some() {
        return Err(AppError::Validation("E-mail и пароль задаются вместе".into()));
    }
    if u.email.is_some() && u.role != RoleCode::Owner {
        return Err(AppError::Validation(
            "Вход по e-mail и паролю — только у владельца".into(),
        ));
    }
    if u.password.is_some_and(|p| p.chars().count() < 10) {
        return Err(AppError::Validation("Пароль владельца — не короче 10 символов".into()));
    }
    let role_id = repo::role_id_by_code(conn, u.role.as_str())
        .await?
        .ok_or(AppError::NotFound)?;
    let temporary_pin = pin::temporary();
    let pin_hash = secret::hash(&temporary_pin)?;
    let password_hash = u.password.map(secret::hash).transpose()?;
    let user_id = Uuid::now_v7();
    repo::insert_user(
        conn,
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
    Ok(CreatedUser { user_id, temporary_pin })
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
