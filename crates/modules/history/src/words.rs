//! Запись журнала словами: что сделано, с чем, вторая строка, сумма, содержание и изменения.

use std::collections::HashMap;

use contracts::Permission;
use contracts::history::{HistoryChange, HistoryFact, HistoryItem, HistoryLink};
use platform::Granted;
use serde_json::Value;
use uuid::Uuid;

use crate::sql::{Object, Rec};
use crate::values::{self, capital, date, line, money, percent, quantity};

/// Что известно о людях, устройствах и объектах записей.
#[derive(Default)]
pub struct Names {
    pub objects: HashMap<Uuid, Object>,
    /// Название и вид устройства.
    pub devices: HashMap<Uuid, (String, String)>,
}

impl Names {
    fn name(&self, id: Option<Uuid>) -> Option<String> {
        self.objects.get(&id?).and_then(|o| o.name.clone())
    }
    fn device(&self, id: Option<Uuid>) -> Option<String> {
        self.devices.get(&id?).map(|(n, _)| n.clone())
    }
}

/// Кого и что ещё нужно найти для записи.
pub fn mentioned(r: &Rec) -> Vec<Uuid> {
    let keys = [
        "approved_by",
        "confirmed_user",
        "discount_by",
        "no_stock_approved_by",
        "asked_by",
        "ended_by",
        "user_id",
        "original",
        "reason_id",
        "object_id",
    ];
    let mut ids = vec![r.entity_id];
    ids.extend(r.user_id);
    ids.extend(keys.iter().filter_map(|k| r.uuid(k)));
    ids
}

#[derive(Default)]
pub struct Said {
    pub title: String,
    pub note: Option<String>,
    pub amount: Option<i64>,
    /// «Приёмка № 1-48», «Туфли лак»…
    pub object: Option<String>,
    pub reason: Option<String>,
    pub facts: Vec<HistoryFact>,
    pub changes: Vec<HistoryChange>,
    pub link: Option<HistoryLink>,
}

fn t(key: &str) -> &'static str {
    i18n::tr(key)
}

fn number(n: Option<i64>) -> Option<String> {
    Some(format!(
        "№\u{a0}{}",
        contracts::numbering::text(i32::try_from(n?).ok()?)
    ))
}

fn with(key: &str, n: &str) -> String {
    i18n::tr_args(key, vec![("n", i18n::arg(n))])
}

/// Объект записи внутри предложения: «приёмка № 1-48», «акция «Зимняя»»; у удалённого — из самой записи.
fn object(r: &Rec, names: &Names) -> Option<String> {
    let known = names.objects.get(&r.entity_id);
    let no = known.and_then(|o| o.number).map(i64::from).or_else(|| r.int("number"));
    let name = known
        .and_then(|o| o.name.clone())
        .or_else(|| r.text("name").map(str::to_owned));
    let quoted = || name.as_deref().map(|n| format!("«{n}»"));
    let first = |key: &str| {
        r.diff["changes"].as_array().into_iter().flatten().find_map(|c| {
            (c["field"] == key).then(|| c["new"].as_str().or(c["old"].as_str()).map(|v| format!("«{v}»")))?
        })
    };
    match r.entity.as_str() {
        "pos_checks" => number(no).map(|n| with("hist-o-check", &n)),
        "orders" => number(no).map(|n| with("hist-o-order", &n)),
        "shifts" => number(no).map(|n| with("hist-o-shift", &n)),
        "cash_operations" => number(no.or_else(|| r.int("shift"))).map(|n| with("hist-o-shift", &n)),
        "shift_staff" => number(no).map(|n| with("hist-o-shift", &n)),
        "documents" => Some(with(
            &format!("hist-o-{}", r.doc_type.as_deref()?),
            &number(no).unwrap_or_default(),
        )),
        "promotions" => quoted().map(|n| with("hist-o-promo", &n)),
        "roles" => quoted().map(|n| with("hist-o-role", &n)),
        "expenses" => quoted()
            .or_else(|| first("category"))
            .map(|n| with("hist-o-expense", &n)),
        "expense_plans" => quoted().map(|n| with("hist-o-expense", &n)),
        "products" | "suppliers" | "kb_articles" | "devices" | "expense_categories" => quoted(),
        "customers" => Some(name.unwrap_or_else(|| t("hist-o-customer-gone").to_owned())),
        "users" => name,
        "locations" => r.text("code").map(str::to_owned),
        "location_zones" => name.or_else(|| r.text("letter").map(str::to_owned)),
        "ai_links" => r.text("service").map(str::to_owned),
        "month_closings" | "payroll_closings" => r.text("month").map(date),
        "output" => r.text("title").map(str::to_owned),
        _ => None,
    }
    .map(|o| o.trim().to_owned())
}

/// Ключ заголовка: `hist-t-<…>`.
fn title_key(r: &Rec) -> String {
    let event = r.event().replace('_', "-");
    let on = |yes, no| if r.diff["on"] == true { yes } else { no };
    let act = match r.action.as_str() {
        "create" => "create",
        "delete" => "delete",
        _ => "update",
    };
    let key = match r.entity.as_str() {
        "output" => r.op.as_str(),
        "pos_checks" => match r.op.as_str() {
            "sale" if r.int("discount_total").is_some_and(|d| d > 0) => "sale-discount",
            "sale" => "sale",
            "refund" => "refund",
            "removed" => "removed",
            "hold" => "hold",
            "delete" => "held-deleted",
            "print" => "check-print",
            _ => "check-fiscal",
        },
        "pos_approvals" if r.text("kind") == Some("no_stock") => "approved-no-stock",
        "pos_approvals" => "approved-discount",
        "permission_asks" => match (event.as_str(), r.diff["allow"].as_bool()) {
            ("ask", _) => "ask",
            ("ask-cancel", _) => "ask-cancel",
            (_, Some(false)) => "ask-refuse",
            _ => "ask-allow",
        },
        "promotions" if r.op == "cancel" => "promo-finish",
        "promotions" => return format!("hist-t-promo-{act}"),
        "customers" => match (r.op.as_str(), event.as_str()) {
            ("view_pd", _) => "customer-view",
            ("create", _) => "customer-create",
            ("delete", "expired") => "customer-expired",
            ("delete", _) => "customer-erase",
            _ => "customer-update",
        },
        "orders" => match event.as_str() {
            "assembling" | "assembled" | "paid" | "unpaid" | "issued" | "cancel" => {
                return format!("hist-t-order-{event}");
            }
            _ if act == "create" => "order-create",
            _ => "order-edit",
        },
        "documents" => match (r.op.as_str(), event.as_str()) {
            ("post", _) if r.doc_type.as_deref() == Some("writeoff") => "writeoff-post",
            ("post", _) => "receipt-post",
            ("unpost", _) => "receipt-unpost",
            ("print", _) => "labels",
            ("load", _) if r.diff.get("photo_ai").is_some() => "load-photo",
            ("load" | "reprice", _) => r.op.as_str(),
            ("regrade", _) if r.diff["off"] == true => "regrade-off",
            (_, "checked" | "taken" | "recount" | "manual" | "regrade" | "counter" | "released") => event.as_str(),
            (
                _,
                "count-start" | "count-cancel" | "count-end" | "place" | "place-done" | "review-confirm"
                | "review-reject",
            ) => event.as_str(),
            _ if act == "update" && r.diff.get("new_product").is_some() => "new-product",
            _ => return format!("hist-t-receipt-{act}"),
        },
        "products" if act == "update" && r.diff.get("place").is_some() => "product-place",
        "products" => return format!("hist-t-product-{act}"),
        "locations" => match (r.op.as_str(), r.diff["disabled"].as_bool()) {
            ("print", _) => "place-labels",
            (_, Some(true)) => "place-off",
            (_, Some(false)) => "place-on",
            _ => return format!("hist-t-place-{act}"),
        },
        "location_zones" if act == "create" => "zone-create",
        "location_zones" => "rack",
        "suppliers" => return format!("hist-t-supplier-{act}"),
        "shifts" => match r.op.as_str() {
            "open" => "shift-open",
            "close" => "shift-close",
            "move" => "shift-moved",
            _ => "zreport",
        },
        "cash_operations" => return format!("hist-t-cash-{}", r.op),
        "expenses" => return format!("hist-t-expense-{act}"),
        "expense_plans" if act == "delete" => "plan-stop",
        "expense_plans" => "plan-skip",
        "expense_categories" if act == "create" => "category-create",
        "expense_categories" if r.diff["hidden"] == true => "category-hide",
        "expense_categories" => "category-show",
        "month_closings" if r.op == "month" => "month-close",
        "month_closings" => "month-reopen",
        "payroll_closings" if r.op == "month" => "payroll-close",
        "payroll_closings" => "payroll-reopen",
        "shift_staff" if r.op == "duty_on" => "duty-on",
        "shift_staff" => "duty-off",
        "users" => match (r.op.as_str(), event.as_str()) {
            ("login" | "pause" | "badpin", _) => r.op.as_str(),
            ("logout", _) if r.text("kind") == Some("switch") => "switch",
            ("logout", _) => "lock",
            ("print", _) => "badge",
            (_, "advance" | "payout" | "bonus" | "deduction") => return format!("hist-t-pay-{event}"),
            (_, "pin-reset" | "phone-code" | "phone-code-cancel" | "phone-connected") => event.as_str(),
            (_, "pay-cancel" | "scheme" | "scheme-delete" | "timesheet") => event.as_str(),
            (_, "close") => "employee-close",
            (_, "open") => "employee-open",
            _ if act == "create" => "employee-create",
            _ => "employee-update",
        },
        "stores" | "settings" => match event.as_str() {
            "store" | "look" | "logo" | "sales" | "inventory" | "numbers" | "print" | "receipt" | "labels" => {
                return format!("hist-t-set-{event}");
            }
            "details" => "set-details",
            _ if r.diff.get("ai").is_some() => "set-ai",
            _ if r.diff.get("security").is_some() => "set-security",
            _ => "set-other",
        },
        "customer_settings" => "set-customers",
        "roles" => return format!("hist-t-role-{act}"),
        "devices" => match (r.diff["pin_free"].as_bool(), r.diff["revoked"].as_bool()) {
            (Some(true), _) => "pin-free-on",
            (Some(false), _) => "pin-free-off",
            (_, Some(true)) => "device-unlink",
            _ if act == "create" => "device-create",
            _ if r.diff.get("own_till").is_some() => "device-till",
            _ => "device-owner",
        },
        "notify_settings" => match r.op.as_str() {
            "tg" => on("tg-on", "tg-off"),
            "push" => on("push-on", "push-off"),
            _ => "notify",
        },
        "backup" => match r.op.as_str() {
            "export" => "copy-export",
            "upload" => "copy-upload",
            "restore" => "copy-restore",
            _ => "copy",
        },
        "kb_articles" => return format!("hist-t-kb-{act}"),
        "ai_links" if act == "delete" => "ai-unlink",
        "ai_links" => "ai-link",
        _ => "set-other",
    };
    format!("hist-t-{key}")
}

/// Состояние объекта до и после — у операций, которые его меняют.
fn status(r: &Rec) -> Option<HistoryChange> {
    let (old, new) = match (r.entity.as_str(), r.op.as_str()) {
        ("documents", "create") => (None, Some("draft")),
        ("documents", "post") => (Some("draft"), Some("posted")),
        ("documents", "unpost") => (Some("posted"), Some("draft")),
        ("documents", "delete") => (Some("draft"), Some("deleted")),
        ("shifts", "open") => (None, Some("opened")),
        ("shifts", "close") => (Some("opened"), Some("closed")),
        ("month_closings" | "payroll_closings", "month") => (Some("month-open"), Some("month-closed")),
        ("month_closings" | "payroll_closings", _) => (Some("month-closed"), Some("month-open")),
        _ => return None,
    };
    let word = |v: &str| t(&format!("hist-v-{v}"));
    Some(line(t("hist-x-status"), old.map(word), new.map(word)))
}

/// Права роли: что добавили, убрали, где изменили область и PIN-код.
fn role_changes(d: &Value) -> Vec<HistoryChange> {
    let title = |c: &str| Permission::from_code(c).map_or_else(|| c.to_owned(), |p| capital(p.def().title()));
    let codes = |v: &Value| -> Vec<String> {
        v.as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| c.as_str().map(str::to_owned))
            .collect()
    };
    let mut out = Vec::new();
    let mut each = |key: &str, old: &str, new: &str| {
        for c in codes(&d[key]) {
            out.push(line(title(&c), Some(t(old)), Some(t(new))));
        }
    };
    each("added", "hist-v-no", "hist-v-has");
    each("removed", "hist-v-has", "hist-v-no");
    each("narrowed", "hist-v-all", "hist-v-own");
    each("widened", "hist-v-own", "hist-v-all");
    each("pin_on", "hist-v-pin-off", "hist-v-pin-on");
    each("pin_off", "hist-v-pin-on", "hist-v-pin-off");
    let (was, now) = (codes(&d["denied"][0]), codes(&d["denied"][1]));
    for c in now.iter().filter(|c| !was.contains(c)) {
        out.push(line(title(c), Some(t("hist-v-ask")), Some(t("hist-v-deny"))));
    }
    for c in was.iter().filter(|c| !now.contains(c)) {
        out.push(line(title(c), Some(t("hist-v-deny")), Some(t("hist-v-ask"))));
    }
    let free = &d["discount_free_bp"];
    if free.is_array() && free[0] != free[1] {
        let size = |v: &Value| v.as_i64().map(percent);
        out.push(line(
            t("hist-f-discount-free"),
            size(&free[0]).as_deref(),
            size(&free[1]).as_deref(),
        ));
    }
    for key in ["home_blocks", "notify"] {
        if d[key].is_array() && d[key][0] != d[key][1] {
            out.push(line(
                t(&format!("hist-f-{}", key.replace('_', "-"))),
                None,
                Some(t("hist-v-edited")),
            ));
        }
    }
    out
}

/// Уведомления магазина: у каждого события — что изменилось.
fn notify_changes(d: &Value) -> Vec<HistoryChange> {
    let mut out = Vec::new();
    for e in d["events"].as_array().into_iter().flatten() {
        let Some(code) = e["event"].as_str() else { continue };
        let name = match t(&format!("event-{}-name", code.replace(['.', '_'], "-"))) {
            "—" => code,
            name => name,
        };
        for key in ["everyone", "roles", "users", "freq", "threshold"] {
            let pair = &e[key];
            if pair[0] == pair[1] {
                continue;
            }
            let label = format!("{name}: {}", t(&format!("hist-f-{key}")));
            let shown = |v: &Value| match v {
                Value::Bool(b) => Some(t(if *b { "hist-v-yes" } else { "hist-v-no" }).to_owned()),
                Value::String(s) => Some(values::word("freq", s).map_or_else(|| s.clone(), str::to_owned)),
                _ => None,
            };
            let (old, new) = (shown(&pair[0]), shown(&pair[1]));
            // Роли и сотрудники записаны списками номеров, порог — в единицах события: только то, что они изменены.
            let new = if old.is_none() && new.is_none() {
                Some(t("hist-v-edited").to_owned())
            } else {
                new
            };
            out.push(HistoryChange { label, old, new });
        }
    }
    out
}

fn changes(r: &Rec, granted: &Granted) -> Vec<HistoryChange> {
    let person = matches!(r.entity.as_str(), "users" | "customers" | "orders");
    let mut out: Vec<HistoryChange> = status(r).into_iter().collect();
    out.extend(values::changes(&r.diff, granted, person));
    match r.entity.as_str() {
        "roles" if r.op == "update" => out.extend(role_changes(&r.diff)),
        "notify_settings" => out.extend(notify_changes(&r.diff)),
        "customers" => {
            for f in r.diff["fields"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                out.push(line(
                    t(&format!("hist-f-{}", f.replace('_', "-"))),
                    None,
                    Some(t("hist-v-edited")),
                ));
            }
        }
        _ => {}
    }
    for (key, before, after) in [("terms", "", ""), ("security", "from", "to"), ("ai", "before", "after")] {
        let part = &r.diff[key];
        if part.is_array() {
            out.extend(values::changes(
                &serde_json::json!({ "changes": part }),
                granted,
                person,
            ));
        } else if part.is_object() && r.diff.get("changes").is_none() {
            // У старых записей настроек — оба состояния целиком.
            let list = module_core::audit::changes(&part[before], &part[after]).unwrap_or_default();
            out.extend(values::changes(
                &serde_json::json!({ "changes": list }),
                granted,
                person,
            ));
        }
    }
    out
}

/// Товары, записанные в самой операции.
pub fn items(r: &Rec) -> (Vec<HistoryItem>, i32) {
    let list = r.diff["items"].as_array().into_iter().flatten();
    let items = list
        .filter_map(|i| {
            Some(HistoryItem {
                name: i["name"].as_str()?.to_owned(),
                qty: quantity(i["qty"].as_i64()?, i["unit"].as_str().unwrap_or_default()),
                sum: i["sum"].as_i64(),
            })
        })
        .collect();
    (items, i32::try_from(r.int("items_more").unwrap_or(0)).unwrap_or(0))
}

/// Содержание, причина, сумма и вторая строка списка.
fn content(r: &Rec, names: &Names, s: &mut Said) {
    let mut facts: Vec<(&str, Option<String>)> = Vec::new();
    let sum = |k: &str| r.int(k).map(money);
    let text = |k: &str| r.text(k).map(str::to_owned);
    let own = names.objects.get(&r.entity_id);
    let diff_line = |d: i64| match d {
        0 => ("hist-x-even", Some(t("hist-v-yes").to_owned())),
        d if d < 0 => ("hist-x-short", Some(money(-d))),
        d => ("hist-x-surplus", Some(money(d))),
    };
    match r.entity.as_str() {
        "pos_checks" => {
            s.amount = r
                .int("total")
                .or_else(|| r.int("held_deleted"))
                .filter(|_| r.op != "update");
            let discount = r.int("discount_total").filter(|d| *d > 0).map(money);
            s.note = discount.clone().map(|d| format!("{} {d}", t("hist-x-discount")));
            let short = r.diff["no_stock"].as_array().map(Vec::len).filter(|n| *n > 0);
            facts = vec![
                ("hist-x-discount", discount),
                (
                    "hist-x-original",
                    number(
                        names
                            .objects
                            .get(&r.uuid("original").unwrap_or_default())
                            .and_then(|o| o.number)
                            .map(i64::from),
                    ),
                ),
                ("hist-x-no-stock", short.map(|n| n.to_string())),
                (
                    "hist-x-was-held",
                    (r.diff["was_held"] == true).then(|| t("hist-v-yes").to_owned()),
                ),
            ];
            s.reason = text("reason");
        }
        "pos_approvals" => {
            let lines = || r.diff["lines"].as_array().into_iter().flatten();
            let discount: i64 = lines().filter_map(|l| l["discount"].as_i64()).sum();
            facts = vec![
                ("hist-x-discount", (discount > 0).then(|| money(discount))),
                (
                    "hist-x-qty",
                    Some(with(
                        "hist-x-qty-n",
                        &lines().filter_map(|l| l["qty"].as_i64()).sum::<i64>().to_string(),
                    )),
                ),
            ];
        }
        "permission_asks" => {
            s.amount = r.int("amount");
            s.note = text("title");
            facts = vec![
                ("hist-x-what", text("title")),
                (
                    "hist-x-right",
                    text("permission")
                        .and_then(|c| Permission::from_code(&c))
                        .map(|p| capital(p.def().title())),
                ),
                ("hist-x-discount", r.int("percent_bp").map(percent)),
                ("hist-x-asked-by", names.name(r.uuid("asked_by"))),
            ];
        }
        "orders" => {
            s.amount = r.int("total");
            s.reason = names.name(r.uuid("reason_id"));
        }
        "customers" => s.note = Some(s.object.clone().unwrap_or_default()).filter(|v| !v.is_empty()),
        "documents" => {
            s.amount = r.int("total_sale").filter(|v| *v > 0);
            let qty = r.int("total_qty").map(|n| with("hist-x-qty-n", &n.to_string()));
            let place = text("place");
            let file = text("excel").or_else(|| text("photo_ai"));
            s.note = qty.clone().or_else(|| place.clone()).or_else(|| file.clone());
            let how = |k: &str| text(k).filter(|_| r.op == "regrade");
            facts = vec![
                ("hist-x-qty", qty),
                ("hist-x-places", place),
                ("hist-x-file", file),
                (
                    "hist-x-lines",
                    r.int("rows")
                        .or_else(|| r.int("lines").filter(|_| r.op == "check"))
                        .map(|n| n.to_string()),
                ),
                (
                    "hist-x-skipped",
                    r.int("skipped").filter(|n| *n > 0).map(|n| n.to_string()),
                ),
                ("hist-x-labels", r.int("labels").map(|n| n.to_string())),
                ("hist-x-printer", text("printer")),
                ("hist-x-from", how("from")),
                ("hist-x-to", how("to")),
                (
                    "hist-x-counted",
                    r.int("qty")
                        .filter(|_| r.event() == "place_done")
                        .map(|n| n.to_string()),
                ),
            ];
            match r.op.as_str() {
                "unpost" => s.reason = r.comment.clone(),
                // Кто где считал и какие места пересчитать — только в пояснении записи.
                "count" => {
                    s.note = r
                        .comment
                        .clone()
                        .filter(|c| Some(c.as_str()) != Some(t("inventory-audit-started")))
                }
                _ => {}
            }
        }
        "products" if r.op == "delete" => s.reason = r.comment.clone(),
        "locations" => {
            let places = r.diff["places"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str);
            facts = vec![
                ("hist-x-places", Some(places.collect::<Vec<_>>().join(", "))),
                ("hist-x-labels", r.int("labels").map(|n| n.to_string())),
            ];
        }
        "location_zones" => {
            let codes = r.diff["locations"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str);
            facts = vec![("hist-x-places", Some(codes.collect::<Vec<_>>().join(", ")))];
        }
        "shifts" => {
            facts = vec![
                ("hist-x-cash-start", sum("cash_start")),
                ("hist-x-expected", sum("expected")),
                ("hist-x-counted", sum("counted")),
            ];
            if let Some(d) = r.int("diff") {
                facts.push(diff_line(d));
                s.note = Some(match diff_line(d) {
                    (key, _) if d == 0 => t(key).to_owned(),
                    (key, v) => format!("{} {}", t(key), v.unwrap_or_default()),
                });
            }
            facts.push(("hist-x-cash-next", sum("cash_next")));
            facts.push(("hist-x-from", names.device(r.uuid("from_device"))));
            facts.push(("hist-x-to", names.device(r.uuid("to_device"))));
            if r.op == "open" {
                s.note = sum("cash_start").map(|v| format!("{} {v}", t("hist-x-cash-start")));
            }
            if r.op == "close" {
                facts.push(("hist-f-z-sum", sum("z_sum")));
            }
        }
        "cash_operations" => {
            s.amount = r.int("amount").or_else(|| r.int("diff").map(i64::abs));
            facts = vec![
                (
                    "hist-x-shift",
                    number(own.and_then(|o| o.number).map(i64::from).or_else(|| r.int("shift"))),
                ),
                ("hist-x-expected", sum("expected")),
                ("hist-x-counted", sum("counted")),
            ];
            if let Some(d) = r.int("diff") {
                facts.push(diff_line(d));
            }
            s.reason = text("reason");
            facts.push(("hist-x-comment", text("note")));
            s.note = s.reason.clone();
        }
        "expenses" => {
            let field = |k: &str| {
                let all = r.diff["changes"].as_array().into_iter().flatten();
                all.filter(|c| c["field"] == k)
                    .find_map(|c| c["new"].as_str().or(c["old"].as_str()))
                    .and_then(|v| v.parse().ok())
            };
            s.amount = field("amount").or_else(|| own.and_then(|o| o.total));
        }
        "month_closings" => {
            facts = vec![("hist-x-net", sum("net"))];
            s.reason = r.comment.clone();
        }
        "payroll_closings" => s.reason = r.comment.clone(),
        "shift_staff" => {
            let who = r.uuid("user_id");
            let name = names.name(who).filter(|_| who != r.user_id);
            s.note = s.object.as_deref().map(capital).or_else(|| name.clone());
            facts = vec![("hist-x-who", name)];
        }
        "users" => {
            s.reason = text("reason");
            let amount = |k: &str| {
                let all = r.diff["changes"].as_array().into_iter().flatten();
                all.filter(|c| c["field"] == "amount")
                    .find_map(|c| c[k].as_str())
                    .and_then(|v| v.parse::<i64>().ok())
            };
            if r.op == "pay" {
                s.amount = amount("new").or_else(|| amount("old")).map(i64::abs);
            }
            facts = vec![("hist-x-attempt", r.int("count").map(|n| n.to_string()))];
            // Своя смена PIN-кода и Face ID записаны одним пояснением, без полей.
            s.note = r.comment.clone().filter(|_| r.event().is_empty() || r.op == "pause");
        }
        "devices" => facts = vec![("hist-x-who", names.name(r.uuid("owner_user_id")))],
        "backup" => {
            facts = vec![(
                "hist-x-all",
                (r.diff["all"] == true).then(|| t("hist-v-yes").to_owned()),
            )];
        }
        "output" => {
            s.note = text("title");
            facts = vec![
                ("hist-x-form", text("title")),
                (
                    "hist-x-how",
                    text("output")
                        .filter(|v| v != "print")
                        .and_then(|v| values::word("", &v))
                        .map(str::to_owned),
                ),
                (
                    "hist-x-file",
                    text("file")
                        .filter(|_| r.op == "export")
                        .map(|f| if f == "xlsx" { "Excel".into() } else { f.to_uppercase() }),
                ),
            ];
        }
        "roles" => {
            facts = vec![("hist-x-permissions", r.int("permissions").map(|n| n.to_string()))];
        }
        _ => {}
    }
    s.facts = facts
        .into_iter()
        .filter_map(|(label, v)| Some((label, v.filter(|v| !v.is_empty())?)))
        .map(|(label, value)| HistoryFact {
            label: t(label).into(),
            value,
        })
        .collect();
    if let Some(sum) = s.amount.filter(|_| !matches!(r.entity.as_str(), "expenses" | "users")) {
        let label = t(if r.entity == "documents" {
            "hist-x-sum-sale"
        } else {
            "hist-x-sum"
        });
        s.facts.insert(
            0,
            HistoryFact {
                label: label.into(),
                value: money(sum),
            },
        );
    }
}

/// Что открыть: объект записи, если он ещё есть.
fn link(r: &Rec, names: &Names) -> Option<HistoryLink> {
    let id = r.uuid("object_id").unwrap_or(r.entity_id);
    let o = names.objects.get(&id)?;
    let (kind, id) = match (o.kind.as_str(), o.link_id) {
        ("cash", Some(shift)) => ("shift", shift),
        ("held" | "cash" | "device" | "plan" | "category" | "reason" | "zone", _) => return None,
        (kind, _) => (kind, o.id),
    };
    Some(HistoryLink {
        kind: kind.to_owned(),
        id,
    })
}

pub fn say(r: &Rec, names: &Names, granted: &Granted) -> Said {
    let object = object(r, names);
    let title = i18n::tr_args(
        &title_key(r),
        vec![("o", i18n::arg(object.as_deref().unwrap_or_default()))],
    );
    let mut s = Said {
        // Объекта записи уже нет: «Удалён товар» без хвоста.
        title: title.trim_end_matches([' ', ',', ':']).replace("  ", " "),
        object: object.map(|o| capital(&o)),
        link: link(r, names),
        ..Said::default()
    };
    content(r, names, &mut s);
    s.changes = changes(r, granted);
    // У новой записи прежних значений нет: её поля — содержание, а не изменения.
    if r.action == "create" && r.entity != "documents" && r.entity != "shifts" {
        for c in std::mem::take(&mut s.changes) {
            s.facts.extend(c.new.map(|value| HistoryFact { label: c.label, value }));
        }
    }
    if s.note.is_none() && s.changes.len() <= 3 && r.action == "update" {
        let labels: Vec<&str> = s.changes.iter().map(|c| c.label.as_str()).collect();
        s.note = Some(labels.join(", ")).filter(|n| !n.is_empty());
    }
    s
}

/// Кто подтвердил: названный в записи сотрудник, иначе — тот, кто сделал сам.
pub fn confirmed_by(r: &Rec, names: &Names) -> Option<String> {
    let id = [
        "approved_by",
        "confirmed_user",
        "discount_by",
        "no_stock_approved_by",
        "ended_by",
    ]
    .iter()
    .find_map(|k| r.uuid(k));
    if id.is_none() && r.confirm == "none" {
        return None;
    }
    names.name(id.or(r.user_id))
}
