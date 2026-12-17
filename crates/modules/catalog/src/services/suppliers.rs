//! Поставщики (ТЗ 6.3, 9.4): простой список в этапе 1.

use contracts::catalog::{SupplierInput, SupplierView};
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use uuid::Uuid;

use super::{opt, phone, required};
use crate::repo::suppliers as r;

fn normalize(s: &SupplierInput) -> Result<SupplierInput, AppError> {
    if s.payment_delay_days.is_some_and(|d| d < 0) {
        return Err(AppError::Validation("Отсрочка платежа — не меньше 0 дней".into()));
    }
    let delivery_terms = opt(s.delivery_terms.as_deref());
    if delivery_terms.as_deref().is_some_and(|t| t.chars().count() > 500) {
        return Err(AppError::Validation("Условия доставки — до 500 символов".into()));
    }
    // БИН/ИИН — по правилам страны: 12 цифр и контрольная цифра (пакет страны, ТЗ §3.9; замечание 7 к b1.3).
    let tax_id = opt(s.tax_id.as_deref()).map(|t| t.chars().filter(|c| !c.is_whitespace()).collect::<String>());
    if let Some(e) = tax_id
        .as_deref()
        .and_then(|t| module_core::country::pack().tax_id_error(t))
    {
        return Err(AppError::Validation(e));
    }
    Ok(SupplierInput {
        name: required(&s.name, 160, "Название поставщика")?,
        tax_id,
        contact_name: opt(s.contact_name.as_deref()),
        phone: phone(s.phone.as_deref(), "Телефон")?,
        whatsapp: phone(s.whatsapp.as_deref(), "WhatsApp")?,
        city: opt(s.city.as_deref()),
        address: opt(s.address.as_deref()),
        payment_delay_days: s.payment_delay_days,
        delivery_terms,
        confirm_similar: s.confirm_similar,
    })
}

/// Название для сравнения: без кавычек, регистра, пробелов, знаков и формы «ТОО», «ИП» —
/// «Обувь Опт», ««ОБУВЬ  ОПТ»» и ТОО «Обувь Опт» одинаковы (замечание 59 к b1.2).
fn name_key(name: &str) -> String {
    const FORMS: [&str; 6] = ["тоо", "ип", "ао", "ооо", "llp", "ltd"];
    name.split(|c: char| !c.is_alphanumeric())
        .map(str::to_lowercase)
        .filter(|w| !w.is_empty() && !FORMS.contains(&w.as_str()))
        .collect()
}

/// Похожий поставщик (замечание 14 к сборке b1.1): то же название без кавычек, регистра и пробелов или тот же БИН.
fn similar<'a>(list: &'a [SupplierView], s: &SupplierInput) -> Option<&'a SupplierView> {
    let key = name_key(&s.name);
    // БИН из одних нулей — «не указан», совпадением не считается.
    let bin = s
        .tax_id
        .as_deref()
        .filter(|t| t.chars().any(|c| c.is_ascii_digit() && c != '0'));
    list.iter()
        .find(|x| name_key(&x.name) == key || (bin.is_some() && x.tax_id.as_deref() == bin))
}

pub async fn list(db: &Db, ctx: &Ctx) -> AppResult<Vec<SupplierView>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let l = r::list(&mut tx).await?;
    tx.commit().await?;
    Ok(l)
}

/// Поставщики магазина для других модулей (список поставщиков со сводкой приходов — `stock`).
pub async fn list_in(conn: &mut sqlx::PgConnection) -> AppResult<Vec<SupplierView>> {
    r::list(conn).await
}

pub async fn create(db: &Db, ctx: &Ctx, input: &SupplierInput) -> AppResult<SupplierView> {
    let s = normalize(input)?;
    let by = ctx.user()?;
    let id = Uuid::now_v7();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if !s.confirm_similar.unwrap_or(false)
        && let Some(x) = similar(&r::list(&mut tx).await?, &s)
    {
        let bin = x.tax_id.as_deref().map(|t| format!(", БИН {t}")).unwrap_or_default();
        // Без кавычек из названия: «"Обувь Опт"» читается плохо (замечание 59 к b1.2).
        let name = x.name.replace(['"', '«', '»', '“', '”'], "");
        return Err(AppError::Conflict(format!(
            "Похожий поставщик уже есть: «{}»{bin}. Выберите его или, если это другой поставщик, — «Создать всё равно»",
            name.trim()
        )));
    }
    r::insert(&mut tx, id, ctx.tenant_id, &s, by).await?;
    write_audit(&mut tx, ctx, id, Action::Create, &s).await?;
    let v = r::get(&mut tx, id).await?.ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(v)
}

pub async fn update(db: &Db, ctx: &Ctx, id: Uuid, input: &SupplierInput) -> AppResult<SupplierView> {
    let s = normalize(input)?;
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if !r::update(&mut tx, id, &s, by).await? {
        return Err(AppError::NotFound);
    }
    write_audit(&mut tx, ctx, id, Action::Update, &s).await?;
    let v = r::get(&mut tx, id).await?.ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(v)
}

/// Удалить поставщика, которого нет ни в одном документе и товаре — например, дубль (замечание 71 к b1.2).
pub async fn delete(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let s = r::get(&mut tx, id).await?.ok_or(AppError::NotFound)?;
    match sqlx::query!("DELETE FROM suppliers WHERE id = $1", id)
        .execute(&mut *tx)
        .await
    {
        Ok(_) => {}
        Err(sqlx::Error::Database(d)) if d.code().as_deref() == Some("23503") => {
            return Err(AppError::Validation(
                "Поставщик есть в приходах или товарах — удалить нельзя".into(),
            ));
        }
        Err(e) => return Err(e.into()),
    }
    let input = SupplierInput {
        name: s.name,
        tax_id: s.tax_id,
        contact_name: None,
        phone: None,
        whatsapp: None,
        city: None,
        address: None,
        payment_delay_days: None,
        delivery_terms: None,
        confirm_similar: None,
    };
    write_audit(&mut tx, ctx, id, Action::Delete, &input).await?;
    tx.commit().await?;
    Ok(())
}

async fn write_audit(
    conn: &mut sqlx::PgConnection,
    ctx: &Ctx,
    id: Uuid,
    action: Action,
    s: &SupplierInput,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "suppliers",
            entity_id: id,
            action,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "name": s.name, "tax_id": s.tax_id, "phone": s.phone })),
            comment: None,
        },
    )
    .await
}
