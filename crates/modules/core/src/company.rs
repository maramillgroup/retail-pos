//! «Настройки › Компания › Магазин и регион» (ТЗ §9.9; замечание 36 к b1.6): название магазина, БИН/ИИН, адрес,
//! часовой пояс. Страна и валюта — из пакета страны, только просмотр (несколько валют — этап 2, ТЗ §2.15).

use contracts::api::{CompanyInput, CompanyView};
use platform::{AppError, AppResult, Ctx, Db};

use crate::audit::{self, Action, Confirmed};
use crate::country;
use crate::repo;

pub async fn get(db: &Db, ctx: &Ctx) -> AppResult<CompanyView> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let c = repo::company(&mut tx, ctx.tenant_id, store)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(CompanyView {
        name: c.name,
        tax_id: c.tax_id,
        address: c.address,
        timezone: c.timezone,
        ui_lang: c.ui_lang,
        region: country::pack().region(),
    })
}

pub async fn save(db: &Db, ctx: &Ctx, input: &CompanyInput) -> AppResult<CompanyView> {
    let by = ctx.user()?;
    let store = ctx.device()?.store_id;
    let pack = country::pack();
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 120 {
        return Err(AppError::Validation("Название магазина — от 1 до 120 символов".into()));
    }
    let tax_id: String = input.tax_id.chars().filter(|c| !c.is_whitespace()).collect();
    if let Some(e) = pack.tax_id_error(&tax_id) {
        return Err(AppError::Validation(e));
    }
    if !pack.region().timezones.iter().any(|z| z == &input.timezone) {
        return Err(AppError::Validation("Выберите часовой пояс из списка".into()));
    }
    let address = input
        .address
        .as_deref()
        .map(str::trim)
        .filter(|a| !a.is_empty())
        .map(str::to_owned);
    if address.as_deref().is_some_and(|a| a.chars().count() > 200) {
        return Err(AppError::Validation("Адрес — до 200 символов".into()));
    }
    let clean = CompanyInput {
        name: name.to_owned(),
        tax_id,
        address,
        timezone: input.timezone.clone(),
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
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
            diff: Some(serde_json::json!({ "name": clean.name, "tax_id": clean.tax_id, "timezone": clean.timezone })),
            comment: Some("Магазин и регион"),
        },
    )
    .await?;
    tx.commit().await?;
    get(db, ctx).await
}
