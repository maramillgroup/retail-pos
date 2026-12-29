//! Расходы (ТЗ §9.5, §7.2, §7.3; ADR-0067, вопросы 161–163, 165, 167).

use std::collections::HashSet;

use chrono::{Datelike, NaiveDate, Utc};
use contracts::Permission;
use contracts::api::Confirmation;
use contracts::money::{
    ExpenseCategory, ExpenseChange, ExpenseDelete, ExpenseDue, ExpenseEvent, ExpenseInput, ExpenseList, ExpenseQuery,
    ExpenseReceipt, ExpenseRow, ExpenseView, PlanMonth,
};
use module_auth::Confirmer;
use module_core::audit::{Action, Confirmed};
use module_pos::services::expenses::{self as till, Till};
use module_stock::services::delivery;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::json;
use sqlx::PgConnection;
use uuid::Uuid;

use super::{
    ensure_open, first_day, invalid, is_closed, lock, month_text, parse_date, parse_month, plus_months, record,
};
use crate::repo as r;

/// Сумма одного расхода — до 100 млн, как у цен (ADR-0032): лишние нули не проходят.
const MAX_AMOUNT: i64 = 10_000_000_000;

fn person(first: Option<String>, last: Option<String>) -> Option<String> {
    let first = first?;
    Some(match last.and_then(|l| l.chars().next()) {
        Some(i) => format!("{first} {i}."),
        None => first,
    })
}

fn row(x: r::Row) -> ExpenseRow {
    ExpenseRow {
        id: x.id,
        source: x.source,
        date: x.date.to_string(),
        month: month_text(x.month),
        category_id: x.category_id,
        category: x.category,
        amount: x.amount,
        method: x.method,
        comment: x.comment,
        receipt: match (x.receipt_id, x.receipt_number, x.receipt_date) {
            (Some(id), Some(number), Some(date)) => Some(ExpenseReceipt {
                id,
                number,
                date: date.to_string(),
                supplier: x.supplier,
            }),
            _ => None,
        },
        source_number: x.source_number,
        source_id: x.source_id,
        author: person(x.author_first, x.author_last),
        photo_id: x.photo_id,
    }
}

fn is_writeoff(source: &str) -> bool {
    matches!(source, "writeoff" | "inventory")
}

pub async fn list(db: &Db, ctx: &Ctx, q: &ExpenseQuery) -> AppResult<ExpenseList> {
    let d = ctx.device()?;
    let date = |v: &Option<String>| v.as_deref().filter(|s| !s.is_empty()).map(parse_date).transpose();
    let f = r::Filter {
        id: None,
        from: date(&q.from)?,
        to: date(&q.to)?,
        month: q
            .month
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(parse_month)
            .transpose()?,
        categories: q.category.as_slice(),
        methods: q.method.as_slice(),
        q: q.q.as_deref().map(str::trim).filter(|t| !t.is_empty()),
        writeoffs: ctx.granted.has(Permission::StockProductsViewCost),
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = r::rows(&mut tx, d.store_id, &f).await?;
    let today = r::today(&mut tx).await?;
    let pnl = super::profit::month(&mut tx, d.store_id, first_day(today)).await?;
    let till = till::cash_in_store(&mut tx, d.store_id, d.device_id).await?;
    let list = ExpenseList {
        total: rows
            .iter()
            .filter(|x| x.receipt_id.is_none() && !is_writeoff(&x.source))
            .map(|x| x.amount)
            .sum(),
        to_cost: rows.iter().filter(|x| x.receipt_id.is_some()).map(|x| x.amount).sum(),
        writeoffs: rows.iter().filter(|x| is_writeoff(&x.source)).map(|x| x.amount).sum(),
        rows: rows.into_iter().map(row).collect(),
        categories: module_catalog::expense_categories(&mut tx).await?,
        due: due(&mut tx, d.store_id, today).await?,
        cash_now: till.map(|(cash, _)| cash),
        cash_shift: till.and_then(|(_, shift)| shift),
        month: month_text(first_day(today)),
        month_expenses: pnl.expenses_total,
        month_profit: ctx.granted.has(Permission::MoneyProfitView).then_some(pnl.net),
    };
    tx.commit().await?;
    Ok(list)
}

/// День оплаты в месяце; 31-е в коротком месяце — последний день.
fn day_in(month: NaiveDate, day: i16) -> NaiveDate {
    let day = u32::try_from(day).unwrap_or(1);
    (1..=day).rev().find_map(|d| month.with_day(d)).unwrap_or(month)
}

/// «Ежемесячный расход»: день оплаты наступил, расход за месяц не внесён и не пропущен; закрытые месяцы не напоминаются.
async fn due(conn: &mut PgConnection, store: Uuid, today: NaiveDate) -> AppResult<Vec<ExpenseDue>> {
    let done: HashSet<(Uuid, NaiveDate)> = r::plan_done(&mut *conn, store).await?.into_iter().collect();
    let plans = r::plans(&mut *conn, store).await?;
    let closed: HashSet<NaiveDate> = r::closings(conn, store).await?.into_iter().map(|c| c.month).collect();
    let mut out = Vec::new();
    for p in &plans {
        let mut m = p.since;
        while day_in(m, p.day) <= today {
            if !done.contains(&(p.id, m)) && !closed.contains(&m) {
                out.push(ExpenseDue {
                    plan_id: p.id,
                    month: month_text(m),
                    date: day_in(m, p.day).to_string(),
                    category_id: p.category_id,
                    category: p.category.clone(),
                    amount: p.amount,
                    method: p.method.clone(),
                    comment: p.comment.clone(),
                });
            }
            m = plus_months(m, 1);
        }
    }
    out.sort_by(|a, b| a.date.cmp(&b.date));
    Ok(out)
}

pub async fn receipts(db: &Db, ctx: &Ctx) -> AppResult<Vec<ExpenseReceipt>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = r::receipts(&mut tx, ctx.device()?.store_id).await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|(id, number, date, supplier)| ExpenseReceipt {
            id,
            number,
            date: date.to_string(),
            supplier,
        })
        .collect())
}

/// Почему записанный расход нельзя изменить или удалить (вопрос 163).
async fn locked(conn: &mut PgConnection, ctx: &Ctx, store: Uuid, s: &r::Stored) -> AppResult<Option<String>> {
    if s.source != "manual" {
        return Ok(Some(i18n::tr("expense-locked-source").into()));
    }
    let owner = module_auth::is_owner(&mut *conn, ctx.user()?).await?;
    blocked(conn, ctx, store, s, owner).await
}

/// То же для выплат зарплаты: без проверки источника, после закрытия смены — нельзя никому.
pub(super) async fn fixed(conn: &mut PgConnection, ctx: &Ctx, store: Uuid, s: &r::Stored) -> AppResult<Option<String>> {
    blocked(conn, ctx, store, s, false).await
}

/// `closed_till` — можно ли исправить расход, взятый из уже закрытой смены: только владельцу (вопрос 163).
async fn blocked(
    conn: &mut PgConnection,
    ctx: &Ctx,
    store: Uuid,
    s: &r::Stored,
    closed_till: bool,
) -> AppResult<Option<String>> {
    let residual = s.residual_month.filter(|_| s.delivery_residual != 0);
    for m in [Some(s.for_month), residual].into_iter().flatten() {
        if is_closed(&mut *conn, store, m).await? {
            return Ok(Some(i18n::t!(
                "month-closed-expense",
                month = m.format("%m.%Y").to_string()
            )));
        }
    }
    if let Some(op) = s.cash_operation_id {
        match till::till(&mut *conn, ctx, op).await? {
            Till::Elsewhere => return Ok(Some(i18n::tr("expense-locked-elsewhere").into())),
            Till::Closed if !closed_till && s.source == "manual" => {
                return Ok(Some(i18n::tr("expense-locked-shift").into()));
            }
            Till::Closed if !closed_till => return Ok(Some(i18n::tr("payout-locked-shift").into())),
            Till::Open | Till::Closed => {}
        }
    }
    if s.receipt_doc_id.is_some() && !delivery::untouched(conn, s.id).await? {
        return Ok(Some(i18n::tr("expense-locked-delivery").into()));
    }
    Ok(None)
}

pub async fn view(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<ExpenseView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

async fn view_in(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<ExpenseView> {
    let store = ctx.device()?.store_id;
    let f = r::Filter {
        id: Some(id),
        writeoffs: ctx.granted.has(Permission::StockProductsViewCost),
        ..Default::default()
    };
    let found = r::rows(&mut *conn, store, &f).await?.pop().ok_or(AppError::NotFound)?;
    let stored = r::stored(&mut *conn, store, id).await?;
    let locked = match &stored {
        Some(s) => locked(&mut *conn, ctx, store, s).await?,
        None => Some(i18n::tr("expense-locked-source").into()),
    };
    let after_shift = match stored.as_ref().and_then(|s| s.cash_operation_id) {
        Some(op) if locked.is_none() => till::till(&mut *conn, ctx, op).await? == Till::Closed,
        _ => false,
    };
    let history = r::events(conn, id)
        .await?
        .into_iter()
        .map(|e| ExpenseEvent {
            at: e.at.to_rfc3339(),
            action: e.action,
            author: person(e.first, e.last),
            after_shift: e.diff.as_ref().is_some_and(|d| d["after_shift"] == true),
            changes: e
                .diff
                .and_then(|d| serde_json::from_value(d.get("changes")?.clone()).ok())
                .unwrap_or_default(),
        })
        .collect();
    Ok(ExpenseView {
        row: row(found),
        version: stored.map_or(1, |s| s.version),
        locked,
        after_shift,
        history,
    })
}

struct Checked<'a> {
    date: NaiveDate,
    month: NaiveDate,
    comment: Option<&'a str>,
}

async fn check<'a>(
    conn: &mut PgConnection,
    store: Uuid,
    i: &'a ExpenseInput,
    old: Option<&r::Stored>,
    after: Option<(Uuid, NaiveDate)>,
) -> AppResult<Checked<'a>> {
    if i.amount <= 0 {
        return invalid(i18n::tr("sum-above-zero"));
    }
    if i.amount > MAX_AMOUNT {
        return invalid(i18n::tr("expense-amount-max"));
    }
    if !matches!(i.method.as_str(), "cash" | "own" | "bank") {
        return invalid(i18n::tr("expense-method"));
    }
    let comment = i.comment.as_deref().map(str::trim).filter(|c| !c.is_empty());
    if comment.is_some_and(|c| c.chars().count() > 500) {
        return invalid(i18n::tr("expense-comment-length"));
    }
    let date = parse_date(&i.date)?;
    let today = r::today(&mut *conn).await?;
    if date > today {
        return invalid(i18n::tr("expense-date-future"));
    }
    // Из кассы деньги берут сейчас: дата — сегодня, при исправлении — прежняя (вопрос 162).
    let kept = old
        .filter(|o| o.method == "cash")
        .map(|o| o.expense_date)
        .or(after.map(|(_, day)| day));
    if i.method == "cash" && date != kept.unwrap_or(today) {
        return invalid(i18n::tr("expense-cash-today"));
    }
    let month = match i.month.as_deref().filter(|m| !m.is_empty()) {
        Some(m) => parse_month(m)?,
        None => first_day(date),
    };
    // Аренду платят вперёд, зарплату — после; год в обе стороны ловит опечатку.
    if month > plus_months(first_day(today), 12) || month < plus_months(first_day(date), -12) {
        return invalid(i18n::tr("expense-month-range"));
    }
    ensure_open(&mut *conn, store, month).await?;
    let category = module_catalog::expense_categories(&mut *conn)
        .await?
        .into_iter()
        .find(|c| c.id == i.category_id && !c.is_system)
        .filter(|c| !c.hidden || old.is_some_and(|o| o.category_id == c.id));
    let Some(category) = category else {
        return invalid(i18n::tr("expense-category-required"));
    };
    if i.receipt_id.is_some() && category.group != "delivery" {
        return invalid(i18n::tr("expense-receipt-delivery"));
    }
    if let Some(photo) = i.photo_id
        && !module_core::files::exists(conn, photo).await?
    {
        return invalid(i18n::tr("expense-photo-missing"));
    }
    Ok(Checked { date, month, comment })
}

/// Поправка расхода из закрытой смены — всегда с PIN-кодом или бейджем владельца, даже если для кассы их выключили.
async fn confirm_owner(db: &Db, ctx: &Ctx, c: Option<&Confirmation>) -> AppResult<Option<Confirmer>> {
    let who = module_auth::confirm_by_any(db, ctx, Permission::PosCashOut, c, Utc::now()).await?;
    if who.by == Confirmed::None {
        return Err(AppError::ConfirmRequired);
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let owner = module_auth::is_owner(&mut tx, who.user_id).await?;
    tx.commit().await?;
    if !owner {
        return invalid(i18n::tr("expense-locked-shift"));
    }
    Ok(Some(who))
}

/// Изъятие из закрытой смены, которое затрагивает правка: расход записан по нему или снова становится «из кассы».
async fn after_shift(
    conn: &mut PgConnection,
    old: &r::Stored,
    method: Option<&str>,
) -> AppResult<Option<(Uuid, NaiveDate)>> {
    Ok(till::closed_op(conn, old.id)
        .await?
        .filter(|(op, _)| old.cash_operation_id == Some(*op) || method == Some("cash")))
}

async fn confirm_cash(db: &Db, ctx: &Ctx, needed: bool, c: Option<&Confirmation>) -> AppResult<Option<Confirmer>> {
    if !needed {
        return Ok(None);
    }
    Ok(Some(
        module_auth::confirm_by_any(db, ctx, Permission::PosCashOut, c, Utc::now()).await?,
    ))
}

/// Записать расход: деньги из кассы, доставка по партиям, сам расход.
async fn write(
    conn: &mut PgConnection,
    ctx: &Ctx,
    id: Uuid,
    i: &ExpenseInput,
    c: &Checked<'_>,
    who: Option<Confirmer>,
    kept_op: Option<Uuid>,
) -> AppResult<()> {
    let store = ctx.device()?.store_id;
    let cash_op = match (i.method.as_str(), kept_op, who) {
        ("cash", Some(op), _) => Some(op),
        ("cash", None, Some(who)) => {
            let note = c.comment.unwrap_or(i18n::tr("expense-cash-note"));
            Some(till::take(&mut *conn, ctx, id, i.category_id, i.amount, note, who).await?)
        }
        ("cash", None, None) => return Err(AppError::ConfirmRequired),
        _ => None,
    };
    let d = match i.receipt_id {
        Some(receipt) => Some(delivery::allocate(&mut *conn, ctx, store, receipt, id, i.amount).await?),
        None => None,
    };
    let residual_month = match &d {
        Some(d) if is_closed(&mut *conn, store, first_day(d.receipt_date)).await? => Some(c.month),
        Some(d) => Some(first_day(d.receipt_date)),
        None => None,
    };
    let currency = module_core::tenants::currency(&mut *conn, ctx.tenant_id).await?;
    r::save(
        &mut *conn,
        &r::Save {
            id,
            tenant: ctx.tenant_id,
            store,
            user: ctx.user()?,
            date: c.date,
            month: c.month,
            category: i.category_id,
            amount: i.amount,
            method: &i.method,
            cash_op,
            receipt: i.receipt_id,
            to_cogs: d.as_ref().map_or(0, |d| d.to_cogs),
            residual: d.as_ref().map_or(0, |d| d.residual),
            residual_month,
            comment: c.comment,
            photo: i.photo_id,
            currency: &currency,
            source: "manual",
            source_id: None,
        },
    )
    .await?;
    Ok(())
}

/// Поля расхода для истории: суммы — тиын, даты и месяцы — как в API.
fn fields(row: &r::Row) -> Vec<(&'static str, Option<String>)> {
    vec![
        ("category", Some(row.category.clone())),
        ("amount", Some(row.amount.to_string())),
        ("date", Some(row.date.to_string())),
        ("month", Some(month_text(row.month))),
        ("method", row.method.clone()),
        ("receipt", row.receipt_number.map(|n| n.to_string())),
        ("comment", row.comment.clone()),
        ("photo", row.photo_id.map(|p| p.to_string())),
    ]
}

fn changes(old: Option<&r::Row>, new: Option<&r::Row>) -> Vec<ExpenseChange> {
    let empty = || fields_empty().into_iter().collect::<Vec<_>>();
    let a = old.map_or_else(empty, fields);
    let b = new.map_or_else(empty, fields);
    a.into_iter()
        .zip(b)
        .filter(|((_, x), (_, y))| x != y)
        .map(|((field, old), (_, new))| ExpenseChange {
            field: field.into(),
            old,
            new,
        })
        .collect()
}

fn fields_empty() -> [(&'static str, Option<String>); 8] {
    [
        "category", "amount", "date", "month", "method", "receipt", "comment", "photo",
    ]
    .map(|f| (f, None))
}

async fn current(conn: &mut PgConnection, store: Uuid, id: Uuid) -> AppResult<r::Row> {
    let f = r::Filter {
        id: Some(id),
        ..Default::default()
    };
    r::rows(conn, store, &f).await?.pop().ok_or(AppError::NotFound)
}

pub async fn create(db: &Db, ctx: &Ctx, i: &ExpenseInput) -> AppResult<ExpenseView> {
    let store = ctx.device()?.store_id;
    // Повторная отправка того же расхода — уже записан: PIN-код второй раз не нужен.
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if r::stored(&mut tx, store, i.id).await?.is_some() {
        let v = view_in(&mut tx, ctx, i.id).await?;
        tx.commit().await?;
        return Ok(v);
    }
    check(&mut tx, store, i, None, None).await?;
    if i.method == "cash" {
        till::can_take(&mut tx, ctx, i.amount).await?;
    }
    tx.commit().await?;

    let who = confirm_cash(db, ctx, i.method == "cash", i.confirmation.as_ref()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    lock(&mut tx, store).await?;
    let c = check(&mut tx, store, i, None, None).await?;
    write(&mut tx, ctx, i.id, i, &c, who, None).await?;
    if let Some(p) = &i.plan {
        let month = parse_month(&p.month)?;
        if !r::answer_plan(&mut tx, ctx.tenant_id, p.plan_id, month, Some(i.id)).await? {
            return invalid(i18n::tr("expense-plan-answered"));
        }
    } else if i.repeat {
        repeat(&mut tx, ctx, store, i, &c).await?;
    }
    let now = current(&mut tx, store, i.id).await?;
    record(
        &mut tx,
        ctx,
        "expenses",
        i.id,
        Action::Create,
        who.map_or(Confirmed::None, |w| w.by),
        json!({ "changes": changes(None, Some(&now)), "approved_by": who.map(|w| w.user_id) }),
        None,
    )
    .await?;
    let about = json!({ "expense_id": i.id });
    module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::EXPENSE_CREATED, about).await?;
    let v = view_in(&mut tx, ctx, i.id).await?;
    tx.commit().await?;
    Ok(v)
}

/// «Повторять каждый месяц»: напоминания — со следующего месяца, в тот же день.
async fn repeat(conn: &mut PgConnection, ctx: &Ctx, store: Uuid, i: &ExpenseInput, c: &Checked<'_>) -> AppResult<()> {
    if i.receipt_id.is_some() {
        return invalid(i18n::tr("expense-repeat-receipt"));
    }
    sqlx::query(
        "INSERT INTO expense_plans (id, tenant_id, store_id, category_id, amount, method, comment, day, since, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(Uuid::now_v7())
    .bind(ctx.tenant_id)
    .bind(store)
    .bind(i.category_id)
    .bind(i.amount)
    .bind(&i.method)
    .bind(c.comment)
    .bind(i16::try_from(c.date.day()).unwrap_or(1))
    .bind(plus_months(first_day(c.date), 1))
    .bind(ctx.user_id)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn update(db: &Db, ctx: &Ctx, id: Uuid, i: &ExpenseInput) -> AppResult<ExpenseView> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let old = r::stored(&mut tx, store, id).await?.ok_or(AppError::NotFound)?;
    if let Some(why) = locked(&mut tx, ctx, store, &old).await? {
        return Err(AppError::Validation(why));
    }
    let after = after_shift(&mut tx, &old, Some(&i.method)).await?;
    check(&mut tx, store, i, Some(&old), after).await?;
    // PIN-код — когда меняются деньги в кассе: взять, вернуть или другая сумма.
    let moves =
        |o: &r::Stored| (o.method == "cash" || i.method == "cash") && (o.method != i.method || o.amount != i.amount);
    if after.is_none() && i.method == "cash" && moves(&old) {
        // Прежнее изъятие вернётся в кассу, поэтому нужна только разница.
        let back = if old.method == "cash" { old.amount } else { 0 };
        till::can_take(&mut tx, ctx, i.amount - back).await?;
    }
    tx.commit().await?;

    let who = if after.is_some() {
        confirm_owner(db, ctx, i.confirmation.as_ref()).await?
    } else {
        confirm_cash(db, ctx, moves(&old), i.confirmation.as_ref()).await?
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    lock(&mut tx, store).await?;
    let old = r::stored(&mut tx, store, id).await?.ok_or(AppError::NotFound)?;
    if i.version != Some(old.version) {
        return Err(AppError::Conflict(i18n::tr("expense-conflict").into()));
    }
    if let Some(why) = locked(&mut tx, ctx, store, &old).await? {
        return Err(AppError::Validation(why));
    }
    // Смену закрыли, пока подтверждали: нужен PIN-код владельца.
    if after_shift(&mut tx, &old, Some(&i.method)).await? != after {
        return Err(AppError::Conflict(i18n::tr("expense-conflict").into()));
    }
    let c = check(&mut tx, store, i, Some(&old), after).await?;
    let before = current(&mut tx, store, id).await?;
    delivery::release(&mut tx, id).await?;
    let kept = if let (Some((op, _)), Some(who)) = (after, who) {
        let cash = i.method == "cash";
        till::correct(&mut tx, op, if cash { i.amount } else { 0 }, who.user_id).await?;
        cash.then_some(op)
    } else if moves(&old) {
        if let Some(op) = old.cash_operation_id {
            till::give_back(&mut tx, op).await?;
        }
        None
    } else {
        old.cash_operation_id
    };
    write(&mut tx, ctx, id, i, &c, who, kept).await?;
    let now = current(&mut tx, store, id).await?;
    record(
        &mut tx,
        ctx,
        "expenses",
        id,
        Action::Update,
        who.map_or(Confirmed::None, |w| w.by),
        json!({ "changes": changes(Some(&before), Some(&now)), "after_shift": after.is_some(), "approved_by": who.map(|w| w.user_id) }),
        None,
    )
    .await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

pub async fn delete(db: &Db, ctx: &Ctx, id: Uuid, i: &ExpenseDelete) -> AppResult<()> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let old = r::stored(&mut tx, store, id).await?.ok_or(AppError::NotFound)?;
    if let Some(why) = locked(&mut tx, ctx, store, &old).await? {
        return Err(AppError::Validation(why));
    }
    let after = after_shift(&mut tx, &old, None).await?;
    tx.commit().await?;
    let who = if after.is_some() {
        confirm_owner(db, ctx, i.confirmation.as_ref()).await?
    } else {
        confirm_cash(db, ctx, old.method == "cash", i.confirmation.as_ref()).await?
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    lock(&mut tx, store).await?;
    let old = r::stored(&mut tx, store, id).await?.ok_or(AppError::NotFound)?;
    if let Some(why) = locked(&mut tx, ctx, store, &old).await? {
        return Err(AppError::Validation(why));
    }
    if old.method == "cash" && who.is_none() {
        return Err(AppError::ConfirmRequired);
    }
    if after_shift(&mut tx, &old, None).await? != after {
        return Err(AppError::Conflict(i18n::tr("expense-conflict").into()));
    }
    let before = current(&mut tx, store, id).await?;
    delivery::release(&mut tx, id).await?;
    r::delete(&mut tx, id).await?;
    if let (Some((op, _)), Some(who)) = (after, who) {
        till::correct(&mut tx, op, 0, who.user_id).await?;
    } else if let Some(op) = old.cash_operation_id {
        till::give_back(&mut tx, op).await?;
    }
    record(
        &mut tx,
        ctx,
        "expenses",
        id,
        Action::Delete,
        who.map_or(Confirmed::None, |w| w.by),
        json!({ "changes": changes(Some(&before), None), "after_shift": after.is_some(), "approved_by": who.map(|w| w.user_id) }),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Статья повторяющегося расхода — чтобы запись журнала называла его.
async fn plan_name(conn: &mut PgConnection, plan: Uuid) -> AppResult<Option<String>> {
    Ok(sqlx::query_scalar(
        "SELECT c.name FROM expense_plans p JOIN expense_categories c ON c.id = p.category_id WHERE p.id = $1",
    )
    .bind(plan)
    .fetch_optional(conn)
    .await?)
}

pub async fn skip(db: &Db, ctx: &Ctx, p: &PlanMonth) -> AppResult<()> {
    let month = parse_month(&p.month)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if !r::answer_plan(&mut tx, ctx.tenant_id, p.plan_id, month, None).await? {
        return invalid(i18n::tr("expense-plan-answered"));
    }
    let diff = json!({ "month": p.month, "name": plan_name(&mut tx, p.plan_id).await? });
    record(
        &mut tx,
        ctx,
        "expense_plans",
        p.plan_id,
        Action::Update,
        Confirmed::None,
        diff,
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// «Отключить напоминание».
pub async fn stop(db: &Db, ctx: &Ctx, plan: Uuid) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let n = sqlx::query("UPDATE expense_plans SET stopped_at = now() WHERE id = $1 AND stopped_at IS NULL")
        .bind(plan)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::NotFound);
    }
    let diff = json!({ "name": plan_name(&mut tx, plan).await? });
    record(
        &mut tx,
        ctx,
        "expense_plans",
        plan,
        Action::Delete,
        Confirmed::None,
        diff,
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn add_category(db: &Db, ctx: &Ctx, name: &str) -> AppResult<Vec<ExpenseCategory>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let id = module_catalog::create_expense_category(&mut tx, ctx, name).await?;
    let diff = json!({ "name": name.trim() });
    record(
        &mut tx,
        ctx,
        "expense_categories",
        id,
        Action::Create,
        Confirmed::None,
        diff,
        None,
    )
    .await?;
    let list = module_catalog::expense_categories(&mut tx).await?;
    tx.commit().await?;
    Ok(list)
}

pub async fn hide_category(db: &Db, ctx: &Ctx, id: Uuid, hidden: bool) -> AppResult<Vec<ExpenseCategory>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    module_catalog::hide_expense_category(&mut tx, ctx, id, hidden).await?;
    let name: Option<String> = sqlx::query_scalar("SELECT name FROM expense_categories WHERE id = $1")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
    let diff = json!({ "hidden": hidden, "name": name });
    record(
        &mut tx,
        ctx,
        "expense_categories",
        id,
        Action::Update,
        Confirmed::None,
        diff,
        None,
    )
    .await?;
    let list = module_catalog::expense_categories(&mut tx).await?;
    tx.commit().await?;
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn day_31_falls_on_the_last_day_of_a_short_month() {
        let m = |y, m| NaiveDate::from_ymd_opt(y, m, 1).unwrap_or_default();
        assert_eq!(day_in(m(2027, 2), 31).to_string(), "2027-02-28");
        assert_eq!(day_in(m(2027, 4), 31).to_string(), "2027-04-30");
        assert_eq!(day_in(m(2027, 1), 5).to_string(), "2027-01-05");
    }
}
