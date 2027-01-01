//! Сценарии кассы (ТЗ §9.1; ADR-0038): права → транзакция → `domain::pos` → склад → журнал и событие.

use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use contracts::Permission;
use contracts::api::Confirmation;
use contracts::discounts::{AppliedDiscount, CartDiscount, DiscountCart, DiscountKind, DiscountLine};
use contracts::orders::OrderTerms;
use contracts::pos::{
    ApproveInput, CartLineInput, CartLineView, CashFixInput, CashMove, CashOpInput, CheckCustomer, CheckEvent,
    CheckInput, CheckLineView, CheckOrder, CheckSearch, CheckSummary, CheckView, CloseShiftInput, DeleteHeldInput,
    FiscalInput, LinkedCheck, OpenShiftInput, PaymentView, PosState, QuoteInput, QuotePromo, QuoteView,
    RemoveLineInput, ReturnInput, ReturnLineInput, ReturnQuote, ReturnQuoteInput, ShiftDetail, ShiftReport, ShiftView,
    Shortage, StaffInput, StaffOnShift, StaffPerson, ZInput,
};
use domain::pos::{self as calc, CartLine, Method, Payment, PosError};
use domain::pricing;
use domain::{Currency, Money};
use module_auth::Confirmer;
use module_core::audit::{self, Action, Confirmed};
use module_core::links;
use module_stock::services::sales::{self, ReturnLine, SaleLine};
use platform::http::{DeviceCtx, Discounts};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repo as r;

pub mod duty;
pub mod expenses;
pub mod handover;
pub mod lists;
pub mod oversold;
pub mod payees;
pub mod promos;
pub mod release;

/// Событие шины: чек проведён (ТЗ §3.6 `pos.check.created`).
const CHECK_CREATED: &str = "pos.check.created";
/// Смена закрыта (`pos.shift.closed`).
const SHIFT_CLOSED: &str = "pos.shift.closed";
const MAX_LINES: usize = 200;

fn name(first: Option<String>, last: Option<String>) -> String {
    match (first, last.as_deref().and_then(|l| l.chars().next())) {
        (Some(f), Some(i)) => format!("{f} {i}."),
        (Some(f), None) => f,
        (None, _) => String::new(),
    }
}

/// «65 000 ₸», с тиынами — «65 000,50 ₸» (для текста ошибки).
fn tenge(v: i64) -> String {
    let sign = if v < 0 { "−" } else { "" };
    let v = v.abs();
    let whole = (v / 100).to_string();
    let mut out = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i).is_multiple_of(3) {
            out.push('\u{a0}');
        }
        out.push(c);
    }
    let minor = v % 100;
    if minor > 0 {
        out.push_str(&format!(",{minor:02}"));
    }
    format!("{sign}{out}\u{a0}₸")
}

fn pos_err(e: PosError) -> AppError {
    AppError::Validation(match e {
        PosError::Empty => i18n::tr("receipt-empty").into(),
        PosError::QtyNotPositive => i18n::tr("qty-above-zero").into(),
        PosError::NegativePrice => i18n::tr("price-below-zero").into(),
        PosError::BadDiscount => i18n::tr("discount-line-range").into(),
        PosError::PaymentsMismatch => i18n::tr("payments-mismatch").into(),
        PosError::CashShort => i18n::tr("received-less").into(),
        PosError::PaymentNotPositive => i18n::tr("payment-above-zero").into(),
        PosError::Money(m) => m.to_string(),
    })
}

async fn currency(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<Currency> {
    let code = module_core::tenants::currency(conn, tenant_id).await?;
    Currency::new(&code).map_err(|e| AppError::Internal(e.to_string()))
}

async fn record(
    conn: &mut PgConnection,
    ctx: &Ctx,
    entity: &'static str,
    id: Uuid,
    action: Action,
    confirmed: Confirmed,
    diff: serde_json::Value,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity,
            entity_id: id,
            action,
            confirmed_by: confirmed,
            diff: Some(diff),
            comment: None,
        },
    )
    .await
}

async fn shift_view(conn: &mut PgConnection, s: r::ShiftRow) -> AppResult<ShiftView> {
    let sums = r::shift_sums(conn, s.id).await?;
    let cash_now = s.cash_start + sums.sales_cash - sums.returns_cash + sums.cash_in - sums.cash_out;
    Ok(ShiftView {
        overdue: r::overdue(conn, s.id).await?.is_some(),
        id: s.id,
        number: s.number,
        opened_at: s.opened_at.to_rfc3339(),
        opened_by: name(Some(s.opened_by_first), s.opened_by_last),
        status: s.status,
        cash_start: s.cash_start,
        cash_now,
        sales_count: i32::try_from(sums.sales_count).unwrap_or(i32::MAX),
        sales_total: sums.sales_total,
        returns_total: sums.returns_total,
    })
}

/// Продавец чека для показа; у общего чека вместо имени — «Общая продажа» (ADR-0080).
fn seller_text(shared: bool, first: Option<String>, last: Option<String>) -> Option<String> {
    if shared {
        return Some(i18n::tr("shared-sale").to_owned());
    }
    first.map(|f| name(Some(f), last))
}

fn summary(c: r::SummaryRow) -> CheckSummary {
    // У отложенного общего чека продавца нет: способ продажи решается при оплате.
    let seller = seller_text(c.shared && c.status != "held", c.seller_first, c.seller_last);
    CheckSummary {
        id: c.id,
        kind: c.kind,
        number: c.number,
        at: c.at.to_rfc3339(),
        status: c.status,
        items: i32::try_from(c.items).unwrap_or(i32::MAX),
        first: c.first,
        returnable: c.returnable,
        total: c.total,
        cashier: name(Some(c.cashier_first), c.cashier_last),
        seller,
        pay: c.pay,
    }
}

/// Смену не закроют, пока идёт операция (ADR-0141): закрыть её могли и с другого устройства. См. [`r::hold_open`].
async fn hold(conn: &mut PgConnection, shift: Uuid, alone: bool) -> AppResult<()> {
    match r::hold_open(conn, shift, alone).await? {
        true => Ok(()),
        false => Err(AppError::NoShift(i18n::tr("shift-closed-meanwhile").into())),
    }
}

/// Открытая смена, в которой работает это устройство, — для продажи, возврата, кассовых операций.
async fn need_shift(conn: &mut PgConnection, ctx: &Ctx) -> AppResult<r::ShiftRow> {
    let device = ctx.device()?.device_id;
    if let Some(s) = r::open_shift(conn, device).await? {
        return Ok(s);
    }
    Err(AppError::NoShift(match handover::moved_away(conn, device).await? {
        Some((number, computer)) => i18n::t!(
            "shift-moved-away",
            number = contracts::numbering::text(number),
            name = computer
        ),
        None => i18n::tr("shift-not-open").into(),
    }))
}

/// Смена для продаж и возвратов: вчерашнюю сначала закрывают с пересчётом наличных (ADR-0129).
async fn need_today_shift(conn: &mut PgConnection, ctx: &Ctx) -> AppResult<r::ShiftRow> {
    let shift = need_shift(conn, ctx).await?;
    match r::overdue(conn, shift.id).await? {
        Some(day) => Err(AppError::Validation(i18n::t!(
            "shift-overdue",
            number = contracts::numbering::text(shift.number),
            day = day
        ))),
        None => Ok(shift),
    }
}

/// Касса сейчас (ТЗ §9.1): смена, кто на смене, отложенные чеки, размен прошлой смены.
pub async fn state(db: &Db, ctx: &Ctx) -> AppResult<PosState> {
    let device = ctx.device()?.device_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let s = state_in(&mut tx, device, ctx.device()?.store_id).await?;
    tx.commit().await?;
    Ok(s)
}

/// Правило деления для нового чека: общие продажи — между теми, кто вправе продавать (замечание 704). Прежние чеки несут
/// `day` и `month` и делятся между всеми работавшими.
fn share_rule(share_by: Option<&str>) -> Option<&'static str> {
    match share_by? {
        "month" => Some("month_sellers"),
        _ => Some("day_sellers"),
    }
}

async fn state_in(conn: &mut PgConnection, device: Uuid, store: Uuid) -> AppResult<PosState> {
    let cash_suggested = r::last_cash_next(conn, device).await?;
    let inventory = sales::inventory_running(conn, store).await?;
    let share_by = module_core::settings::sales(conn).await?.share_by;
    let shared_sales = share_by.is_some();
    let Some(s) = r::open_shift(conn, device).await? else {
        return Ok(PosState {
            shift: None,
            staff: Vec::new(),
            held: Vec::new(),
            cash_suggested,
            inventory,
            elsewhere: handover::elsewhere(conn, device, store).await?,
            offline: links::cut_off(conn, store).await?,
            shared_sales,
        });
    };
    let id = s.id;
    let staff = r::staff(conn, id)
        .await?
        .into_iter()
        .map(|st| StaffOnShift {
            user_id: st.user_id,
            name: name(Some(st.first_name), st.last_name),
            role_name: st.role_name,
            started_at: st.started_at.to_rfc3339(),
        })
        .collect();
    let held = r::shift_checks(conn, id, true)
        .await?
        .into_iter()
        .map(summary)
        .collect();
    Ok(PosState {
        shift: Some(shift_view(conn, s).await?),
        staff,
        held,
        cash_suggested,
        inventory,
        elsewhere: Vec::new(),
        offline: false,
        shared_sales,
    })
}

/// Открытие смены: наличные на начало, вошедший — на смене (ТЗ §9.1). На кассе одна открытая смена; общую уже открыли на
/// другом устройстве — вошедший начинает работать в ней (ADR-0141).
pub async fn open_shift(db: &Db, ctx: &Ctx, input: &OpenShiftInput) -> AppResult<PosState> {
    if input.cash_start.is_some_and(|c| c < 0) {
        return Err(AppError::Validation(i18n::tr("shift-start-cash").into()));
    }
    let by = ctx.user()?;
    let d = ctx.device()?;
    let now = Utc::now();
    // Другие сотрудники из окна открытия смены — каждый своим бейджем или PIN (ADR-0041).
    let mut crew = Vec::with_capacity(input.staff.len());
    for c in &input.staff {
        let who = module_auth::confirm_by_any(db, ctx, Permission::PosSell, Some(c), now).await?;
        if who.user_id != by && !crew.iter().any(|w: &Confirmer| w.user_id == who.user_id) {
            crew.push(who);
        }
    }
    let confirmed = confirm_opt(db, ctx, Permission::PosShiftOpenClose, input.confirmation.as_ref(), now).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    r::lock_register(&mut tx, d.device_id).await?;
    if let Some(open) = r::open_shift(&mut tx, d.device_id).await? {
        if open.device_id == d.device_id {
            return Err(AppError::Validation(i18n::tr("shift-already-open").into()));
        }
        // Во вчерашнюю не отмечают: её сначала закрывают (ADR-0129).
        if r::overdue(&mut tx, open.id).await?.is_none() {
            hold(&mut tx, open.id, true).await?;
            crew.insert(
                0,
                Confirmer {
                    by: Confirmed::None,
                    user_id: by,
                },
            );
            for who in &crew {
                r::lock_person(&mut tx, who.user_id).await?;
                if !r::on_shift(&mut tx, open.id, who.user_id).await? && r::sells(&mut tx, who.user_id).await? {
                    mark(&mut tx, ctx, open.id, who, now).await?;
                }
            }
        }
        let s = state_in(&mut tx, d.device_id, d.store_id).await?;
        tx.commit().await?;
        return Ok(s);
    }
    // Первая смена кассы — с нуля: размен вносят после открытия.
    let cash_start = match input.cash_start {
        Some(c) => c,
        None => r::last_cash_next(&mut tx, d.device_id).await?.unwrap_or(0),
    };
    let id = Uuid::now_v7();
    let number = r::next_number(&mut tx, ctx.tenant_id, d.store_id, "shift").await?;
    r::insert_shift(
        &mut tx,
        id,
        ctx.tenant_id,
        d.store_id,
        d.device_id,
        number,
        now,
        by,
        cash_start,
    )
    .await?;
    let opener = module_auth::Confirmer {
        by: Confirmed::None,
        user_id: by,
    };
    if duty::come_here(&mut tx, ctx, id, &opener, now).await? {
        r::start_staff(&mut tx, ctx.tenant_id, id, by, now, "pin").await?;
    }
    // Кассу открыл тот, кто не продаёт: на смене он всё равно есть (ADR-0128).
    if r::till_of(&mut tx, by).await?.is_none() && !r::has_duty(&mut tx, by).await? {
        r::start_duty(&mut tx, ctx.tenant_id, by, now, "pin").await?;
    }
    for who in &crew {
        if !duty::come_here(&mut tx, ctx, id, who, now).await? {
            return Err(AppError::Validation(i18n::tr("seller-on-other-pos").into()));
        }
        r::start_staff(&mut tx, ctx.tenant_id, id, who.user_id, now, who.by.as_str()).await?;
        duty::started(&mut tx, ctx, id, who).await?;
    }
    duty::join_till(&mut tx, ctx, id, now).await?;
    record(
        &mut tx,
        ctx,
        "shifts",
        id,
        Action::Create,
        confirmed.by,
        serde_json::json!({ "number": number, "cash_start": cash_start }),
    )
    .await?;
    let about = serde_json::json!({ "shift_id": id });
    module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::SHIFT_OPENED, about).await?;
    let s = state_in(&mut tx, d.device_id, d.store_id).await?;
    tx.commit().await?;
    Ok(s)
}

/// Кто это — по бейджу или PIN сотрудника с правом продажи; ничего не меняет (ADR-0041: «✓ Имя» в окне открытия
/// смены, бейдж в поле скана выбирает продавца).
pub async fn identify(db: &Db, ctx: &Ctx, input: &StaffInput) -> AppResult<StaffPerson> {
    let who =
        module_auth::confirm_by_any(db, ctx, Permission::PosSell, input.confirmation.as_ref(), Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let p = r::person(&mut tx, who.user_id).await?.ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(StaffPerson {
        user_id: who.user_id,
        name: name(Some(p.first_name), p.last_name),
        role_name: p.role_name,
    })
}

/// «Отметить сотрудника» на смене бейджем или PIN-кодом (ТЗ §9.1 «На смене»). Без подтверждения отмечается вошедший: кто
/// он, программа уже знает (ADR-0113). Отметка с прошлого дня при общих
/// продажах за день заменяется новой (замечание 601).
pub async fn add_staff(db: &Db, ctx: &Ctx, input: &StaffInput) -> AppResult<PosState> {
    let now = Utc::now();
    let who = match &input.confirmation {
        Some(_) => module_auth::confirm_by_any(db, ctx, Permission::PosSell, input.confirmation.as_ref(), now).await?,
        None => module_auth::Confirmer {
            by: Confirmed::None,
            user_id: ctx.user()?,
        },
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let shift = need_today_shift(&mut tx, ctx).await?;
    r::lock_person(&mut tx, who.user_id).await?;
    hold(&mut tx, shift.id, true).await?;
    mark(&mut tx, ctx, shift.id, &who, now).await?;
    let s = state_in(&mut tx, ctx.device()?.device_id, ctx.device()?.store_id).await?;
    tx.commit().await?;
    Ok(s)
}

/// Отметить сотрудника в кассе.
async fn mark(
    conn: &mut PgConnection,
    ctx: &Ctx,
    shift: Uuid,
    who: &module_auth::Confirmer,
    now: chrono::DateTime<Utc>,
) -> AppResult<()> {
    if r::on_shift(conn, shift, who.user_id).await? {
        return Err(AppError::Validation(i18n::tr("seller-already-on").into()));
    }
    if !duty::come_here(conn, ctx, shift, who, now).await? {
        return Err(AppError::Validation(i18n::tr("seller-on-other-pos").into()));
    }
    r::start_staff(conn, ctx.tenant_id, shift, who.user_id, now, duty::stored(who.by)).await?;
    duty::started(conn, ctx, shift, who).await
}

/// «Окончание работы» сотрудника на смене: подтверждает он сам, другого снимает сотрудник с правом (ADR-0098).
/// Последний уходит только вместе с закрытием смены (замечание 903).
pub async fn end_staff(db: &Db, ctx: &Ctx, user_id: Uuid, input: &StaffInput) -> AppResult<PosState> {
    let who = module_auth::confirm_by_self_or(
        db,
        ctx,
        user_id,
        Permission::PosShiftStaffEnd,
        input.confirmation.as_ref(),
        i18n::tr("staff-end-not-self"),
    )
    .await?;
    let now = Utc::now();
    let device = ctx.device()?.device_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let shift = need_shift(&mut tx, ctx).await?;
    if duty::only_one(&mut tx, shift.id, user_id).await? {
        return Err(AppError::Validation(i18n::tr("staff-end-last").into()));
    }
    leave_shift(&mut tx, ctx, shift.id, user_id, now, &who).await?;
    let s = state_in(&mut tx, device, ctx.device()?.store_id).await?;
    tx.commit().await?;
    Ok(s)
}

async fn leave_shift(
    conn: &mut PgConnection,
    ctx: &Ctx,
    shift: Uuid,
    user_id: Uuid,
    at: chrono::DateTime<Utc>,
    who: &module_auth::Confirmer,
) -> AppResult<()> {
    if r::end_staff(conn, shift, Some(user_id), at).await? == 0 {
        return Err(AppError::Validation(i18n::tr("seller-not-on").into()));
    }
    record(
        conn,
        ctx,
        "shift_staff",
        shift,
        Action::Update,
        who.by,
        serde_json::json!({ "user_id": user_id, "ended": true, "ended_by": who.user_id }),
    )
    .await
}

/// Корзина по расчёту сервера; `applied` — откуда скидка каждой строки.
struct Priced {
    view: QuoteView,
    applied: Vec<AppliedDiscount>,
    order: Option<OrderTerms>,
}

impl Priced {
    /// Строки, где действует ручная скидка: только ей нужно подтверждение.
    fn by_hand(&self) -> Vec<&CartLineView> {
        let manual = |a: &AppliedDiscount| a.kind == Some(DiscountKind::Manual);
        let lines = self.view.lines.iter().zip(&self.applied);
        lines.filter(|(_, a)| manual(a)).map(|(l, _)| l).collect()
    }
}

/// Чей чек, нажата ли скидка ко дню рождения и какой заказ онлайн выдают.
#[derive(Default)]
struct Buyer {
    customer_id: Option<Uuid>,
    birthday: bool,
    order_id: Option<Uuid>,
}

/// Цены из каталога, скидки (акции считает `sales`), итог, нехватка остатка.
async fn price(
    conn: &mut PgConnection,
    ctx: &Ctx,
    discounts: &Discounts,
    cur: Currency,
    lines: &[CartLineInput],
    buyer: Buyer,
) -> AppResult<Priced> {
    if buyer.birthday && !ctx.granted.has(Permission::PosDiscountBirthday) {
        return Err(AppError::Forbidden);
    }
    if lines.len() > MAX_LINES {
        return Err(AppError::Validation(i18n::t!("receipt-lines-max", max = MAX_LINES)));
    }
    let store = ctx.device()?.store_id;
    let skus: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
    let infos = module_catalog::sku_infos(&mut *conn, &skus).await?;
    // Скидка процентом — до целого тенге или тиына по «Числам и округлению» (ADR-0033).
    let step = module_core::settings::numbers(&mut *conn).await?.price_step();
    let mut asked = Vec::with_capacity(lines.len());
    for l in lines {
        let info = infos
            .iter()
            .find(|i| i.sku_id == l.sku_id && i.draft_doc_id.is_none())
            .ok_or_else(|| AppError::Validation(i18n::tr("product-not-found").into()))?;
        let price = Money::new(info.sale_price, cur);
        let discount = match l.discount_bp {
            Some(bp) => pricing::percent_discount(price, i64::from(l.qty), bp, step)
                .map_err(|_| AppError::Validation(i18n::tr("discount-percent-range").into()))?,
            None => Money::new(l.discount, cur),
        };
        asked.push((
            info.product_id,
            CartLine {
                qty: i64::from(l.qty),
                price,
                discount,
            },
        ));
    }
    let mut cart: Vec<CartLine> = asked.iter().map(|(_, l)| *l).collect();
    // Количество и ручные скидки проверены до акций.
    calc::price_cart(cur, &cart).map_err(pos_err)?;
    let ask = DiscountCart {
        currency: cur.as_str().to_owned(),
        step,
        lines: asked
            .iter()
            .zip(lines)
            .map(|((product_id, l), line)| DiscountLine {
                sku_id: line.sku_id,
                product_id: *product_id,
                qty: l.qty,
                price: l.price.amount(),
                manual: l.discount.amount(),
            })
            .collect(),
        customer_id: buyer.customer_id,
        birthday: buyer.birthday,
        store_id: store,
        order_id: buyer.order_id,
    };
    let CartDiscount {
        lines: applied,
        birthday,
        order,
    } = discounts.apply(&mut *conn, &ask).await?;
    if applied.len() != cart.len() {
        return Err(AppError::Internal("скидок не столько, сколько строк".into()));
    }
    for (l, a) in cart.iter_mut().zip(&applied) {
        l.discount = Money::new(a.discount, cur);
        if let Some(price) = a.price {
            l.price = Money::new(price, cur);
        }
    }
    let totals = calc::price_cart(cur, &cart).map_err(pos_err)?;
    let short = sales::shortages(
        conn,
        store,
        &lines.iter().map(|l| (l.sku_id, l.qty)).collect::<Vec<_>>(),
        buyer.order_id,
    )
    .await?;
    let stock = sales::free(conn, store, &skus, buyer.order_id).await?;
    let needed = ask
        .lines
        .iter()
        .zip(&cart)
        .map(|(asked, l)| pricing::percent_needed(l.price, asked.qty, asked.manual, step))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| AppError::Validation(i18n::tr("discount-percent-range").into()))?;
    let views = lines
        .iter()
        .zip(&totals.lines)
        .zip(&applied)
        .zip(ask.lines.iter().zip(&cart).zip(&needed))
        .map(|(((l, p), a), ((asked, priced), needed))| {
            let info = infos.iter().find(|i| i.sku_id == l.sku_id);
            let free = stock.iter().find(|f| f.sku_id == l.sku_id);
            CartLineView {
                sku_id: l.sku_id,
                product_id: info.map(|i| i.product_id).unwrap_or_default(),
                name: info.map(|i| i.name.clone()).unwrap_or_default(),
                article: info.map(|i| i.article.clone()).unwrap_or_default(),
                factory_article: info.and_then(|i| i.factory_article.clone()),
                size_label: info.and_then(|i| i.size_label.clone()),
                barcode: None,
                qty: l.qty,
                price: priced.price.amount(),
                discount: p.discount.amount(),
                discount_kind: a.kind.map(|k| k.code().to_owned()),
                promo_name: a.promo_name.clone(),
                amount: p.amount.amount(),
                unit_code: info.map(|i| i.unit_code.clone()).unwrap_or_default(),
                stock: free.map_or(0, |f| f.qty),
                reserved: free.map_or(0, |f| f.reserved),
                manual: asked.manual,
                manual_bp: i32::try_from(*needed).unwrap_or(i32::MAX),
                confirm: false,
                // Цена дня заказа есть только у товара заказа.
                prepaid: a.price.is_some() && order.as_ref().is_some_and(|o| o.paid),
            }
        })
        .collect();
    let shortages = short
        .into_iter()
        .map(|s| {
            let info = infos.iter().find(|i| i.sku_id == s.sku_id);
            Shortage {
                sku_id: s.sku_id,
                name: info.map(|i| i.name.clone()).unwrap_or_default(),
                size_label: info.and_then(|i| i.size_label.clone()),
                have: s.have,
                need: s.need,
                reserved: s.reserved,
            }
        })
        .collect();
    let mut promos: Vec<QuotePromo> = Vec::new();
    for a in &applied {
        let (Some(id), Some(name)) = (a.promo_id, &a.promo_name) else {
            continue;
        };
        match promos.iter_mut().find(|p| p.id == id) {
            Some(p) => p.discount += a.discount,
            None => promos.push(QuotePromo {
                id,
                name: name.clone(),
                discount: a.discount,
            }),
        }
    }
    let due = totals.total.amount() - order.as_ref().filter(|o| o.paid).map_or(0, |o| o.total);
    Ok(Priced {
        view: QuoteView {
            lines: views,
            promos,
            birthday,
            order: order.as_ref().map(|o| CheckOrder {
                id: o.id,
                number: o.number,
                paid: o.paid,
                total: o.total,
            }),
            subtotal: totals.subtotal.amount(),
            discount_total: totals.discount_total.amount(),
            total: totals.total.amount(),
            shortages,
            change: None,
            card_rest: None,
            due: due.max(0),
            terminal: due.max(0),
        },
        applied,
        order,
    })
}

/// Расчёт корзины — для экрана: суммы, скидки, итог, остатки (ADR-0038 п. 9).
pub async fn quote(db: &Db, ctx: &Ctx, discounts: &Discounts, input: &QuoteInput) -> AppResult<QuoteView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let cur = currency(&mut tx, ctx.tenant_id).await?;
    let buyer = Buyer {
        customer_id: input.customer_id,
        birthday: input.birthday,
        order_id: input.order_id,
    };
    let priced = price(&mut tx, ctx, discounts, cur, &input.lines, buyer).await?;
    let known = match input.check_id {
        Some(id) => r::approvals(&mut tx, id).await?,
        None => Vec::new(),
    };
    let waiting: Vec<Uuid> = signed_discounts(&mut tx, ctx, &known, &priced.by_hand(), cur)
        .await?
        .pending
        .iter()
        .map(|l| l.sku_id)
        .collect();
    let mut q = priced.view;
    for l in &mut q.lines {
        l.confirm = waiting.contains(&l.sku_id);
    }
    tx.commit().await?;
    // Окно оплаты: сдача с полученного и остаток картой — тоже сервер (ADR-0038 п. 9).
    let cash = input.cash_part.unwrap_or(q.total);
    if let Some(given) = input.cash_given {
        q.change = (given >= cash).then_some(given - cash);
    }
    if let Some(part) = input.cash_part {
        if part < 0 || part > q.total {
            return Err(AppError::Validation(i18n::tr("cash-part-range").into()));
        }
        q.card_rest = Some(q.total - part);
        q.terminal = (q.due - part).max(0);
    }
    Ok(q)
}

/// № фискального чека внешней кассы после оплаты (ADR-0038 п. 6): вписать или исправить.
pub async fn set_fiscal(db: &Db, ctx: &Ctx, id: Uuid, input: &FiscalInput) -> AppResult<CheckView> {
    let fiscal = input.fiscal_number.as_deref().map(str::trim).filter(|f| !f.is_empty());
    if fiscal.is_some_and(|f| f.chars().count() > 60) {
        return Err(AppError::Validation(i18n::tr("fiscal-no-length").into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let c = r::check(&mut tx, id)
        .await?
        .filter(|c| Some(c.store_id) == ctx.store_id && c.status != "held")
        .ok_or(AppError::NotFound)?;
    let was: Option<String> = sqlx::query_scalar("SELECT fiscal_number FROM pos_checks WHERE id = $1")
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    r::set_fiscal(&mut tx, id, fiscal).await?;
    let change = audit::Change::new("fiscal_number", was, fiscal.map(str::to_owned));
    record(
        &mut tx,
        ctx,
        "pos_checks",
        id,
        Action::Update,
        Confirmed::None,
        serde_json::json!({ "number": c.number, "fiscal_number": fiscal, "changes": change.as_slice() }),
    )
    .await?;
    tx.commit().await?;
    view(db, ctx, id).await
}

/// Товар убрали из набираемого чека с подтверждением сотрудника на кассе: сам чек ещё на компьютере, остаётся запись.
pub async fn remove_line(db: &Db, ctx: &Ctx, input: &RemoveLineInput) -> AppResult<()> {
    let given = Some(&input.confirmation);
    let who = module_auth::confirm_or_asked(db, ctx, Permission::PosLineRemove, given, Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    module_auth::spend_ask(&mut tx, given, None).await?;
    let items = logged_items(&mut tx, &[(input.sku_id, input.qty, None)]).await?;
    let diff = serde_json::json!({ "removed_sku": input.sku_id, "qty": input.qty, "approved_by": who.user_id, "items": items });
    record(&mut tx, ctx, "pos_checks", input.check_id, Action::Delete, who.by, diff).await?;
    tx.commit().await?;
    Ok(())
}

/// Товары для «Истории» (ADR-0135): чека с ними может и не быть — отложенный продолжат или удалят.
async fn logged_items(
    conn: &mut PgConnection,
    lines: &[(Uuid, i32, Option<i64>)],
) -> AppResult<Vec<serde_json::Value>> {
    let skus: Vec<Uuid> = lines.iter().map(|(s, ..)| *s).collect();
    let infos = module_catalog::sku_infos(conn, &skus).await?;
    Ok(lines
        .iter()
        .filter_map(|(sku, qty, sum)| {
            let i = infos.iter().find(|i| i.sku_id == *sku)?;
            let name = match &i.size_label {
                Some(size) => format!("{} · {size}", i.name),
                None => i.name.clone(),
            };
            Some(serde_json::json!({ "name": name, "qty": qty, "unit": i.unit_code, "sum": sum }))
        })
        .collect())
}

async fn confirm_opt(
    db: &Db,
    ctx: &Ctx,
    permission: Permission,
    c: Option<&Confirmation>,
    now: DateTime<Utc>,
) -> AppResult<Confirmer> {
    module_auth::confirm_by_any(db, ctx, permission, c, now).await
}

/// Наибольшая скидка на строку, которую может подтвердить сотрудник: предел из его карточки (ADR-0055) с тем же
/// округлением, что у скидки процентом. 0 — скидка выключена.
async fn discount_limits(
    conn: &mut PgConnection,
    user_id: Uuid,
    lines: &[&CartLineView],
    cur: Currency,
) -> AppResult<Vec<i64>> {
    let bp = module_auth::discount_max_bp(&mut *conn, user_id).await?.unwrap_or(0);
    let step = module_core::settings::numbers(&mut *conn).await?.price_step();
    lines
        .iter()
        .map(|l| {
            let price = Money::new(l.price, cur);
            let max = pricing::percent_discount(price, i64::from(l.qty), i64::from(bp), step)
                .map_err(|_| AppError::Validation(i18n::tr("discount-percent-range").into()))?;
            // Округление не поднимает предел выше суммы строки.
            Ok(max.amount().min(l.price * i64::from(l.qty)))
        })
        .collect()
}

/// Скидка больше предела подтвердившего — отказ с его пределом.
async fn check_discount_limit(
    conn: &mut PgConnection,
    who: &Confirmer,
    lines: &[&CartLineView],
    cur: Currency,
) -> AppResult<()> {
    let limits = discount_limits(&mut *conn, who.user_id, lines, cur).await?;
    if lines.iter().zip(&limits).all(|(l, max)| l.discount <= *max) {
        return Ok(());
    }
    // Свой предел превышен без кода — нужен другой сотрудник (ADR-0119).
    if who.by == Confirmed::None {
        return Err(AppError::ConfirmRequired);
    }
    let bp = module_auth::discount_max_bp(conn, who.user_id).await?.unwrap_or(0);
    let percent = if bp % 100 == 0 {
        (bp / 100).to_string()
    } else {
        format!("{},{:02}", bp / 100, bp % 100).trim_end_matches('0').to_owned()
    };
    Err(AppError::Validation(i18n::t!(
        "discount-above-limit",
        percent = percent
    )))
}

/// Скидки этого размера сотрудник даёт без PIN-кода (ADR-0142).
async fn small_enough(conn: &mut PgConnection, ctx: &Ctx, user_id: Uuid, lines: &[&CartLineView]) -> AppResult<bool> {
    let free = module_auth::discount_alone_bp(conn, ctx, user_id).await?;
    Ok(free.is_some_and(|free| lines.iter().all(|l| l.manual_bp <= free)))
}

/// Что с подтверждением ручных скидок чека.
struct SignedDiscounts<'a> {
    /// Скидки, которые ещё никто не подтвердил, а сам вошедший дать не может.
    pending: Vec<&'a CartLineView>,
    /// Кто отвечает за остальные: подтвердивший, а без кода — вошедший.
    by: Option<Confirmer>,
    /// Подтверждение было, но товара в чеке стало меньше.
    again: bool,
}

/// Ручную скидку ставят сразу, а подтверждают один раз на чек, перед оплатой (ADR-0142). Готова та строка, которую уже
/// подтвердил сотрудник с достаточным пределом, и та, что роль разрешает вошедшему без кода.
async fn signed_discounts<'a>(
    conn: &mut PgConnection,
    ctx: &Ctx,
    known: &[r::ApprovalRow],
    lines: &[&'a CartLineView],
    cur: Currency,
) -> AppResult<SignedDiscounts<'a>> {
    let mut out = SignedDiscounts {
        pending: Vec::new(),
        by: None,
        again: false,
    };
    if lines.is_empty() {
        return Ok(out);
    }
    let me = ctx.user()?;
    let mine = discount_limits(&mut *conn, me, lines, cur).await?;
    for (l, my_max) in lines.iter().zip(mine) {
        let was = known.iter().find(|a| a.kind == DISCOUNT && a.sku_id == l.sku_id);
        if let Some(a) = was.filter(|a| l.discount <= a.discount) {
            // Пар стало меньше — та же сумма может превысить предел подтвердившего.
            let limits = discount_limits(&mut *conn, a.approved_by, &[*l], cur).await?;
            let by = confirmed(a);
            // Дана без кода — размер, до которого его не спрашивают, действует и для оставшихся пар.
            let free = by != Confirmed::None || small_enough(&mut *conn, ctx, a.approved_by, &[*l]).await?;
            if free && limits.iter().all(|max| l.discount <= *max) {
                if out.by.as_ref().is_none_or(|b| b.by == Confirmed::None) {
                    out.by = Some(Confirmer {
                        by,
                        user_id: a.approved_by,
                    });
                }
                continue;
            }
            out.again = true;
        }
        if l.discount <= my_max && small_enough(&mut *conn, ctx, me, &[*l]).await? {
            out.by.get_or_insert(Confirmer {
                by: Confirmed::None,
                user_id: me,
            });
            continue;
        }
        out.pending.push(*l);
    }
    Ok(out)
}

const DISCOUNT: &str = "discount";
const NO_STOCK: &str = "no_stock";

/// Ручная скидка или продажа без остатка — подтверждение до применения (замечания 424, 434): бейдж или PIN-код и право
/// проверяются здесь, а чек потом проходит без них. PIN-код не хранится.
pub async fn approve(db: &Db, ctx: &Ctx, discounts: &Discounts, input: &ApproveInput) -> AppResult<()> {
    let (kind, permission) = match input.kind.as_str() {
        DISCOUNT => (DISCOUNT, Permission::PosDiscountManual),
        NO_STOCK => (NO_STOCK, Permission::PosSellNoStock),
        _ => return Err(AppError::Validation(i18n::tr("approval-kind").into())),
    };
    let now = Utc::now();
    let given = Some(&input.confirmation);
    let who = match module_auth::confirm_or_asked(db, ctx, permission, given, now).await {
        // Без кода — ещё не отказ: небольшую скидку роль разрешает и так, размер проверяется ниже (ADR-0142).
        Err(AppError::ConfirmRequired) if kind == DISCOUNT => Confirmer {
            by: Confirmed::None,
            user_id: ctx.user()?,
        },
        other => other?,
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    need_shift(&mut tx, ctx).await?;
    let cur = currency(&mut tx, ctx.tenant_id).await?;
    let buyer = Buyer {
        order_id: input.order_id,
        ..Buyer::default()
    };
    let mut q = price(&mut tx, ctx, discounts, cur, &input.lines, buyer).await?.view;
    if kind == DISCOUNT && q.lines.iter().any(|l| l.prepaid) {
        return Err(AppError::Validation(i18n::tr("order-paid-discount").into()));
    }
    // Подтверждают ту скидку, которую просят, даже если сейчас на товаре больше акция: она может закончиться раньше чека.
    for l in &mut q.lines {
        l.discount = l.manual;
    }
    if kind == DISCOUNT {
        if who.by == Confirmed::None
            && !small_enough(&mut tx, ctx, who.user_id, &q.lines.iter().collect::<Vec<_>>()).await?
        {
            return Err(AppError::ConfirmRequired);
        }
        check_discount_limit(&mut tx, &who, &q.lines.iter().collect::<Vec<_>>(), cur).await?;
    }
    let sum = if kind == DISCOUNT {
        q.lines.iter().map(|l| l.discount).sum()
    } else {
        q.lines.iter().map(|l| l.amount).sum()
    };
    module_auth::spend_ask(&mut tx, given, Some(sum)).await?;
    for l in &q.lines {
        r::approve(
            &mut tx,
            ctx.tenant_id,
            &r::NewApproval {
                check_id: input.check_id,
                kind,
                sku_id: l.sku_id,
                qty: l.qty,
                discount: l.discount,
                approved_by: who.user_id,
                confirmed_by: who.by.as_str(),
                at: now,
            },
        )
        .await?;
    }
    let lines: Vec<serde_json::Value> = q
        .lines
        .iter()
        .map(|l| serde_json::json!({ "sku_id": l.sku_id, "qty": l.qty, "discount": l.discount }))
        .collect();
    record(
        &mut tx,
        ctx,
        "pos_approvals",
        input.check_id,
        Action::Create,
        who.by,
        serde_json::json!({ "kind": kind, "approved_by": who.user_id, "lines": lines }),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Подтверждение в магазине выключено — в истории чека его и нет (замечание 1029).
fn confirmed(a: &r::ApprovalRow) -> Confirmed {
    match a.confirmed_by.as_str() {
        "badge" => Confirmed::Badge,
        "none" => Confirmed::None,
        _ => Confirmed::Pin,
    }
}

/// Кто подтвердил заранее, если подтверждены все товары (`matches` — подходит ли запись товару).
fn approved_by<T>(
    approvals: &[r::ApprovalRow],
    items: &[T],
    matches: impl Fn(&T, &r::ApprovalRow) -> bool,
) -> Option<Confirmer> {
    let found: Vec<&r::ApprovalRow> = items
        .iter()
        .map(|i| approvals.iter().find(|a| matches(i, a)))
        .collect::<Option<_>>()?;
    found.first().map(|a| Confirmer {
        by: confirmed(a),
        user_id: a.approved_by,
    })
}

/// Полная инвентаризация останавливает продажи и возвраты до проведения (ТЗ §7.1, решение владельца 23.12.2026).
async fn not_counting(conn: &mut PgConnection, store: Uuid) -> AppResult<()> {
    if let Some(n) = sales::inventory_running(conn, store).await? {
        return Err(AppError::Validation(i18n::t!(
            "sale-inventory-running",
            n = contracts::numbering::text(n)
        )));
    }
    Ok(())
}

/// Кто и когда набрал отложенный чек (ADR-0061): программу закрыли, и чек отправляет тот, кто вошёл следующим. Неизвестный
/// сотрудник или время из будущего — вошедший и сейчас.
async fn typed(
    conn: &mut PgConnection,
    input: &CheckInput,
    cashier: Uuid,
    now: DateTime<Utc>,
) -> AppResult<(Uuid, DateTime<Utc>)> {
    let by = match input.typed_by {
        Some(u) if module_auth::role_name(conn, u).await?.is_some() => u,
        _ => cashier,
    };
    let at = input
        .typed_at
        .as_deref()
        .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
        .map_or(now, |t| t.with_timezone(&Utc).min(now));
    Ok((by, at))
}

/// Сколько чего в чеке: одинаковые строки складываются, порядок не важен.
fn totals(rows: impl IntoIterator<Item = (Uuid, i32)>) -> BTreeMap<Uuid, i64> {
    let mut out = BTreeMap::new();
    for (id, qty) in rows.into_iter().filter(|(_, qty)| *qty != 0) {
        *out.entry(id).or_insert(0) += i64::from(qty);
    }
    out
}

/// Ответ на оплату потерялся, и чек прислали снова. Тот же чек — повтор, а изменённый проведённым не считается:
/// иначе деньги приняты за один товар, а записан другой (замечание 1101).
async fn same_sale(conn: &mut PgConnection, done: &r::CheckHead, input: &CheckInput) -> AppResult<()> {
    let lines = r::lines(conn, done.id).await?;
    let mut same =
        totals(lines.iter().map(|l| (l.sku_id, l.qty))) == totals(input.lines.iter().map(|l| (l.sku_id, l.qty)));
    if same && !input.hold {
        let paid = r::payments(conn, done.id).await?;
        same = ["cash", "card"].iter().all(|m| {
            let was: i64 = paid.iter().filter(|p| p.method == *m).map(|p| p.amount).sum();
            let now: i64 = input.payments.iter().filter(|p| p.method == *m).map(|p| p.amount).sum();
            was == now
        });
    }
    if same {
        return Ok(());
    }
    Err(AppError::AlreadyPosted(i18n::t!(
        "check-already-posted",
        no = done.number.map(contracts::numbering::text).unwrap_or_default(),
        sum = tenge(done.total)
    )))
}

/// Чек продажи (ТЗ §9.1): оплата проверена сервером, товар списан по партиям, событие — в outbox. Повторная
/// отправка того же `id` возвращает уже проведённый чек (ADR-0038 п. 2). `hold` — отложенный чек без оплаты.
pub async fn create_check(db: &Db, ctx: &Ctx, discounts: &Discounts, input: &CheckInput) -> AppResult<CheckView> {
    let cashier = ctx.user()?;
    let d = ctx.device()?;
    let now = Utc::now();
    {
        let mut tx = db.tenant_tx(ctx.tenant_id).await?;
        if let Some(done) = r::check(&mut tx, input.id).await?.filter(|c| c.status != "held") {
            same_sale(&mut tx, &done, input).await?;
            tx.commit().await?;
            return view(db, ctx, input.id).await;
        }
        tx.commit().await?;
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if !input.hold {
        not_counting(&mut tx, d.store_id).await?;
    }
    // Отложить набранное можно и на вчерашней смене: её закрытие спросит об отложенных чеках.
    let shift = match input.hold {
        true => need_shift(&mut tx, ctx).await?,
        false => need_today_shift(&mut tx, ctx).await?,
    };
    // Кто не отмечен на смене, не продаёт (замечание 429); отложить набранное можно и после «Окончания работы».
    if !input.hold && !r::on_shift(&mut tx, shift.id, cashier).await? {
        return Err(AppError::Validation(i18n::tr("cashier-not-on-shift").into()));
    }
    let cur = currency(&mut tx, ctx.tenant_id).await?;
    let customer_id = r::known_customer(&mut tx, input.customer_id).await?;
    let buyer = Buyer {
        customer_id,
        birthday: input.birthday,
        order_id: input.order_id,
    };
    let priced = match price(&mut tx, ctx, discounts, cur, &input.lines, buyer).await {
        // Заказ успели отменить или изменить: набранное не теряется, откладывается обычным чеком.
        Err(AppError::Validation(_)) if input.hold && input.order_id.is_some() => {
            let buyer = Buyer {
                customer_id,
                birthday: input.birthday,
                order_id: None,
            };
            price(&mut tx, ctx, discounts, cur, &input.lines, buyer).await?
        }
        other => other?,
    };
    let q = &priced.view;
    if let Some(o) = priced.order.as_ref().filter(|o| !o.started && !input.hold) {
        return Err(AppError::Validation(i18n::t!(
            "order-no-goods",
            no = contracts::numbering::text(o.number)
        )));
    }
    if let Some(o) = priced.order.as_ref().filter(|o| o.paid && !input.hold) {
        let card: i64 = input
            .payments
            .iter()
            .filter(|p| p.method == "card")
            .map(|p| p.amount)
            .sum();
        if !o.complete {
            return Err(AppError::Validation(i18n::t!(
                "order-paid-complete",
                no = contracts::numbering::text(o.number)
            )));
        }
        if card < o.total {
            return Err(AppError::Validation(i18n::t!(
                "order-paid-card",
                no = contracts::numbering::text(o.number),
                sum = tenge(o.total)
            )));
        }
    }
    // Продавец обязателен, когда на смене двое и больше; один — он и продавец (ADR-0043, замечание 317). Отложенный чек
    // не теряется, если продавец уже закончил работу: продавца выберут заново.
    // Общие продажи (ADR-0080): продавца нет, даже если его прислали.
    let share_by = module_core::settings::sales(&mut tx).await?.share_by;
    let seller_id = match input.seller_id {
        _ if share_by.is_some() => None,
        Some(s) if r::staff(&mut tx, shift.id).await?.iter().any(|p| p.user_id == s) => Some(s),
        _ if input.hold => None,
        Some(_) => return Err(AppError::Validation(i18n::tr("seller-from-shift").into())),
        None => {
            let staff = r::staff(&mut tx, shift.id).await?;
            match staff.as_slice() {
                [one] => Some(one.user_id),
                [] => None,
                _ => {
                    return Err(AppError::Validation(i18n::tr("seller-choose").into()));
                }
            }
        }
    };
    let fiscal = input.fiscal_number.as_deref().map(str::trim).filter(|f| !f.is_empty());
    if fiscal.is_some_and(|f| f.chars().count() > 60) {
        return Err(AppError::Validation(i18n::tr("fiscal-no-length").into()));
    }
    // Ручная скидка и нехватка остатка — только с подтверждением сотрудника с правом (ADR-0038 п. 5 и 8): заранее в окне
    // (ADR-0054) или вместе с чеком.
    let mut discounted_by: Option<Confirmer> = None;
    let mut approved: Option<Confirmer> = None;
    let discounted = priced.by_hand();
    if !input.hold && !(discounted.is_empty() && q.shortages.is_empty()) {
        let known = r::approvals(&mut tx, input.id).await?;
        let signed = signed_discounts(&mut tx, ctx, &known, &discounted, cur).await?;
        tx.commit().await?;
        discounted_by = signed.by;
        if !signed.pending.is_empty() {
            let who = confirm_opt(
                db,
                ctx,
                Permission::PosDiscountManual,
                input.discount_confirmation.as_ref(),
                now,
            )
            .await
            .map_err(|e| match e {
                AppError::ConfirmRequired if signed.again => AppError::Validation(i18n::tr("discount-again").into()),
                other => other,
            })?;
            let mut tx = db.tenant_tx(ctx.tenant_id).await?;
            check_discount_limit(&mut tx, &who, &signed.pending, cur).await?;
            tx.commit().await?;
            discounted_by = Some(who);
        }
        if !q.shortages.is_empty() {
            approved = approved_by(&known, &q.shortages, |s, a| {
                a.kind == NO_STOCK && a.sku_id == s.sku_id && a.qty == s.need
            });
            if approved.is_none() {
                let names: Vec<String> = q
                    .shortages
                    .iter()
                    .map(|s| {
                        i18n::t!(
                            "name-with-size",
                            name = s.name,
                            size = s.size_label.as_deref().unwrap_or("—")
                        )
                    })
                    .collect();
                let by = input.no_stock_confirmation.as_ref();
                approved = Some(
                    confirm_opt(db, ctx, Permission::PosSellNoStock, by, now)
                        .await
                        .map_err(|e| match e {
                            AppError::ConfirmRequired => {
                                AppError::Validation(i18n::t!("stock-missing-confirm", items = names.join("; ")))
                            }
                            other => other,
                        })?,
                );
            }
        }
        tx = db.tenant_tx(ctx.tenant_id).await?;
    }
    let settled = if input.hold {
        None
    } else {
        let payments: Vec<Payment> = input
            .payments
            .iter()
            .map(|p| {
                let method = match p.method.as_str() {
                    "cash" => Ok(Method::Cash),
                    "card" => Ok(Method::Card),
                    _ => Err(AppError::Validation(i18n::tr("payment-method-values").into())),
                }?;
                Ok(Payment {
                    method,
                    amount: Money::new(p.amount, cur),
                    cash_given: p.cash_given.map(|g| Money::new(g, cur)),
                })
            })
            .collect::<AppResult<_>>()?;
        Some(calc::settle(cur, Money::new(q.total, cur), &payments).map_err(pos_err)?)
    };
    let number = if input.hold {
        None
    } else {
        Some(r::next_number(&mut tx, ctx.tenant_id, d.store_id, "check").await?)
    };
    let (typed_by, typed_at) = if input.hold {
        typed(&mut tx, input, cashier, now).await?
    } else {
        (cashier, now)
    };
    // Пока шла оплата, заказ могли выдать или отменить на другой кассе.
    if let Some(o) = priced.order.as_ref().filter(|_| !input.hold)
        && !r::order_waits(&mut tx, o.id).await?
    {
        return Err(AppError::Validation(i18n::t!(
            "order-closed-meanwhile",
            no = contracts::numbering::text(o.number)
        )));
    }
    hold(&mut tx, shift.id, false).await?;
    // Продолженный отложенный чек: прежняя запись заменяется в той же транзакции — при ошибке он остаётся отложенным.
    let continued = r::delete_held(&mut tx, input.id).await? > 0;
    // Отложенные чеки общие (ADR-0141): его тем временем продолжили или удалили на другом устройстве.
    // Отложить набранное можно и тогда: оно не теряется.
    if input.resumed && !continued && !input.hold {
        return Err(AppError::Conflict(i18n::tr("held-taken").into()));
    }
    r::insert_check(
        &mut tx,
        &r::NewCheck {
            id: input.id,
            tenant_id: ctx.tenant_id,
            store_id: d.store_id,
            shift_id: shift.id,
            device_id: d.device_id,
            kind: "sale",
            number,
            at: typed_at,
            status: if input.hold { "held" } else { "paid" },
            cashier_id: typed_by,
            seller_id,
            share_by: share_rule(share_by.as_deref()),
            original_check_id: None,
            return_reason_id: None,
            return_reason_text: None,
            subtotal: q.subtotal,
            discount_total: q.discount_total,
            total: q.total,
            fiscal_number: fiscal,
            currency: cur.as_str(),
            customer_id,
            order_id: priced.order.as_ref().map(|o| o.id),
            channel: priced.order.as_ref().map_or("store", |o| o.channel.as_str()),
        },
    )
    .await?;
    if let Some(customer) = customer_id
        && !input.hold
        && priced.applied.iter().any(|a| a.kind == Some(DiscountKind::Birthday))
    {
        discounts.birthday_used(&mut tx, customer).await?;
    }
    let short: Vec<Uuid> = q.shortages.iter().map(|s| s.sku_id).collect();
    let mut sale_lines = Vec::with_capacity(q.lines.len());
    for (i, l) in q.lines.iter().enumerate() {
        let id = Uuid::now_v7();
        let no_stock = short.contains(&l.sku_id);
        r::insert_line(
            &mut tx,
            ctx.tenant_id,
            input.id,
            &r::NewLine {
                id,
                line_no: i16::try_from(i + 1).unwrap_or(i16::MAX),
                sku_id: l.sku_id,
                qty: l.qty,
                price: l.price,
                discount: l.discount,
                discount_kind: priced.applied.get(i).and_then(|a| a.kind).map(DiscountKind::code),
                promotion_id: priced.applied.get(i).and_then(|a| a.promo_id),
                amount: l.amount,
                original_line_id: None,
                no_stock_approved_by: if no_stock {
                    approved.as_ref().map(|a| a.user_id)
                } else {
                    None
                },
            },
        )
        .await?;
        sale_lines.push(SaleLine {
            line_id: id,
            sku_id: l.sku_id,
            qty: l.qty,
            allow_negative: no_stock && approved.is_some(),
        });
    }
    if input.hold {
        let lines: Vec<_> = q.lines.iter().map(|l| (l.sku_id, l.qty, Some(l.amount))).collect();
        let items = logged_items(&mut tx, &lines).await?;
        let diff = serde_json::json!({ "event": "hold", "total": q.total, "items": items });
        record(
            &mut tx,
            ctx,
            "pos_checks",
            input.id,
            Action::Update,
            Confirmed::None,
            diff,
        )
        .await?;
    }
    if let Some(s) = settled {
        if s.cash.amount() > 0 {
            let given = input
                .payments
                .iter()
                .filter(|p| p.method == "cash")
                .find_map(|p| p.cash_given);
            r::insert_payment(
                &mut tx,
                ctx.tenant_id,
                input.id,
                "cash",
                s.cash.amount(),
                given,
                Some(s.change.amount()),
            )
            .await?;
        }
        if s.card.amount() > 0 {
            r::insert_payment(&mut tx, ctx.tenant_id, input.id, "card", s.card.amount(), None, None).await?;
        }
        for (line, cost) in sales::issue_sale(&mut tx, ctx, d.store_id, input.id, now, cur, &sale_lines).await? {
            r::set_line_cost(&mut tx, line, cost).await?;
        }
        r::set_cost_total(&mut tx, input.id).await?;
        record(
            &mut tx,
            ctx,
            "pos_checks",
            input.id,
            Action::Create,
            discounted_by.as_ref().map_or(Confirmed::None, |c| c.by),
            serde_json::json!({
                "number": number, "total": q.total, "discount_total": q.discount_total,
                "discount_by": discounted_by.as_ref().map(|c| c.user_id),
                "no_stock": short, "no_stock_approved_by": approved.as_ref().map(|a| a.user_id), "was_held": continued,
            }),
        )
        .await?;
        module_core::outbox::publish(
            &mut tx,
            ctx.tenant_id,
            CHECK_CREATED,
            serde_json::json!({ "check_id": input.id, "kind": "sale", "number": number, "store_id": d.store_id,
                "shift_id": shift.id, "total": q.total }),
        )
        .await?;
    }
    tx.commit().await?;
    view(db, ctx, input.id).await
}

/// Удаление товара из чека — с подтверждением («PIN-код» роли или право у другого, ADR-0119): отложенный чек тогда
/// удаляется тоже с подтверждением (замечание 618).
async fn removal_confirmed(
    db: &Db,
    ctx: &Ctx,
    confirmation: Option<&Confirmation>,
    done_before: bool,
) -> AppResult<Option<Confirmer>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let needs = module_auth::needs_pin(&mut tx, ctx, Permission::PosLineRemove).await?;
    tx.commit().await?;
    if !needs || (done_before && confirmation.is_none()) {
        return Ok(None);
    }
    module_auth::confirm_by_any(db, ctx, Permission::PosLineRemove, confirmation, Utc::now())
        .await
        .map(Some)
}

/// «Продолжить» отложенный чек. Отложен на другом устройстве — он переходит сюда под новым id: если там его тоже
/// продолжат, две продажи не сотрут друг друга, а здесь второй раз его уже не найти (ADR-0141).
pub async fn resume(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<CheckView> {
    let device = ctx.device()?.device_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let held = r::held_device(&mut tx, id, ctx.device()?.store_id)
        .await?
        .ok_or_else(|| AppError::Conflict(i18n::tr("held-taken").into()))?;
    let id = match held == device {
        true => id,
        false => handover::renew_one(&mut tx, id, device).await?,
    };
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Отложенный чек убрать (ТЗ §9.1). Все его товары уже убраны из чека с подтверждением — второго не нужно.
pub async fn delete_held(db: &Db, ctx: &Ctx, id: Uuid, input: &DeleteHeldInput) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let held = r::check(&mut tx, id)
        .await?
        .filter(|c| c.status == "held" && Some(c.store_id) == ctx.store_id)
        .ok_or(AppError::NotFound)?;
    let emptied = r::held_emptied(&mut tx, id).await?;
    let lines: Vec<_> = r::lines(&mut tx, id)
        .await?
        .iter()
        .map(|l| (l.sku_id, l.qty, Some(l.amount)))
        .collect();
    let items = logged_items(&mut tx, &lines).await?;
    tx.commit().await?;
    let who = removal_confirmed(db, ctx, input.confirmation.as_ref(), emptied).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if r::delete_held(&mut tx, id).await? == 0 {
        return Err(AppError::NotFound);
    }
    let by = who.as_ref().map_or(Confirmed::None, |w| w.by);
    let diff = serde_json::json!({ "held_deleted": held.total, "approved_by": who.as_ref().map(|w| w.user_id), "items": items });
    record(&mut tx, ctx, "pos_checks", id, Action::Delete, by, diff).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn view(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<CheckView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

async fn view_in(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<CheckView> {
    let c = r::check(conn, id)
        .await?
        .filter(|c| c.store_id == ctx.store_id.unwrap_or_default())
        .ok_or(AppError::NotFound)?;
    let lines = r::lines(conn, id).await?;
    let payments = r::payments(conn, id).await?;
    let returns = r::returns_of(conn, id).await?;
    let history = r::history(conn, id).await?;
    let order = r::order_of(conn, id).await?;
    let change = payments.iter().filter_map(|p| p.change).sum();
    let shared = c.share_by.is_some();
    let shared_with = if shared && c.status != "held" {
        r::shared_with(conn, id).await?
    } else {
        Vec::new()
    };
    Ok(CheckView {
        order,
        id: c.id,
        kind: c.kind,
        number: c.number,
        at: c.at.to_rfc3339(),
        status: c.status,
        shift_id: c.shift_id,
        shift_number: c.shift_number,
        device: c.device,
        cashier: name(Some(c.cashier_first), c.cashier_last),
        seller: seller_text(shared, c.seller_first, c.seller_last),
        seller_id: c.seller_id,
        shared,
        shared_with,
        customer: c.customer_id.map(|id| CheckCustomer {
            id,
            name: c.customer_first.map(|f| name(Some(f), c.customer_last)),
        }),
        lines: lines
            .into_iter()
            .map(|l| CheckLineView {
                id: l.id,
                sku_id: l.sku_id,
                product_id: l.product_id,
                name: l.name,
                article: l.article,
                factory_article: l.factory_article,
                size_label: l.size_label,
                barcode: l.barcode,
                qty: l.qty,
                price: l.price,
                discount: l.discount_amount,
                discount_kind: l.discount_kind,
                promo_name: l.promo_name,
                amount: l.amount,
                returned_qty: l.returned_qty,
            })
            .collect(),
        payments: payments
            .into_iter()
            .map(|p| PaymentView {
                method: p.method,
                amount: p.amount,
                cash_given: p.cash_given,
                change: p.change,
            })
            .collect(),
        subtotal: c.subtotal,
        discount_total: c.discount_total,
        total: c.total,
        change,
        fiscal_number: c.fiscal_number,
        original_number: c.original_number,
        original_check_id: c.original_check_id,
        return_reason: c.return_reason,
        returns: returns
            .into_iter()
            .map(|x| LinkedCheck {
                id: x.id,
                number: x.number,
                at: x.at.to_rfc3339(),
                total: x.total,
            })
            .collect(),
        history: history.into_iter().map(event).collect(),
    })
}

fn event(e: r::EventRow) -> CheckEvent {
    let action = match (e.action.as_str(), e.kind.as_deref()) {
        ("create", Some("return")) => "return",
        ("create", _) => "sale",
        ("print", _) => "copy",
        _ => "fiscal",
    };
    CheckEvent {
        at: e.at.to_rfc3339(),
        action: action.to_owned(),
        employee: name(e.first_name, e.last_name),
        confirmed_by: e.confirmed_by,
        comment: e.fiscal_number.map(|n| format!("№ {n}")),
    }
}

/// «Печать копии» — строкой в «Историю» чека (замечание 420).
pub async fn printed(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let c = r::check(&mut tx, id)
        .await?
        .filter(|c| Some(c.store_id) == ctx.store_id && c.status != "held")
        .ok_or(AppError::NotFound)?;
    record(
        &mut tx,
        ctx,
        "pos_checks",
        id,
        Action::Print,
        Confirmed::None,
        serde_json::json!({ "number": c.number }),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// История чеков текущей смены (ТЗ §9.1).
pub async fn shift_checks(db: &Db, ctx: &Ctx) -> AppResult<Vec<CheckSummary>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let shift = need_shift(&mut tx, ctx).await?;
    let list = r::shift_checks(&mut tx, shift.id, false)
        .await?
        .into_iter()
        .map(summary)
        .collect();
    tx.commit().await?;
    Ok(list)
}

/// Что возвращают: строки с суммами, итог и сколько из него наличными и картой.
struct ReturnPlan<'a> {
    rows: Vec<(&'a r::LineRow, i32, Money)>,
    total: Money,
    cash: i64,
    card: i64,
}

/// Суммы возврата: количество ≤ продано − возвращено; деньги — тем же способом, что продажа: сначала карта (за вычетом
/// уже возвращённого на неё), остаток — наличными.
async fn plan_return<'a>(
    conn: &mut PgConnection,
    cur: Currency,
    sale_id: Uuid,
    sold: &'a [r::LineRow],
    lines: &[ReturnLineInput],
) -> AppResult<ReturnPlan<'a>> {
    if lines.iter().all(|l| l.qty <= 0) {
        return Err(AppError::Validation(i18n::tr("return-choose-lines").into()));
    }
    let mut rows = Vec::new();
    let mut total = Money::zero(cur);
    for l in lines.iter().filter(|l| l.qty > 0) {
        let s = sold
            .iter()
            .find(|s| s.id == l.line_id)
            .ok_or_else(|| AppError::Validation(i18n::tr("return-line-missing").into()))?;
        let left = calc::returnable(i64::from(s.qty), i64::from(s.returned_qty));
        if i64::from(l.qty) > left {
            return Err(AppError::Validation(i18n::t!(
                "return-line-max",
                name = s.name,
                size = s.size_label.as_deref().unwrap_or("—"),
                left = left
            )));
        }
        let amount = calc::return_amount(
            Money::new(s.amount, cur),
            i64::from(s.qty),
            i64::from(s.returned_qty),
            i64::from(l.qty),
        )
        .map_err(pos_err)?;
        total = total
            .checked_add(amount)
            .map_err(|e| AppError::Internal(e.to_string()))?;
        rows.push((s, l.qty, amount));
    }
    let paid = r::payments(conn, sale_id).await?;
    let card_paid: i64 = paid.iter().filter(|p| p.method == "card").map(|p| p.amount).sum();
    let card_left = (card_paid - r::returned_by_card(conn, sale_id).await?).max(0);
    let card = total.amount().min(card_left);
    Ok(ReturnPlan {
        rows,
        total,
        cash: total.amount() - card,
        card,
    })
}

/// Чек продажи этого магазина — для возврата.
async fn sale_of(conn: &mut PgConnection, store_id: Uuid, id: Uuid) -> AppResult<r::CheckHead> {
    r::check(conn, id)
        .await?
        .filter(|c| c.kind == "sale" && c.status != "held" && c.store_id == store_id)
        .ok_or_else(|| AppError::Validation(i18n::tr("sale-receipt-not-found").into()))
}

/// Без связи — возврат только по чекам этого компьютера: по чужому чеку товар могли уже вернуть там (вопрос 130).
async fn sold_here_or_online(conn: &mut PgConnection, d: &DeviceCtx, sale: &r::CheckHead) -> AppResult<()> {
    if sale.device_id != d.device_id && module_core::links::cut_off(conn, d.store_id).await? {
        return Err(AppError::Validation(i18n::tr("return-other-register").into()));
    }
    Ok(())
}

/// Наличные в кассе по учёту: размен, продажи, возвраты, внесения и изъятия.
fn in_till(shift: &r::ShiftRow, sums: &r::ShiftSums) -> i64 {
    shift.cash_start + sums.sales_cash - sums.returns_cash + sums.cash_in - sums.cash_out
}

/// Суммы возврата по способам — в окне, до подтверждения (замечание 417).
pub async fn quote_return(db: &Db, ctx: &Ctx, input: &ReturnQuoteInput) -> AppResult<ReturnQuote> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let cur = currency(&mut tx, ctx.tenant_id).await?;
    let sale = sale_of(&mut tx, store, input.original_check_id).await?;
    sold_here_or_online(&mut tx, &ctx.device()?, &sale).await?;
    let sold = r::lines(&mut tx, sale.id).await?;
    let plan = plan_return(&mut tx, cur, sale.id, &sold, &input.lines).await?;
    let in_till = match r::open_shift(&mut tx, ctx.device()?.device_id).await? {
        Some(shift) => {
            let sums = r::shift_sums(&mut tx, shift.id).await?;
            Some(in_till(&shift, &sums))
        }
        None => None,
    };
    let q = ReturnQuote {
        in_till,
        total: plan.total.amount(),
        cash: plan.cash,
        card: plan.card,
    };
    tx.commit().await?;
    Ok(q)
}

/// Возврат по чеку (ТЗ §9.1): количество ≤ продано − уже возвращено; PIN; деньги — тем же способом оплаты; наличных
/// в кассе достаточно; товар — в партии продажи.
pub async fn return_check(db: &Db, ctx: &Ctx, input: &ReturnInput) -> AppResult<CheckView> {
    let cashier = ctx.user()?;
    let d = ctx.device()?;
    let now = Utc::now();
    {
        let mut tx = db.tenant_tx(ctx.tenant_id).await?;
        if let Some(done) = r::check(&mut tx, input.id).await? {
            let sent = totals(input.lines.iter().map(|l| (l.line_id, l.qty)));
            if done.original_check_id != Some(input.original_check_id)
                || totals(r::returned_lines(&mut tx, done.id).await?) != sent
            {
                return Err(AppError::AlreadyPosted(i18n::t!(
                    "return-already-posted",
                    no = done.number.map(contracts::numbering::text).unwrap_or_default(),
                    sum = tenge(done.total)
                )));
            }
            tx.commit().await?;
            return view(db, ctx, input.id).await;
        }
        tx.commit().await?;
    }
    let given = input.confirmation.as_ref();
    let who = module_auth::confirm_or_asked(db, ctx, Permission::PosReturn, given, now).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let shift = need_today_shift(&mut tx, ctx).await?;
    hold(&mut tx, shift.id, true).await?;
    not_counting(&mut tx, d.store_id).await?;
    let cur = currency(&mut tx, ctx.tenant_id).await?;
    let sale = sale_of(&mut tx, d.store_id, input.original_check_id).await?;
    sold_here_or_online(&mut tx, &d, &sale).await?;
    let reason = r::reason_of(&mut tx, input.reason_id, "return")
        .await?
        .ok_or_else(|| AppError::Validation(i18n::tr("return-reason-required").into()))?;
    let reason_text = input.reason_text.as_deref().map(str::trim).filter(|t| !t.is_empty());
    if reason == "другое" && reason_text.is_none() {
        return Err(AppError::Validation(i18n::tr("reason-own-words").into()));
    }
    let sold = r::lines(&mut tx, sale.id).await?;
    let ReturnPlan {
        rows,
        total,
        cash,
        card,
    } = plan_return(&mut tx, cur, sale.id, &sold, &input.lines).await?;
    module_auth::spend_ask(&mut tx, given, Some(total.amount())).await?;
    // Предел возврата у подтвердившего (ADR-0119): выше — разрешает другой сотрудник.
    if let Some(max) = module_auth::return_max(&mut tx, who.user_id).await?
        && total.amount() > max
    {
        return Err(if who.by == Confirmed::None {
            AppError::ConfirmRequired
        } else {
            AppError::Validation(i18n::t!("return-above-limit", sum = tenge(max)))
        });
    }
    let sums = r::shift_sums(&mut tx, shift.id).await?;
    let have = in_till(&shift, &sums);
    if cash > have {
        return Err(AppError::Validation(i18n::t!(
            "return-no-cash",
            have = tenge(have),
            need = tenge(cash)
        )));
    }
    // Возврат — своя серия номеров (замечание 276).
    let number = r::next_number(&mut tx, ctx.tenant_id, d.store_id, "return").await?;
    let fiscal = input.fiscal_number.as_deref().map(str::trim).filter(|f| !f.is_empty());
    r::insert_check(
        &mut tx,
        &r::NewCheck {
            id: input.id,
            tenant_id: ctx.tenant_id,
            store_id: d.store_id,
            shift_id: shift.id,
            device_id: d.device_id,
            kind: "return",
            number: Some(number),
            at: now,
            status: "paid",
            cashier_id: cashier,
            // Возврат — на продавца исходного чека (замечание 428).
            seller_id: sale.seller_id,
            share_by: sale.share_by.as_deref(),
            original_check_id: Some(sale.id),
            return_reason_id: Some(input.reason_id),
            return_reason_text: reason_text,
            subtotal: total.amount(),
            discount_total: 0,
            total: total.amount(),
            fiscal_number: fiscal,
            currency: cur.as_str(),
            customer_id: sale.customer_id,
            order_id: None,
            channel: "store",
        },
    )
    .await?;
    let mut back = Vec::with_capacity(rows.len());
    for (i, (s, qty, amount)) in rows.iter().enumerate() {
        let id = Uuid::now_v7();
        let earlier = r::earlier_returns(&mut tx, s.id).await?;
        // Строка возврата: цена — сумма возврата на единицу; без скидки — сумма уже за вычетом скидки продажи.
        let price = amount.amount() / i64::from(*qty);
        let rest = amount.amount() - price * i64::from(*qty);
        r::insert_line(
            &mut tx,
            ctx.tenant_id,
            input.id,
            &r::NewLine {
                id,
                line_no: i16::try_from(i + 1).unwrap_or(i16::MAX),
                sku_id: s.sku_id,
                qty: *qty,
                price: price + i64::from(rest > 0),
                discount: if rest > 0 { i64::from(*qty) - rest } else { 0 },
                discount_kind: None,
                promotion_id: None,
                amount: amount.amount(),
                original_line_id: Some(s.id),
                no_stock_approved_by: None,
            },
        )
        .await?;
        r::add_returned(&mut tx, s.id, *qty).await?;
        back.push(ReturnLine {
            line_id: id,
            sku_id: s.sku_id,
            qty: *qty,
            sale_check_id: sale.id,
            sale_line_id: s.id,
            earlier_returns: earlier,
        });
    }
    if card > 0 {
        r::insert_payment(&mut tx, ctx.tenant_id, input.id, "card", card, None, None).await?;
    }
    if cash > 0 {
        r::insert_payment(&mut tx, ctx.tenant_id, input.id, "cash", cash, None, None).await?;
    }
    for (line, cost) in sales::return_sale(&mut tx, ctx, d.store_id, input.id, now, cur, &back).await? {
        r::set_line_cost(&mut tx, line, cost).await?;
    }
    r::set_cost_total(&mut tx, input.id).await?;
    record(
        &mut tx,
        ctx,
        "pos_checks",
        input.id,
        Action::Create,
        who.by,
        serde_json::json!({ "number": number, "kind": "return", "original": sale.id, "total": total.amount(),
            "confirmed_user": who.user_id, "reason": reason }),
    )
    .await?;
    module_core::outbox::publish(
        &mut tx,
        ctx.tenant_id,
        CHECK_CREATED,
        serde_json::json!({ "check_id": input.id, "kind": "return", "number": number, "store_id": d.store_id,
            "shift_id": shift.id, "total": total.amount() }),
    )
    .await?;
    tx.commit().await?;
    view(db, ctx, input.id).await
}

/// Внесение и изъятие (ТЗ §9.1): сумма, причина, примечание, PIN; изъятие ≤ наличные в кассе.
pub async fn cash_op(db: &Db, ctx: &Ctx, input: &CashOpInput) -> AppResult<PosState> {
    let kind = match input.kind.as_str() {
        "in" => "in",
        "out" => "out",
        _ => return Err(AppError::Validation(i18n::tr("cash-move-kind").into())),
    };
    if input.amount <= 0 {
        return Err(AppError::Validation(i18n::tr("sum-above-zero").into()));
    }
    let comment = input.comment.as_deref().map(str::trim).filter(|c| !c.is_empty());
    if comment.is_some_and(|c| c.chars().count() > 300) {
        return Err(AppError::Validation(i18n::tr("note-length").into()));
    }
    let now = Utc::now();
    let right = if kind == "in" {
        Permission::PosCashInOut
    } else {
        Permission::PosCashOut
    };
    let given = input.confirmation.as_ref();
    let who = module_auth::confirm_or_asked(db, ctx, right, given, now).await?;
    let device = ctx.device()?.device_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    // Ответ потерялся, и операцию прислали снова: денег в кассе уже столько, сколько после неё (замечание 1101).
    if let Some((was_kind, amount, reason)) = r::cash_op(&mut tx, input.id).await? {
        if was_kind != kind || amount != input.amount || reason != Some(input.reason_id) {
            let sum = tenge(amount);
            return Err(AppError::AlreadyPosted(if was_kind == "in" {
                i18n::t!("cash-in-already-posted", sum = sum)
            } else {
                i18n::t!("cash-out-already-posted", sum = sum)
            }));
        }
        let s = state_in(&mut tx, device, ctx.device()?.store_id).await?;
        tx.commit().await?;
        return Ok(s);
    }
    module_auth::spend_ask(&mut tx, given, Some(input.amount)).await?;
    let shift = need_shift(&mut tx, ctx).await?;
    hold(&mut tx, shift.id, true).await?;
    let operation = if kind == "in" { "cash_in" } else { "cash_out" };
    let reason = r::reason_of(&mut tx, input.reason_id, operation)
        .await?
        .ok_or_else(|| AppError::Validation(i18n::tr("reason-required").into()))?;
    // «Другое» — своими словами в примечании (замечание 286).
    if reason == "другое" && comment.is_none() {
        return Err(AppError::Validation(i18n::tr("reason-other-note").into()));
    }
    let payee = payees::check(&mut tx, input).await?;
    if kind == "out" {
        let sums = r::shift_sums(&mut tx, shift.id).await?;
        let drawer = in_till(&shift, &sums);
        if input.amount > drawer {
            return Err(AppError::Validation(i18n::t!("cash-out-max", sum = tenge(drawer))));
        }
    }
    let user = who.user_id;
    if r::insert_cash_op(
        &mut tx,
        input.id,
        ctx.tenant_id,
        shift.id,
        kind,
        input.amount,
        input.reason_id,
        comment,
        user,
        who.by.as_str(),
        now,
    )
    .await?
    {
        if let Some(payee) = payee {
            payees::set(&mut tx, input.id, payee).await?;
        }
        record(
            &mut tx,
            ctx,
            "cash_operations",
            input.id,
            Action::Create,
            who.by,
            serde_json::json!({ "kind": kind, "amount": input.amount, "shift": shift.number, "reason": reason, "note": comment,
                "approved_by": who.user_id }),
        )
        .await?;
        let about = serde_json::json!({ "op_id": input.id });
        module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::CASH_MOVED, about).await?;
    }
    let s = state_in(&mut tx, device, ctx.device()?.store_id).await?;
    tx.commit().await?;
    Ok(s)
}

/// «Исправить остаток» (замечание 1147, ADR-0114): в открытой смене посчитали наличные. Недостача или излишек — с причиной
/// и подтверждением, отдельно от внесений и изъятий; дальше касса считает от посчитанной суммы.
pub async fn cash_fix(db: &Db, ctx: &Ctx, input: &CashFixInput) -> AppResult<PosState> {
    if input.counted < 0 {
        return Err(AppError::Validation(i18n::tr("sums-not-negative").into()));
    }
    let comment = input.comment.as_deref().map(str::trim).filter(|c| !c.is_empty());
    if comment.is_some_and(|c| c.chars().count() > 300) {
        return Err(AppError::Validation(i18n::tr("note-length").into()));
    }
    let now = Utc::now();
    let who = confirm_opt(db, ctx, Permission::PosCashInOut, input.confirmation.as_ref(), now).await?;
    let device = ctx.device()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    // Ответ потерялся, и операцию прислали снова: остаток уже исправлен (как у внесения, замечание 1101).
    if r::cash_op(&mut tx, input.id).await?.is_some() {
        let s = state_in(&mut tx, device.device_id, device.store_id).await?;
        tx.commit().await?;
        return Ok(s);
    }
    let shift = need_shift(&mut tx, ctx).await?;
    hold(&mut tx, shift.id, true).await?;
    let expected = in_till(&shift, &r::shift_sums(&mut tx, shift.id).await?);
    if expected != input.expected {
        return Err(AppError::Validation(i18n::t!(
            "cash-fix-changed",
            sum = tenge(expected)
        )));
    }
    let diff = input.counted - expected;
    if diff == 0 {
        return Err(AppError::Validation(i18n::tr("cash-fix-same").into()));
    }
    let reason = r::reason_of(&mut tx, input.reason_id, "cash_diff")
        .await?
        .ok_or_else(|| AppError::Validation(i18n::tr("shift-diff-reason").into()))?;
    if reason == "другое" && comment.is_none() {
        return Err(AppError::Validation(i18n::tr("reason-other-words").into()));
    }
    let kind = if diff > 0 { "in" } else { "out" };
    r::insert_cash_op(
        &mut tx,
        input.id,
        ctx.tenant_id,
        shift.id,
        kind,
        diff.abs(),
        input.reason_id,
        comment,
        who.user_id,
        who.by.as_str(),
        now,
    )
    .await?;
    r::mark_adjustment(&mut tx, input.id).await?;
    record(
        &mut tx,
        ctx,
        "cash_operations",
        input.id,
        Action::Create,
        who.by,
        serde_json::json!({ "adjustment": true, "expected": expected, "counted": input.counted, "diff": diff, "shift": shift.number,
            "reason": reason, "note": comment, "approved_by": who.user_id }),
    )
    .await?;
    let about = serde_json::json!({ "op_id": input.id });
    module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::CASH_MOVED, about).await?;
    let s = state_in(&mut tx, device.device_id, device.store_id).await?;
    tx.commit().await?;
    Ok(s)
}

async fn report_in(conn: &mut PgConnection, shift: r::ShiftRow) -> AppResult<ShiftReport> {
    let sums = r::shift_sums(conn, shift.id).await?;
    let start = shift.cash_start;
    let counted = shift.cash_counted;
    let diff = shift.cash_diff;
    let z_sum = shift.z_sum;
    let late_cash = shift.late_cash;
    let waiting = handover::waiting(conn, shift.id).await?;
    let view = shift_view(conn, shift).await?;
    let expected = start + sums.sales_cash - sums.returns_cash + sums.cash_in - sums.cash_out;
    let revenue = sums.sales_total - sums.returns_total;
    Ok(ShiftReport {
        shift: view,
        sales_cash: sums.sales_cash,
        sales_card: sums.sales_card,
        returns_cash: sums.returns_cash,
        returns_card: sums.returns_card,
        cash_in: sums.cash_in - sums.surplus,
        cash_out: sums.cash_out - sums.shortage,
        cash_adjusted: sums.surplus - sums.shortage,
        cash_expected: expected,
        cash_counted: counted,
        cash_diff: diff,
        revenue,
        z_sum,
        z_diff: z_sum.map(|z| z - revenue),
        held: i32::try_from(sums.held).unwrap_or(i32::MAX),
        late_cash,
        waiting,
    })
}

/// Итоги открытой смены — для окна закрытия. `counted`, `z_sum` — введённое в окне: расхождения считает сервер сразу при
/// вводе (замечание 271), до закрытия.
pub async fn report(db: &Db, ctx: &Ctx, counted: Option<i64>, z_sum: Option<i64>) -> AppResult<ShiftReport> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let shift = need_shift(&mut tx, ctx).await?;
    let mut rep = report_in(&mut tx, shift).await?;
    tx.commit().await?;
    if let Some(c) = counted {
        rep.cash_counted = Some(c);
        rep.cash_diff = Some(c - rep.cash_expected);
    }
    if let Some(z) = z_sum {
        rep.z_sum = Some(z);
        rep.z_diff = Some(z - rep.revenue);
    }
    Ok(rep)
}

/// Закрытие смены (ТЗ §9.1): посчитанные наличные, расхождение с причиной, размен на завтра, Z-отчёт внешней
/// кассы; все на смене получают «окончание работы»; отложенные чеки — вопрос об удалении.
pub async fn close_shift(db: &Db, ctx: &Ctx, input: &CloseShiftInput) -> AppResult<ShiftReport> {
    if input.cash_counted < 0 || input.cash_next < 0 {
        return Err(AppError::Validation(i18n::tr("sums-not-negative").into()));
    }
    let by = ctx.user()?;
    let now = Utc::now();
    let confirmed = confirm_opt(db, ctx, Permission::PosShiftOpenClose, input.confirmation.as_ref(), now).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let shift = need_shift(&mut tx, ctx).await?;
    let id = shift.id;
    // Без связи продажи других устройств сюда не приходят: общую смену закрывают там, где её открыли.
    if shift.device_id != ctx.device()?.device_id && links::cut_off(&mut tx, ctx.device()?.store_id).await? {
        return Err(AppError::Validation(i18n::tr("shift-close-offline").into()));
    }
    hold(&mut tx, id, true).await?;
    let sums = r::shift_sums(&mut tx, id).await?;
    if sums.held > 0 && !input.drop_held {
        return Err(AppError::Validation(i18n::t!("shift-held-receipts", count = sums.held)));
    }
    // Вместе со сменой удаляются отложенные чеки — подтверждение то же, что у удаления товара (замечание 618).
    if sums.held > 0
        && confirmed.by == Confirmed::None
        && module_auth::needs_pin(&mut tx, ctx, Permission::PosLineRemove).await?
    {
        return Err(AppError::ConfirmRequired);
    }
    let expected = in_till(&shift, &sums);
    // Пока считали, на другом устройстве продали: итоги в окне уже не те.
    if input.expected.is_some_and(|e| e != expected) {
        return Err(AppError::Conflict(i18n::t!(
            "shift-cash-changed",
            sum = tenge(expected)
        )));
    }
    let diff = input.cash_counted - expected;
    if input.cash_next > input.cash_counted {
        return Err(AppError::Validation(i18n::tr("shift-tomorrow-cash").into()));
    }
    let comment = input.diff_comment.as_deref().map(str::trim).filter(|c| !c.is_empty());
    if diff != 0 {
        let reason = input
            .diff_reason_id
            .ok_or_else(|| AppError::Validation(i18n::tr("shift-diff-reason").into()))?;
        let name = r::reason_of(&mut tx, reason, "cash_diff")
            .await?
            .ok_or_else(|| AppError::Validation(i18n::tr("shift-diff-reason").into()))?;
        if name == "другое" && comment.is_none() {
            return Err(AppError::Validation(i18n::tr("reason-other-words").into()));
        }
    }
    let z_number = input.z_number.as_deref().map(str::trim).filter(|z| !z.is_empty());
    if z_number.is_some_and(|z| z.chars().count() > 40) {
        return Err(AppError::Validation(i18n::tr("z-number-length").into()));
    }
    if input.drop_held {
        r::delete_held_of_shift(&mut tx, id).await?;
    }
    r::close_shift(
        &mut tx,
        &r::CloseShift {
            id,
            at: now,
            by,
            cash_expected: expected,
            cash_counted: input.cash_counted,
            cash_diff: diff,
            cash_next: input.cash_next,
            diff_reason_id: if diff == 0 { None } else { input.diff_reason_id },
            diff_comment: comment,
            z_sum: input.z_sum,
            z_number,
        },
    )
    .await?;
    r::end_staff(&mut tx, id, None, now).await?;
    record(
        &mut tx,
        ctx,
        "shifts",
        id,
        Action::Update,
        confirmed.by,
        serde_json::json!({ "closed": true, "number": shift.number, "expected": expected, "counted": input.cash_counted,
            "diff": diff, "z_sum": input.z_sum, "cash_next": input.cash_next, "approved_by": confirmed.user_id }),
    )
    .await?;
    module_core::outbox::publish(
        &mut tx,
        ctx.tenant_id,
        SHIFT_CLOSED,
        serde_json::json!({ "shift_id": id, "number": shift.number, "cash_diff": diff }),
    )
    .await?;
    let closed = r::shift(&mut tx, id).await?.ok_or(AppError::NotFound)?;
    let rep = report_in(&mut tx, closed).await?;
    tx.commit().await?;
    Ok(rep)
}

/// Код штрихкода чека: `99` + номер из 10 цифр (ADR-0040 п. 2); номер цифрами — тоже.
pub fn check_number_from_code(code: &str) -> Option<i32> {
    let c = code.trim();
    if !c.chars().all(|ch| ch.is_ascii_digit()) || c.is_empty() {
        return None;
    }
    let digits = if c.len() == 12 && c.starts_with("99") {
        &c[2..]
    } else {
        c
    };
    digits
        .parse::<i64>()
        .ok()
        .and_then(|n| i32::try_from(n).ok())
        .filter(|n| *n > 0)
}

/// Чек продажи по скану его штрихкода — сразу к возврату (ADR-0040 п. 2).
pub async fn by_code(db: &Db, ctx: &Ctx, code: &str) -> AppResult<CheckView> {
    let store = ctx.device()?.store_id;
    let number = check_number_from_code(code).ok_or(AppError::NotFound)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let id = r::sale_by_number(&mut tx, store, number)
        .await?
        .ok_or(AppError::NotFound)?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Чеки продажи для возврата — по номеру, дате и телефону покупателя (ТЗ §9.1).
pub async fn search(db: &Db, ctx: &Ctx, q: &CheckSearch) -> AppResult<Vec<CheckSummary>> {
    let store = ctx.device()?.store_id;
    let date = match q.date.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        Some(d) => Some(
            chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d")
                .map_err(|_| AppError::Validation(i18n::tr("fiscal-date-format").into()))?,
        ),
        None => None,
    };
    let phone = match q.phone.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some(p) => Some(
            module_core::country::phone_tail(p)
                .ok_or_else(|| AppError::Validation(i18n::tr("customer-phone-short").into()))?,
        ),
        None => None,
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let list = r::search_sales(&mut tx, store, q.number, date, phone.as_deref())
        .await?
        .into_iter()
        .map(summary)
        .collect();
    tx.commit().await?;
    Ok(list)
}

/// Z-отчёт закрытой смены дописывает владелец или управляющий (право «касса, смены»), с записью в журнал;
/// расхождение с выручкой считается заново при показе смены (ADR-0040 п. 1).
pub async fn set_z(db: &Db, ctx: &Ctx, shift_id: Uuid, input: &ZInput) -> AppResult<ShiftReport> {
    let z_number = input.z_number.as_deref().map(str::trim).filter(|z| !z.is_empty());
    if z_number.is_some_and(|z| z.chars().count() > 40) {
        return Err(AppError::Validation(i18n::tr("z-number-length").into()));
    }
    if input.z_sum.is_some_and(|z| z < 0) {
        return Err(AppError::Validation(i18n::tr("z-sum-negative").into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let was: Option<(Option<i64>, Option<String>, i32)> =
        sqlx::query_as("SELECT z_sum, z_number, number FROM shifts WHERE id = $1")
            .bind(shift_id)
            .fetch_optional(&mut *tx)
            .await?;
    let (was_sum, was_number, number) = was.ok_or(AppError::NotFound)?;
    let changes: Vec<audit::Change> = [
        audit::Change::new(
            "z_sum",
            was_sum.map(|v| v.to_string()),
            input.z_sum.map(|v| v.to_string()),
        ),
        audit::Change::new("z_number", was_number, z_number.map(str::to_owned)),
    ]
    .into_iter()
    .flatten()
    .collect();
    if r::set_z(&mut tx, shift_id, input.z_sum, z_number).await? == 0 {
        return Err(AppError::Validation(i18n::tr("z-closed-shift-only").into()));
    }
    record(
        &mut tx,
        ctx,
        "shifts",
        shift_id,
        Action::Update,
        Confirmed::None,
        serde_json::json!({ "number": number, "z_sum": input.z_sum, "z_number": z_number, "changes": changes }),
    )
    .await?;
    let shift = r::shift(&mut tx, shift_id).await?.ok_or(AppError::NotFound)?;
    let rep = report_in(&mut tx, shift).await?;
    tx.commit().await?;
    Ok(rep)
}

#[derive(sqlx::FromRow)]
struct ShiftClose {
    closed_at: Option<DateTime<Utc>>,
    closed_first: Option<String>,
    closed_last: Option<String>,
    reason: Option<String>,
    comment: Option<String>,
    cash_next: Option<i64>,
    z_number: Option<String>,
    late_at: Option<DateTime<Utc>>,
}

#[derive(sqlx::FromRow)]
struct CheckCash {
    at: DateTime<Utc>,
    kind: String,
    number: Option<i32>,
    amount: i64,
    first_name: Option<String>,
    last_name: Option<String>,
    reason: Option<String>,
}

#[derive(sqlx::FromRow)]
struct CashRow {
    at: DateTime<Utc>,
    kind: String,
    amount: i64,
    adjustment: bool,
    reason: String,
    comment: Option<String>,
    first_name: String,
    last_name: Option<String>,
    corrected_amount: Option<i64>,
    corrected_at: Option<DateTime<Utc>>,
    corrected_first: Option<String>,
    corrected_last: Option<String>,
    /// Статья расхода, на который взяли деньги (ADR-0067).
    expense: Option<String>,
}

/// Смена целиком: итоги, наличные за смену, чеки (макет ShiftView; переход из уведомления, ADR-0046).
pub async fn shift_detail(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<ShiftDetail> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let shift = r::shift(&mut tx, id).await?.ok_or(AppError::NotFound)?;
    let started = shift.opened_at;
    let opener = name(Some(shift.opened_by_first.clone()), shift.opened_by_last.clone());
    let start = shift.cash_start;
    let close: ShiftClose = sqlx::query_as(
        "SELECT s.closed_at, u.first_name AS closed_first, u.last_name AS closed_last, rs.name AS reason,
                s.diff_comment AS comment, s.cash_next, s.z_number, s.late_at
         FROM shifts s LEFT JOIN users u ON u.id = s.closed_by LEFT JOIN reasons rs ON rs.id = s.diff_reason_id
         WHERE s.id = $1",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    let ops: Vec<CashRow> = sqlx::query_as(
        "SELECT o.at, o.kind, o.amount, o.adjustment,
                rs.name || coalesce(' · ' || w.first_name || coalesce(' ' || left(w.last_name, 1) || '.', ''), '') AS reason,
                o.comment, u.first_name, u.last_name, o.corrected_amount, o.corrected_at,
                k.first_name AS corrected_first, k.last_name AS corrected_last, ec.name AS expense
         FROM cash_operations o JOIN reasons rs ON rs.id = o.reason_id JOIN users u ON u.id = o.user_id
              LEFT JOIN users w ON w.id = o.staff_id LEFT JOIN users k ON k.id = o.corrected_by
              LEFT JOIN expenses e ON e.id = o.expense_id LEFT JOIN expense_categories ec ON ec.id = e.category_id
         WHERE o.shift_id = $1 ORDER BY o.at",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    // Наличные чеков смены: продажи — одной строкой, возвраты — по чекам (макет ShiftView, замечание 355).
    let by_check: Vec<CheckCash> = sqlx::query_as(
        "SELECT c.at, c.kind, c.number, p.amount, u.first_name, u.last_name,
                coalesce(nullif(trim(c.return_reason_text), ''), rs.name) AS reason
         FROM pos_checks c JOIN pos_check_payments p ON p.check_id = c.id AND p.method = 'cash'
         LEFT JOIN users u ON u.id = c.cashier_id LEFT JOIN reasons rs ON rs.id = c.return_reason_id
         WHERE c.shift_id = $1 AND c.status <> 'held' ORDER BY c.at",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    let checks: Vec<CheckSummary> = r::shift_checks(&mut tx, id, false)
        .await?
        .into_iter()
        .map(summary)
        .collect();
    let moves = handover::move_rows(&mut tx, id).await?;
    let report = report_in(&mut tx, shift).await?;
    tx.commit().await?;
    let late = report.late_cash;
    let mut cash = vec![CashMove {
        at: started.to_rfc3339(),
        to: None,
        what: i18n::tr("shift-move-start").into(),
        who: opener,
        reason: String::new(),
        amount: start,
        balance: true,
    }];
    let sales: Vec<&CheckCash> = by_check.iter().filter(|c| c.kind == "sale").collect();
    if let (Some(first), Some(last)) = (sales.first(), sales.last()) {
        let n = sales.len();
        cash.push(CashMove {
            at: first.at.to_rfc3339(),
            to: (n > 1).then(|| last.at.to_rfc3339()),
            what: i18n::t!("shift-move-sales", n = n),
            who: String::new(),
            reason: String::new(),
            amount: sales.iter().map(|c| c.amount).sum(),
            balance: false,
        });
    }
    for c in by_check.iter().filter(|c| c.kind == "return") {
        cash.push(CashMove {
            at: c.at.to_rfc3339(),
            to: None,
            what: i18n::t!(
                "shift-move-return",
                number = c.number.map(contracts::numbering::text).unwrap_or_default()
            ),
            who: c
                .first_name
                .clone()
                .map(|f| name(Some(f), c.last_name.clone()))
                .unwrap_or_default(),
            reason: c.reason.clone().unwrap_or_default(),
            amount: -c.amount,
            balance: false,
        });
    }
    // Расход исправили после закрытия: итоги смены прежние, поправка — отдельной строкой в конце (ADR-0067, вопрос 163).
    let corrections: Vec<CashMove> = ops.iter().filter_map(expenses::correction_row).collect();
    for o in ops {
        let comment = o.comment.filter(|c| !c.trim().is_empty());
        // Расход назван расходом со своей статьёй, а служебная причина изъятия «другое» не показывается (замечание 502).
        let (what, reason) = match (o.expense, comment) {
            (Some(x), comment) => {
                let comment = comment.filter(|c| *c != x).unwrap_or_default();
                (i18n::t!("shift-expense", category = x), comment)
            }
            (None, Some(c)) => (String::new(), format!("{} · {c}", o.reason)),
            (None, None) => (String::new(), o.reason),
        };
        cash.push(CashMove {
            at: o.at.to_rfc3339(),
            what: if !what.is_empty() {
                what
            } else if o.adjustment {
                i18n::tr("export-cash-fix").into()
            } else if o.kind == "in" {
                i18n::tr("export-cash-in").into()
            } else {
                i18n::tr("export-cash-out").into()
            },
            who: name(Some(o.first_name), o.last_name),
            reason,
            amount: if o.kind == "in" { o.amount } else { -o.amount },
            balance: false,
            to: None,
        });
    }
    cash.extend(moves);
    cash.sort_by(|a, b| a.at.cmp(&b.at));
    // Закрытие: сколько должно быть по программе и сколько посчитали (макет ShiftView, замечание 355).
    if let Some(closed) = close.closed_at {
        let at = closed.to_rfc3339();
        cash.push(CashMove {
            at: at.clone(),
            to: None,
            what: i18n::tr("shift-move-expected").into(),
            who: String::new(),
            reason: String::new(),
            amount: report.cash_expected - late,
            balance: true,
        });
        if let Some(counted) = report.cash_counted {
            let diff = report.cash_diff.unwrap_or(0) + late;
            cash.push(CashMove {
                at,
                to: None,
                what: i18n::tr("shift-move-counted").into(),
                who: close
                    .closed_first
                    .clone()
                    .map(|f| name(Some(f), close.closed_last.clone()))
                    .unwrap_or_default(),
                reason: handover::diff_text(diff),
                amount: counted,
                balance: true,
            });
        }
    }
    // Чеки прежнего компьютера пришли после закрытия: итоги закрытия прежние, пересчёт — отдельной строкой (ADR-0082).
    if let Some(at) = close.late_at.filter(|_| late != 0) {
        let now = report.cash_diff.unwrap_or(0);
        cash.push(CashMove {
            at: at.to_rfc3339(),
            to: None,
            what: i18n::tr("shift-late-checks").into(),
            who: String::new(),
            reason: i18n::t!(
                "shift-late-diff",
                old = handover::diff_text(now + late),
                new = handover::diff_text(now)
            ),
            amount: late,
            balance: false,
        });
    }
    cash.extend(corrections);
    let diff_reason = match (close.reason, close.comment) {
        (_, Some(c)) if !c.trim().is_empty() => Some(c),
        (r, _) => r,
    };
    Ok(ShiftDetail {
        closed_at: close.closed_at.map(|t| t.to_rfc3339()),
        closed_by: close.closed_first.map(|f| name(Some(f), close.closed_last)),
        diff_reason,
        cash_next: close.cash_next,
        cash_taken: report
            .cash_counted
            .zip(close.cash_next)
            .map(|(counted, next)| counted - next),
        z_number: close.z_number,
        cash,
        checks,
        report,
    })
}

#[cfg(test)]
mod tests {
    use super::check_number_from_code;

    #[test]
    fn check_code_to_number() {
        assert_eq!(check_number_from_code("990000000123"), Some(123));
        assert_eq!(check_number_from_code("417"), Some(417));
        // Штрихкод товара (13 цифр) — не номер чека.
        assert_eq!(check_number_from_code("2000000000428"), None);
        assert_eq!(check_number_from_code("abc"), None);
        assert_eq!(check_number_from_code("0"), None);
    }
}
