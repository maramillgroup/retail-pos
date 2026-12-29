//! Уведомления об операциях сотрудников (ADR-0084): контроль, сведения и подтверждения самому сотруднику.
//! Себестоимости в текстах нет: право видеть закупочную цену есть не у каждой роли.

use contracts::notify::{self as reg, EventDef};
use platform::AppResult;
use serde_json::Value;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::recipients;
use crate::services::{New, add, money_text, qty_text, threshold, uuid_of};

/// Имя с инициалом фамилии: «Дарья С.» (замечание 353).
macro_rules! who {
    ($user:literal) => {
        concat!(
            $user,
            ".first_name || coalesce(' ' || left(nullif(",
            $user,
            ".last_name, ''), 1) || '.', '')"
        )
    };
}

/// Где случилось и кто провёл.
#[derive(Clone, Copy)]
struct Place {
    tenant: Uuid,
    store: Option<Uuid>,
    by: Option<Uuid>,
}

async fn tell(
    conn: &mut PgConnection,
    at: Place,
    code: &str,
    key: &str,
    (title, sub): (&str, &str),
    object: (&str, Uuid),
    skip: Option<Uuid>,
) -> AppResult<()> {
    let Some(def) = reg::event(code) else {
        return Ok(());
    };
    let new = New {
        tenant: at.tenant,
        store: at.store,
        def,
        source: &format!("{code}:{key}"),
        title,
        sub,
        object: (object.0, Some(object.1)),
        requester: at.by,
        skip,
        ahead: false,
        near: None,
    };
    add(conn, &new).await?;
    Ok(())
}

async fn reached(conn: &mut PgConnection, tenant: Uuid, code: &str, sum: i64) -> AppResult<bool> {
    let def: Option<&EventDef> = reg::event(code);
    match def {
        Some(def) => Ok(sum >= threshold(conn, tenant, def).await?),
        None => Ok(false),
    }
}

fn no(number: i32) -> String {
    contracts::numbering::text(number)
}

fn joined(parts: &[Option<String>]) -> String {
    let parts: Vec<&str> = parts
        .iter()
        .flatten()
        .map(String::as_str)
        .filter(|p| !p.is_empty())
        .collect();
    parts.join(" · ")
}

/// Чек: компания, магазин, кассир, вид, номер, сумма, имя кассира.
type CheckRow = (Uuid, Uuid, Uuid, String, i32, i64, String);
/// Внесение или изъятие: компания, магазин, смена, вид, сумма, причина, сотрудник, его имя.
type CashRow = (Uuid, Uuid, Uuid, String, i64, String, Uuid, String, bool, i32);

/// Чек: подтверждение кассиру; продажа ниже закупочной цены.
pub(crate) async fn check(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(id) = uuid_of(payload, "check_id") else {
        return Ok(());
    };
    let found: Option<CheckRow> = sqlx::query_as(concat!(
        "SELECT c.tenant_id, c.store_id, c.cashier_id, c.kind, coalesce(c.number, 0), c.total, ",
        who!("u"),
        " FROM pos_checks c JOIN users u ON u.id = c.cashier_id WHERE c.id = $1 AND c.status <> 'held'"
    ))
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((tenant, store, cashier, kind, number, total, name)) = found else {
        return Ok(());
    };
    let at = Place {
        tenant,
        store: Some(store),
        by: Some(cashier),
    };
    let (code, title) = if kind == "return" {
        ("my.return", i18n::t!("notify-my-return", no = no(number)))
    } else {
        ("my.sale", i18n::t!("notify-my-sale", no = no(number)))
    };
    let sub = i18n::t!("notify-sum", sum = money_text(total));
    let key = id.to_string();
    tell(conn, at, code, &key, (&title, &sub), ("check", id), None).await?;
    if kind == "return" {
        return Ok(());
    }
    let below: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT p.name FROM pos_check_lines l JOIN skus k ON k.id = l.sku_id JOIN products p ON p.id = k.product_id
         WHERE l.check_id = $1 AND l.amount < l.cost_amount ORDER BY p.name",
    )
    .bind(id)
    .fetch_all(&mut *conn)
    .await?;
    if below.is_empty() {
        return Ok(());
    }
    let title = i18n::t!("notify-below-cost", no = no(number));
    let sub = joined(&[Some(names(&below)), Some(i18n::t!("notify-by", n = name))]);
    tell(conn, at, "pos.below_cost", &key, (&title, &sub), ("check", id), None).await
}

/// «Первый, второй, третий и ещё 2».
pub(crate) fn names(list: &[String]) -> String {
    let shown = list.iter().take(3).map(String::as_str).collect::<Vec<_>>().join(", ");
    match list.len().saturating_sub(3) {
        0 => shown,
        more => i18n::t!("notify-and-more", list = shown, n = more),
    }
}

pub(crate) async fn shift_opened(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(id) = uuid_of(payload, "shift_id") else {
        return Ok(());
    };
    let found: Option<(Uuid, Uuid, i32, i64, Uuid, String, String)> = sqlx::query_as(concat!(
        "SELECT s.tenant_id, s.store_id, s.number, s.cash_start, s.opened_by, d.name, ",
        who!("u"),
        " FROM shifts s JOIN devices d ON d.id = s.device_id JOIN users u ON u.id = s.opened_by WHERE s.id = $1"
    ))
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((tenant, store, number, cash, by, device, name)) = found else {
        return Ok(());
    };
    let title = i18n::t!("notify-shift-start", number = no(number));
    let sub = joined(&[
        Some(name),
        Some(device),
        Some(i18n::t!("notify-cash-start", sum = money_text(cash))),
    ]);
    let at = Place {
        tenant,
        store: Some(store),
        by: Some(by),
    };
    let key = id.to_string();
    tell(
        conn,
        at,
        "pos.shift_start",
        &key,
        (&title, &sub),
        ("shift", id),
        Some(by),
    )
    .await
}

/// «Итоги закрытой смены»: по умолчанию выключено.
pub(crate) async fn shift_total(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(id) = uuid_of(payload, "shift_id") else {
        return Ok(());
    };
    let found: Option<(Uuid, Uuid, i32, Option<Uuid>, i64, i64)> = sqlx::query_as(
        "SELECT s.tenant_id, s.store_id, s.number, s.closed_by,
                coalesce(sum(CASE WHEN c.kind = 'return' THEN -c.total ELSE c.total END), 0)::bigint,
                count(c.id) FILTER (WHERE c.kind = 'sale')
         FROM shifts s LEFT JOIN pos_checks c ON c.shift_id = s.id AND c.status <> 'held'
         WHERE s.id = $1 GROUP BY s.id",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((tenant, store, number, by, revenue, checks)) = found else {
        return Ok(());
    };
    let title = i18n::t!("notify-shift-total", number = no(number));
    let sub = i18n::t!("notify-shift-total-text", sum = money_text(revenue), checks = checks);
    let at = Place {
        tenant,
        store: Some(store),
        by,
    };
    let key = id.to_string();
    tell(conn, at, "pos.shift_total", &key, (&title, &sub), ("shift", id), None).await
}

/// Внесение или изъятие от порога.
pub(crate) async fn cash_moved(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(id) = uuid_of(payload, "op_id") else {
        return Ok(());
    };
    let found: Option<CashRow> = sqlx::query_as(concat!(
        "SELECT o.tenant_id, s.store_id, s.id, o.kind, o.amount, r.name, o.user_id, ",
        who!("u"),
        ", o.adjustment, s.number FROM cash_operations o JOIN shifts s ON s.id = o.shift_id JOIN reasons r ON r.id = o.reason_id
          JOIN users u ON u.id = o.user_id WHERE o.id = $1"
    ))
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((tenant, store, shift, kind, amount, reason, by, name, adjustment, number)) = found else {
        return Ok(());
    };
    // «Исправить остаток» — такое же расхождение, как при закрытии смены: порог и получатели его (замечание 1147).
    let code = if adjustment { "pos.shift_diff" } else { "pos.cash" };
    if !reached(conn, tenant, code, amount).await? {
        return Ok(());
    }
    let title = if adjustment {
        let kind = if kind == "in" {
            i18n::tr("cash-surplus")
        } else {
            i18n::tr("cash-shortage")
        };
        let number = contracts::numbering::text(number);
        i18n::t!(
            "notify-cash-fix",
            number = number,
            kind = kind,
            sum = money_text(amount)
        )
    } else if kind == "in" {
        i18n::t!("notify-cash-in", sum = money_text(amount))
    } else {
        i18n::t!("notify-cash-out", sum = money_text(amount))
    };
    let sub = joined(&[Some(name), Some(i18n::t!("notify-reason", w = reason))]);
    let at = Place {
        tenant,
        store: Some(store),
        by: Some(by),
    };
    let key = id.to_string();
    tell(conn, at, code, &key, (&title, &sub), ("shift", shift), None).await
}

/// «Заказ № 5 отменён» — всем, кроме того, кто отменил.
pub(crate) async fn order_cancelled(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let (Some(id), Some(by)) = (uuid_of(payload, "order_id"), uuid_of(payload, "user_id")) else {
        return Ok(());
    };
    let found: Option<(Uuid, Uuid, i32, Option<String>)> =
        sqlx::query_as("SELECT tenant_id, store_id, number, cancel_reason FROM orders WHERE id = $1")
            .bind(id)
            .fetch_optional(&mut *conn)
            .await?;
    let Some((tenant, store, number, reason)) = found else {
        return Ok(());
    };
    let title = i18n::t!("notify-order-cancel", no = no(number));
    let sub = joined(&[
        name_of(conn, by).await?,
        reason.map(|w| i18n::t!("notify-reason", w = w)),
    ]);
    let at = Place {
        tenant,
        store: Some(store),
        by: Some(by),
    };
    let key = id.to_string();
    tell(conn, at, "orders.cancel", &key, (&title, &sub), ("order", id), Some(by)).await
}

async fn name_of(conn: &mut PgConnection, user: Uuid) -> AppResult<Option<String>> {
    Ok(
        sqlx::query_scalar(concat!("SELECT ", who!("u"), " FROM users u WHERE u.id = $1"))
            .bind(user)
            .fetch_optional(conn)
            .await?,
    )
}

#[derive(sqlx::FromRow)]
struct Posted {
    tenant_id: Uuid,
    store_id: Uuid,
    doc_type: String,
    number: i32,
    total_qty: i32,
    total_cost: i64,
    posted_by: Uuid,
    created_by: Option<Uuid>,
    parent_doc_id: Option<Uuid>,
    /// Единица товаров документа; единицы разные — штуки.
    unit: String,
    /// Повторное проведение после отмены — новое событие.
    posted: i64,
    name: String,
}

/// Документ склада проведён: подтверждение сотруднику, крупное списание, недостача, изменение цен.
pub(crate) async fn document(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(id) = uuid_of(payload, "doc_id") else {
        return Ok(());
    };
    let found: Option<Posted> = sqlx::query_as(concat!(
        "SELECT d.tenant_id, d.store_id, d.doc_type, coalesce(d.number, 0) AS number, d.total_qty, d.total_cost, d.posted_by,
                d.created_by, d.parent_doc_id, extract(epoch FROM d.posted_at)::bigint AS posted,
                (SELECT CASE WHEN count(DISTINCT p.unit_code) = 1 THEN min(p.unit_code) ELSE 'pcs' END
                 FROM (SELECT sku_id FROM stock_moves WHERE source_id = d.id
                       UNION SELECT sku_id FROM document_lines WHERE document_id = d.id) m
                 JOIN skus k ON k.id = m.sku_id JOIN products p ON p.id = k.product_id) AS unit, ",
        who!("u"),
        " AS name FROM documents d JOIN users u ON u.id = d.posted_by WHERE d.id = $1 AND d.status = 'posted'"
    ))
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    // Списание недостачи — часть инвентаризации: о ней — своё уведомление.
    let Some(d) = found.filter(|d| d.parent_doc_id.is_none()) else {
        return Ok(());
    };
    let at = Place {
        tenant: d.tenant_id,
        store: Some(d.store_id),
        by: Some(d.posted_by),
    };
    let key = format!("{id}:{}", d.posted);
    let object = (d.doc_type.as_str(), id);
    let number = no(d.number);
    let (code, title) = match d.doc_type.as_str() {
        "receipt" => ("my.receipt", i18n::t!("notify-my-receipt", no = number.as_str())),
        "writeoff" => ("my.writeoff", i18n::t!("notify-my-writeoff", no = number.as_str())),
        "revalue" => ("my.revalue", i18n::t!("notify-my-revalue", no = number.as_str())),
        _ => ("my.inventory", i18n::t!("notify-my-inventory", no = number.as_str())),
    };
    let qty = if d.doc_type == "inventory" {
        String::new()
    } else {
        qty_text(d.total_qty, &d.unit)
    };
    tell(conn, at, code, &key, (&title, &qty), object, None).await?;
    // Черновик готовил один, провёл другой: автор узнаёт, что его документ проведён (замечание 634).
    if let Some(author) = d.created_by.filter(|a| *a != d.posted_by) {
        let to = Place {
            tenant: at.tenant,
            store: at.store,
            by: Some(author),
        };
        let sub = joined(&[Some(qty.clone()), Some(i18n::t!("notify-by", n = d.name.as_str()))]);
        tell(conn, to, code, &key, (&title, &sub), object, None).await?;
    }
    match d.doc_type.as_str() {
        "writeoff" if reached(conn, d.tenant_id, "stock.writeoff", d.total_cost).await? => {
            let title = i18n::t!("notify-writeoff", no = number.as_str());
            let sub = joined(&[Some(qty), Some(d.name)]);
            tell(conn, at, "stock.writeoff", &key, (&title, &sub), object, None).await
        }
        "inventory" => {
            let (short, unit): (i64, String) = sqlx::query_as(
                "SELECT coalesce(sum(abs(i.qty_diff)), 0)::bigint,
                        CASE WHEN count(DISTINCT p.unit_code) = 1 THEN min(p.unit_code) ELSE 'pcs' END
                 FROM inventory_results i LEFT JOIN skus k ON k.id = i.sku_id LEFT JOIN products p ON p.id = k.product_id
                 WHERE i.document_id = $1 AND i.kind = 'shortage'",
            )
            .bind(id)
            .fetch_one(&mut *conn)
            .await?;
            if short == 0 {
                return Ok(());
            }
            let title = i18n::t!("notify-shortage", no = number.as_str());
            let qty = qty_text(i32::try_from(short).unwrap_or(i32::MAX), &unit);
            let sub = joined(&[Some(qty), Some(d.name)]);
            tell(conn, at, "stock.shortage", &key, (&title, &sub), object, None).await
        }
        "receipt" | "revalue" => {
            let changed: Vec<String> = sqlx::query_scalar(
                "SELECT p.name FROM price_history h JOIN products p ON p.id = h.product_id
                 JOIN documents d ON d.id = h.source_id
                 WHERE h.source_id = $1 AND h.old_price > 0 AND h.at >= d.posted_at ORDER BY p.name",
            )
            .bind(id)
            .fetch_all(&mut *conn)
            .await?;
            if changed.is_empty() {
                return Ok(());
            }
            let title = if d.doc_type == "receipt" {
                i18n::t!("notify-prices-receipt", no = number.as_str())
            } else {
                i18n::t!("notify-prices-revalue", no = number.as_str())
            };
            let sub = joined(&[Some(names(&changed)), Some(d.name)]);
            tell(conn, at, "stock.price", &key, (&title, &sub), object, None).await
        }
        _ => Ok(()),
    }
}

/// Документ отменили раньше сводки: «Изменение цены» о нём в неё не попадает (замечание 713).
pub(crate) async fn document_undone(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    sqlx::query(
        "UPDATE notifications SET read_at = now(), due = NULL
         WHERE event = 'stock.price' AND object_id = $1 AND due IS NOT NULL AND read_at IS NULL",
    )
    .bind(uuid_of(payload, "doc_id"))
    .execute(conn)
    .await?;
    Ok(())
}

/// Цена изменена в карточке товара.
pub(crate) async fn price_changed(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let (Some(id), Some(by)) = (uuid_of(payload, "product_id"), uuid_of(payload, "user_id")) else {
        return Ok(());
    };
    let price = |key: &str| payload.get(key).and_then(Value::as_i64).unwrap_or(0);
    let (old, new) = (price("old"), price("new"));
    let found: Option<(Uuid, String)> = sqlx::query_as("SELECT tenant_id, name FROM products WHERE id = $1")
        .bind(id)
        .fetch_optional(&mut *conn)
        .await?;
    // Первая цена — не изменение.
    let Some((tenant, name)) = found.filter(|_| old > 0) else {
        return Ok(());
    };
    let title = i18n::t!("notify-price", name = name);
    let prices = i18n::t!("notify-price-text", old = money_text(old), new = money_text(new));
    let sub = joined(&[Some(prices), name_of(conn, by).await?]);
    let at = Place {
        tenant,
        store: None,
        by: Some(by),
    };
    let key = Uuid::now_v7().to_string();
    tell(conn, at, "stock.price", &key, (&title, &sub), ("product", id), None).await
}

pub(crate) async fn expense(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(id) = uuid_of(payload, "expense_id") else {
        return Ok(());
    };
    let found: Option<(Uuid, Uuid, i64, String, Option<Uuid>)> = sqlx::query_as(
        "SELECT e.tenant_id, e.store_id, e.amount, c.name, e.created_by FROM expenses e
         JOIN expense_categories c ON c.id = e.category_id WHERE e.id = $1",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((tenant, store, amount, category, by)) = found else {
        return Ok(());
    };
    let title = i18n::t!("notify-my-expense", name = category);
    let sub = i18n::t!("notify-sum", sum = money_text(amount));
    let at = Place {
        tenant,
        store: Some(store),
        by,
    };
    let key = id.to_string();
    tell(conn, at, "my.expense", &key, (&title, &sub), ("expense", id), None).await
}

pub(crate) async fn salary(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(id) = uuid_of(payload, "entry_id") else {
        return Ok(());
    };
    let found: Option<(Uuid, Uuid, i64, Option<Uuid>, String)> = sqlx::query_as(concat!(
        "SELECT e.tenant_id, e.user_id, abs(e.amount), e.created_by, ",
        who!("u"),
        " FROM payroll_entries e JOIN users u ON u.id = e.user_id WHERE e.id = $1"
    ))
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((tenant, employee, amount, by, name)) = found else {
        return Ok(());
    };
    let title = i18n::t!("notify-my-salary", name = name);
    let sub = i18n::t!("notify-sum", sum = money_text(amount));
    let at = Place {
        tenant,
        store: None,
        by,
    };
    let key = id.to_string();
    tell(conn, at, "my.salary", &key, (&title, &sub), ("user", employee), None).await
}

/// Названия прав из события: «Оформлять возврат, Менять цены и ещё 2» (замечание 571).
fn right_names(payload: &Value, key: &str) -> String {
    let titles: Vec<String> = payload
        .get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter_map(contracts::Permission::from_code)
        .map(|p| p.def().title().to_owned())
        .collect();
    names(&titles)
}

/// Изменены права роли, роль сотрудника; новая роль или новый сотрудник (замечание 576).
pub(crate) async fn rights(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(by) = uuid_of(payload, "user_id") else {
        return Ok(());
    };
    let author = name_of(conn, by).await?;
    let key = Uuid::now_v7().to_string();
    let created = payload.get("created").and_then(Value::as_bool).unwrap_or(false);
    if let Some(id) = uuid_of(payload, "employee_id") {
        let found: Option<(Uuid, String, String)> = sqlx::query_as(concat!(
            "SELECT u.tenant_id, r.name, ",
            who!("u"),
            " FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1"
        ))
        .bind(id)
        .fetch_optional(&mut *conn)
        .await?;
        let Some((tenant, role, name)) = found else {
            return Ok(());
        };
        let (title, now) = if created {
            (
                i18n::t!("notify-employee-new", name = name),
                i18n::t!("notify-employee-role", role = role),
            )
        } else {
            (
                i18n::t!("notify-role-of", name = name),
                i18n::t!("notify-role-now", role = role),
            )
        };
        let sub = joined(&[Some(now), author]);
        let at = Place {
            tenant,
            store: None,
            by: Some(by),
        };
        return tell(conn, at, "staff.rights", &key, (&title, &sub), ("user", id), None).await;
    }
    let Some(id) = uuid_of(payload, "role_id") else {
        return Ok(());
    };
    let found: Option<(Uuid, String)> = sqlx::query_as("SELECT tenant_id, name FROM roles WHERE id = $1")
        .bind(id)
        .fetch_optional(&mut *conn)
        .await?;
    let Some((tenant, role)) = found else {
        return Ok(());
    };
    if let Some(from) = uuid_of(payload, "copy_from") {
        recipients::copy_role(conn, id, from).await?;
    }
    let title = if created {
        i18n::t!("notify-role-new", role = role)
    } else {
        i18n::t!("notify-rights", role = role)
    };
    let at = Place {
        tenant,
        store: None,
        by: Some(by),
    };
    let listed = |key: &str| Some(right_names(payload, key)).filter(|l| !l.is_empty());
    let sub = joined(&[
        listed("added").map(|l| i18n::t!("notify-rights-added", list = l)),
        listed("removed").map(|l| i18n::t!("notify-rights-removed", list = l)),
        listed("narrowed").map(|l| i18n::t!("notify-rights-own", list = l)),
        listed("widened").map(|l| i18n::t!("notify-rights-all", list = l)),
        author,
    ]);
    tell(conn, at, "staff.rights", &key, (&title, &sub), ("role", id), None).await
}

/// Просят разрешение (ADR-0121): тем, кого назвал запрос, — у каждого свой предел, и роль о нём не говорит.
pub(crate) async fn asked(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(id) = uuid_of(payload, "ask_id") else {
        return Ok(());
    };
    let found: Option<(Uuid, Uuid, String, Option<i64>, String, String)> = sqlx::query_as(
        "SELECT a.tenant_id, d.store_id, a.title, a.amount, d.name,
                u.first_name || COALESCE(' ' || left(nullif(u.last_name, ''), 1) || '.', '')
         FROM permission_asks a JOIN devices d ON d.id = a.device_id JOIN users u ON u.id = a.asked_by
         WHERE a.id = $1 AND a.status = 'waiting'",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((tenant, store, what, amount, device, who)) = found else {
        return Ok(());
    };
    // Сумма видна сразу, до ответа.
    let what = amount.map_or(what.clone(), |v| format!("{what}, {}", money_text(v)));
    let title = i18n::t!("notify-ask", who = who, what = what);
    let sub = i18n::t!("notify-ask-text", device = device, minutes = 5);
    let to = payload.get("to").and_then(Value::as_array).cloned().unwrap_or_default();
    for user in to
        .iter()
        .filter_map(Value::as_str)
        .filter_map(|t| Uuid::parse_str(t).ok())
    {
        let at = Place {
            tenant,
            store: Some(store),
            by: Some(user),
        };
        tell(conn, at, "auth.ask", &id.to_string(), (&title, &sub), ("ask", id), None).await?;
    }
    Ok(())
}

pub(crate) async fn device(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(id) = uuid_of(payload, "device_id") else {
        return Ok(());
    };
    // Первый компьютер магазина — не событие: с него магазин начинает работу.
    let found: Option<(Uuid, Uuid, String, Option<Uuid>)> = sqlx::query_as(
        "SELECT tenant_id, store_id, name, created_by FROM devices d
         WHERE id = $1 AND EXISTS (SELECT 1 FROM devices o WHERE o.id <> d.id AND o.created_at < d.created_at)",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((tenant, store, name, by)) = found else {
        return Ok(());
    };
    let title = i18n::t!("notify-device", name = name);
    let by_code = payload.get("by_code").and_then(Value::as_bool) == Some(true);
    let sub = if by_code {
        i18n::tr("notify-device-text-code")
    } else {
        i18n::tr("notify-device-text")
    };
    let at = Place {
        tenant,
        store: Some(store),
        by,
    };
    let key = id.to_string();
    tell(conn, at, "system.device", &key, (&title, sub), ("device", id), None).await
}
