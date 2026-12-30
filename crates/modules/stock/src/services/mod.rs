pub mod delivery;
pub mod drafts;
pub mod import;
pub mod inventory;
mod join;
pub mod lookup;
pub mod oversold;
pub mod places;
pub mod posting;
pub mod product_card;
pub mod products;
pub mod recount;
pub mod sales;
pub mod similar;
pub mod suppliers;

use chrono::NaiveDate;
use contracts::Permission;
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx};
use serde::Deserialize;
use uuid::Uuid;

/// Провести, отменить или удалить документ (ADR-0137). `anyway` — без последних правок пропавшего компьютера.
#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(default)]
pub struct AnywayQuery {
    pub anyway: bool,
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(default)]
pub struct DeleteQuery {
    pub anyway: bool,
    pub empty: bool,
}

/// Вид складского документа с черновиком и строками. Инвентаризация идёт своим порядком — [`inventory`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DocType {
    Receipt,
    Writeoff,
    Revalue,
}

/// Действует ли право на документ этого автора: область «свои» — только на начатые самим сотрудником (ADR-0137).
pub(crate) fn may(ctx: &Ctx, p: Permission, author: Option<Uuid>) -> bool {
    ctx.granted.all(p) || (ctx.granted.has(p) && author.is_some() && author == ctx.user_id)
}

pub(crate) fn must(ctx: &Ctx, p: Permission, author: Option<Uuid>) -> AppResult<()> {
    if may(ctx, p, author) {
        Ok(())
    } else {
        Err(AppError::Forbidden)
    }
}

impl DocType {
    pub fn code(self) -> &'static str {
        match self {
            DocType::Receipt => "receipt",
            DocType::Writeoff => "writeoff",
            DocType::Revalue => "revalue",
        }
    }

    pub fn from_code(code: &str) -> Option<DocType> {
        [DocType::Receipt, DocType::Writeoff, DocType::Revalue]
            .into_iter()
            .find(|t| t.code() == code)
    }

    pub fn draft_permission(self) -> Permission {
        match self {
            DocType::Receipt => Permission::StockReceiptDraft,
            DocType::Writeoff => Permission::StockWriteoffDraft,
            DocType::Revalue => Permission::StockRevalueDraft,
        }
    }

    pub fn post_permission(self) -> Permission {
        match self {
            DocType::Receipt => Permission::StockReceiptPost,
            DocType::Writeoff => Permission::StockWriteoffPost,
            DocType::Revalue => Permission::StockRevaluePost,
        }
    }

    /// «Приёмка № 13» (ТЗ 7.7); без номера — «Приёмка» (номер выдаётся при первом сохранении с товаром).
    pub fn title(self, number: Option<i32>) -> String {
        let name = match self {
            DocType::Receipt => i18n::tr("doc-receipt"),
            DocType::Writeoff => i18n::tr("doc-writeoff"),
            DocType::Revalue => i18n::tr("doc-revaluation"),
        };
        match number {
            Some(n) => format!("{name} № {}", contracts::numbering::text(n)),
            None => name.to_owned(),
        }
    }
}

/// Пустая строка после обрезки пробелов — «не задано».
pub(crate) fn opt(s: Option<&str>) -> Option<String> {
    s.map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned)
}

pub(crate) fn max_len(value: &Option<String>, max: usize, what: &str) -> AppResult<()> {
    if value.as_deref().is_some_and(|v| v.chars().count() > max) {
        return Err(AppError::Validation(i18n::t!("text-max", what = what, max = max)));
    }
    Ok(())
}

/// Дата `ГГГГ-ММ-ДД`; год — от 2000 до 2100 (решение заказчика к b1.2, п. 6).
pub(crate) fn parse_date(value: &str, what: &str) -> AppResult<NaiveDate> {
    use chrono::Datelike;
    let d = NaiveDate::parse_from_str(value.trim(), "%Y-%m-%d")
        .map_err(|_| AppError::Validation(i18n::t!("date-unknown", what = what)))?;
    if !(2000..=2100).contains(&d.year()) {
        return Err(AppError::Validation(i18n::t!("date-year-range", what = what)));
    }
    Ok(d)
}

/// Дата документа: не позже сегодняшней (решение к b1.2, п. 6). Запас в день — часовые пояса магазина и сервера.
pub(crate) fn doc_date(value: &str) -> AppResult<NaiveDate> {
    let d = parse_date(value, i18n::tr("doc-date"))?;
    if d > chrono::Utc::now().date_naive() + chrono::Days::new(1) {
        return Err(AppError::Validation(i18n::tr("doc-date-future").into()));
    }
    Ok(d)
}

/// Цена за единицу — не больше 100 000 000 ₸ (в тиынах), решение заказчика к b1.2, п. 4.
pub(crate) const MAX_PRICE: i64 = 10_000_000_000;

/// Цена за единицу: не отрицательная и не больше [`MAX_PRICE`].
/// Знаки цены по «Числам и округлению» (ADR-0033, ADR-0044 п. 2): шаг 100 — целые тенге, 10 — один знак.
pub(crate) fn check_tiyn(value: i64, step: i64, what: &str) -> AppResult<()> {
    if step == 100 && value % 100 != 0 {
        return Err(AppError::Validation(i18n::t!("money-whole-tenge", what = what)));
    }
    if step == 10 && value % 10 != 0 {
        return Err(AppError::Validation(i18n::t!("money-one-decimal", what = what)));
    }
    Ok(())
}

pub(crate) fn check_price(value: i64, what: &str) -> AppResult<()> {
    if value < 0 {
        return Err(AppError::Validation(i18n::t!("value-negative", what = what)));
    }
    if value > MAX_PRICE {
        return Err(AppError::Validation(i18n::t!("unit-price-max", what = what)));
    }
    Ok(())
}

/// Строка товара для журнала: «Ботильоны замша · 38».
pub(crate) fn goods_name(name: &str, size: Option<&str>) -> String {
    match size {
        Some(s) => format!("{name} · {s}"),
        None => name.to_owned(),
    }
}

/// Сколько строк товаров хранит запись журнала; остальное число — в `items_more`.
const LOGGED_ITEMS: usize = 300;

/// Товары документа для «Истории» (ADR-0135): название с размером, количество, сумма продажи. Записываются при
/// проведении и удалении — потом их состав не восстановить.
pub(crate) async fn logged_items(
    conn: &mut sqlx::PgConnection,
    lines: &[crate::repo::documents::LineRow],
) -> AppResult<serde_json::Value> {
    let skus: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
    let infos: std::collections::HashMap<Uuid, module_catalog::SkuInfo> = module_catalog::sku_infos(conn, &skus)
        .await?
        .into_iter()
        .map(|i| (i.sku_id, i))
        .collect();
    let items: Vec<serde_json::Value> = lines
        .iter()
        .take(LOGGED_ITEMS)
        .filter_map(|l| {
            let i = infos.get(&l.sku_id)?;
            let price = l.new_price.unwrap_or(l.sale_price);
            Some(serde_json::json!({
                "name": goods_name(&i.name, i.size_label.as_deref()), "qty": l.qty, "unit": i.unit_code,
                "sum": price.saturating_mul(i64::from(l.qty)),
            }))
        })
        .collect();
    Ok(serde_json::json!({ "items": items, "items_more": lines.len().saturating_sub(LOGGED_ITEMS) }))
}

/// Поля второго объекта дописываются в первый.
pub(crate) fn joined(mut a: serde_json::Value, b: serde_json::Value) -> serde_json::Value {
    if let (Some(to), serde_json::Value::Object(from)) = (a.as_object_mut(), b) {
        to.extend(from);
    }
    a
}

pub(crate) async fn record(
    conn: &mut sqlx::PgConnection,
    ctx: &Ctx,
    id: Uuid,
    action: Action,
    confirmed_by: Confirmed,
    diff: serde_json::Value,
    comment: Option<&str>,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "documents",
            entity_id: id,
            action,
            confirmed_by,
            diff: Some(diff),
            comment,
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn doc_types_round_trip_and_titles() {
        for t in [DocType::Receipt, DocType::Writeoff, DocType::Revalue] {
            assert_eq!(DocType::from_code(t.code()), Some(t));
        }
        assert_eq!(DocType::from_code("inventory"), None);
        assert_eq!(DocType::Receipt.title(Some(13)), "Приёмка № 13");
        assert_eq!(DocType::Receipt.title(None), "Приёмка");
        assert_eq!(DocType::Writeoff.post_permission(), Permission::StockWriteoffPost);
        assert_eq!(DocType::Revalue.draft_permission(), Permission::StockRevalueDraft);
    }

    #[test]
    fn dates_and_text_limits() {
        assert_eq!(
            parse_date(" 2026-12-02 ", "Дата").ok(),
            NaiveDate::from_ymd_opt(2026, 12, 2)
        );
        assert!(parse_date("02.12.2026", "Дата").is_err());
        assert_eq!(opt(Some("  ")), None);
        assert!(max_len(&Some("абв".into()), 2, "Комментарий").is_err());
        assert!(max_len(&Some("абв".into()), 3, "Комментарий").is_ok());
    }
}
