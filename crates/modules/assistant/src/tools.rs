//! Инструменты ИИ (ТЗ §9.8): только чтение и черновики, с правами вошедшего сотрудника. Инструмент без права не
//! предлагается ИИ и не выполняется, даже если тот его назовёт. Данные берутся через те же службы, что и у экранов:
//! они сами скрывают закупочные цены и чужие записи.

use std::collections::HashMap;

use chrono::NaiveDate;
use contracts::assistant::{AiCard, AiSource, AssistantSettings};
use contracts::catalog::References;
use contracts::numbering;
use contracts::pos::{ReceiptQuery, ShiftQuery};
use contracts::stock::{
    AttributeInput, DocumentFilter, DocumentInput, DocumentView, ImportApplyInput, ImportRowInput, LineInput,
    ProductFilter, ProductRow, RevaluePriceInput, SimilarProduct, SupplierFilter,
};
use contracts::{Many, Permission};
use module_money::services::gross::{Gross, Range, gross};
use module_stock::services::import::Origin;
use module_stock::services::{DeleteQuery, DocType, drafts, import, product_card, products, suppliers};
use platform::{AppError, AppResult, Ctx, Db};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::llm::Tool;

/// Строк в ответе инструмента не больше.
const MAX_ROWS: usize = 60;

/// Инструмент: имя, право (пусто — любому), виден ли при выключенных вопросах о данных, черновик ли это.
struct Def {
    name: &'static str,
    permission: Option<Permission>,
    kind: Kind,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    /// Работа в программе — всегда.
    Help,
    /// Справочники и поставщики: вопросы о данных или черновики.
    Lookup,
    Data,
    Draft,
}

const DEFS: &[Def] = &[
    Def {
        name: "search_help",
        permission: None,
        kind: Kind::Help,
    },
    Def {
        name: "find_products",
        permission: Some(Permission::StockProductsView),
        kind: Kind::Lookup,
    },
    Def {
        name: "references",
        permission: Some(Permission::StockProductsView),
        kind: Kind::Lookup,
    },
    Def {
        name: "suppliers",
        permission: Some(Permission::StockProductsView),
        kind: Kind::Lookup,
    },
    Def {
        name: "product_details",
        permission: Some(Permission::StockProductsView),
        kind: Kind::Data,
    },
    Def {
        name: "list_documents",
        permission: Some(Permission::StockProductsView),
        kind: Kind::Data,
    },
    Def {
        name: "sales",
        permission: Some(Permission::SalesReceiptsView),
        kind: Kind::Data,
    },
    Def {
        name: "shifts",
        permission: Some(Permission::MoneyCashView),
        kind: Kind::Data,
    },
    Def {
        name: "create_receipt_draft",
        permission: Some(Permission::StockReceiptDraft),
        kind: Kind::Draft,
    },
    Def {
        name: "create_writeoff_draft",
        permission: Some(Permission::StockWriteoffDraft),
        kind: Kind::Draft,
    },
];

fn allowed(d: &Def, ctx: &Ctx, s: &AssistantSettings) -> bool {
    d.permission.is_none_or(|p| ctx.granted.has(p))
        && match d.kind {
            Kind::Help => true,
            Kind::Lookup => s.data_enabled || s.drafts_enabled,
            Kind::Data => s.data_enabled,
            Kind::Draft => s.drafts_enabled,
        }
}

/// Описания входа — в `tools.json`: их читает ИИ.
fn spec(name: &str) -> Option<Tool> {
    let all: Vec<Tool> = serde_json::from_str(include_str!("../prompts/tools.json")).unwrap_or_default();
    all.into_iter().find(|t| t.name == name)
}

/// Инструменты этого сотрудника — всегда в одном порядке: от него зависит кэш службы.
pub fn list(ctx: &Ctx, s: &AssistantSettings) -> Vec<Tool> {
    DEFS.iter()
        .filter(|d| allowed(d, ctx, s))
        .filter_map(|d| spec(d.name))
        .collect()
}

/// Что инструменты добавили к ответу: карточки черновиков и источники.
#[derive(Default)]
pub struct Found {
    pub cards: Vec<AiCard>,
    pub sources: Vec<AiSource>,
}

impl Found {
    fn source(&mut self, kind: &str, id: Option<String>, title: &str) {
        let s = AiSource {
            kind: kind.into(),
            id,
            title: title.into(),
        };
        if !self.sources.contains(&s) {
            self.sources.push(s);
        }
    }

    fn card(&mut self, c: AiCard) {
        self.cards.retain(|x| x.id != c.id);
        self.cards.push(c);
    }
}

/// Может ли сотрудник готовить черновики приёмки через ИИ.
pub(crate) fn receipts_allowed(ctx: &Ctx, s: &AssistantSettings) -> bool {
    DEFS.iter()
        .any(|d| d.name == "create_receipt_draft" && allowed(d, ctx, s))
}

/// Меняет ли инструмент что-нибудь: черновики создаёт только [`Kind::Draft`].
pub fn drafts(name: &str) -> bool {
    DEFS.iter().any(|d| d.name == name && d.kind == Kind::Draft)
}

/// Кто поручил работу: диалог Помощника или свой ИИ владельца (ADR-0130).
#[derive(Clone, Copy)]
pub enum By<'a> {
    Dialog(Uuid),
    Link { id: Uuid, service: &'a str },
}

impl By<'_> {
    /// Пометка в комментарии черновика: его готовил не человек и не Помощник программы.
    fn mark(self) -> Option<String> {
        match self {
            By::Dialog(_) => None,
            By::Link { service, .. } => Some(i18n::t!("ai-link-mark", name = service)),
        }
    }
}

/// Выполнить инструмент. `Err` — текст ошибки для ИИ.
pub async fn run(
    db: &Db,
    ctx: &Ctx,
    s: &AssistantSettings,
    by: By<'_>,
    (name, input): (&str, &Value),
    found: &mut Found,
) -> Result<String, String> {
    if !DEFS.iter().any(|d| d.name == name && allowed(d, ctx, s)) {
        return Err(AppError::Forbidden.to_string());
    }
    let done = match name {
        "search_help" => search_help(db, ctx, args(input)?, found).await,
        "find_products" => find_products(db, ctx, args(input)?, found).await,
        "references" => references(db, ctx).await,
        "suppliers" => list_suppliers(db, ctx, args(input)?, found).await,
        "product_details" => product_details(db, ctx, args(input)?, found).await,
        "list_documents" => list_documents(db, ctx, args(input)?, found).await,
        "sales" => sales(db, ctx, args(input)?, found).await,
        "shifts" => shifts(db, ctx, args(input)?, found).await,
        "create_receipt_draft" => receipt_draft(db, ctx, by, args(input)?, found).await,
        "create_writeoff_draft" => writeoff_draft(db, ctx, by, args(input)?, found).await,
        _ => Err(AppError::NotFound),
    };
    said(name, done)
}

/// Ответ инструмента или текст ошибки для ИИ; внутренние ошибки — только в журнал сервера.
pub(crate) fn said(name: &str, done: AppResult<Value>) -> Result<String, String> {
    match done {
        Ok(v) => Ok(v.to_string()),
        Err(e @ (AppError::Validation(_) | AppError::NotFound | AppError::Forbidden | AppError::Conflict(_))) => {
            Err(e.to_string())
        }
        Err(e) => {
            tracing::error!(tool = name, error = ?e, "assistant: инструмент не выполнен");
            Err(i18n::tr("error-internal").into())
        }
    }
}

pub(crate) fn args<T: serde::de::DeserializeOwned>(input: &Value) -> Result<T, String> {
    let input = if input.is_null() { json!({}) } else { input.clone() };
    serde_json::from_value(input).map_err(|e| format!("неверный вход инструмента: {e}"))
}

/// «24000» или «24000.50» — знак валюты ИИ знает из сведений о магазине.
pub(crate) fn money(v: i64) -> String {
    let sign = if v < 0 { "-" } else { "" };
    let (whole, part) = (v.unsigned_abs() / 100, v.unsigned_abs() % 100);
    if part == 0 {
        format!("{sign}{whole}")
    } else {
        format!("{sign}{whole}.{part:02}")
    }
}

fn price(v: Option<&str>) -> AppResult<Option<i64>> {
    import::amount(v.unwrap_or_default())
}

pub(crate) fn same(a: &str, b: &str) -> bool {
    platform::text::fold(a.trim()) == platform::text::fold(b.trim())
}

fn limit(n: Option<usize>) -> usize {
    n.unwrap_or(20).clamp(1, MAX_ROWS)
}

#[derive(Deserialize)]
struct HelpArgs {
    query: String,
}

async fn search_help(db: &Db, ctx: &Ctx, a: HelpArgs, found: &mut Found) -> AppResult<Value> {
    let articles = crate::kb::search(db, ctx, &a.query, 3).await?;
    for x in &articles {
        found.source("article", Some(x.key.clone()), &x.title);
    }
    Ok(json!(
        articles
            .iter()
            .map(|x| json!({ "title": x.title, "text": x.body_md }))
            .collect::<Vec<_>>()
    ))
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct ProductArgs {
    query: Option<String>,
    stock: Option<String>,
    category: Option<String>,
    product_type: Option<String>,
    season: Option<String>,
    size: Option<String>,
    supplier: Option<String>,
    price_from: Option<String>,
    price_to: Option<String>,
    idle_days: Option<i32>,
    sort: Option<String>,
    limit: Option<usize>,
}

fn product_json(r: &ProductRow) -> Value {
    json!({
        "article": r.article,
        "factory_article": r.factory_article,
        "name": r.name,
        "category": r.category,
        "type": r.product_type,
        "qty": r.qty,
        "sizes": r.sizes.iter().filter(|s| s.qty != 0)
            .map(|s| format!("{}: {}", s.label.as_deref().unwrap_or("—"), s.qty)).collect::<Vec<_>>(),
        "price": money(r.price),
        "last_cost": r.last_cost.map(money),
        "sold_30_days": r.sold_30,
        "days_without_sales": r.idle_days,
        "places": r.places,
        "supplier": r.supplier,
    })
}

fn codes(v: Option<String>) -> Many<String> {
    Many::codes(v.as_deref().unwrap_or_default())
}

async fn find_products(db: &Db, ctx: &Ctx, a: ProductArgs, found: &mut Found) -> AppResult<Value> {
    let mut f = ProductFilter {
        q: a.query,
        stock: codes(a.stock.filter(|s| s != "any")),
        season: codes(a.season),
        size: codes(a.size),
        price_from: price(a.price_from.as_deref())?,
        price_to: price(a.price_to.as_deref())?,
        idle_days: a.idle_days,
        ..ProductFilter::default()
    };
    if a.category.is_some() || a.product_type.is_some() {
        let refs = module_catalog::services::references::load(db, ctx).await?;
        if let Some(name) = &a.category {
            f.category_id = [category(&refs, name)?.0].into_iter().collect();
        }
        if let Some(name) = &a.product_type {
            // Тип уже внутри своей категории: вместе они отобрали бы всю категорию.
            f.category_id = Many::default();
            f.type_id = refs
                .categories
                .iter()
                .flat_map(|c| &c.types)
                .find(|t| same(&t.name, name))
                .map(|t| [t.id].into_iter().collect())
                .ok_or_else(|| AppError::Validation(i18n::t!("ai-no-type", name = name)))?;
        }
    }
    if let Some(name) = &a.supplier {
        f.supplier_id = [supplier(db, ctx, name).await?].into_iter().collect();
    }
    let mut list = products::list(db, ctx, &f).await?;
    match a.sort.as_deref() {
        Some("sold_desc") => list.rows.sort_by_key(|r| std::cmp::Reverse(r.sold_30)),
        Some("sold_asc") => list.rows.sort_by_key(|r| (r.sold_30, std::cmp::Reverse(r.qty))),
        Some("idle_desc") => list.rows.sort_by_key(|r| std::cmp::Reverse(r.idle_days)),
        Some("qty_desc") => list.rows.sort_by_key(|r| std::cmp::Reverse(r.qty)),
        Some("qty_asc") => list.rows.sort_by_key(|r| r.qty),
        Some("price_desc") => list.rows.sort_by_key(|r| std::cmp::Reverse(r.price)),
        _ => {}
    }
    found.source("products", None, i18n::tr("ai-source-products"));
    Ok(json!({
        "found": list.count,
        "total_qty": list.qty.iter().map(|q| json!({ "unit": q.unit_code, "qty": q.qty })).collect::<Vec<_>>(),
        "total_amount": money(list.amount),
        "rows": list.rows.iter().take(limit(a.limit)).map(product_json).collect::<Vec<_>>(),
    }))
}

fn category<'a>(refs: &'a References, name: &str) -> AppResult<(Uuid, &'a str)> {
    refs.categories
        .iter()
        .find(|c| same(&c.name, name))
        .map(|c| (c.id, c.name.as_str()))
        .ok_or_else(|| AppError::Validation(i18n::t!("ai-no-category", name = name)))
}

/// Поставщик по названию: точно, а если такой один — по части названия.
async fn supplier(db: &Db, ctx: &Ctx, name: &str) -> AppResult<Uuid> {
    let all = suppliers::list(db, ctx, &SupplierFilter::default()).await?;
    let part = platform::text::fold(name.trim());
    let mut near = all
        .rows
        .iter()
        .filter(|r| platform::text::fold(&r.supplier.name).contains(&part));
    let exact = all.rows.iter().find(|r| same(&r.supplier.name, name));
    let one = match (exact, near.next(), near.next()) {
        (Some(r), ..) | (None, Some(r), None) => Some(r.supplier.id),
        _ => None,
    };
    one.filter(|_| !part.is_empty())
        .ok_or_else(|| AppError::Validation(i18n::t!("ai-no-supplier", name = name)))
}

async fn references(db: &Db, ctx: &Ctx) -> AppResult<Value> {
    let r = module_catalog::services::references::load(db, ctx).await?;
    let scale = |id: Option<Uuid>| {
        r.size_scales
            .iter()
            .find(|s| Some(s.id) == id)
            .map(|s| s.values.iter().map(|v| v.label.as_str()).collect::<Vec<_>>())
    };
    Ok(json!({
        "categories": r.categories.iter().map(|c| json!({
            "name": c.name,
            "types": c.types.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(),
            "sizes": scale(c.size_scale_id),
        })).collect::<Vec<_>>(),
        "writeoff_reasons": r.reasons.iter().filter(|x| x.operation == "writeoff").map(|x| x.name.as_str())
            .collect::<Vec<_>>(),
    }))
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct SupplierArgs {
    query: Option<String>,
}

/// Без контактов: телефоны и имена людей ИИ не нужны.
async fn list_suppliers(db: &Db, ctx: &Ctx, a: SupplierArgs, found: &mut Found) -> AppResult<Value> {
    let l = suppliers::list(
        db,
        ctx,
        &SupplierFilter {
            q: a.query,
            ..SupplierFilter::default()
        },
    )
    .await?;
    found.source("suppliers", None, i18n::tr("ai-source-suppliers"));
    Ok(json!(
        l.rows
            .iter()
            .take(MAX_ROWS)
            .map(|r| json!({
                "name": r.supplier.name,
                "city": r.supplier.city,
                "payment_delay_days": r.supplier.payment_delay_days,
                "receipts": r.receipts,
                "purchases_12_months": r.year_cost.map(money),
                "last_receipt": r.last_receipt,
                "stock_qty": r.stock_qty,
                "sold_percent": r.sold_percent,
            }))
            .collect::<Vec<_>>()
    ))
}

#[derive(Deserialize)]
struct ArticleArgs {
    article: String,
}

/// Товар по точному артикулу или штрихкоду, а если найден один — по части названия.
async fn one_product(db: &Db, ctx: &Ctx, article: &str) -> AppResult<ProductRow> {
    let f = ProductFilter {
        q: Some(article.trim().to_owned()),
        ..ProductFilter::default()
    };
    let mut rows = products::list(db, ctx, &f).await?.rows;
    if let Some(i) = rows.iter().position(|r| same(&r.article, article)) {
        return Ok(rows.swap_remove(i));
    }
    if rows.len() == 1 {
        return Ok(rows.swap_remove(0));
    }
    Err(AppError::Validation(i18n::t!("ai-no-product", article = article)))
}

async fn product_details(db: &Db, ctx: &Ctx, a: ArticleArgs, found: &mut Found) -> AppResult<Value> {
    let row = one_product(db, ctx, &a.article).await?;
    let p = product_card::screen(db, ctx, row.product_id).await?;
    found.source("product", Some(row.product_id.to_string()), &p.card.name);
    let mut v = product_json(&row);
    v["color"] = json!(p.card.color);
    v["material"] = json!(p.card.material);
    v["brand"] = json!(p.card.brand);
    v["season"] = json!(p.card.season);
    v["markup_percent_x100"] = json!(p.markup_bp);
    v["sold_30_days_by_size"] = p
        .sizes
        .iter()
        .map(|s| json!({ "size": s.label, "qty": s.qty, "reserved_for_orders": s.reserved, "sold": s.sold_30 }))
        .collect();
    v["history"] = p
        .history
        .iter()
        .take(15)
        .map(|h| {
            json!({ "at": h.at, "what": h.title, "document": h.document, "sizes": h.sizes, "qty": h.qty,
                    "old_price": h.old_price.map(money), "new_price": h.new_price.map(money) })
        })
        .collect();
    Ok(v)
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct DocsArgs {
    kind: String,
    from: Option<String>,
    to: Option<String>,
    status: Option<String>,
    supplier: Option<String>,
    query: Option<String>,
    limit: Option<usize>,
}

async fn list_documents(db: &Db, ctx: &Ctx, a: DocsArgs, found: &mut Found) -> AppResult<Value> {
    let (t, source, title) = match a.kind.as_str() {
        "receipt" => (DocType::Receipt, "receipts", "ai-source-receipts"),
        "writeoff" => (DocType::Writeoff, "writeoffs", "ai-source-writeoffs"),
        "revaluation" => (DocType::Revalue, "revaluations", "ai-source-revaluations"),
        _ => return Err(AppError::NotFound),
    };
    let supplier_id = match &a.supplier {
        Some(n) => Some(supplier(db, ctx, n).await?),
        None => None,
    };
    let f = DocumentFilter {
        from: a.from,
        to: a.to,
        status: codes(a.status),
        supplier_id: supplier_id.into_iter().collect(),
        q: a.query,
        ..DocumentFilter::default()
    };
    let l = drafts::list(db, ctx, t, &f).await?;
    found.source(source, None, i18n::tr(title));
    Ok(json!({
        "found": l.count,
        "posted_qty": l.qty.iter().map(|q| json!({ "unit": q.unit_code, "qty": q.qty })).collect::<Vec<_>>(),
        "posted_cost": l.total_cost.map(money),
        "posted_sale_amount": money(l.total_sale),
        "drafts": l.draft_count,
        "rows": l.rows.iter().take(limit(a.limit)).map(|r| json!({
            "number": r.number.map(numbering::text), "date": r.doc_date, "status": r.status, "supplier": r.supplier_name,
            "products": r.products, "reasons": r.reasons, "qty": r.total_qty, "cost": r.total_cost.map(money),
            "sale_amount": money(r.total_sale), "author": r.author, "comment": r.comment,
        })).collect::<Vec<_>>(),
    }))
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct SalesArgs {
    days: Option<i32>,
    kind: Option<String>,
    pay: Option<String>,
    query: Option<String>,
    limit: Option<usize>,
}

/// Сегодня по часам магазина.
async fn store_today(db: &Db, ctx: &Ctx) -> AppResult<NaiveDate> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let offset = module_core::settings::tenant_offset(&mut tx).await?;
    Ok(chrono::Utc::now().with_timezone(&offset).date_naive())
}

/// Выручка и валовая прибыль с дня `from` по `today` — тем же расчётом, что на «Главной» и в «Деньгах» (ADR-0067,
/// ADR-0071): с доставкой, без товара без закупочной цены. Сумма по чекам с ними расходилась (замечание 546).
async fn gross_profit(db: &Db, ctx: &Ctx, from: NaiveDate, today: NaiveDate) -> AppResult<Option<Gross>> {
    let Some(store) = ctx.store_id else { return Ok(None) };
    if !ctx.granted.has(Permission::MoneyProfitView) || !ctx.granted.all(Permission::SalesReceiptsView) {
        return Ok(None);
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let range = Range {
        store,
        from: from.and_time(chrono::NaiveTime::MIN),
        to: (today + chrono::Duration::days(1)).and_time(chrono::NaiveTime::MIN),
        channel: None,
    };
    gross(&mut tx, range).await.map(Some)
}

async fn sales(db: &Db, ctx: &Ctx, a: SalesArgs, found: &mut Found) -> AppResult<Value> {
    let days = a.days.unwrap_or(1).clamp(1, 366);
    let today = store_today(db, ctx).await?;
    let from = today - chrono::Duration::days(i64::from(days) - 1);
    // Прибыль — только за весь отрезок: доставка по отдельным чекам и способам оплаты не раскладывается.
    let filtered = a.kind.is_some() || a.pay.is_some() || a.query.as_deref().is_some_and(|q| !q.trim().is_empty());
    let g = if filtered {
        None
    } else {
        gross_profit(db, ctx, from, today).await?
    };
    let l = module_pos::services::lists::receipts(
        db,
        ctx,
        &ReceiptQuery {
            from: Some(from.to_string()),
            kind: codes(a.kind),
            pay: codes(a.pay),
            q: a.query,
            ..ReceiptQuery::default()
        },
    )
    .await?;
    found.source("checks", None, i18n::tr("ai-source-checks"));
    // Продавец видит только свои чеки: без пометки «0 чеков» у другого сотрудника выглядело бы ответом (замечание 636).
    let access = if ctx.granted.all(Permission::SalesReceiptsView) {
        "all receipts of the store"
    } else {
        "ONLY this employee's own receipts. Say so in the answer. Totals are not the store's. For other employees or \
         the whole store do not name any number, not even 0: say that this employee's role does not show them"
    };
    Ok(json!({
        "access": access,
        "sales_total": money(l.sales_total),
        "returns_total": money(l.returns_total),
        "sales_count": l.sales_count,
        "returns_count": l.returns_count,
        "discounts": money(l.discount_total),
        "gross_profit": g.as_ref().map(|g| money(g.gross)),
        "delivery_in_cost": g.as_ref().map(|g| money(g.delivery)),
        "revenue_without_purchase_price": g.as_ref().map(|g| money(g.without_cost.iter().map(|(_, v)| v).sum())),
        "rows": l.rows.iter().take(limit(a.limit)).map(|r| json!({
            "number": r.number.map(numbering::text), "kind": r.kind, "at": r.at, "items": r.items, "more_items": r.more,
            "seller": r.seller, "pay": r.pay, "total": money(r.total), "discount": money(r.discount),
        })).collect::<Vec<_>>(),
    }))
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct ShiftArgs {
    month: Option<String>,
}

async fn shifts(db: &Db, ctx: &Ctx, a: ShiftArgs, found: &mut Found) -> AppResult<Value> {
    let first = match a.month.as_deref().map(str::trim).filter(|m| !m.is_empty()) {
        Some(m) => Some(
            NaiveDate::parse_from_str(&format!("{m}-01"), "%Y-%m-%d")
                .map_err(|_| AppError::Validation(i18n::tr("month-format").into()))?,
        ),
        None => None,
    };
    let last = first.and_then(|d| (d + chrono::Months::new(1)).pred_opt());
    let l = module_pos::services::lists::shifts(
        db,
        ctx,
        &ShiftQuery {
            from: first.map(|d| d.to_string()),
            to: last.map(|d| d.to_string()),
            q: None,
        },
    )
    .await?;
    found.source("shifts", None, i18n::tr("ai-source-shifts"));
    let row = |s: &contracts::pos::ShiftRowView| {
        json!({ "number": numbering::text(s.number), "opened": s.opened_at, "closed": s.closed_at, "staff": s.staff,
                "revenue": money(s.revenue), "cash": money(s.cash), "card": money(s.card),
                "returns": money(s.returns), "checks": s.checks, "average_check": s.avg_check.map(money),
                "cash_difference": s.cash_diff.map(money), "status": s.status })
    };
    Ok(json!({
        "revenue": money(l.revenue),
        "current": l.current.as_ref().map(row),
        "cash_in_register_now": l.cash_now.map(money),
        "shifts_with_difference": l.period_diff,
        "rows": l.rows.iter().take(MAX_ROWS).map(row).collect::<Vec<_>>(),
    }))
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct ReceiptLine {
    article: String,
    factory_article: String,
    /// Артикул карточки, к которой сотрудник решил добавить, или «new» — новая карточка (ADR-0083).
    choice: String,
    name: String,
    category: String,
    product_type: String,
    gender: String,
    season: String,
    color: String,
    brand: String,
    material: String,
    country: String,
    /// Прочие столбцы таблицы остатков: «Подошва», «Дата партии».
    attributes: Vec<AttributeInput>,
    sizes: String,
    cost: String,
    price: String,
    barcode: String,
    doubt: String,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct ReceiptArgs {
    document_id: Option<Uuid>,
    supplier: Option<String>,
    supplier_doc_no: Option<String>,
    supplier_doc_date: Option<String>,
    comment: Option<String>,
    markup_percent: Option<i64>,
    /// Наценка, от которой считать закупочную по цене продажи: только по просьбе сотрудника.
    cost_from_price_markup: Option<i64>,
    lines: Vec<ReceiptLine>,
}

/// Цена продажи нового товара без цены в накладной — закупочная с наценкой.
pub(crate) async fn sale_price(db: &Db, ctx: &Ctx, cost: &str, markup: Option<i64>) -> AppResult<String> {
    let (Some(percent), Some(cost)) = (markup, price(Some(cost))?) else {
        return Ok(String::new());
    };
    let change_bp = percent
        .checked_mul(100)
        .filter(|_| percent >= 0)
        .ok_or_else(|| AppError::Validation(i18n::tr("ai-bad-price").into()))?;
    let new = drafts::revalue_price(
        db,
        ctx,
        &RevaluePriceInput {
            sale_price: cost,
            new_price: None,
            change_bp: Some(change_bp),
        },
    )
    .await?;
    Ok(money(new.new_price))
}

/// Примерная закупочная цена — цена продажи без наценки, до 100 (меньше 1 000 — до 1).
fn cost_from_price(price: i64, percent: i64) -> Option<i64> {
    let whole = percent.checked_add(100).filter(|_| (1..=1000).contains(&percent))?;
    let round = |step: i64| -> Option<i64> {
        let part = whole.checked_mul(step)?;
        Some(price.checked_mul(100)?.checked_add(part / 2)? / part * step)
    };
    let near = round(100)?;
    if near < 100_000 { Some(near) } else { round(10_000) }
}

/// Карточка, к которой относится строка: названная сотрудником — его артикул в `choice` заменяется на id — или та, у
/// которой совпали все характеристики.
pub(crate) fn chosen_card<'a>(row: &mut ImportRowInput, similar: &'a [SimilarProduct]) -> Option<&'a SimilarProduct> {
    let answer = row.choice.trim();
    if answer.is_empty() {
        return similar.iter().find(|p| p.differs.is_empty());
    }
    let card = similar.iter().find(|p| same(&p.article, answer))?;
    row.choice = card.product_id.to_string();
    Some(card)
}

/// Примерная закупочная цена строкам без неё — только по просьбе сотрудника; сколько строк посчитано.
pub(crate) fn estimate_costs(ctx: &Ctx, rows: &mut [ImportRowInput], markup: Option<i64>) -> AppResult<usize> {
    let Some(percent) = markup.filter(|_| ctx.granted.has(Permission::StockProductsViewCost)) else {
        return Ok(0);
    };
    let mut estimated = 0;
    for row in rows.iter_mut().filter(|r| r.cost.trim().is_empty()) {
        // Нечитаемую цену назовёт проверка строк.
        let Ok(Some(sale)) = price(Some(&row.price)) else {
            continue;
        };
        let cost =
            cost_from_price(sale, percent).ok_or_else(|| AppError::Validation(i18n::tr("ai-bad-markup").into()))?;
        row.cost = money(cost);
        estimated += 1;
    }
    Ok(estimated)
}

/// Шапка приёмки, которую готовит ИИ. `document_id` — дополнить начатый им же черновик.
#[derive(Default)]
pub(crate) struct ReceiptHead {
    pub document_id: Option<Uuid>,
    pub supplier: Option<String>,
    pub supplier_doc_no: Option<String>,
    pub supplier_doc_date: Option<String>,
    pub comment: Option<String>,
}

/// Готовые строки — в черновик приёмки: новый или начатый этим же ИИ. Не вышло — нового черновика не остаётся.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn save_receipt(
    db: &Db,
    ctx: &Ctx,
    by: By<'_>,
    head: ReceiptHead,
    // Наценка, если по ней посчитана закупочная: о ней — пометка в комментарии.
    estimated_markup: Option<i64>,
    mut input: ImportApplyInput,
    origin: &Origin,
    found: &mut Found,
) -> AppResult<DocumentView> {
    let (id, version, created) = match head.document_id {
        // Дополнять можно только черновик этого диалога: чужие и набранные вручную Помощник не трогает.
        Some(id) if found.cards.iter().any(|c| c.id == id) || ours(db, ctx, by, id).await? => {
            (id, drafts::view(db, ctx, id).await?.version, false)
        }
        Some(_) => return Err(AppError::NotFound),
        None => {
            let supplier_id = match &head.supplier {
                Some(n) => supplier(db, ctx, n).await.ok(),
                None => None,
            };
            // Поставщика нет в списке — его название остаётся в комментарии черновика.
            let unknown = head.supplier.as_ref().filter(|_| supplier_id.is_none());
            let comment = [
                by.mark(),
                unknown.map(|n| i18n::t!("ai-supplier-comment", name = n)),
                estimated_markup.map(|n| i18n::t!("ai-estimated-cost", percent = n)),
                head.comment,
            ]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(". ");
            let doc = DocumentInput {
                doc_date: today(db, ctx).await?,
                supplier_id,
                supplier_doc_no: head.supplier_doc_no,
                supplier_doc_date: head.supplier_doc_date,
                comment: Some(comment).filter(|c| !c.is_empty()),
                ..DocumentInput::default()
            };
            let d = drafts::create(db, ctx, DocType::Receipt, &doc).await?;
            (d.id, d.version, true)
        }
    };
    input.version = version;
    match import::apply_from(db, ctx, id, &input, origin).await {
        Ok(d) => {
            found.card(card("receipt", &d));
            Ok(d)
        }
        Err(e) => {
            if created {
                drafts::delete(db, ctx, DocType::Receipt, id, &DeleteQuery::default()).await?;
            }
            Err(e)
        }
    }
}

async fn receipt_draft(db: &Db, ctx: &Ctx, by: By<'_>, a: ReceiptArgs, found: &mut Found) -> AppResult<Value> {
    let mut rows = Vec::with_capacity(a.lines.len());
    let mut doubts = HashMap::new();
    for (n, l) in (1_i32..).zip(&a.lines) {
        if !l.doubt.trim().is_empty() {
            doubts.insert(n, l.doubt.trim().chars().take(200).collect::<String>());
        }
        rows.push(ImportRowInput {
            line: n,
            article: l.article.clone(),
            factory_article: l.factory_article.clone(),
            choice: l.choice.clone(),
            name: l.name.clone(),
            category: l.category.clone(),
            product_type: l.product_type.clone(),
            gender: l.gender.clone(),
            season: l.season.clone(),
            color: l.color.clone(),
            brand: l.brand.clone(),
            material: l.material.clone(),
            country: l.country.clone(),
            attributes: l.attributes.clone(),
            sizes: l.sizes.clone(),
            cost: l.cost.clone(),
            price: l.price.clone(),
            barcode: l.barcode.clone(),
        });
    }
    if rows.is_empty() {
        return Err(AppError::Validation(i18n::tr("ai-no-lines").into()));
    }
    // Сначала — к какой карточке относится строка: у товара из базы цена текущая, у нового — закупочная с наценкой.
    // Сотрудник отвечает артикулом карточки, программе нужен её id.
    let first = import::check(db, ctx, a.document_id, &rows).await?;
    for row in &mut rows {
        let similar = first
            .rows
            .iter()
            .find(|r| r.line == row.line)
            .map(|r| r.similar.as_slice())
            .unwrap_or_default();
        let card = chosen_card(row, similar);
        if !row.price.trim().is_empty() {
            continue;
        }
        row.price = match card {
            Some(p) => money(p.sale_price),
            None => match one_product(db, ctx, &row.article).await {
                Ok(p) if !row.article.trim().is_empty() && same(&p.article, &row.article) => money(p.price),
                _ => sale_price(db, ctx, &row.cost, a.markup_percent).await?,
            },
        };
    }
    // Свой артикул уже есть в базе: количество прибавилось бы к остатку молча — сначала спросить сотрудника.
    // Похожих (`similar`) у такой строки нет: карточку определил сам артикул. Есть он и в этом же черновике — снимки
    // перекрылись.
    let present: Vec<Value> = (1_i32..)
        .zip(&a.lines)
        .filter(|(_, l)| !l.article.trim().is_empty() && !same(&l.choice, &l.article))
        .filter(|(n, _)| {
            first
                .rows
                .iter()
                .any(|r| r.line == *n && r.status == "found" && r.similar.is_empty())
        })
        .map(|(n, l)| json!({ "line": n, "article": l.article, "name": l.name, "sizes": l.sizes }))
        .collect();
    if !present.is_empty() {
        return Ok(json!({ "created": false, "already_in_store": present }));
    }
    let estimated = estimate_costs(ctx, &mut rows, a.cost_from_price_markup)?;
    let check = import::check(db, ctx, a.document_id, &rows).await?;
    if check.errors > 0 {
        let bad: Vec<Value> = check
            .rows
            .iter()
            .filter(|r| r.status == "error")
            .map(|r| json!({ "line": r.line, "article": r.article, "factory_article": r.factory_article, "errors": r.errors }))
            .collect();
        return Ok(json!({ "created": false, "errors": bad }));
    }
    if check.choices > 0 {
        let mut ask = Vec::new();
        for r in check.rows.iter().filter(|r| r.status == "choice") {
            for p in &r.similar {
                found.source(
                    "product",
                    Some(p.product_id.to_string()),
                    &format!("{} · {}", p.article, p.name),
                );
            }
            ask.push(json!({
                "line": r.line, "factory_article": r.factory_article, "name": r.name,
                "similar": r.similar.iter().map(|p| json!({
                    "article": p.article, "name": p.name, "color": p.color, "qty": p.qty, "price": money(p.sale_price),
                    "differs": p.differs.iter()
                        .map(|d| json!({ "trait": d.name, "in_card": d.card, "in_invoice": d.incoming })).collect::<Vec<_>>(),
                })).collect::<Vec<_>>(),
            }));
        }
        return Ok(json!({ "created": false, "ask_employee": ask }));
    }
    let uncertain = doubts.len();
    let head = ReceiptHead {
        document_id: a.document_id,
        supplier: a.supplier,
        supplier_doc_no: a.supplier_doc_no,
        supplier_doc_date: a.supplier_doc_date,
        comment: a.comment,
    };
    let file = ImportApplyInput {
        version: 0,
        file_name: match by {
            By::Dialog(_) => i18n::tr("ai-photo-file").into(),
            By::Link { service, .. } => service.into(),
        },
        rows,
        columns: vec![],
    };
    let markup = a.cost_from_price_markup.filter(|_| estimated > 0);
    let d = save_receipt(db, ctx, by, head, markup, file, &Origin::PhotoAi { doubts }, found).await?;
    Ok(json!({
        "created": true, "document_id": d.id, "number": d.number.map(numbering::text), "supplier_set": d.supplier_id.is_some(),
        "products": products_in(&d), "qty": d.total_qty, "cost": d.total_cost.map(money),
        "sale_amount": money(d.total_sale), "new_products": check.new_count, "found_products": check.found_count,
        "lines_to_check": uncertain, "lines_received": a.lines.len(), "estimated_costs": estimated,
        "warnings": check.rows.iter()
            .filter_map(|r| r.warning.as_ref().map(|w| json!({ "line": r.line, "article": r.article, "warning": w })))
            .collect::<Vec<_>>(),
    }))
}

/// Черновик начат в этом же диалоге или этим же подключённым ИИ.
async fn ours(db: &Db, ctx: &Ctx, by: By<'_>, document: Uuid) -> AppResult<bool> {
    let (sql, from) = match by {
        By::Dialog(id) => (
            "SELECT EXISTS (SELECT 1 FROM ai_drafts d JOIN ai_messages m ON m.id = d.message_id
                            WHERE m.dialog_id = $1 AND d.entity_id = $2)",
            id,
        ),
        By::Link { id, .. } => (
            "SELECT EXISTS (SELECT 1 FROM ai_link_drafts WHERE link_id = $1 AND document_id = $2)",
            id,
        ),
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    Ok(sqlx::query_scalar(sql)
        .bind(from)
        .bind(document)
        .fetch_one(&mut *tx)
        .await?)
}

pub(crate) fn products_in(d: &DocumentView) -> usize {
    let mut ids: Vec<Uuid> = d.lines.iter().map(|l| l.product_id).collect();
    ids.sort_unstable();
    ids.dedup();
    ids.len()
}

fn card(kind: &str, d: &DocumentView) -> AiCard {
    let title = if kind == "receipt" {
        "ai-card-receipt"
    } else {
        "ai-card-writeoff"
    };
    let mut details: Vec<String> = d.supplier_name.iter().cloned().collect();
    details.push(i18n::t!("ai-card-products", count = products_in(d)));
    details.push(i18n::t!("ai-card-units", count = d.total_qty));
    AiCard {
        kind: kind.into(),
        id: d.id,
        title: i18n::tr_args(
            title,
            vec![("number", i18n::arg(&d.number.map(numbering::text).unwrap_or_default()))],
        ),
        details,
    }
}

/// Сегодня в часовом поясе магазина.
async fn today(db: &Db, ctx: &Ctx) -> AppResult<String> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let offset = module_core::settings::tenant_offset(&mut tx).await?;
    Ok(chrono::Utc::now().with_timezone(&offset).format("%Y-%m-%d").to_string())
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct WriteoffLine {
    article: String,
    size: Option<String>,
    qty: i32,
    reason: String,
    comment: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct WriteoffArgs {
    comment: Option<String>,
    lines: Vec<WriteoffLine>,
}

async fn writeoff_draft(db: &Db, ctx: &Ctx, by: By<'_>, a: WriteoffArgs, found: &mut Found) -> AppResult<Value> {
    if a.lines.is_empty() {
        return Err(AppError::Validation(i18n::tr("ai-no-lines").into()));
    }
    let refs = module_catalog::services::references::load(db, ctx).await?;
    let mut lines = Vec::with_capacity(a.lines.len());
    for l in &a.lines {
        let p = one_product(db, ctx, &l.article).await?;
        let size = l.size.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let sku = match (size, p.sizes.as_slice()) {
            (None, [only]) => Some(only),
            (Some(s), all) => all.iter().find(|x| x.label.as_deref().is_some_and(|v| same(v, s))),
            _ => None,
        }
        .ok_or_else(|| AppError::Validation(i18n::t!("ai-no-size", article = p.article, size = size.unwrap_or("—"))))?;
        let reason = refs
            .reasons
            .iter()
            .find(|r| r.operation == "writeoff" && same(&r.name, &l.reason))
            .ok_or_else(|| AppError::Validation(i18n::t!("ai-no-reason", name = l.reason)))?;
        lines.push(LineInput {
            sku_id: sku.sku_id,
            qty: Some(l.qty),
            reason_id: Some(reason.id),
            reason_text: l.comment.clone(),
            comment: l.comment.clone(),
            ..LineInput::default()
        });
    }
    let input = DocumentInput {
        doc_date: today(db, ctx).await?,
        comment: Some(
            [by.mark(), a.comment]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(". "),
        )
        .filter(|c| !c.is_empty()),
        lines,
        ..DocumentInput::default()
    };
    let d = drafts::create(db, ctx, DocType::Writeoff, &input).await?;
    found.card(card("writeoff", &d));
    Ok(json!({ "created": true, "document_id": d.id, "number": d.number.map(numbering::text), "qty": d.total_qty }))
}

#[cfg(test)]
mod tests {
    use platform::Granted;

    use super::*;

    fn ctx(permissions: Vec<Permission>) -> Ctx {
        Ctx {
            tenant_id: Uuid::nil(),
            store_id: None,
            device_id: None,
            user_id: Some(Uuid::nil()),
            granted: Granted {
                permissions,
                own: vec![],
            },
            pin_free: false,
        }
    }

    #[test]
    fn every_tool_is_described() {
        for d in DEFS {
            assert!(spec(d.name).is_some(), "{}", d.name);
        }
    }

    #[test]
    fn tools_follow_permissions_and_settings() {
        let s = AssistantSettings::default();
        let names = |c: &Ctx, s: &AssistantSettings| list(c, s).into_iter().map(|t| t.name).collect::<Vec<_>>();
        assert_eq!(names(&ctx(vec![]), &s), ["search_help"]);
        let seller = ctx(vec![Permission::StockProductsView]);
        assert!(
            !names(&seller, &s)
                .iter()
                .any(|n| n.starts_with("create_") || n == "shifts")
        );
        let all = ctx(vec![Permission::StockProductsView, Permission::StockReceiptDraft]);
        let off = AssistantSettings {
            drafts_enabled: false,
            data_enabled: false,
            ..AssistantSettings::default()
        };
        assert_eq!(names(&all, &off), ["search_help"]);
        assert!(names(&all, &s).contains(&"create_receipt_draft".to_owned()));
    }

    #[test]
    fn money_is_plain_text() {
        assert_eq!(money(2_400_000), "24000");
        assert_eq!(money(-1_250_050), "-12500.50");
    }
}
