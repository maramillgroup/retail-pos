//! «Настройки › Компания»: контакты и часы работы магазина, реквизиты организации (ТЗ §6.2 `tenants`, `stores`, §9.9;
//! ADR-0068). Город, адрес и телефон — у магазина, остальное — у организации.

use chrono::NaiveTime;
use contracts::api::{CompanyDetails, WorkHours};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::Row;

use crate::audit::{self, Action, Confirmed};
use crate::country;

const DAYS: [&str; 7] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/// `{"mon":["10:00","20:00"],…}` (ТЗ §6.2): выходного дня в записи нет.
fn hours_from(v: &serde_json::Value) -> Option<WorkHours> {
    let day = |d: &str| {
        let pair = v.get(d)?.as_array()?;
        Some((pair.first()?.as_str()?.to_owned(), pair.get(1)?.as_str()?.to_owned()))
    };
    let (from, to) = DAYS.iter().find_map(|d| day(d))?;
    let days_off = DAYS
        .iter()
        .filter(|d| day(d).is_none())
        .map(|d| (*d).to_owned())
        .collect();
    Some(WorkHours { from, to, days_off })
}

fn hours_to(h: &WorkHours) -> AppResult<serde_json::Value> {
    let bad = || AppError::Validation(i18n::tr("work-hours-format").into());
    let time = |t: &str| NaiveTime::parse_from_str(t.trim(), "%H:%M").map_err(|_| bad());
    let (from, to) = (time(&h.from)?, time(&h.to)?);
    if from == to || h.days_off.iter().any(|d| !DAYS.contains(&d.as_str())) {
        return Err(bad());
    }
    let pair = serde_json::json!([from.format("%H:%M").to_string(), to.format("%H:%M").to_string()]);
    let open: serde_json::Map<_, _> = DAYS
        .iter()
        .filter(|d| !h.days_off.iter().any(|x| x == *d))
        .map(|d| ((*d).to_owned(), pair.clone()))
        .collect();
    if open.is_empty() {
        return Err(bad());
    }
    Ok(serde_json::Value::Object(open))
}

pub async fn get(db: &Db, ctx: &Ctx) -> AppResult<CompanyDetails> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let d = read(&mut tx, ctx.device()?.store_id).await?;
    tx.commit().await?;
    Ok(d)
}

pub(crate) async fn read(conn: &mut sqlx::PgConnection, store: uuid::Uuid) -> AppResult<CompanyDetails> {
    let r = sqlx::query(
        "SELECT s.city, s.phone, s.whatsapp, s.instagram, s.work_hours, t.legal_form, t.legal_name, t.vat_payer,
                (t.vat_rate * 100)::int AS vat_rate_bp, t.bank_name, t.iban::text AS iban, t.bic::text AS bic
         FROM stores s JOIN tenants t ON t.id = s.tenant_id WHERE s.id = $1",
    )
    .bind(store)
    .fetch_optional(conn)
    .await?
    .ok_or(AppError::NotFound)?;
    Ok(CompanyDetails {
        city: r.get("city"),
        phone: r.get("phone"),
        whatsapp: r.get("whatsapp"),
        instagram: r.get("instagram"),
        work_hours: r
            .get::<Option<serde_json::Value>, _>("work_hours")
            .as_ref()
            .and_then(hours_from),
        legal_form: r.get("legal_form"),
        legal_name: r.get("legal_name"),
        vat_payer: r.get("vat_payer"),
        vat_rate_bp: r.get("vat_rate_bp"),
        bank_name: r.get("bank_name"),
        iban: r.get("iban"),
        bic: r.get("bic"),
    })
}

/// Текст до `max` знаков без пробелов по краям; пусто — `None`.
fn text(v: Option<&str>, max: usize, what: &str) -> AppResult<Option<String>> {
    let v = v.map(str::trim).filter(|v| !v.is_empty());
    if v.is_some_and(|v| v.chars().count() > max) {
        return Err(AppError::Validation(i18n::t!("text-too-long", what = what, max = max)));
    }
    Ok(v.map(str::to_owned))
}

fn clean(d: &CompanyDetails) -> AppResult<(CompanyDetails, Option<serde_json::Value>)> {
    let invalid = |text: &str| AppError::Validation(text.into());
    // «@магазин» и ссылка на страницу — имя аккаунта.
    let instagram = d
        .instagram
        .as_deref()
        .map(|v| v.trim().trim_end_matches('/'))
        .map(|v| v.rsplit('/').next().unwrap_or(v).trim_start_matches('@').to_owned())
        .filter(|v| !v.is_empty());
    let name_ok = |v: &String| v.len() <= 30 && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_');
    if !instagram.as_ref().is_none_or(name_ok) {
        return Err(invalid(i18n::tr("instagram-format")));
    }
    if !country::pack().legal_forms().contains(&d.legal_form.as_str()) {
        return Err(invalid(i18n::tr("legal-form-choose")));
    }
    let vat_rate_bp = d.vat_rate_bp.filter(|_| d.vat_payer);
    if d.vat_payer && !vat_rate_bp.is_some_and(|v| (0..=10_000).contains(&v)) {
        return Err(invalid(i18n::tr("vat-rate-required")));
    }
    let code = |v: Option<&String>| {
        v.map(|v| {
            v.chars()
                .filter(|c| !c.is_whitespace())
                .collect::<String>()
                .to_uppercase()
        })
        .filter(|v| !v.is_empty())
    };
    let (iban, bic) = (code(d.iban.as_ref()), code(d.bic.as_ref()));
    if !iban.as_deref().is_none_or(country::iban_ok) {
        return Err(invalid(i18n::tr("iban-format")));
    }
    if !bic
        .as_ref()
        .is_none_or(|b| matches!(b.len(), 8 | 11) && b.bytes().all(|c| c.is_ascii_alphanumeric()))
    {
        return Err(invalid(i18n::tr("bic-format")));
    }
    let hours = d.work_hours.as_ref().map(hours_to).transpose()?;
    let clean = CompanyDetails {
        city: text(Some(&d.city), 80, i18n::tr("city"))?.ok_or_else(|| invalid(i18n::tr("city-required")))?,
        phone: country::phone(d.phone.as_deref(), i18n::tr("phone"))?,
        whatsapp: country::phone(d.whatsapp.as_deref(), "WhatsApp")?,
        instagram,
        work_hours: hours.as_ref().and_then(hours_from),
        legal_form: d.legal_form.clone(),
        legal_name: text(Some(&d.legal_name), 200, i18n::tr("legal-name"))?.unwrap_or_default(),
        vat_payer: d.vat_payer,
        vat_rate_bp,
        bank_name: text(d.bank_name.as_deref(), 120, i18n::tr("bank-name"))?,
        iban,
        bic,
    };
    Ok((clean, hours))
}

/// Правила для нового значения (замечания 590, 591). Сохраняется вся карточка разом, поэтому прежнее значение, которое
/// правило не проходит, остальным строкам не мешает.
fn check_changed(old: &CompanyDetails, new: &CompanyDetails) -> AppResult<()> {
    let pack = country::pack();
    let invalid = |text: String| Err(AppError::Validation(text));
    if new.phone != old.phone && !new.phone.as_deref().is_none_or(|p| pack.own_phone(p)) {
        return invalid(i18n::tr("phone-own-country").into());
    }
    if new.iban != old.iban && !new.iban.as_deref().is_none_or(|v| pack.own_iban(v)) {
        return invalid(i18n::tr("iban-own-country").into());
    }
    let max = pack.region().vat_rate_bp;
    if new.vat_rate_bp != old.vat_rate_bp && new.vat_rate_bp.is_some_and(|v| v > max) {
        return invalid(i18n::t!("vat-rate-max", max = max / 100));
    }
    if new.legal_name.is_empty() && !old.legal_name.is_empty() {
        return invalid(i18n::tr("legal-name-required").into());
    }
    Ok(())
}

/// Реквизиты для журнала действий. Счёт — последние цифры: журнал читают не только те, кому видны реквизиты.
fn shown(d: &CompanyDetails) -> CompanyDetails {
    let end = |v: &String| v.char_indices().rev().nth(3).map(|(i, _)| format!("…{}", &v[i..]));
    CompanyDetails {
        iban: d.iban.as_ref().and_then(end),
        ..d.clone()
    }
}

pub async fn save(db: &Db, ctx: &Ctx, input: &CompanyDetails) -> AppResult<CompanyDetails> {
    let by = ctx.user()?;
    let store = ctx.device()?.store_id;
    let (c, hours) = clean(input)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let was = read(&mut tx, store).await?;
    check_changed(&was, &c)?;
    let changes = audit::changes(&shown(&was), &shown(&c))?;
    if changes.is_empty() {
        return Ok(c);
    }
    sqlx::query(
        "UPDATE stores SET city = $2, phone = $3, whatsapp = $4, instagram = $5, work_hours = $6, updated_at = now(),
                updated_by = $7, version = version + 1 WHERE id = $1",
    )
    .bind(store)
    .bind(&c.city)
    .bind(&c.phone)
    .bind(&c.whatsapp)
    .bind(&c.instagram)
    .bind(&hours)
    .bind(by)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE tenants SET legal_form = $2, legal_name = $3, vat_payer = $4, vat_rate = $5::int / 100.0, bank_name = $6,
                iban = $7, bic = $8, updated_at = now(), updated_by = $9, version = version + 1 WHERE id = $1",
    )
    .bind(ctx.tenant_id)
    .bind(&c.legal_form)
    .bind(&c.legal_name)
    .bind(c.vat_payer)
    .bind(c.vat_rate_bp)
    .bind(&c.bank_name)
    .bind(&c.iban)
    .bind(&c.bic)
    .bind(by)
    .execute(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(by),
            device_id: ctx.device_id,
            entity: "stores",
            entity_id: store,
            action: Action::Update,
            confirmed_by: Confirmed::None,
            // Счёт — без середины: журнал читают не только те, кому видны реквизиты.
            diff: Some(serde_json::json!({ "city": c.city, "legal_form": c.legal_form, "legal_name": c.legal_name,
                "vat_payer": c.vat_payer, "vat_rate_bp": c.vat_rate_bp, "iban_end": c.iban.as_deref().and_then(|v| v.get(v.len() - 4..)) })),
            comment: Some(i18n::tr("settings-company-details")),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(c)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hours_keep_days_off() {
        let h = WorkHours {
            from: "10:00".into(),
            to: "20:00".into(),
            days_off: vec!["sun".into()],
        };
        let v = hours_to(&h).unwrap();
        assert_eq!(v["mon"], serde_json::json!(["10:00", "20:00"]));
        assert!(v.get("sun").is_none());
        assert_eq!(hours_from(&v), Some(h));
        for (from, to) in [("25:00", "20:00"), ("10:00", "10:00"), ("", "20:00")] {
            let bad = WorkHours {
                from: from.into(),
                to: to.into(),
                days_off: vec![],
            };
            assert!(hours_to(&bad).is_err());
        }
    }
}
