//! «Настройки › Компания › Магазин и регион» (ТЗ §9.9; замечание 36 к b1.6): название магазина, БИН/ИИН, адрес,
//! часовой пояс. Страна и валюта — из пакета страны, только просмотр (несколько валют — этап 2, ТЗ §2.15).

use contracts::api::{CompanyInput, CompanyView};
use platform::{AppError, AppResult, Ctx, Db};

use crate::audit::{self, Action, Confirmed};
use crate::country;
use crate::details;
use crate::repo;

pub async fn get(db: &Db, ctx: &Ctx) -> AppResult<CompanyView> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let c = repo::company(&mut tx, ctx.tenant_id, store)
        .await?
        .ok_or(AppError::NotFound)?;
    let d = details::read(&mut tx, store).await?;
    tx.commit().await?;
    Ok(CompanyView {
        name: c.name,
        tax_id: c.tax_id,
        address: c.address,
        timezone: c.timezone,
        ui_lang: c.ui_lang,
        region: country::pack().region(),
        new_product_gender: c.new_product_gender,
        city: c.city,
        legal_name: c.legal_name,
        work_hours: d.work_hours,
        phone: d.phone,
        whatsapp: d.whatsapp,
        instagram: d.instagram,
    })
}

pub async fn save(db: &Db, ctx: &Ctx, input: &CompanyInput) -> AppResult<CompanyView> {
    let by = ctx.user()?;
    let store = ctx.device()?.store_id;
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 120 {
        return Err(AppError::Validation(i18n::tr("store-name-length").into()));
    }
    let tax_id: String = input.tax_id.chars().filter(|c| !c.is_whitespace()).collect();
    // Пакет страны — не через `await`: проверки до запроса к базе.
    let tax_error = country::pack().tax_id_error(&tax_id);
    let known_zone = country::pack().region().timezones.contains(&input.timezone);
    let address = input
        .address
        .as_deref()
        .map(str::trim)
        .filter(|a| !a.is_empty())
        .map(str::to_owned);
    if address.as_deref().is_some_and(|a| a.chars().count() > 200) {
        return Err(AppError::Validation(i18n::tr("address-length").into()));
    }
    if input
        .new_product_gender
        .as_deref()
        .is_some_and(|g| g != "female" && g != "male")
    {
        return Err(AppError::Validation(i18n::tr("default-gender-values").into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let stored = repo::company(&mut tx, ctx.tenant_id, store)
        .await?
        .ok_or(AppError::NotFound)?;
    // Старый БИН, не прошедший новую проверку, не блокирует остальные настройки, пока его не меняют
    // (замечание 234): ошибка — у поля, пол и часовой пояс сохраняются.
    if let Some(e) = tax_error.filter(|_| tax_id != stored.tax_id) {
        return Err(AppError::Validation(e));
    }
    // Пояс, выбранный до единого времени страны, остаётся, пока его не меняют (замечание 592).
    if !known_zone && input.timezone != stored.timezone {
        return Err(AppError::Validation(i18n::tr("timezone-choose").into()));
    }
    let clean = CompanyInput {
        name: name.to_owned(),
        tax_id,
        address,
        timezone: input.timezone.clone(),
        new_product_gender: input.new_product_gender.clone(),
    };
    let was = CompanyInput {
        name: stored.name,
        tax_id: stored.tax_id,
        address: stored.address,
        timezone: stored.timezone,
        new_product_gender: stored.new_product_gender,
    };
    let changes = audit::changes(&was, &clean)?;
    if changes.is_empty() {
        tx.commit().await?;
        return get(db, ctx).await;
    }
    repo::save_company(&mut tx, ctx.tenant_id, store, &clean, by).await?;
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
            diff: Some(serde_json::json!({ "event": "store", "changes": changes })),
            comment: Some(i18n::tr("settings-store-region")),
        },
    )
    .await?;
    tx.commit().await?;
    get(db, ctx).await
}
