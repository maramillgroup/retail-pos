//! Страница регистрации покупателя (ТЗ §9.3): анкета, согласия, защита от роботов.

use std::net::{IpAddr, Ipv4Addr};

use chrono::{Datelike, NaiveDate, Utc};
use contracts::customers::{SignupForm, SignupInput, SignupScale};
use module_core::audit::{self, Action, Confirmed};
use module_core::settings::tenant_offset;
use platform::files::FileStore;
use platform::{AppError, AppResult, Db};
use serde_json::json;
use sqlx::PgConnection;
use uuid::Uuid;

use super::repo::{self, Consent};
use super::services::{Form, clean};
use super::settings;

/// Регистраций с одного адреса в час, если `RETAIL_SIGNUP_PER_HOUR` не задан (ТЗ §9.3). Wi-Fi магазина и мобильный оператор
/// дают многим покупателям один адрес, поэтому предел с запасом на день распродажи.
const REGISTRATIONS_PER_HOUR: i64 = 60;
/// Наименьший возраст (ТЗ §9.3; уточняет юрист).
const MIN_AGE: i32 = 14;

pub struct Client {
    pub ip: Option<IpAddr>,
    pub user_agent: Option<String>,
}

fn refuse<T>(text: &str) -> AppResult<T> {
    Err(AppError::Validation(text.into()))
}

pub(super) async fn tenant(db: &Db, code: &str) -> AppResult<Uuid> {
    let mut tx = db.system_tx().await?;
    let id = repo::tenant_by_code(&mut tx, code).await?;
    tx.commit().await?;
    id.ok_or(AppError::NotFound)
}

pub async fn form(db: &Db, code: &str) -> AppResult<SignupForm> {
    let mut tx = db.tenant_tx(tenant(db, code).await?).await?;
    let s = settings::read(&mut tx).await?;
    let (shop, operator) = repo::shop(&mut tx).await?;
    let logo = repo::shop_logo(&mut tx).await?.is_some();
    let scales = settings::scales(&mut tx).await?;
    tx.commit().await?;
    let open = s.rules_version.is_some();
    Ok(SignupForm {
        shop,
        logo,
        operator,
        open,
        test: std::env::var("RETAIL_DEV_SERVER").is_ok_and(|v| v == "1"),
        last_name: s.last_name,
        birth_date: s.birth_date,
        city: s.city,
        email: s.email,
        preferences: s.preferences,
        scales: scales
            .into_iter()
            .filter_map(|x| {
                let f = s.sizes.get(&x.id).filter(|f| f.ask)?;
                Some(SignupScale {
                    id: x.id,
                    name: x.name,
                    values: x.values,
                    required: f.required,
                })
            })
            .collect(),
        marketing: s.marketing,
        // Неопубликованный черновик посторонним не показывается.
        rules_text: if open { s.rules_text } else { String::new() },
        rules_version: s.rules_version.unwrap_or_default(),
        texts: i18n::keys(i18n::current())
            .filter(|k| k.starts_with("reg-"))
            .map(|k| (k.to_owned(), i18n::tr(k).to_owned()))
            .collect(),
    })
}

/// Логотип магазина для страницы регистрации: только он, другие файлы магазина без входа не отдаются.
pub async fn logo(db: &Db, files: &FileStore, code: &str) -> AppResult<(String, Vec<u8>)> {
    let mut tx = db.tenant_tx(tenant(db, code).await?).await?;
    let id = repo::shop_logo(&mut tx).await?.ok_or(AppError::NotFound)?;
    let file = module_core::files::read(&mut tx, files, id).await?;
    tx.commit().await?;
    Ok(file)
}

/// Полных лет на день `today`.
fn age(birth: NaiveDate, today: NaiveDate) -> i32 {
    let had = (today.month(), today.day()) >= (birth.month(), birth.day());
    today.year() - birth.year() - i32::from(!had)
}

fn per_hour(setting: Option<&str>) -> i64 {
    setting
        .and_then(|v| v.trim().parse().ok())
        .filter(|n| *n > 0)
        .unwrap_or(REGISTRATIONS_PER_HOUR)
}

/// Проверка частоты обращений. Отказов — столько же, сколько регистраций, но считаются они отдельно: так не подбирают, чей
/// телефон уже зарегистрирован, а ошибки в анкетах не отнимают места у покупателей. Без адреса (сервер не за Caddy) все посетители считаются одним.
async fn limit(db: &Db, ip: IpAddr) -> AppResult<()> {
    let mut tx = db.system_tx().await?;
    let (failed, registered) = repo::attempts(&mut tx, ip).await?;
    tx.commit().await?;
    let limit = per_hour(std::env::var("RETAIL_SIGNUP_PER_HOUR").ok().as_deref());
    if failed >= limit || registered >= limit {
        return Err(AppError::TooMany(i18n::tr("signup-too-many").into()));
    }
    Ok(())
}

async fn attempt(db: &Db, ip: IpAddr, registered: bool) -> AppResult<()> {
    let mut tx = db.system_tx().await?;
    repo::add_attempt(&mut tx, ip, registered).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn register(db: &Db, code: &str, who: &Client, b: &SignupInput) -> AppResult<()> {
    let tenant_id = tenant(db, code).await?;
    let ip = who.ip.unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
    limit(db, ip).await?;
    let done = save(db, tenant_id, who, b).await;
    attempt(db, ip, done.is_ok()).await?;
    done
}

/// Действующая версия правил — та, что покупатель видел; иначе страницу нужно открыть заново.
async fn current_rules(conn: &mut PgConnection, seen: &str, agree: bool) -> AppResult<String> {
    let Some(version) = settings::read(conn).await?.rules_version else {
        return refuse(i18n::tr("signup-closed"));
    };
    if !agree {
        return refuse(i18n::tr("signup-agree"));
    }
    if version != seen {
        return refuse(i18n::tr("signup-rules-changed"));
    }
    Ok(version)
}

async fn save(db: &Db, tenant_id: Uuid, who: &Client, b: &SignupInput) -> AppResult<()> {
    if !b.website.is_empty() || !["qr", "link"].contains(&b.source.as_str()) {
        return refuse(i18n::tr("signup-robot"));
    }
    let now = Utc::now();
    let mut tx = db.tenant_tx(tenant_id).await?;
    let version = current_rules(&mut tx, &b.rules_version, b.agree).await?;
    let s = settings::read(&mut tx).await?;
    let scales = settings::scales(&mut tx).await?;
    // Поле, которого в анкете нет, не сохраняется, даже если его прислали.
    let form = Form {
        first_name: &b.first_name,
        last_name: b.last_name.as_deref().filter(|_| s.last_name.ask),
        phone: &b.phone,
        birth_date: b.birth_date.as_deref().filter(|_| s.birth_date.ask),
        sizes: b
            .sizes
            .iter()
            .filter(|(id, _)| s.sizes.get(id).is_some_and(|f| f.ask))
            .map(|(id, v)| (*id, v.clone()))
            .collect(),
        city: b.city.as_deref().filter(|_| s.city.ask),
        email: b.email.as_deref().filter(|_| s.email.ask),
        preferences: b.preferences.as_deref().filter(|_| s.preferences.ask),
    };
    let today = now.with_timezone(&tenant_offset(&mut tx).await?).date_naive();
    let f = clean(&form, &scales, today)?;
    let chosen = f.sizes.as_object();
    let missing = (s.last_name.required && f.last_name.is_none())
        || (s.birth_date.required && f.birth_date.is_none())
        || (s.city.required && f.city.is_none())
        || (s.email.required && f.email.is_none())
        || (s.preferences.required && f.preferences.is_none())
        || s.sizes
            .iter()
            .any(|(id, x)| x.required && !chosen.is_some_and(|c| c.contains_key(&id.to_string())));
    if missing {
        return refuse(i18n::tr("signup-required"));
    }
    if f.birth_date.is_some_and(|d| age(d, today) < MIN_AGE) {
        return Err(AppError::Validation(i18n::t!("signup-age", age = MIN_AGE)));
    }
    let id = Uuid::now_v7();
    if !repo::insert(&mut tx, tenant_id, id, &f, &b.source, now).await? {
        return refuse(i18n::tr("signup-already"));
    }
    let consent = |kind, granted| Consent {
        kind,
        granted,
        at: now,
        rules_version: &version,
        ip: who.ip,
        user_agent: who.user_agent.as_deref(),
    };
    repo::add_consent(&mut tx, tenant_id, id, &consent("pd_processing", true)).await?;
    if s.marketing {
        repo::add_consent(&mut tx, tenant_id, id, &consent("marketing", b.marketing)).await?;
    }
    log(&mut tx, tenant_id, id, Action::Create, "register").await?;
    tx.commit().await?;
    Ok(())
}

async fn log(conn: &mut PgConnection, tenant_id: Uuid, id: Uuid, action: Action, event: &str) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id,
            user_id: None,
            device_id: None,
            entity: "customers",
            entity_id: id,
            action,
            confirmed_by: Confirmed::None,
            diff: Some(json!({ "event": event })),
            comment: None,
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limit_from_server_setting() {
        assert_eq!(per_hour(Some("200")), 200);
        for bad in [None, Some(""), Some("0"), Some("-5"), Some("много")] {
            assert_eq!(per_hour(bad), 60, "{bad:?}");
        }
    }

    #[test]
    fn full_years() {
        let d = |y, m, day| NaiveDate::from_ymd_opt(y, m, day).unwrap_or_default();
        assert_eq!(age(d(2012, 12, 24), d(2026, 12, 24)), 14);
        assert_eq!(age(d(2012, 12, 25), d(2026, 12, 24)), 13);
        // Родившийся 29 февраля в невисокосный год становится старше 1 марта.
        assert_eq!(age(d(2012, 2, 29), d(2026, 2, 28)), 13);
        assert_eq!(age(d(2012, 2, 29), d(2026, 3, 1)), 14);
    }
}
