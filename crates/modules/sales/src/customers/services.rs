//! Список, карточка, поиск на кассе, удаление данных. Кто что меняет (ADR-0066, вопрос 153): имя, размеры, пожелания и
//! отказ от рассылки — с правом на список покупателей; телефон и дату рождения — владелец с PIN-кодом.

use chrono::{Datelike, Months, NaiveDate, Utc};
use contracts::Permission;
use contracts::api::NumberSettings;
use contracts::customers::{
    Customer, CustomerErase, CustomerEvent, CustomerFound, CustomerInput, CustomerList, CustomerPurchase,
    CustomerQuery, CustomerScale, CustomerSize, CustomerView, Sizes,
};
use module_core::audit::{self, Action, Confirmed};
use module_core::country;
use module_core::settings::{numbers as number_settings, tenant_offset};
use platform::text::matches_words;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use super::repo::{self, Consent, CustomerRow, Fields};
use super::settings;
use crate::orders;

/// «Скоро» — день рождения сегодня или в ближайшие дни.
const SOON_DAYS: i64 = 7;

fn refuse<T>(text: &str) -> AppResult<T> {
    Err(AppError::Validation(text.into()))
}

fn iso(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

fn day(v: Option<&str>) -> AppResult<Option<NaiveDate>> {
    v.map(str::trim)
        .filter(|v| !v.is_empty())
        .map(|v| {
            NaiveDate::parse_from_str(v, "%Y-%m-%d")
                .map_err(|_| AppError::Validation(i18n::tr("staff-date-format").into()))
        })
        .transpose()
}

fn sizes(v: &Value) -> Sizes {
    serde_json::from_value(v.clone()).unwrap_or_default()
}

/// Дней до ближайшего дня рождения; 29 февраля в невисокосный год празднуют 1 марта.
fn days_to_birthday(birth: NaiveDate, today: NaiveDate) -> i64 {
    let in_year = |y: i32| {
        birth
            .with_year(y)
            .or_else(|| NaiveDate::from_ymd_opt(y, 3, 1))
            .unwrap_or(today)
    };
    let this = in_year(today.year());
    let next = if this >= today { this } else { in_year(today.year() + 1) };
    (next - today).num_days()
}

fn soon(birth: Option<NaiveDate>, today: NaiveDate) -> bool {
    birth.is_some_and(|b| days_to_birthday(b, today) <= SOON_DAYS)
}

fn customer(r: CustomerRow, today: NaiveDate, numbers: NumberSettings) -> Customer {
    Customer {
        id: r.id,
        first_name: r.first_name,
        last_name: r.last_name,
        phone: r.phone,
        birth_date: r.birth_date.map(iso),
        birthday_soon: soon(r.birth_date, today),
        sizes: sizes(&r.sizes),
        registered_at: r.registered_at.to_rfc3339(),
        marketing: r.marketing,
        purchases: i32::try_from(r.purchases).unwrap_or(i32::MAX),
        total: r.total,
        avg_check: (r.purchases > 0).then(|| numbers.rounded((r.total * 2 + r.purchases) / (r.purchases * 2))),
        returns: i32::try_from(r.returns).unwrap_or(i32::MAX),
        last_purchase_at: r.last_purchase_at.map(|t| t.to_rfc3339()),
    }
}

async fn today(conn: &mut PgConnection) -> AppResult<NaiveDate> {
    Ok(Utc::now().with_timezone(&tenant_offset(conn).await?).date_naive())
}

pub async fn list(db: &Db, ctx: &Ctx, q: &CustomerQuery) -> AppResult<CustomerList> {
    let (from, to) = (day(q.from.as_deref())?, day(q.to.as_deref())?);
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let offset = tenant_offset(&mut tx).await?;
    let today = today(&mut tx).await?;
    let numbers = number_settings(&mut tx).await?;
    let mut rows = repo::customers(&mut tx, None).await?;
    let scales = settings::scales(&mut tx).await?;
    tx.commit().await?;
    let idle_since = q
        .idle_months
        .map(|m| {
            today
                .checked_sub_months(Months::new(m))
                .ok_or(AppError::Validation(i18n::tr("staff-date-format").into()))
        })
        .transpose()?;
    let text = q.q.as_deref().map(str::trim).filter(|t| !t.is_empty());
    let wants = |f: &Option<String>, have: bool| match f.as_deref() {
        Some("yes") => have,
        Some("no") => !have,
        _ => true,
    };
    rows.retain(|r| {
        let registered = r.registered_at.with_timezone(&offset).date_naive();
        text.is_none_or(|t| fits(t, &r.first_name, r.last_name.as_deref(), &r.phone))
            && from.is_none_or(|d| registered >= d)
            && to.is_none_or(|d| registered <= d)
            && match q.birthday.as_deref() {
                Some("week") => soon(r.birth_date, today),
                Some("month") => r.birth_date.is_some_and(|b| b.month() == today.month()),
                _ => true,
            }
            && wants(&q.purchases, r.purchases > 0)
            && idle_since.is_none_or(|d| {
                r.last_purchase_at
                    .map_or(registered, |t| t.with_timezone(&offset).date_naive())
                    <= d
            })
            && wants(
                &q.birthday_discount,
                r.last_birthday_discount_at.is_some_and(|d| d.year() == today.year()),
            )
            && wants(&q.marketing, r.marketing)
            && q.size
                .as_deref()
                .filter(|s| !s.is_empty())
                .is_none_or(|s| sizes(&r.sizes).values().any(|v| v == s))
    });
    let rows: Vec<Customer> = rows.into_iter().map(|r| customer(r, today, numbers)).collect();
    Ok(CustomerList {
        birthdays: i32::try_from(rows.iter().filter(|r| r.birthday_soon).count()).unwrap_or(i32::MAX),
        rows,
        scales,
    })
}

/// Запрос — телефон (без букв, от четырёх цифр подряд в любом месте номера) или слова имени.
fn fits(q: &str, first: &str, last: Option<&str>, phone: &str) -> bool {
    if q.chars().any(char::is_alphabetic) {
        return matches_words([first, last.unwrap_or("")], q);
    }
    country::phone_tail(q).is_some_and(|t| phone.contains(t.as_str()))
}

pub async fn view(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<CustomerView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let row = repo::customers(&mut tx, Some(id))
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    let today = today(&mut tx).await?;
    let numbers = number_settings(&mut tx).await?;
    let out = CustomerView {
        city: row.city.clone(),
        email: row.email.clone(),
        preferences: row.preferences.clone(),
        source: row.source.clone(),
        rules_version: repo::rules_of(&mut tx, id).await?,
        last_birthday_discount_at: row.last_birthday_discount_at.map(iso),
        scales: settings::scales(&mut tx).await?,
        purchases: repo::purchases(&mut tx, id)
            .await?
            .into_iter()
            .map(|p| CustomerPurchase {
                line_id: p.line_id,
                check_id: p.check_id,
                kind: p.kind,
                number: p.number,
                at: p.at.to_rfc3339(),
                product_id: p.product_id,
                name: p.name,
                size: p.size,
                qty: p.qty,
                discount: p.discount,
                amount: p.amount,
            })
            .collect(),
        history: repo::events(&mut tx, id).await?.into_iter().map(event).collect(),
        customer: customer(row, today, numbers),
    };
    // Просмотр личных данных — в журнал (ТЗ §4.4).
    log(&mut tx, ctx, id, Action::ViewPd, Confirmed::None, None).await?;
    tx.commit().await?;
    Ok(out)
}

fn event(r: repo::EventRow) -> CustomerEvent {
    let diff = r.diff.unwrap_or(Value::Null);
    CustomerEvent {
        at: r.at.to_rfc3339(),
        event: diff.get("event").and_then(Value::as_str).unwrap_or_default().to_owned(),
        author: r.author,
        confirmed_by: r.confirmed_by,
        fields: diff
            .get("fields")
            .and_then(|f| serde_json::from_value(f.clone()).ok())
            .unwrap_or_default(),
    }
}

async fn log(
    conn: &mut PgConnection,
    ctx: &Ctx,
    id: Uuid,
    action: Action,
    confirmed_by: Confirmed,
    diff: Option<Value>,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "customers",
            entity_id: id,
            action,
            confirmed_by,
            diff,
            comment: None,
        },
    )
    .await
}

/// Поля как их ввели — на странице регистрации или в карточке.
pub struct Form<'a> {
    pub first_name: &'a str,
    pub last_name: Option<&'a str>,
    pub phone: &'a str,
    pub birth_date: Option<&'a str>,
    pub sizes: Sizes,
    pub city: Option<&'a str>,
    pub email: Option<&'a str>,
    pub preferences: Option<&'a str>,
}

/// «имя@сервер.зона» без пробелов: доходит ли письмо, узнать можно только отправкой.
fn is_email(v: &str) -> bool {
    let Some((name, host)) = v.split_once('@') else {
        return false;
    };
    !name.is_empty()
        && !v.contains(char::is_whitespace)
        && !host.contains('@')
        && host.split('.').count() > 1
        && host.split('.').all(|part| !part.is_empty())
}

pub fn clean(f: &Form<'_>, scales: &[CustomerScale], today: NaiveDate) -> AppResult<Fields> {
    let text = |v: Option<&str>, max: usize, too_long: &str| {
        let v = v.map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned);
        if v.as_ref().is_some_and(|v| v.chars().count() > max) {
            return refuse(too_long);
        }
        Ok(v)
    };
    let Some(first_name) = text(Some(f.first_name), 60, i18n::tr("staff-name-length"))? else {
        return refuse(i18n::tr("staff-name-length"));
    };
    let Some(phone) = country::phone(Some(f.phone), i18n::tr("staff-field-phone"))? else {
        return refuse(i18n::tr("customer-phone-required"));
    };
    let birth_date = day(f.birth_date)?;
    if birth_date.is_some_and(|d| d > today || d.year() < 1900) {
        return refuse(i18n::tr("customer-birth-range"));
    }
    let mut sizes = serde_json::Map::new();
    for (id, value) in f.sizes.iter().filter(|(_, v)| !v.trim().is_empty()) {
        let known = scales
            .iter()
            .any(|s| s.id == *id && s.values.iter().any(|v| v == value));
        if !known {
            return refuse(i18n::tr("customer-size-unknown"));
        }
        sizes.insert(id.to_string(), json!(value));
    }
    let email = text(f.email, 254, i18n::tr("customer-email-invalid"))?;
    if email.as_deref().is_some_and(|v| !is_email(v)) {
        return refuse(i18n::tr("customer-email-invalid"));
    }
    Ok(Fields {
        first_name,
        last_name: text(f.last_name, 60, i18n::tr("staff-last-name-length"))?,
        phone,
        birth_date,
        sizes: Value::Object(sizes),
        city: text(f.city, 60, i18n::tr("customer-city-length"))?,
        email,
        preferences: text(f.preferences, 500, i18n::tr("customer-preferences-length"))?,
    })
}

pub async fn update(db: &Db, ctx: &Ctx, id: Uuid, b: &CustomerInput) -> AppResult<()> {
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let old = repo::customers(&mut tx, Some(id))
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    let scales = settings::scales(&mut tx).await?;
    let today = today(&mut tx).await?;
    let new = clean(
        &Form {
            first_name: &b.first_name,
            last_name: b.last_name.as_deref(),
            phone: &b.phone,
            birth_date: b.birth_date.as_deref(),
            sizes: b.sizes.clone(),
            city: b.city.as_deref(),
            email: b.email.as_deref(),
            preferences: b.preferences.as_deref(),
        },
        &scales,
        today,
    )?;
    if b.marketing && !old.marketing {
        return refuse(i18n::tr("customer-marketing-self"));
    }
    let private = old.phone != new.phone || old.birth_date != new.birth_date;
    if old.phone != new.phone && repo::phone_taken(&mut tx, &new.phone, id).await? {
        return refuse(i18n::tr("customer-phone-taken"));
    }
    let fields: Vec<&str> = [
        ("first_name", old.first_name != new.first_name),
        ("last_name", old.last_name != new.last_name),
        ("phone", old.phone != new.phone),
        ("birth_date", old.birth_date != new.birth_date),
        ("sizes", old.sizes != new.sizes),
        ("city", old.city != new.city),
        ("email", old.email != new.email),
        ("preferences", old.preferences != new.preferences),
        ("marketing", old.marketing != b.marketing),
    ]
    .into_iter()
    .filter_map(|(f, changed)| changed.then_some(f))
    .collect();
    if fields.is_empty() {
        return Ok(());
    }
    tx.commit().await?;
    let confirmed = if private {
        let right = Permission::SalesCustomersEditBirthdate;
        module_auth::confirm(db, ctx, right, b.confirmation.as_ref(), Utc::now()).await?
    } else {
        Confirmed::None
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    repo::update(&mut tx, id, &new, by).await?;
    if old.marketing && !b.marketing {
        let version = repo::rules_of(&mut tx, id).await?;
        let consent = Consent {
            kind: "marketing",
            granted: false,
            at: Utc::now(),
            rules_version: &version,
            ip: None,
            user_agent: None,
        };
        repo::add_consent(&mut tx, ctx.tenant_id, id, &consent).await?;
    }
    let diff = json!({ "event": "update", "fields": fields });
    log(&mut tx, ctx, id, Action::Update, confirmed, Some(diff)).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn erase(db: &Db, ctx: &Ctx, id: Uuid, b: &CustomerErase) -> AppResult<()> {
    let by = ctx.user()?;
    let right = Permission::SalesCustomersDelete;
    let confirmed = module_auth::confirm(db, ctx, right, b.confirmation.as_ref(), Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    orders::erase_of_customer(&mut tx, id).await?;
    if !repo::erase(&mut tx, id, Some(by)).await? {
        return Err(AppError::NotFound);
    }
    let diff = json!({ "event": "erase" });
    log(&mut tx, ctx, id, Action::Delete, confirmed, Some(diff)).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn find(db: &Db, ctx: &Ctx, phone: &str) -> AppResult<Vec<CustomerFound>> {
    let Some(tail) = country::phone_tail(phone) else {
        return refuse(i18n::tr("customer-phone-short"));
    };
    looked_up(db, ctx, Some(&tail), None).await
}

/// Покупатель отложенного чека.
pub async fn found(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<CustomerFound> {
    looked_up(db, ctx, None, Some(id))
        .await?
        .pop()
        .ok_or(AppError::NotFound)
}

async fn looked_up(db: &Db, ctx: &Ctx, tail: Option<&str>, id: Option<Uuid>) -> AppResult<Vec<CustomerFound>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = repo::find(&mut tx, tail, id).await?;
    let scales = settings::scales(&mut tx).await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let mine = sizes(&r.sizes);
            CustomerFound {
                id: r.id,
                first_name: r.first_name,
                last_name: r.last_name,
                phone_tail: r.phone.get(r.phone.len().saturating_sub(4)..).unwrap_or("").to_owned(),
                birthday: r.birth_date.map(|d| d.format("%m-%d").to_string()),
                sizes: scales
                    .iter()
                    .filter_map(|s| {
                        Some(CustomerSize {
                            scale: s.name.clone(),
                            value: mine.get(&s.id)?.clone(),
                        })
                    })
                    .collect(),
            }
        })
        .collect())
}

/// Раз в час стирает данные покупателей, чей срок хранения вышел. Только на сервере учёта: компьютеры магазина получат
/// удаление обменом.
pub fn spawn_retention(db: Db) {
    tokio::spawn(async move {
        loop {
            if let Err(e) = erase_expired(&db).await {
                tracing::warn!(error = %e, "sales: срок хранения данных покупателей не проверен");
            }
            tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        }
    });
}

pub async fn erase_expired(db: &Db) -> AppResult<()> {
    orders::erase_expired(db).await?;
    let mut tx = db.system_tx().await?;
    let list = repo::expired(&mut tx).await?;
    tx.commit().await?;
    for (tenant_id, id) in list {
        let mut tx = db.tenant_tx(tenant_id).await?;
        // Покупатель ждёт заказ: сначала выдача или отмена.
        if orders::has_active(&mut tx, id).await? {
            continue;
        }
        orders::erase_of_customer(&mut tx, id).await?;
        if repo::erase(&mut tx, id, None).await? {
            audit::record(
                &mut tx,
                audit::Entry {
                    tenant_id,
                    user_id: None,
                    device_id: None,
                    entity: "customers",
                    entity_id: id,
                    action: Action::Delete,
                    confirmed_by: Confirmed::None,
                    diff: Some(json!({ "event": "expired" })),
                    comment: None,
                },
            )
            .await?;
        }
        tx.commit().await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap_or_default()
    }

    #[test]
    fn nearest_birthday() {
        assert_eq!(days_to_birthday(d("1994-12-24"), d("2026-12-24")), 0);
        assert_eq!(days_to_birthday(d("1994-12-31"), d("2026-12-24")), 7);
        assert_eq!(days_to_birthday(d("1994-01-02"), d("2026-12-24")), 9);
        assert_eq!(days_to_birthday(d("1994-12-23"), d("2026-12-24")), 364);
        assert_eq!(days_to_birthday(d("1996-02-29"), d("2027-02-27")), 2);
        assert_eq!(days_to_birthday(d("1996-02-29"), d("2028-02-27")), 2);
    }

    #[test]
    fn search_by_phone_or_name() {
        let hit = |q| fits(q, "Айжан", Some("Серикова"), "+77012345678");
        assert!(hit("8 701 234-56-78") && hit("5678") && hit("серикова айж"));
        assert!(!hit("567") && !hit("9999") && !hit("Динара"));
    }
}
