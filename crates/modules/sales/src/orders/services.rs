//! Список, карточка, создание и правка, сборка, отметка об оплате, отмена, выдача по чеку, срок хранения контактов.

use std::collections::HashMap;
use std::sync::Arc;

use chrono::NaiveDate;
use contracts::numbering;
use contracts::orders::{
    CHANNELS, DELIVERIES, OrderCancelInput, OrderCheck, OrderEvent, OrderGoods, OrderInput, OrderLineInput,
    OrderLineView, OrderPaidInput, OrderPick, OrderQuery, OrderQuote, OrderQuoteInput, OrderQuoteLine, OrderRow,
    OrderStatusInput, OrderView,
};
use domain::{Currency, Money};
use module_core::audit::{self, Action, Confirmed};
use module_core::country;
use module_core::outbox::{self, Handler};
use module_stock::services::sales as stock;
use platform::text::matches_words;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use super::repo::{self, Fields, LineRow, NewLine, NewOrder};
use crate::promos;

const CHECK_CREATED: &str = "pos.check.created";
/// Новый заказ — для уведомления сотрудникам.
const ORDER_CREATED: &str = "sales.order.created";

const MAX_LINES: usize = 100;
const MAX_QTY: i32 = 999;

const ASSEMBLING: &str = "assembling";
const ASSEMBLED: &str = "assembled";

fn refuse<T>(text: &str) -> AppResult<T> {
    Err(AppError::Validation(text.into()))
}

fn is_active(status: &str) -> bool {
    matches!(status, "new" | ASSEMBLING | ASSEMBLED)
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

fn row(r: &repo::OrderRow) -> OrderRow {
    let goods: Vec<OrderGoods> = serde_json::from_value(r.goods.clone()).unwrap_or_default();
    OrderRow {
        id: r.id,
        number: r.number,
        at: r.created_at.to_rfc3339(),
        channel: r.channel.clone(),
        contact_name: r.contact_name.clone(),
        contact_phone: r.contact_phone.clone(),
        delivery: r.delivery_kind.clone(),
        comment: r.comment.clone(),
        status: r.status.clone(),
        paid: r.paid_at.is_some(),
        payment: r.payment.clone(),
        qty: goods.iter().map(|g| g.qty).sum(),
        goods,
        total: r.total,
        short: r.short,
    }
}

pub async fn list(db: &Db, ctx: &Ctx, q: &OrderQuery) -> AppResult<Vec<OrderRow>> {
    let (from, to) = (day(q.from.as_deref())?, day(q.to.as_deref())?);
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = repo::orders(&mut tx, store, None, from, to).await?;
    tx.commit().await?;
    let set = |v: &Option<String>| v.as_deref().map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned);
    let text = set(&q.q);
    Ok(rows
        .iter()
        .map(row)
        .filter(|r| {
            text.as_deref().is_none_or(|t| fits(t, r))
                && q.channel.allows(&r.channel)
                && q.status
                    .any(|s| *s == r.status || (s == "active" && is_active(&r.status)))
                && q.paid.any(|p| match p.as_str() {
                    "yes" => matches!(r.payment.as_str(), "paid" | "part_returned"),
                    "returned" => r.payment.ends_with("returned"),
                    _ => r.payment == "unpaid",
                })
        })
        .collect())
}

/// Запрос — номер заказа, телефон (от четырёх цифр подряд) либо слова из имени и товаров.
fn fits(q: &str, r: &OrderRow) -> bool {
    let q = q.trim_start_matches('№').trim();
    if !q.chars().any(char::is_alphabetic) {
        let phone = r.contact_phone.as_deref().unwrap_or("");
        return numbering::parse(q).is_some_and(|n| numbering::matches(r.number, n))
            || country::phone_tail(q).is_some_and(|t| phone.contains(t.as_str()));
    }
    let mut words = vec![r.contact_name.as_deref().unwrap_or("")];
    words.extend(r.goods.iter().map(|g| g.name.as_str()));
    matches_words(words, q)
}

pub async fn view(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<OrderView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

async fn view_in(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<OrderView> {
    let store = ctx.device()?.store_id;
    let r = repo::orders(&mut *conn, store, Some(id), None, None)
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    let lines = repo::lines(&mut *conn, id).await?;
    let check = match (r.check_id, r.check_at) {
        (Some(id), Some(at)) => Some(OrderCheck {
            id,
            number: r.check_number,
            at: at.to_rfc3339(),
            total: r.check_total.unwrap_or(0),
        }),
        _ => None,
    };
    let history: Vec<OrderEvent> = repo::events(conn, id)
        .await?
        .into_iter()
        .map(|e| OrderEvent {
            at: e.at.to_rfc3339(),
            event: e.event,
            author: e.author,
        })
        .collect();
    Ok(OrderView {
        order: row(&r),
        customer_id: r.customer_id,
        address: r.delivery_address,
        author: r.author,
        paid_at: r.paid_at.or(r.check_at).map(|t| t.to_rfc3339()),
        discount: lines.iter().map(|l| l.discount).sum(),
        lines: lines.into_iter().map(line).collect(),
        check,
        cancel_reason: r.cancel_reason,
        history,
        version: r.version,
    })
}

fn line(l: LineRow) -> OrderLineView {
    OrderLineView {
        amount: l.price * i64::from(l.qty) - l.discount,
        id: l.id,
        sku_id: l.sku_id,
        product_id: l.product_id,
        name: l.name,
        article: l.article,
        size: l.size,
        place: l.place,
        photo_file_id: l.photo_file_id,
        qty: l.qty,
        price: l.price,
        discount: l.discount,
        promo_name: l.promo_name,
        picked: l.picked,
        have: l.have,
    }
}

/// Строки без повторов размера, с проверенным количеством.
fn merged(lines: &[OrderLineInput]) -> AppResult<Vec<OrderLineInput>> {
    let mut out: Vec<OrderLineInput> = Vec::new();
    for l in lines {
        if l.qty <= 0 {
            return refuse(i18n::tr("qty-above-zero"));
        }
        match out.iter_mut().find(|x| x.sku_id == l.sku_id) {
            Some(x) => x.qty = x.qty.saturating_add(l.qty),
            None => out.push(l.clone()),
        }
    }
    if out.is_empty() {
        return refuse(i18n::tr("order-empty"));
    }
    if out.len() > MAX_LINES || out.iter().any(|l| l.qty > MAX_QTY) {
        return Err(AppError::Validation(i18n::t!(
            "order-too-big",
            lines = MAX_LINES,
            qty = MAX_QTY
        )));
    }
    Ok(out)
}

struct Priced {
    quote: OrderQuote,
    lines: Vec<NewLine>,
    /// Размеры, которых свободно меньше, чем просят: «Туфли, 37 — свободно 1».
    missing: Vec<String>,
}

/// Цены каталога, скидки действующих акций и свободный остаток.
async fn price(conn: &mut PgConnection, ctx: &Ctx, lines: &[OrderLineInput], order: Option<Uuid>) -> AppResult<Priced> {
    let lines = merged(lines)?;
    let store = ctx.device()?.store_id;
    let code = module_core::tenants::currency(&mut *conn, ctx.tenant_id).await?;
    let cur = Currency::new(&code).map_err(|e| AppError::Internal(e.to_string()))?;
    let skus: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
    let infos: HashMap<Uuid, _> = module_catalog::sku_infos(&mut *conn, &skus)
        .await?
        .into_iter()
        .filter(|i| i.draft_doc_id.is_none())
        .map(|i| (i.sku_id, i))
        .collect();
    let mut goods = Vec::with_capacity(lines.len());
    for l in &lines {
        let Some(i) = infos.get(&l.sku_id) else {
            return refuse(i18n::tr("product-not-found"));
        };
        goods.push((i.product_id, i64::from(l.qty), i.sale_price));
    }
    let found = promos::for_goods(&mut *conn, cur, &goods).await?;
    // Свой резерв правке не мешает.
    let free = stock::free(conn, store, &skus, order).await?;
    let mut quote = OrderQuote {
        lines: Vec::with_capacity(lines.len()),
        discount: 0,
        total: 0,
    };
    let mut out = Vec::with_capacity(lines.len());
    let mut missing = Vec::new();
    for ((l, (_, qty, unit)), d) in lines.iter().zip(&goods).zip(found) {
        let amount = Money::new(*unit, cur)
            .checked_mul_qty(*qty)
            .and_then(|m| m.checked_sub(Money::new(d.discount, cur)))
            .map_err(|e| AppError::Validation(e.to_string()))?
            .amount();
        let left = free.iter().find(|f| f.sku_id == l.sku_id).map_or(0, |f| f.qty.max(0));
        if left < l.qty
            && let Some(i) = infos.get(&l.sku_id)
        {
            missing.push(i18n::t!(
                "order-free-left",
                name = i.name,
                size = i.size_label.as_deref().unwrap_or("—"),
                have = left
            ));
        }
        quote.discount += d.discount;
        quote.total += amount;
        quote.lines.push(OrderQuoteLine {
            sku_id: l.sku_id,
            qty: l.qty,
            price: *unit,
            discount: d.discount,
            promo_name: d.promo_name.clone(),
            amount,
            free: left,
        });
        out.push(NewLine {
            sku_id: l.sku_id,
            qty: l.qty,
            price: *unit,
            discount: d.discount,
            promotion_id: d.promo_id,
            promo_name: d.promo_name,
            picked: 0,
        });
    }
    Ok(Priced {
        quote,
        lines: out,
        missing,
    })
}

pub async fn quote(db: &Db, ctx: &Ctx, b: &OrderQuoteInput) -> AppResult<OrderQuote> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let p = price(&mut tx, ctx, &b.lines, b.order_id).await?;
    tx.commit().await?;
    Ok(p.quote)
}

async fn clean(conn: &mut PgConnection, b: &OrderInput) -> AppResult<Fields> {
    let text = |v: Option<&str>, max: usize, too_long: &str| {
        let v = v.map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned);
        if v.as_ref().is_some_and(|v| v.chars().count() > max) {
            return refuse(too_long);
        }
        Ok(v)
    };
    if !CHANNELS.contains(&b.channel.as_str()) {
        return refuse(i18n::tr("order-channel"));
    }
    if !DELIVERIES.contains(&b.delivery.as_str()) {
        return refuse(i18n::tr("order-delivery"));
    }
    let Some(contact_name) = text(Some(&b.contact_name), 60, i18n::tr("staff-name-length"))? else {
        return refuse(i18n::tr("order-name-required"));
    };
    let Some(contact_phone) = country::phone(Some(&b.contact_phone), i18n::tr("staff-field-phone"))? else {
        return refuse(i18n::tr("order-phone-required"));
    };
    let delivery_address = if b.delivery == "pickup" {
        None
    } else {
        let Some(a) = text(b.address.as_deref(), 300, i18n::tr("order-address-length"))? else {
            return refuse(i18n::tr("order-address-required"));
        };
        Some(a)
    };
    Ok(Fields {
        channel: b.channel.clone(),
        customer_id: repo::customer_by_phone(conn, &contact_phone).await?,
        contact_name,
        contact_phone,
        delivery_kind: b.delivery.clone(),
        delivery_address,
        comment: text(b.comment.as_deref(), 300, i18n::tr("order-comment-length"))?,
    })
}

async fn log(conn: &mut PgConnection, ctx: &Ctx, id: Uuid, action: Action, diff: Value) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "orders",
            entity_id: id,
            action,
            confirmed_by: Confirmed::None,
            diff: Some(diff),
            comment: None,
        },
    )
    .await
}

fn short(missing: &[String]) -> AppResult<()> {
    if missing.is_empty() {
        Ok(())
    } else {
        Err(AppError::Validation(i18n::t!(
            "order-not-enough",
            items = missing.join("; ")
        )))
    }
}

/// Новый заказ: товар сразу зарезервирован. Повторная отправка того же `id` возвращает уже созданный заказ.
pub async fn create(db: &Db, ctx: &Ctx, b: &OrderInput) -> AppResult<OrderView> {
    let by = ctx.user()?;
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    repo::lock_store(&mut tx, store).await?;
    if repo::exists(&mut tx, b.id).await? {
        return view_in(&mut tx, ctx, b.id).await;
    }
    let fields = clean(&mut tx, b).await?;
    let p = price(&mut tx, ctx, &b.lines, None).await?;
    short(&p.missing)?;
    let o = NewOrder {
        id: b.id,
        tenant_id: ctx.tenant_id,
        store_id: store,
        number: repo::next_number(&mut tx, ctx.tenant_id, store).await?,
        paid: b.paid,
        total: p.quote.total,
        by,
    };
    repo::insert(&mut tx, &o, &fields).await?;
    repo::replace_lines(&mut tx, ctx.tenant_id, b.id, &p.lines).await?;
    let diff = json!({ "event": "create", "number": o.number, "total": o.total, "paid": b.paid });
    log(&mut tx, ctx, b.id, Action::Create, diff).await?;
    outbox::publish(
        &mut tx,
        ctx.tenant_id,
        ORDER_CREATED,
        json!({ "order_id": b.id, "number": o.number, "store_id": store }),
    )
    .await?;
    let v = view_in(&mut tx, ctx, b.id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Заказ, который ещё можно менять, — с блокировкой.
async fn active(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<repo::OrderRow> {
    let o = repo::lock(conn, ctx.device()?.store_id, id)
        .await?
        .ok_or(AppError::NotFound)?;
    match o.status.as_str() {
        "issued" => Err(AppError::Validation(i18n::t!(
            "order-already-issued",
            no = numbering::text(o.number)
        ))),
        "cancelled" => Err(AppError::Validation(i18n::t!(
            "order-is-cancelled",
            no = numbering::text(o.number)
        ))),
        _ => Ok(o),
    }
}

/// Правка. Состав не трогали — цены прежние; поменяли — весь заказ считается заново по сегодняшним ценам и акциям.
pub async fn update(db: &Db, ctx: &Ctx, id: Uuid, b: &OrderInput) -> AppResult<OrderView> {
    let by = ctx.user()?;
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    repo::lock_store(&mut tx, store).await?;
    let old = active(&mut tx, ctx, id).await?;
    if b.version != Some(old.version) {
        return Err(AppError::Conflict(i18n::tr("order-changed-elsewhere").into()));
    }
    let fields = clean(&mut tx, b).await?;
    let before = repo::lines(&mut tx, id).await?;
    let wanted = merged(&b.lines)?;
    let same = before.len() == wanted.len()
        && before
            .iter()
            .all(|l| wanted.iter().any(|w| w.sku_id == l.sku_id && w.qty == l.qty));
    let mut total = old.total;
    if !same {
        let mut p = price(&mut tx, ctx, &wanted, Some(id)).await?;
        short(&p.missing)?;
        // Уже собранное остаётся собранным.
        for l in &mut p.lines {
            let was = before.iter().find(|x| x.sku_id == l.sku_id).map_or(0, |x| x.picked);
            l.picked = was.min(l.qty);
        }
        let ready = p.lines.iter().all(|l| l.picked == l.qty);
        total = p.quote.total;
        repo::replace_lines(&mut tx, ctx.tenant_id, id, &p.lines).await?;
        if old.status == ASSEMBLED && !ready {
            repo::set_status(&mut tx, id, ASSEMBLING, by).await?;
        }
    }
    repo::update(&mut tx, id, &fields, total, by).await?;
    let mut changes = Vec::new();
    if !same {
        let after = repo::lines(&mut tx, id).await?;
        let goods = |l: &repo::LineRow| match &l.size {
            Some(s) => format!("{} · {s}", l.name),
            None => l.name.clone(),
        };
        let qty = |list: &[repo::LineRow], sku: Uuid| list.iter().find(|l| l.sku_id == sku).map(|l| l.qty.to_string());
        for l in before
            .iter()
            .chain(after.iter().filter(|a| !before.iter().any(|b| b.sku_id == a.sku_id)))
        {
            let change = audit::Change::new("qty", qty(&before, l.sku_id), qty(&after, l.sku_id));
            changes.extend(change.map(|c| c.of(&goods(l))));
        }
    }
    changes.extend(audit::Change::new(
        "total",
        Some(old.total.to_string()),
        Some(total.to_string()),
    ));
    changes.extend(audit::Change::new(
        "channel",
        Some(old.channel.clone()),
        Some(fields.channel.clone()),
    ));
    changes.extend(audit::Change::new(
        "delivery_kind",
        Some(old.delivery_kind.clone()),
        Some(fields.delivery_kind.clone()),
    ));
    // Контакты и адрес — личные данные покупателя: только то, что они изменены.
    let private = [
        (
            "contact_name",
            old.contact_name.as_deref() != Some(fields.contact_name.as_str()),
        ),
        (
            "contact_phone",
            old.contact_phone.as_deref() != Some(fields.contact_phone.as_str()),
        ),
        ("delivery_address", old.delivery_address != fields.delivery_address),
        ("order_comment", old.comment != fields.comment),
    ];
    for (field, _) in private.iter().filter(|(_, changed)| *changed) {
        changes.extend(audit::Change::new(field, None, Some("edited".into())));
    }
    let diff = json!({ "event": "edit", "number": old.number, "total": total, "goods": !same, "changes": changes });
    log(&mut tx, ctx, id, Action::Update, diff).await?;
    if b.paid != old.paid_at.is_some() {
        pay(&mut tx, ctx, id, b.paid, by).await?;
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// «Начать сборку» и «Готов к выдаче»: готов — когда собрано всё.
pub async fn set_status(db: &Db, ctx: &Ctx, id: Uuid, b: &OrderStatusInput) -> AppResult<OrderView> {
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let old = active(&mut tx, ctx, id).await?;
    match b.status.as_str() {
        ASSEMBLING => {}
        ASSEMBLED => {
            if repo::lines(&mut tx, id).await?.iter().any(|l| l.picked < l.qty) {
                return refuse(i18n::tr("order-not-picked"));
            }
        }
        _ => return refuse(i18n::tr("order-status")),
    }
    if old.status != b.status {
        repo::set_status(&mut tx, id, &b.status, by).await?;
        log(&mut tx, ctx, id, Action::Update, json!({ "event": b.status })).await?;
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Собрано: скан коробки добавляет одну штуку, отметка строки ставит количество. Скан не того размера — отказ. Сборка
/// начинается сама с первой коробки.
pub async fn pick(db: &Db, ctx: &Ctx, id: Uuid, b: &OrderPick) -> AppResult<OrderView> {
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let old = active(&mut tx, ctx, id).await?;
    let lines = repo::lines(&mut tx, id).await?;
    let (line, picked) = match (b.code.as_deref().map(str::trim).filter(|c| !c.is_empty()), b.line_id) {
        (Some(code), _) => {
            let Some(hit) = module_catalog::lookup_barcode(&mut tx, code).await? else {
                return Err(AppError::Validation(i18n::t!("order-code-unknown", code = code)));
            };
            let Some(l) = lines.iter().find(|l| l.sku_id == hit.sku_id) else {
                return Err(AppError::Validation(i18n::t!(
                    "order-wrong-box",
                    name = hit.name,
                    size = hit.size_label.as_deref().unwrap_or("—")
                )));
            };
            if l.picked >= l.qty {
                return Err(AppError::Validation(i18n::t!(
                    "order-picked-already",
                    name = l.name,
                    size = l.size.as_deref().unwrap_or("—")
                )));
            }
            (l.id, l.picked + 1)
        }
        (None, Some(line_id)) => {
            let Some(l) = lines.iter().find(|l| l.id == line_id) else {
                return refuse(i18n::tr("order-line-missing"));
            };
            (l.id, b.picked.unwrap_or(l.qty).clamp(0, l.qty))
        }
        (None, None) => return refuse(i18n::tr("order-line-missing")),
    };
    repo::set_picked(&mut tx, line, picked).await?;
    let ready = lines.iter().all(|l| {
        if l.id == line {
            picked == l.qty
        } else {
            l.picked == l.qty
        }
    });
    if old.status == "new" || (old.status == ASSEMBLED && !ready) {
        repo::set_status(&mut tx, id, ASSEMBLING, by).await?;
        log(&mut tx, ctx, id, Action::Update, json!({ "event": ASSEMBLING })).await?;
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

async fn pay(conn: &mut PgConnection, ctx: &Ctx, id: Uuid, paid: bool, by: Uuid) -> AppResult<()> {
    repo::set_paid(conn, id, paid, by).await?;
    let event = if paid { "paid" } else { "unpaid" };
    log(conn, ctx, id, Action::Update, json!({ "event": event })).await
}

/// «Оплачен» — деньги пришли до выдачи, безналично. В кассу они не попадают: чек выдачи пробивается безналичным.
pub async fn set_paid(db: &Db, ctx: &Ctx, id: Uuid, b: &OrderPaidInput) -> AppResult<OrderView> {
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let old = active(&mut tx, ctx, id).await?;
    if old.paid_at.is_some() != b.paid {
        pay(&mut tx, ctx, id, b.paid, by).await?;
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Отмена с причиной: товар снова свободен.
pub async fn cancel(db: &Db, ctx: &Ctx, id: Uuid, b: &OrderCancelInput) -> AppResult<OrderView> {
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let old = active(&mut tx, ctx, id).await?;
    let info = module_catalog::reason_info(&mut tx, b.reason_id)
        .await?
        .filter(|r| r.operation == "order_cancel");
    let Some(info) = info else {
        return refuse(i18n::tr("reason-required"));
    };
    let own = b.text.as_deref().map(str::trim).filter(|t| !t.is_empty());
    let reason = match (info.is_other, own) {
        (true, None) => return refuse(i18n::tr("reason-own-words")),
        (true, Some(t)) if t.chars().count() > 200 => return refuse(i18n::tr("order-reason-length")),
        (true, Some(t)) => t.to_owned(),
        (false, _) => info.name,
    };
    repo::cancel(&mut tx, id, &reason, by).await?;
    let diff =
        json!({ "event": "cancel", "number": old.number, "paid": old.paid_at.is_some(), "reason_id": b.reason_id });
    log(&mut tx, ctx, id, Action::Update, diff).await?;
    let about = json!({ "order_id": id, "user_id": by });
    outbox::publish(&mut tx, ctx.tenant_id, contracts::events::ORDER_CANCELLED, about).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Подписчик шины событий: чек с заказом закрывает заказ (ТЗ §9.3).
pub fn handlers() -> Vec<Handler> {
    vec![Arc::new(|conn, event, payload| {
        Box::pin(async move {
            if event != CHECK_CREATED {
                return Ok(());
            }
            let check = payload
                .get("check_id")
                .and_then(Value::as_str)
                .and_then(|v| Uuid::parse_str(v).ok());
            if let Some(id) = check
                && let Some(i) = repo::issue_by_check(&mut *conn, id).await?
            {
                audit::record(
                    conn,
                    audit::Entry {
                        tenant_id: i.tenant_id,
                        user_id: Some(i.cashier_id),
                        device_id: Some(i.device_id),
                        entity: "orders",
                        entity_id: i.order_id,
                        action: Action::Update,
                        confirmed_by: Confirmed::None,
                        diff: Some(json!({ "event": "issued" })),
                        comment: None,
                    },
                )
                .await?;
            }
            Ok(())
        })
    })]
}

/// Данные покупателя удаляют: контакты в его заказах — тоже. Невыданный заказ сначала выдают или отменяют.
pub(crate) async fn erase_of_customer(conn: &mut PgConnection, customer: Uuid) -> AppResult<()> {
    if let Some(no) = repo::active_of(&mut *conn, customer).await? {
        return Err(AppError::Validation(i18n::t!(
            "customer-has-order",
            no = numbering::text(no)
        )));
    }
    repo::erase_of_customer(conn, customer).await
}

pub(crate) async fn has_active(conn: &mut PgConnection, customer: Uuid) -> AppResult<bool> {
    Ok(repo::active_of(conn, customer).await?.is_some())
}

/// Контакты завершённых заказов хранятся столько же, сколько данные покупателей.
pub(crate) async fn erase_expired(db: &Db) -> AppResult<()> {
    let mut tx = db.system_tx().await?;
    let list = repo::expired(&mut tx).await?;
    tx.commit().await?;
    for (tenant, id) in list {
        let mut tx = db.tenant_tx(tenant).await?;
        repo::erase(&mut tx, id).await?;
        tx.commit().await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_size_is_one_line() {
        let sku_id = Uuid::now_v7();
        let l = |qty| OrderLineInput { sku_id, qty };
        let m = merged(&[l(1), l(2)]).unwrap_or_default();
        assert_eq!((m.len(), m.first().map(|x| x.qty)), (1, Some(3)));
        assert!(merged(&[]).is_err() && merged(&[l(0)]).is_err());
    }
}
