//! «История» разделов (ADR-0135): что записывается, как называется, кто что видит.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{Resp, TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@history.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";
const SELLER_PIN: &str = "6048";
const PARTS: [&str; 6] = ["sales", "stock", "partners", "money", "staff", "settings"];

fn id(v: &Value) -> Uuid {
    v.as_str().unwrap_or_else(|| panic!("нет id: {v:?}")).parse().unwrap()
}

fn find<'a>(list: &'a Value, key: &str, val: &str) -> &'a Value {
    let all = list.as_array().unwrap_or_else(|| panic!("не список: {list:?}"));
    all.iter()
        .find(|x| x[key] == val)
        .unwrap_or_else(|| panic!("нет {key} = {val}: {all:#?}"))
}

fn confirmed() -> Value {
    json!({ "confirmation": { "by": "pin", "pin": PIN } })
}

async fn login(app: &Router, s: &Seeded, role: RoleCode, pin: &str) -> String {
    let u = s.users.iter().find(|u| u.role == role).unwrap();
    sign_in(app, EMAIL, PASSWORD, u.user_id, &u.temporary_pin, pin).await.1
}

struct Shop {
    t: TestDb,
    app: Router,
    s: Seeded,
    owner: String,
    refs: Value,
}

impl Shop {
    async fn new() -> Shop {
        let t = TestDb::new().await;
        let app = t.app();
        let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
        let owner = login(&app, &s, RoleCode::Owner, PIN).await;
        let path = "/api/v1/catalog/references";
        let refs = call(&app, "GET", path, &[("authorization", &owner)], None).await.body;
        Shop { t, app, s, owner, refs }
    }

    async fn send(&self, auth: &str, method: &str, path: &str, body: Option<Value>) -> Resp {
        call(&self.app, method, path, &[("authorization", auth)], body).await
    }

    async fn ok(&self, path: &str, body: Value) -> Value {
        let r = self.send(&self.owner, "POST", path, Some(body)).await;
        assert!(r.status.is_success(), "{path}: {:?}", r.body);
        r.body
    }

    async fn get(&self, path: &str) -> Value {
        let r = self.send(&self.owner, "GET", path, None).await;
        assert_eq!(r.status, StatusCode::OK, "{path}: {:?}", r.body);
        r.body
    }

    async fn history(&self, part: &str, query: &str) -> Value {
        self.get(&format!("/api/v1/history/{part}?{query}")).await
    }

    /// Карточка записи с этим заголовком.
    async fn card(&self, part: &str, title: &str) -> Value {
        let list = self.history(part, "").await;
        let row = id(&find(&list["rows"], "title", title)["id"]);
        self.get(&format!("/api/v1/history/{part}/{row}")).await
    }

    fn size(&self, label: &str) -> Uuid {
        id(&find(
            &find(&self.refs["size_scales"], "name", "Обувь RU")["values"],
            "label",
            label,
        )["id"])
    }

    /// Проведённая приёмка: 37 × 2 и 38 × 2 по 12 000 ₸, цена 24 000 ₸. Возвращает документ и размер 37.
    async fn receipt(&self) -> (Uuid, Uuid) {
        let d = self
            .ok(
                "/api/v1/stock/receipts",
                json!({ "doc_date": "2026-12-01", "lines": [] }),
            )
            .await;
        let doc = id(&d["id"]);
        let product = json!({
            "version": d["version"], "name": "Ботильоны", "article": "A-124", "type_name": "Ботильоны",
            "category_id": id(&find(&self.refs["categories"], "name", "Обувь")["id"]),
            "gender": "female", "season": "demi", "unit_cost": 1_200_000, "sale_price": 2_400_000,
            "sizes": [{ "size_value_id": self.size("37"), "qty": 2 }, { "size_value_id": self.size("38"), "qty": 2 }]
        });
        let d = self
            .ok(&format!("/api/v1/stock/receipts/{doc}/products"), product)
            .await;
        // Правка цены и количества в черновике.
        let lines: Vec<Value> = d["lines"].as_array().unwrap().iter().enumerate().map(|(i, l)| json!({
            "sku_id": l["sku_id"], "qty": if i == 0 { 3 } else { 2 }, "unit_cost": 1_300_000, "sale_price": 2_400_000,
        })).collect();
        let sku = id(&lines[0]["sku_id"]);
        let body = json!({ "version": d["version"], "doc_date": "2026-12-01", "lines": lines });
        self.ok(&format!("/api/v1/stock/receipts/{doc}"), body).await;
        self.ok(&format!("/api/v1/stock/receipts/{doc}/post"), confirmed())
            .await;
        (doc, sku)
    }
}

fn labels(card: &Value) -> Vec<String> {
    let rows = card["changes"].as_array().unwrap();
    let shown = |v: &Value| v.as_str().unwrap_or("—").replace('\u{a0}', " ");
    rows.iter()
        .map(|c| format!("{}: {} / {}", shown(&c["label"]), shown(&c["old"]), shown(&c["new"])))
        .collect()
}

fn fact(card: &Value, label: &str) -> String {
    find(&card["facts"], "label", label)["value"]
        .as_str()
        .unwrap()
        .replace('\u{a0}', " ")
}

/// День магазина: приёмка, продажа со скидкой, исправление кассы, настройка — в своих разделах, с содержанием, товарами и
/// «было — стало».
#[tokio::test]
async fn a_day_is_told_in_words() {
    let shop = Shop::new().await;
    let (doc, sku) = shop.receipt().await;

    let posted = shop.card("stock", "Проведена приёмка №\u{a0}1").await;
    assert_eq!(
        (&posted["path"], &posted["object"]),
        (&json!("Склад › Приёмка"), &json!("Приёмка №\u{a0}1"))
    );
    assert_eq!(
        (&posted["row"]["confirm"], &posted["role"]),
        (&json!("none"), &json!("Владелец"))
    );
    assert_eq!(posted["confirmed_user"], Value::Null);
    assert_eq!(labels(&posted), ["Статус: Черновик / Проведён"]);
    assert_eq!(fact(&posted, "Сумма в ценах продажи"), "120 000 ₸");
    assert_eq!(posted["items"][0]["name"], "Ботильоны · 37");
    assert_eq!(posted["items"][0]["qty"], "3 пары");
    assert_eq!(posted["link"], json!({ "kind": "receipt", "id": doc }));
    assert!(
        posted["related"].as_array().unwrap().len() >= 2,
        "{:#?}",
        posted["related"]
    );

    let edited = shop.card("stock", "Изменён черновик, приёмка №\u{a0}1").await;
    assert_eq!(
        labels(&edited),
        [
            "Ботильоны · 37: 2 / 3",
            "Ботильоны · 37: Закупочная цена: 12 000 ₸ / 13 000 ₸",
            "Ботильоны · 38: Закупочная цена: 12 000 ₸ / 13 000 ₸"
        ]
    );

    // Продажа со скидкой 10 %.
    let shift = shop
        .ok("/api/v1/pos/shifts/open", json!({ "cash_start": 2_000_000 }))
        .await;
    let line = json!({ "sku_id": sku, "qty": 1, "discount": 240_000 });
    let check = Uuid::now_v7();
    shop.ok(
        "/api/v1/pos/approvals",
        json!({
            "check_id": check, "kind": "discount", "lines": [line], "confirmation": { "by": "pin", "pin": PIN }
        }),
    )
    .await;
    let sale = json!({ "id": check, "lines": [line],
        "payments": [{ "method": "cash", "amount": 2_160_000, "cash_given": 2_160_000 }] });
    shop.ok("/api/v1/pos/checks", sale).await;
    let sold = shop.card("sales", "Продажа со скидкой, чек №\u{a0}1").await;
    assert_eq!(sold["row"]["amount"], 2_160_000);
    assert_eq!(
        (fact(&sold, "Скидка"), fact(&sold, "Оплата")),
        ("2 400 ₸".into(), "Наличными".into())
    );
    assert_eq!(sold["items"][0]["name"], "Ботильоны · 37");
    assert_eq!(sold["row"]["important"], true);
    assert_eq!(sold["no_changes"], "Новая запись, прежних значений нет");

    // Остаток в кассе: по программе 41 600 ₸, посчитали 41 000 ₸.
    let reason = shop.refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["operation"] == "cash_diff" && r["name"] != "другое")
        .unwrap();
    shop.ok("/api/v1/pos/cash-fix", json!({
        "id": Uuid::now_v7(), "counted": 4_100_000, "expected": 4_160_000, "reason_id": reason["id"], "confirmation": { "by": "pin", "pin": PIN }
    })).await;
    let fixed = shop.card("money", "Исправлен остаток в кассе").await;
    assert_eq!(
        (fact(&fixed, "По программе"), fact(&fixed, "Недостача")),
        ("41 600 ₸".into(), "600 ₸".into())
    );
    assert_eq!(fixed["reason"], reason["name"]);
    assert_eq!(fixed["row"]["confirm"], "pin");
    assert_eq!(fixed["confirmed_user"], fixed["row"]["user"]);
    assert_eq!(fixed["link"], json!({ "kind": "shift", "id": shift["shift"]["id"] }));

    // Настройка: только изменённое поле.
    let mut numbers = shop.get("/api/v1/core/settings/numbers").await;
    numbers["revalue_step"] = json!(10_000);
    shop.ok("/api/v1/core/settings/numbers", numbers).await;
    let set = shop.card("settings", "Изменены числа и округление").await;
    assert_eq!(labels(&set), ["Округление цены: 1 ₸ / 100 ₸"]);

    // Фильтры, счёт и поиск.
    let list = shop.history("stock", "op=post;unpost&section=receipts").await;
    assert_eq!(
        (&list["total"], &list["rows"][0]["op"]),
        (&json!(1), &json!("Проведение"))
    );
    assert_eq!(shop.history("stock", "from=2020-01-01&to=2020-02-01").await["total"], 0);
    assert_eq!(
        shop.history("sales", "q=ботильоны").await["total"],
        0,
        "товары продажи — в карточке"
    );
    assert_eq!(shop.history("sales", "q=чек+1&important=true").await["total"], 1);
    assert!(
        shop.history("staff", "confirm=pin&op=login").await["total"]
            .as_i64()
            .unwrap()
            >= 1
    );
    assert_eq!(list["options"]["ops"][1]["name"], "Проведение");

    // На казахском — те же записи.
    let headers = [("authorization", shop.owner.as_str()), ("accept-language", "kk")];
    let kk = call(&shop.app, "GET", "/api/v1/history/stock", &headers, None)
        .await
        .body;
    assert_eq!(
        find(&kk["rows"], "op", "Өткізу")["title"],
        "Өткізілді: қабылдау №\u{a0}1"
    );
    shop.t.drop().await;
}

/// Без права «История действий всех сотрудников» — только свои действия и только в открытых подразделах; закупочных
/// цен в истории нет у того, кому они закрыты; без раздела — отказ.
#[tokio::test]
async fn everyone_sees_only_what_is_open_to_them() {
    let shop = Shop::new().await;
    let (_, sku) = shop.receipt().await;
    shop.ok("/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    let sale = |id: Uuid| {
        json!({ "id": id, "lines": [{ "sku_id": sku, "qty": 1 }],
        "payments": [{ "method": "cash", "amount": 2_400_000, "cash_given": 2_400_000 }] })
    };
    shop.ok("/api/v1/pos/checks", sale(Uuid::now_v7())).await;
    let seller = login(&shop.app, &shop.s, RoleCode::Seller, SELLER_PIN).await;
    let see = async |path: &str| {
        shop.send(&seller, "GET", &format!("/api/v1/history/{path}"), None)
            .await
    };
    let mine = see("sales").await;
    assert_eq!(
        (mine.status, &mine.body["total"]),
        (StatusCode::OK, &json!(0)),
        "чужая продажа не видна"
    );
    assert_eq!(mine.body["options"]["users"], json!([]));
    let codes: Vec<&str> = mine.body["options"]["sections"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["code"].as_str().unwrap())
        .collect();
    assert_eq!(codes, ["checks", "orders"]);
    assert_eq!(see("money").await.status, StatusCode::FORBIDDEN);
    assert_eq!(see("settings").await.status, StatusCode::FORBIDDEN);
    let theirs = shop.history("sales", "").await;
    let row = id(&theirs["rows"][0]["id"]);
    assert_eq!(see(&format!("sales/{row}")).await.status, StatusCode::NOT_FOUND);
    // Запись чужого раздела под своим адресом тоже не открыть.
    assert_eq!(see(&format!("stock/{row}")).await.status, StatusCode::NOT_FOUND);

    // Право видеть всех, но не закупку.
    sqlx::query(
        "INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
                 SELECT tenant_id, id, 'staff.history.all', 'all', false FROM roles WHERE code = 'seller'",
    )
    .execute(&shop.t.owner)
    .await
    .unwrap();
    // Право на приёмку у продавца — «свои»: чужих приёмок в истории нет и с правом видеть всех.
    let stock = see("stock?section=receipts").await.body;
    assert_eq!(stock["total"], 0);
    sqlx::query("UPDATE role_permissions SET scope = 'all' WHERE permission = 'stock.receipt.draft'")
        .execute(&shop.t.owner)
        .await
        .unwrap();
    let stock = see("stock").await.body;
    let edited = id(&find(&stock["rows"], "title", "Изменён черновик, приёмка №\u{a0}1")["id"]);
    let card = see(&format!("stock/{edited}")).await.body;
    assert_eq!(labels(&card), ["Ботильоны · 37: 2 / 3"], "{card:#?}");
    shop.t.drop().await;
}

/// Каждая операция, которую пишут модули, попадает в свой раздел, есть в фильтре и названа словами на обоих языках —
/// в том числе записи прежних сборок, где событий и «было — стало» нет.
#[tokio::test]
async fn every_operation_has_a_place_and_a_name() {
    let shop = Shop::new().await;
    let known: Vec<(&str, &str, &str, Value, &str)> = vec![
        (
            "sales",
            "pos_checks",
            "create",
            json!({ "number": 5, "total": 100 }),
            "sale",
        ),
        (
            "sales",
            "pos_checks",
            "create",
            json!({ "number": 6, "kind": "return", "total": 100 }),
            "refund",
        ),
        (
            "sales",
            "pos_checks",
            "update",
            json!({ "event": "hold", "total": 100 }),
            "hold",
        ),
        (
            "sales",
            "pos_checks",
            "update",
            json!({ "number": 5, "fiscal_number": "7" }),
            "update",
        ),
        (
            "sales",
            "pos_checks",
            "delete",
            json!({ "removed_sku": Uuid::nil(), "qty": 1 }),
            "removed",
        ),
        (
            "sales",
            "pos_checks",
            "delete",
            json!({ "held_deleted": 100 }),
            "delete",
        ),
        ("sales", "pos_checks", "print", json!({ "number": 5 }), "print"),
        (
            "sales",
            "pos_approvals",
            "create",
            json!({ "kind": "discount", "lines": [{ "qty": 1, "discount": 5 }] }),
            "ask",
        ),
        (
            "sales",
            "permission_asks",
            "create",
            json!({ "event": "ask", "title": "Возврат", "permission": "pos.return" }),
            "ask",
        ),
        (
            "sales",
            "permission_asks",
            "delete",
            json!({ "event": "ask_cancel" }),
            "ask",
        ),
        ("sales", "permission_asks", "update", json!({ "allow": false }), "ask"),
        (
            "sales",
            "promotions",
            "create",
            json!({ "event": "create", "name": "Зимняя" }),
            "create",
        ),
        ("sales", "promotions", "update", json!({ "event": "finish" }), "cancel"),
        ("partners", "customers", "view_pd", Value::Null, "view_pd"),
        (
            "partners",
            "customers",
            "update",
            json!({ "event": "update", "fields": ["phone", "city"] }),
            "update",
        ),
        (
            "partners",
            "customers",
            "delete",
            json!({ "event": "expired" }),
            "delete",
        ),
        (
            "sales",
            "orders",
            "update",
            json!({ "event": "cancel", "number": 3 }),
            "cancel",
        ),
        ("sales", "orders", "update", json!({ "event": "assembled" }), "update"),
        (
            "sales",
            "output",
            "export",
            json!({ "section": "checks", "title": "Чеки", "file": "xlsx", "output": "save" }),
            "export",
        ),
        (
            "stock",
            "documents",
            "create",
            json!({ "doc_type": "writeoff", "lines": 0 }),
            "create",
        ),
        (
            "stock",
            "documents",
            "update",
            json!({ "doc_type": "receipt", "excel": "a.xlsx", "rows": 9 }),
            "load",
        ),
        (
            "stock",
            "documents",
            "update",
            json!({ "doc_type": "receipt", "event": "checked", "lines": 2 }),
            "check",
        ),
        (
            "stock",
            "documents",
            "update",
            json!({ "doc_type": "receipt", "event": "taken" }),
            "move",
        ),
        (
            "stock",
            "documents",
            "update",
            json!({ "doc_type": "receipt",
            "changes": [{ "field": "sale_price", "item": "Туфли", "old": "100", "new": "200" }] }),
            "reprice",
        ),
        (
            "stock",
            "documents",
            "update",
            json!({ "doc_type": "inventory", "event": "count_start" }),
            "count",
        ),
        (
            "stock",
            "documents",
            "update",
            json!({ "doc_type": "inventory", "event": "place_done", "qty": 4 }),
            "place",
        ),
        (
            "stock",
            "documents",
            "update",
            json!({ "doc_type": "inventory", "event": "manual" }),
            "manual",
        ),
        (
            "stock",
            "documents",
            "update",
            json!({ "doc_type": "inventory", "event": "regrade", "off": true }),
            "regrade",
        ),
        (
            "stock",
            "documents",
            "update",
            json!({ "doc_type": "inventory", "event": "counter" }),
            "resp",
        ),
        (
            "stock",
            "documents",
            "update",
            json!({ "doc_type": "inventory", "event": "review_reject" }),
            "review",
        ),
        (
            "stock",
            "documents",
            "unpost",
            json!({ "doc_type": "revalue" }),
            "unpost",
        ),
        (
            "stock",
            "documents",
            "delete",
            json!({ "doc_type": "writeoff", "number": 6 }),
            "delete",
        ),
        (
            "stock",
            "documents",
            "print",
            json!({ "doc_type": "receipt", "labels": 24 }),
            "print",
        ),
        (
            "stock",
            "products",
            "update",
            json!({ "sale_price": [100, 200], "article": "A" }),
            "update",
        ),
        (
            "stock",
            "locations",
            "print",
            json!({ "labels": 2, "places": ["A1-1", "A1-2"] }),
            "print",
        ),
        (
            "stock",
            "locations",
            "update",
            json!({ "code": "A1-1", "disabled": true }),
            "update",
        ),
        (
            "stock",
            "location_zones",
            "update",
            json!({ "letter": "A", "rack": 2, "locations": ["A2-1"] }),
            "update",
        ),
        ("partners", "suppliers", "delete", json!({ "name": "Береке" }), "delete"),
        (
            "money",
            "shifts",
            "update",
            json!({ "closed": true, "number": 9, "diff": -50_000 }),
            "close",
        ),
        (
            "money",
            "shifts",
            "update",
            json!({ "moved": true, "number": 9 }),
            "move",
        ),
        ("money", "shifts", "update", json!({ "z_sum": 100 }), "zreport"),
        (
            "money",
            "cash_operations",
            "create",
            json!({ "kind": "in", "amount": 100, "shift": 9 }),
            "in",
        ),
        (
            "money",
            "cash_operations",
            "create",
            json!({ "kind": "out", "amount": 100, "shift": 9 }),
            "out",
        ),
        (
            "money",
            "expenses",
            "create",
            json!({ "changes": [{ "field": "category", "old": null, "new": "Аренда" }] }),
            "create",
        ),
        (
            "money",
            "expense_plans",
            "delete",
            json!({ "name": "Аренда" }),
            "delete",
        ),
        (
            "money",
            "expense_categories",
            "update",
            json!({ "hidden": true, "name": "Аренда" }),
            "update",
        ),
        (
            "money",
            "month_closings",
            "post",
            json!({ "month": "2026-11", "net": 5 }),
            "month",
        ),
        (
            "money",
            "month_closings",
            "unpost",
            json!({ "month": "2026-11" }),
            "reopen",
        ),
        (
            "staff",
            "users",
            "login",
            json!({ "event": "pause", "count": 5 }),
            "pause",
        ),
        (
            "staff",
            "users",
            "update",
            json!({ "event": "pin_wrong", "count": 2 }),
            "badpin",
        ),
        (
            "staff",
            "users",
            "update",
            json!({ "event": "logout", "kind": "lock" }),
            "logout",
        ),
        ("staff", "users", "update", json!({ "event": "pin_reset" }), "pin"),
        ("staff", "users", "update", json!({ "event": "phone_code" }), "phone"),
        (
            "staff",
            "users",
            "update",
            json!({ "event": "close", "reason": "Уволен" }),
            "update",
        ),
        ("staff", "users", "print", json!({ "event": "badge" }), "print"),
        (
            "staff",
            "users",
            "create",
            json!({ "event": "payout", "changes": [{ "field": "amount", "old": null, "new": "100" }] }),
            "pay",
        ),
        (
            "staff",
            "users",
            "update",
            json!({ "event": "scheme", "changes": [], "terms": [{ "field": "shift_rate", "old": null, "new": "100" }] }),
            "scheme",
        ),
        ("staff", "users", "update", json!({ "event": "timesheet" }), "scheme"),
        (
            "staff",
            "payroll_closings",
            "post",
            json!({ "month": "2026-11" }),
            "month",
        ),
        ("staff", "shift_staff", "create", json!({ "started": true }), "duty_on"),
        ("staff", "shift_staff", "update", json!({ "ended": true }), "duty_off"),
        ("settings", "stores", "update", json!({ "city": "Алматы" }), "update"),
        ("settings", "stores", "update", json!({ "event": "look" }), "update"),
        ("settings", "stores", "update", json!({ "event": "sales" }), "update"),
        (
            "settings",
            "stores",
            "update",
            json!({ "security": { "from": { "autolock_min": 30 }, "to": { "autolock_min": 10 } } }),
            "update",
        ),
        (
            "settings",
            "settings",
            "update",
            json!({ "event": "receipt" }),
            "update",
        ),
        (
            "settings",
            "settings",
            "update",
            json!({ "ai": { "before": {}, "after": {} } }),
            "update",
        ),
        ("settings", "customer_settings", "update", json!({}), "update"),
        (
            "settings",
            "roles",
            "update",
            json!({ "name": ["Кассир", "Кассир"], "added": ["pos.return"], "denied": [[], ["pos.cash_out"]] }),
            "update",
        ),
        (
            "settings",
            "devices",
            "update",
            json!({ "revoked": true, "name": "Касса" }),
            "bind",
        ),
        ("settings", "devices", "update", json!({ "pin_free": true }), "update"),
        (
            "settings",
            "notify_settings",
            "update",
            json!({ "event": "telegram", "on": true }),
            "tg",
        ),
        (
            "settings",
            "notify_settings",
            "update",
            json!({ "event": "push", "on": false }),
            "push",
        ),
        (
            "settings",
            "notify_settings",
            "update",
            json!({ "events": [{ "event": "pos.cash", "freq": ["now", "day"], "roles": [[], []] }] }),
            "update",
        ),
        ("settings", "backup", "create", json!({ "event": "copy" }), "copy"),
        ("settings", "backup", "create", json!({ "event": "upload" }), "upload"),
        ("settings", "backup", "export", json!({ "all": true }), "export"),
        (
            "settings",
            "backup",
            "update",
            json!({ "restored_to": "2026-12-27T03:00:00Z" }),
            "restore",
        ),
        (
            "settings",
            "kb_articles",
            "create",
            json!({ "name": "Как принять товар" }),
            "create",
        ),
        (
            "settings",
            "ai_links",
            "delete",
            json!({ "service": "Claude" }),
            "delete",
        ),
    ];
    let user = shop.s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap().user_id;
    let mut rows = Vec::new();
    for (part, entity, action, diff, op) in known {
        let row = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO audit_log (id, tenant_id, user_id, entity, entity_id, action, confirmed_by, diff)
                     VALUES ($1, $2, $3, $4, $5, $6, 'none', NULLIF($7, 'null'::jsonb))",
        )
        .bind(row)
        .bind(shop.s.tenant_id)
        .bind(user)
        .bind(entity)
        .bind(Uuid::now_v7())
        .bind(action)
        .bind(&diff)
        .execute(&shop.t.owner)
        .await
        .unwrap();
        rows.push((part, row, op, format!("{entity} {action} {diff}")));
    }
    for lang in ["ru", "kk"] {
        let headers = [("authorization", shop.owner.as_str()), ("accept-language", lang)];
        for (part, row, op, what) in &rows {
            let r = call(
                &shop.app,
                "GET",
                &format!("/api/v1/history/{part}/{row}"),
                &headers,
                None,
            )
            .await;
            assert_eq!(r.status, StatusCode::OK, "{what}: {:?}", r.body);
            let text = r.body.to_string();
            assert!(!text.contains("hist-") && !text.contains("\"—\""), "{what}: {text}");
            let list = call(
                &shop.app,
                "GET",
                &format!("/api/v1/history/{part}?op={op}"),
                &headers,
                None,
            )
            .await
            .body;
            assert!(
                list["rows"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|x| x["id"] == row.to_string()),
                "{what}: не {op}"
            );
            let groups = list["options"]["ops"].to_string();
            assert!(
                groups.contains(&format!("\"code\":\"{op}\"")),
                "{what}: {op} нет в фильтре {part}"
            );
        }
    }
    // Права роли и правила входа — «было — стало», личные данные покупателя — без значений.
    let card = async |i: usize| shop.get(&format!("/api/v1/history/{}/{}", rows[i].0, rows[i].1)).await;
    let at = |what: &str| rows.iter().position(|r| r.3.contains(what)).unwrap();
    assert_eq!(labels(&card(at("denied")).await).len(), 2);
    assert_eq!(
        labels(&card(at("autolock_min")).await),
        ["Блокировать через, минут: 30 / 10"]
    );
    assert_eq!(
        labels(&card(at("\"phone\"")).await),
        ["Телефон: — / Изменён", "Город: — / Изменён"]
    );
    for part in PARTS {
        assert!(shop.history(part, "").await["total"].as_i64().unwrap() > 0, "{part}");
    }
    shop.t.drop().await;
}
