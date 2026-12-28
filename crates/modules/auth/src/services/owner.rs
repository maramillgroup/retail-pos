//! Владелец до входа (ADR-0110): код из письма, новый пароль по коду, пределы обращений с одного адреса в интернете.

use std::net::IpAddr;

use chrono::{DateTime, Duration, Utc};
use contracts::api::EmailCodePurpose;
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Db, secret};
use sqlx::PgConnection;
use uuid::Uuid;

use super::staff::PASSWORD_MIN;
use crate::{pin, repo};

/// Сколько действует код из письма.
pub const CODE_MINUTES: i64 = 15;
/// Неверных попыток на один код и писем на один e-mail за час.
const CODE_ATTEMPTS: i16 = 5;
const CODES_PER_HOUR: i16 = 5;
/// Следующее письмо — не раньше чем через минуту.
const RESEND_SECONDS: i64 = 60;

fn key(email: &str) -> String {
    platform::files::sha256_hex(email.trim().to_lowercase().as_bytes())
}

fn purpose_code(p: EmailCodePurpose) -> &'static str {
    match p {
        EmailCodePurpose::Signup => "signup",
        EmailCodePurpose::Password => "password",
    }
}

/// Похоже ли на адрес почты; существует ли он, покажет только письмо.
pub fn email_ok(email: &str) -> bool {
    let e = email.trim();
    let Some((name, domain)) = e.split_once('@') else {
        return false;
    };
    !name.is_empty()
        && e.len() <= 254
        && !e
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || "<>,;\"".contains(c))
        && !domain.contains('@')
        && domain.contains('.')
        && domain.split('.').all(|part| !part.is_empty())
}

/// Почему пароль и PIN-код нового владельца не подходят.
pub fn reject_secrets(password: &str, pin: Option<&str>) -> AppResult<()> {
    if password.chars().count() < PASSWORD_MIN {
        return Err(AppError::Validation(i18n::tr("staff-password-length").into()));
    }
    match pin.and_then(pin::reject_reason) {
        Some(reason) => Err(AppError::Validation(reason.into())),
        None => Ok(()),
    }
}

/// Предел обращений одного вида: с адреса за час и со всех адресов за сутки. Обращение в счёт идёт сразу, одновременные
/// ждут друг друга.
pub async fn take(db: &Db, kind: &str, ip: IpAddr, per_hour: i64, per_day: i64) -> AppResult<()> {
    let mut tx = db.system_tx().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('owner_requests'))")
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM owner_requests WHERE at < now() - interval '1 day'")
        .execute(&mut *tx)
        .await?;
    let (hour, day): (i64, i64) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE ip = $2::inet AND at > now() - interval '1 hour'), count(*)
         FROM owner_requests WHERE kind = $1",
    )
    .bind(kind)
    .bind(ip.to_string())
    .fetch_one(&mut *tx)
    .await?;
    if hour >= per_hour || day >= per_day {
        return Err(AppError::TooMany(i18n::tr("signup-too-many").into()));
    }
    sqlx::query("INSERT INTO owner_requests (kind, ip) VALUES ($1, $2::inet)")
        .bind(kind)
        .bind(ip.to_string())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Новый код вместо прежнего. Ответ одинаков, есть такой владелец или нет.
pub async fn new_code(db: &Db, email: &str, purpose: EmailCodePurpose) -> AppResult<String> {
    let (key, purpose) = (key(email), purpose_code(purpose));
    let now = Utc::now();
    let mut tx = db.system_tx().await?;
    sqlx::query("DELETE FROM email_codes WHERE sent_at < now() - interval '1 day'")
        .execute(&mut *tx)
        .await?;
    let last: Option<(i16, DateTime<Utc>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT sent, first_at, sent_at FROM email_codes WHERE email_key = $1 AND purpose = $2 FOR UPDATE",
    )
    .bind(&key)
    .bind(purpose)
    .fetch_optional(&mut *tx)
    .await?;
    let (mut sent, mut first_at) = (1, now);
    if let Some((n, first, at)) = last {
        if now - at < Duration::seconds(RESEND_SECONDS) {
            return Err(AppError::TooMany(i18n::tr("email-code-wait").into()));
        }
        if now - first < Duration::hours(1) {
            if n >= CODES_PER_HOUR {
                return Err(AppError::TooMany(i18n::tr("signup-too-many").into()));
            }
            (sent, first_at) = (n + 1, first);
        }
    }
    let code = format!("{:06}", secret::random_below(1_000_000));
    sqlx::query(
        "INSERT INTO email_codes (email_key, purpose, code_hash, sent, first_at, sent_at) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (email_key, purpose)
         DO UPDATE SET code_hash = $3, failed = 0, sent = $4, first_at = $5, sent_at = $6",
    )
    .bind(&key)
    .bind(purpose)
    .bind(secret::hash(&code)?)
    .bind(sent)
    .bind(first_at)
    .bind(now)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(code)
}

/// Письмо не ушло: следующее можно запросить сразу.
pub async fn code_not_sent(db: &Db, email: &str, purpose: EmailCodePurpose) -> AppResult<()> {
    let mut tx = db.system_tx().await?;
    sqlx::query("UPDATE email_codes SET sent_at = sent_at - interval '1 hour' WHERE email_key = $1 AND purpose = $2")
        .bind(key(email))
        .bind(purpose_code(purpose))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Верен ли код. Код остаётся действующим до `use_code`: ошибка в другом поле не заставляет запрашивать новое письмо.
pub async fn check_code(db: &Db, email: &str, purpose: EmailCodePurpose, entered: &str) -> AppResult<()> {
    let (key, purpose) = (key(email), purpose_code(purpose));
    let mut tx = db.system_tx().await?;
    let row: Option<(String, i16, DateTime<Utc>)> = sqlx::query_as(
        "SELECT code_hash, failed, sent_at FROM email_codes WHERE email_key = $1 AND purpose = $2 FOR UPDATE",
    )
    .bind(&key)
    .bind(purpose)
    .fetch_optional(&mut *tx)
    .await?;
    let old = || AppError::Validation(i18n::tr("email-code-old").into());
    let (hash, failed, sent_at) = row.ok_or_else(old)?;
    if failed >= CODE_ATTEMPTS || Utc::now() - sent_at > Duration::minutes(CODE_MINUTES) {
        return Err(old());
    }
    if secret::verify(entered.trim(), &hash) {
        return Ok(());
    }
    sqlx::query("UPDATE email_codes SET failed = failed + 1 WHERE email_key = $1 AND purpose = $2")
        .bind(&key)
        .bind(purpose)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Err(AppError::Validation(i18n::tr("email-code-wrong").into()))
}

/// Код использован — в той же транзакции, что и действие: второе по нему не пройдёт. Письма за час продолжают считаться.
pub async fn use_code(conn: &mut PgConnection, email: &str, purpose: EmailCodePurpose) -> AppResult<()> {
    let used = sqlx::query("UPDATE email_codes SET failed = $3 WHERE email_key = $1 AND purpose = $2 AND failed < $3")
        .bind(key(email))
        .bind(purpose_code(purpose))
        .bind(CODE_ATTEMPTS)
        .execute(conn)
        .await?;
    if used.rows_affected() == 0 {
        return Err(AppError::Validation(i18n::tr("email-code-old").into()));
    }
    Ok(())
}

/// Есть ли владелец с этим e-mail; без доступа ко всем своим магазинам — нет.
pub async fn exists(db: &Db, email: &str) -> AppResult<bool> {
    let mut tx = db.system_tx().await?;
    let owners = repo::owners_by_email(&mut tx, email.trim()).await?;
    tx.commit().await?;
    Ok(owners.iter().any(|o| o.access_closed_at.is_none()))
}

/// Пароль у всех магазинов владельца один.
pub(crate) fn password_hash(owners: &[repo::OwnerLogin]) -> Option<&str> {
    owners.iter().find_map(|o| o.password_hash.as_deref())
}

/// До конца транзакции новые магазины и пароль этого владельца меняет только она.
async fn lock(conn: &mut PgConnection, email: &str) -> AppResult<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 110014))")
        .bind(key(email))
        .execute(conn)
        .await?;
    Ok(())
}

/// Кто создаёт магазин с этим e-mail.
pub enum Claim {
    /// E-mail свободен.
    New,
    /// Владелец, чей пароль верен: его имя в первом магазине и он же в магазине `tenant_id`, если тот уже создан.
    Owner { first_name: String, already: Option<Uuid> },
    /// E-mail занят, пароль другой.
    Taken,
}

/// Занимает e-mail до конца транзакции: два магазина с одним e-mail и разными паролями не появятся. Транзакция открыта
/// для `tenant_id` и остаётся в нём.
pub async fn claim(conn: &mut PgConnection, tenant_id: Uuid, email: &str, password: &str) -> AppResult<Claim> {
    let email = email.trim();
    lock(conn, email).await?;
    let owners = repo::owners_by_email(conn, email).await?;
    let Some(first) = owners.first() else {
        return Ok(Claim::New);
    };
    let open = owners.iter().any(|o| o.access_closed_at.is_none());
    if !open || !password_hash(&owners).is_some_and(|h| secret::verify(password, h)) {
        return Ok(Claim::Taken);
    }
    let already = owners.iter().find(|o| o.tenant_id == tenant_id).map(|o| o.user_id);
    Db::switch_tenant(conn, first.tenant_id).await?;
    let first_name = sqlx::query_scalar("SELECT first_name FROM users WHERE id = $1")
        .bind(first.user_id)
        .fetch_one(&mut *conn)
        .await?;
    Db::switch_tenant(conn, tenant_id).await?;
    Ok(Claim::Owner { first_name, already })
}

/// Новый пароль во всех магазинах владельца — одной транзакцией. `device` — магазин и устройство, с которого меняют.
pub(crate) async fn set_password(
    conn: &mut PgConnection,
    email: &str,
    hash: &str,
    device: Option<(Uuid, Uuid)>,
    comment: &str,
) -> AppResult<()> {
    lock(conn, email).await?;
    for owner in repo::owners_by_email(conn, email.trim()).await? {
        Db::switch_tenant(conn, owner.tenant_id).await?;
        repo::set_password(conn, owner.user_id, hash).await?;
        audit::record(
            conn,
            audit::Entry {
                tenant_id: owner.tenant_id,
                user_id: Some(owner.user_id),
                device_id: device.filter(|(t, _)| *t == owner.tenant_id).map(|(_, d)| d),
                entity: "users",
                entity_id: owner.user_id,
                action: Action::Update,
                confirmed_by: Confirmed::None,
                diff: None,
                comment: Some(comment),
            },
        )
        .await?;
    }
    Ok(())
}

/// PIN-код, который владелец придумал сам, вместо временного.
pub async fn set_own_pin(conn: &mut PgConnection, user_id: Uuid, pin: &str) -> AppResult<()> {
    repo::set_pin(conn, user_id, &secret::hash(pin)?, false).await
}

/// Новый пароль по коду из письма, сразу для всех магазинов владельца. Подключённые устройства продолжают работать: пароль нужен только для новых.
pub async fn reset_password(db: &Db, email: &str, code: &str, password: &str) -> AppResult<()> {
    reject_secrets(password, None)?;
    check_code(db, email, EmailCodePurpose::Password, code).await?;
    let hash = secret::hash(password)?;
    if !exists(db, email).await? {
        return Err(AppError::Validation(i18n::tr("email-code-wrong").into()));
    }
    let mut tx = db.system_tx().await?;
    use_code(&mut tx, email, EmailCodePurpose::Password).await?;
    repo::reset_register_attempts(&mut tx, &key(email)).await?;
    set_password(&mut tx, email, &hash, None, i18n::tr("password-restored")).await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::email_ok;

    #[test]
    fn email_shape() {
        for e in ["a@b.kz", " Dana.S+1@mail.example.com "] {
            assert!(email_ok(e), "{e}");
        }
        for e in [
            "",
            "a",
            "a@b",
            "@b.kz",
            "a@.kz",
            "a@b.",
            "a b@c.kz",
            "a@b@c.kz",
            "a@b.kz,c@d.kz",
            "a@b.kz\nBcc: c@d.kz",
        ] {
            assert!(!email_ok(e), "{e}");
        }
    }
}
