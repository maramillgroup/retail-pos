//! Правила акций (ТЗ §7.5, §9.3; ADR-0065): проверка полей, статус, товары и цены по акции. Скидку строки чека считает
//! `domain::promo`, здесь — какие акции действуют и на какие товары.

use std::collections::HashSet;

use chrono::{NaiveDate, Utc};
use contracts::Permission;
use contracts::promos::{
    PromoEvent, PromoFinish, PromoGoods, PromoInput, PromoKind, PromoPreview, PromoPrice, PromoRow, PromoSize,
    PromoView,
};
use contracts::stock::{ProductFilter, ProductRow};
use domain::promo::{self as calc, Effect};
use domain::{Currency, Money};
use module_core::audit::{self, Action, Confirmed};
use module_core::outbox;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::json;
use sqlx::PgConnection;
use uuid::Uuid;

use super::repo::{self as r, PromoData, PromoDb};

/// Событие шины: создана акция — уведомление владельцу (ADR-0081).
const PROMO_CREATED: &str = "sales.promo.created";
const NAME_MAX: usize = 80;
/// Дней до и после дня рождения и после регистрации — по умолчанию (ТЗ §7.5).
const WINDOW_DAYS: i16 = 7;
const SIGNUP_DAYS: i16 = 30;

fn refuse<T>(message: &'static str) -> AppResult<T> {
    Err(AppError::Validation(message.into()))
}

fn kind_code(k: PromoKind) -> &'static str {
    match k {
        PromoKind::Percent => "percent",
        PromoKind::Amount => "amount",
        PromoKind::FixedPrice => "fixed_price",
        PromoKind::SecondItem => "second_item",
        PromoKind::CheckSum => "check_sum",
        PromoKind::Birthday => "birthday",
    }
}

fn kind_of(code: &str) -> AppResult<PromoKind> {
    Ok(match code {
        "percent" => PromoKind::Percent,
        "amount" => PromoKind::Amount,
        "fixed_price" => PromoKind::FixedPrice,
        "second_item" => PromoKind::SecondItem,
        "check_sum" => PromoKind::CheckSum,
        "birthday" => PromoKind::Birthday,
        other => return Err(AppError::Internal(format!("вид акции {other}"))),
    })
}

fn date(text: &str) -> AppResult<NaiveDate> {
    NaiveDate::parse_from_str(text, "%Y-%m-%d").map_err(|_| AppError::Validation(i18n::tr("promo-dates").into()))
}

/// Сегодня по часам магазина: акция начинается и кончается в его полночь.
pub(super) async fn today(conn: &mut PgConnection) -> AppResult<NaiveDate> {
    let offset = module_core::settings::tenant_offset(conn).await?;
    Ok(Utc::now().with_timezone(&offset).date_naive())
}

/// Проверенные поля: лишние для вида отбрасываются, у дня рождения подставляются сроки по умолчанию.
fn clean(b: &PromoInput) -> AppResult<PromoData> {
    let name = b.name.trim();
    if name.is_empty() || name.chars().count() > NAME_MAX {
        return refuse(i18n::tr("promo-name"));
    }
    let percent = !matches!(b.kind, PromoKind::Amount | PromoKind::FixedPrice);
    let percent_bp = match b.percent_bp {
        Some(bp) if percent && calc::percent_ok(bp) => i32::try_from(bp).ok(),
        _ if percent => return refuse(i18n::tr("promo-percent")),
        _ => None,
    };
    let money = match b.money {
        Some(m) if !percent && m > 0 => Some(m),
        _ if !percent => return refuse(i18n::tr("promo-money")),
        _ => None,
    };
    let check_from = match b.check_from {
        Some(m) if b.kind == PromoKind::CheckSum && m > 0 => Some(m),
        _ if b.kind == PromoKind::CheckSum => return refuse(i18n::tr("promo-check-from")),
        _ => None,
    };
    let birthday = b.kind == PromoKind::Birthday;
    let window_days = birthday.then(|| b.window_days.unwrap_or(WINDOW_DAYS));
    let signup_days = birthday.then(|| b.signup_days.unwrap_or(SIGNUP_DAYS));
    if window_days.is_some_and(|d| !(0..=30).contains(&d)) || signup_days.is_some_and(|d| !(0..=365).contains(&d)) {
        return refuse(i18n::tr("promo-birthday-days"));
    }
    let starts_on = date(&b.starts_on)?;
    let ends_on = b.ends_on.as_deref().map(date).transpose()?;
    if ends_on.is_some_and(|e| e < starts_on) {
        return refuse(i18n::tr("promo-dates"));
    }
    let all = b.all_products || matches!(b.kind, PromoKind::CheckSum | PromoKind::Birthday);
    if !all && b.products.is_empty() {
        return refuse(i18n::tr("promo-goods"));
    }
    Ok(PromoData {
        name: name.to_owned(),
        kind: kind_code(b.kind).to_owned(),
        percent_bp,
        money,
        check_from,
        window_days,
        signup_days,
        scope: if all { "all" } else { "items" }.to_owned(),
        starts_on,
        ends_on,
    })
}

fn status(p: &PromoDb, today: NaiveDate) -> &'static str {
    if p.archived_at.is_some() || p.ends_on.is_some_and(|e| e < today) {
        "finished"
    } else if p.starts_on > today {
        "planned"
    } else if p.ends_on.is_none() {
        "permanent"
    } else {
        "active"
    }
}

fn person(first: &str, last: Option<&str>) -> String {
    match last.and_then(|l| l.chars().next()) {
        Some(i) => format!("{first} {i}."),
        None => first.to_owned(),
    }
}

fn row(p: &PromoDb, today: NaiveDate) -> AppResult<PromoRow> {
    let text = |d: NaiveDate| d.format("%Y-%m-%d").to_string();
    Ok(PromoRow {
        id: p.id,
        name: p.name.clone(),
        kind: kind_of(&p.kind)?,
        percent_bp: p.percent_bp.map(i64::from),
        money: p.money,
        check_from: p.check_from,
        window_days: p.window_days,
        signup_days: p.signup_days,
        starts_on: text(p.starts_on),
        ends_on: p.ends_on.map(text),
        all_products: p.scope == "all",
        products: i32::try_from(p.products).unwrap_or(i32::MAX),
        status: status(p, today).to_owned(),
        author: person(&p.author_first, p.author_last.as_deref()),
        version: p.version,
    })
}

fn effect(p: &PromoData, cur: Currency) -> AppResult<Effect> {
    let bp = i64::from(p.percent_bp.unwrap_or(0));
    let money = Money::new(p.money.unwrap_or(0), cur);
    Ok(match kind_of(&p.kind)? {
        PromoKind::Percent => Effect::Percent(bp),
        PromoKind::Amount => Effect::Amount(money),
        PromoKind::FixedPrice => Effect::FixedPrice(money),
        PromoKind::SecondItem => Effect::SecondItem(bp),
        PromoKind::CheckSum => Effect::CheckSum {
            from: Money::new(p.check_from.unwrap_or(0), cur),
            percent_bp: bp,
        },
        PromoKind::Birthday => Effect::Birthday(bp),
    })
}

async fn currency(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<Currency> {
    let code = module_core::tenants::currency(conn, tenant_id).await?;
    Currency::new(&code).map_err(|e| AppError::Internal(e.to_string()))
}

/// Действующая акция и товары чека, на которые она распространяется.
pub struct ActivePromo {
    pub id: Uuid,
    pub name: String,
    pub effect: Effect,
    pub window_days: i16,
    pub signup_days: i16,
    /// `None` — все товары.
    products: Option<HashSet<Uuid>>,
}

impl ActivePromo {
    pub fn covers(&self, product: Uuid) -> bool {
        self.products.as_ref().is_none_or(|p| p.contains(&product))
    }
}

/// Акции, которые действуют сегодня на эти товары, старшие — первыми (для кассы).
pub async fn active(conn: &mut PgConnection, cur: Currency, products: &[Uuid]) -> AppResult<Vec<ActivePromo>> {
    let day = today(&mut *conn).await?;
    let found = r::active(&mut *conn, day).await?;
    let ids: Vec<Uuid> = found.iter().filter(|p| p.scope == "items").map(|p| p.id).collect();
    let items = r::items_of(conn, &ids, products).await?;
    found
        .iter()
        .map(|p| {
            Ok(ActivePromo {
                id: p.id,
                name: p.name.clone(),
                effect: effect(&p.data(), cur)?,
                window_days: p.window_days.unwrap_or(WINDOW_DAYS),
                signup_days: p.signup_days.unwrap_or(SIGNUP_DAYS),
                products: (p.scope == "items").then(|| {
                    items
                        .iter()
                        .filter(|(promo, _)| *promo == p.id)
                        .map(|(_, product)| *product)
                        .collect()
                }),
            })
        })
        .collect()
}

pub async fn list(db: &Db, ctx: &Ctx) -> AppResult<Vec<PromoRow>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let day = today(&mut tx).await?;
    let found = r::promos(&mut tx, None).await?;
    tx.commit().await?;
    found.iter().map(|p| row(p, day)).collect()
}

async fn one(conn: &mut PgConnection, id: Uuid) -> AppResult<PromoDb> {
    r::promos(conn, Some(id))
        .await?
        .into_iter()
        .next()
        .ok_or(AppError::NotFound)
}

pub async fn view(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<PromoView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let p = one(&mut tx, id).await?;
    let day = today(&mut tx).await?;
    let products = r::items(&mut tx, id).await?;
    let history = r::history(&mut tx, id).await?;
    let cur = currency(&mut tx, ctx.tenant_id).await?;
    let step = module_core::settings::numbers(&mut tx).await?.price_step();
    tx.commit().await?;

    let how = effect(&p.data(), cur)?;
    let promo = row(&p, day)?;
    let goods = goods_of(db, ctx, promo.all_products, &products)
        .await?
        .into_iter()
        .map(|g| {
            let price =
                calc::unit_price(Money::new(g.price, cur), how, step).map_err(|e| AppError::Internal(e.to_string()))?;
            Ok(PromoGoods {
                product_id: g.product_id,
                name: g.name,
                article: g.article,
                unit_code: g.unit_code,
                sizes: g
                    .sizes
                    .into_iter()
                    .map(|s| PromoSize {
                        sku_id: s.sku_id,
                        label: s.label,
                        qty: s.qty,
                    })
                    .collect(),
                qty: g.qty,
                price: g.price,
                promo_price: price.map(|m| m.amount()),
            })
        })
        .collect::<AppResult<Vec<_>>>()?;
    let days_left = match (promo.status.as_str(), p.ends_on) {
        ("finished", _) | (_, None) => None,
        (_, Some(e)) => i32::try_from((e - day.max(p.starts_on)).num_days() + 1).ok(),
    };
    Ok(PromoView {
        promo,
        days_left,
        goods,
        products,
        history: history
            .into_iter()
            .map(|e| PromoEvent {
                at: e.at.to_rfc3339(),
                action: e.event,
                employee: person(e.first_name.as_deref().unwrap_or_default(), e.last_name.as_deref()),
                confirmed_by: e.confirmed_by,
                fields: e
                    .fields
                    .and_then(|f| serde_json::from_value(f).ok())
                    .unwrap_or_default(),
            })
            .collect(),
    })
}

/// Товары акции: выбранные или, если на все товары, — те, что есть в наличии.
async fn goods_of(db: &Db, ctx: &Ctx, all: bool, products: &[Uuid]) -> AppResult<Vec<ProductRow>> {
    let filter = ProductFilter {
        stock: all.then(|| "in".to_owned()).into_iter().collect(),
        ..ProductFilter::default()
    };
    let wanted: HashSet<Uuid> = products.iter().copied().collect();
    let mut rows = module_stock::services::products::list(db, ctx, &filter).await?.rows;
    rows.retain(|g| all || wanted.contains(&g.product_id));
    Ok(rows)
}

/// Маржа по остатку с ценами акции и товары, которые станут дешевле закупочной. Ничего не сохраняет.
pub async fn preview(db: &Db, ctx: &Ctx, b: &PromoInput) -> AppResult<PromoPreview> {
    let d = clean(b)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let cur = currency(&mut tx, ctx.tenant_id).await?;
    let step = module_core::settings::numbers(&mut tx).await?.price_step();
    tx.commit().await?;
    let how = effect(&d, cur)?;
    let internal = |e: String| AppError::Internal(e);
    let (mut sales, mut costs) = (Money::zero(cur), Money::zero(cur));
    let mut below_cost = 0;
    for g in goods_of(db, ctx, d.scope == "all", &products(b, &d)).await? {
        // Без закупочной цены маржа товара неизвестна; у видов без цены за единицу скидка зависит от чека.
        let (Some(cost), true) = (g.last_cost, g.qty > 0) else {
            continue;
        };
        let price = Money::new(g.price, cur);
        let price = match calc::unit_price(price, how, step).map_err(|e| internal(e.to_string()))? {
            Some(p) => p,
            None if matches!(how, Effect::Amount(_) | Effect::FixedPrice(_) | Effect::Percent(_)) => price,
            None => {
                return Ok(PromoPreview {
                    margin_bp: None,
                    below_cost: 0,
                });
            }
        };
        let cost = Money::new(cost, cur);
        if price.amount() < cost.amount() {
            below_cost += 1;
        }
        let add = |sum: Money, one: Money| one.checked_mul_qty(i64::from(g.qty)).and_then(|m| sum.checked_add(m));
        sales = add(sales, price).map_err(|e| internal(e.to_string()))?;
        costs = add(costs, cost).map_err(|e| internal(e.to_string()))?;
    }
    Ok(PromoPreview {
        margin_bp: domain::pnl::margin_bp(sales, costs).map_err(|e| internal(e.to_string()))?,
        below_cost,
    })
}

async fn record(
    conn: &mut PgConnection,
    ctx: &Ctx,
    id: Uuid,
    action: Action,
    confirmed_by: Confirmed,
    diff: serde_json::Value,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "promotions",
            entity_id: id,
            action,
            confirmed_by,
            diff: Some(diff),
            comment: None,
        },
    )
    .await
}

fn products(b: &PromoInput, d: &PromoData) -> Vec<Uuid> {
    if d.scope == "all" {
        Vec::new()
    } else {
        b.products.clone()
    }
}

pub async fn create(db: &Db, ctx: &Ctx, b: &PromoInput) -> AppResult<PromoView> {
    let by = ctx.user()?;
    let d = clean(b)?;
    let id = Uuid::now_v7();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let day = today(&mut tx).await?;
    if d.ends_on.is_some_and(|e| e < day) {
        return refuse(i18n::tr("promo-ended"));
    }
    r::insert(&mut tx, ctx.tenant_id, id, &d, by).await?;
    r::set_items(&mut tx, ctx.tenant_id, id, &products(b, &d)).await?;
    let diff = json!({ "event": "create", "name": d.name, "kind": d.kind });
    record(&mut tx, ctx, id, Action::Create, Confirmed::None, diff).await?;
    outbox::publish(&mut tx, ctx.tenant_id, PROMO_CREATED, json!({ "promo_id": id })).await?;
    tx.commit().await?;
    view(db, ctx, id).await
}

/// Условия акции для «Истории» (ADR-0135).
fn shown(d: &r::PromoData) -> serde_json::Value {
    json!({
        "name": d.name, "percent_bp": d.percent_bp, "money": d.money, "check_from": d.check_from,
        "window_days": d.window_days, "signup_days": d.signup_days, "scope": d.scope, "starts_on": d.starts_on,
        "ends_on": d.ends_on,
    })
}

/// Правка действует сразу; пробитые чеки не меняются. Вид акции не меняется, завершённую акцию не изменить.
pub async fn update(db: &Db, ctx: &Ctx, id: Uuid, b: &PromoInput) -> AppResult<PromoView> {
    let by = ctx.user()?;
    let d = clean(b)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let old = one(&mut tx, id).await?;
    let day = today(&mut tx).await?;
    if status(&old, day) == "finished" {
        return refuse(i18n::tr("promo-finished"));
    }
    if old.kind != d.kind {
        return refuse(i18n::tr("promo-kind-fixed"));
    }
    if d.ends_on.is_some_and(|e| e < day) {
        return refuse(i18n::tr("promo-ended"));
    }
    let was = old.data();
    let mut fields: Vec<&str> = [
        ("name", was.name != d.name),
        (
            "discount",
            (was.percent_bp, was.money, was.check_from) != (d.percent_bp, d.money, d.check_from),
        ),
        (
            "birthday",
            (was.window_days, was.signup_days) != (d.window_days, d.signup_days),
        ),
        ("period", (was.starts_on, was.ends_on) != (d.starts_on, d.ends_on)),
    ]
    .into_iter()
    .filter_map(|(f, changed)| changed.then_some(f))
    .collect();
    if r::update(&mut tx, id, b.version.unwrap_or(old.version), &d, by).await? == 0 {
        return refuse(i18n::tr("promo-changed"));
    }
    if r::set_items(&mut tx, ctx.tenant_id, id, &products(b, &d)).await? > 0 || was.scope != d.scope {
        fields.push("goods");
    }
    let goods_changed = fields.contains(&"goods");
    let mut changes = audit::changes(&shown(&was), &shown(&d))?;
    if goods_changed && was.scope == d.scope {
        changes.extend(audit::Change::new("goods", None, Some("edited".into())));
    }
    // Ничего не изменили — ни версии, ни строки в истории (транзакция не сохраняется).
    if !fields.is_empty() {
        let diff = json!({ "event": "update", "fields": fields, "changes": changes });
        record(&mut tx, ctx, id, Action::Update, Confirmed::None, diff).await?;
        tx.commit().await?;
    }
    view(db, ctx, id).await
}

/// «Завершить досрочно» — с подтверждением (макет PromoView): цены сразу обычные.
pub async fn finish(db: &Db, ctx: &Ctx, id: Uuid, b: &PromoFinish) -> AppResult<PromoView> {
    let who = module_auth::confirm_by_any(
        db,
        ctx,
        Permission::SalesPromosManage,
        b.confirmation.as_ref(),
        Utc::now(),
    )
    .await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let p = one(&mut tx, id).await?;
    let day = today(&mut tx).await?;
    if status(&p, day) == "finished" || r::finish(&mut tx, id, who.user_id).await? == 0 {
        return refuse(i18n::tr("promo-finished"));
    }
    let diff = json!({ "event": "finish", "approved_by": who.user_id });
    record(&mut tx, ctx, id, Action::Update, who.by, diff).await?;
    tx.commit().await?;
    view(db, ctx, id).await
}

/// Цены по действующим акциям: самая низкая для каждого товара; без акции с ценой за единицу товара в ответе нет.
pub async fn prices(db: &Db, ctx: &Ctx, products: &[Uuid]) -> AppResult<Vec<PromoPrice>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let cur = currency(&mut tx, ctx.tenant_id).await?;
    let step = module_core::settings::numbers(&mut tx).await?.price_step();
    let promos = active(&mut tx, cur, products).await?;
    let mut out = Vec::new();
    for product in products {
        let Some((price, _)) = module_catalog::price_and_version(&mut tx, *product).await? else {
            continue;
        };
        let mut best: Option<PromoPrice> = None;
        for p in promos.iter().filter(|p| p.covers(*product)) {
            let new = calc::unit_price(Money::new(price, cur), p.effect, step)
                .map_err(|e| AppError::Internal(e.to_string()))?;
            if let Some(m) = new
                && best.as_ref().is_none_or(|b| m.amount() < b.price)
            {
                best = Some(PromoPrice {
                    product_id: *product,
                    promo_id: p.id,
                    promo_name: p.name.clone(),
                    price: m.amount(),
                });
            }
        }
        out.extend(best);
    }
    tx.commit().await?;
    Ok(out)
}
