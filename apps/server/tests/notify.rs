//! Уведомления (ТЗ §8.1 «Решение владельца 20.12.2026 (уведомления)»; ADR-0046), задача 1: событие «Смена закрыта с
//! расхождением» насквозь — запись по событию шины, получатели по ролям (владелец и управляющий — да, продавец — нет),
//! счётчик непрочитанных, отметка прочитанным, без дублей при повторной обработке, изоляция компаний.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const PASSWORD: &str = "owner-password-123";

async fn get(app: &Router, auth: &str, path: &str) -> common::Resp {
    call(app, "GET", path, &[("authorization", auth)], None).await
}

async fn post(app: &Router, auth: &str, path: &str, body: Value) -> common::Resp {
    call(app, "POST", path, &[("authorization", auth)], Some(body)).await
}

async fn login(app: &Router, s: &Seeded, email: &str, role: RoleCode, pin: &str) -> String {
    let u = s.users.iter().find(|u| u.role == role).unwrap();
    sign_in(app, email, PASSWORD, u.user_id, &u.temporary_pin, pin).await.1
}

/// Смена: открыта с 10 000 ₸, закрыта с 9 900 ₸ — недостача 100 ₸, причина из справочника.
async fn close_short(app: &Router, owner: &str) -> Uuid {
    let refs = get(app, owner, "/api/v1/catalog/references").await.body;
    let reason = refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "cash_diff" && x["name"] != "другое")
        .unwrap()["id"]
        .clone();
    let opened = post(
        app,
        owner,
        "/api/v1/pos/shifts/open",
        json!({ "cash_start": 1_000_000 }),
    )
    .await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    let closed = post(
        app,
        owner,
        "/api/v1/pos/shifts/current/close",
        json!({ "cash_counted": 990_000, "cash_next": 0, "diff_reason_id": reason, "diff_comment": null,
                "z_sum": null, "z_number": null, "drop_held": true }),
    )
    .await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    Uuid::parse_str(closed.body["shift"]["id"].as_str().unwrap()).unwrap()
}

async fn unread(app: &Router, auth: &str) -> (i64, Vec<Value>) {
    let r = get(app, auth, "/api/v1/notify/notifications?unread=true").await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    (
        r.body["unread"].as_i64().unwrap(),
        r.body["items"].as_array().unwrap().clone(),
    )
}

#[tokio::test]
async fn shift_closed_with_difference_notifies_owner_and_manager_once() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let manager = login(&app, &s, "owner@notify.test", RoleCode::Manager, "5937").await;
    let seller = login(&app, &s, "owner@notify.test", RoleCode::Seller, "6048").await;

    let shift = close_short(&app, &owner).await;
    // Уведомление создаёт подписчик шины событий; повторная обработка — без второго уведомления.
    for _ in 0..2 {
        module_core::outbox::run_once(&t.db, &retail_server::outbox_handlers(), 100)
            .await
            .unwrap();
    }
    sqlx::query("UPDATE outbox SET processed_at = NULL")
        .execute(&t.owner)
        .await
        .unwrap();
    module_core::outbox::run_once(&t.db, &retail_server::outbox_handlers(), 100)
        .await
        .unwrap();

    let (n, items) = unread(&app, &owner).await;
    assert_eq!(n, 1, "{items:?}");
    let it = &items[0];
    assert_eq!(it["title"], "Смена № 1 закрыта с недостачей 100\u{a0}₸");
    assert_eq!(
        (it["section"].as_str(), it["level"].as_str()),
        (Some("pos"), Some("error"))
    );
    assert_eq!(
        (it["object_kind"].as_str(), it["object_id"].as_str()),
        (Some("shift"), Some(shift.to_string().as_str()))
    );
    assert!(it["sub"].as_str().unwrap().contains("причина"), "{it:?}");
    assert_eq!(unread(&app, &manager).await.0, 1);
    // Продавец не получает — проверено на сервере.
    assert_eq!(unread(&app, &seller).await.0, 0);

    // Смена, на которую ведёт уведомление, открывается владельцу; продавцу — нет права «касса, смены».
    let opened = get(&app, &owner, &format!("/api/v1/pos/shifts/{shift}")).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    assert_eq!(opened.body["report"]["cash_diff"].as_i64(), Some(-10_000));
    assert_eq!(
        get(&app, &seller, &format!("/api/v1/pos/shifts/{shift}")).await.status,
        StatusCode::FORBIDDEN
    );
    // Нажатие открывает смену и отмечает прочитанным: непрочитанных 0, во «Все» — осталось.
    let id = it["id"].as_str().unwrap();
    let r = post(
        &app,
        &owner,
        &format!("/api/v1/notify/notifications/{id}/read"),
        json!({}),
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    assert_eq!(unread(&app, &owner).await.0, 0);
    let all = get(&app, &owner, "/api/v1/notify/notifications").await.body;
    assert_eq!(all["items"].as_array().unwrap().len(), 1);
    assert_eq!(all["items"][0]["read"], true);
    // Чужое уведомление прочитать нельзя.
    let foreign = post(
        &app,
        &seller,
        &format!("/api/v1/notify/notifications/{id}/read"),
        json!({}),
    )
    .await;
    assert_eq!(foreign.status, StatusCode::NOT_FOUND);
    // У управляющего своё — по-прежнему непрочитанное.
    assert_eq!(unread(&app, &manager).await.0, 1);
    let r = post(&app, &manager, "/api/v1/notify/read-all", json!({})).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert_eq!(unread(&app, &manager).await.0, 0);

    // Задача 4: журнал — статус «Прочитано»; хранение 90 дней — старое удаляет фоновая задача (роль сервера).
    let read = get(&app, &owner, "/api/v1/notify/notifications?status=read&days=90")
        .await
        .body;
    assert_eq!(read["items"].as_array().unwrap().len(), 1);
    // Поиск в журнале — без учёта регистра (замечание 522 к b1.17).
    let title = read["items"][0]["title"].as_str().unwrap();
    for q in [title.to_uppercase(), title.to_lowercase()] {
        let q: String = q.bytes().map(|b| format!("%{b:02X}")).collect();
        let found = get(&app, &owner, &format!("/api/v1/notify/notifications?q={q}"))
            .await
            .body;
        assert_eq!(found["items"].as_array().unwrap().len(), 1, "{title}");
    }
    let none = get(&app, &owner, "/api/v1/notify/notifications?status=unread&days=90")
        .await
        .body;
    assert!(none["items"].as_array().unwrap().is_empty());
    sqlx::query("UPDATE notifications SET at = now() - interval '91 days'")
        .execute(&t.owner)
        .await
        .unwrap();
    let mut tx = t.db.system_tx().await.unwrap();
    let removed: i32 = sqlx::query_scalar("SELECT notify_cleanup(90)")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(removed, 2);
    t.drop().await;
}

#[tokio::test]
async fn shift_closed_without_difference_creates_nothing_and_companies_are_isolated() {
    let t = TestDb::new().await;
    let app = t.app();
    let a = seed::demo(&t.db, "Магазин А", "a@notify.test", PASSWORD).await.unwrap();
    let b = seed::demo(&t.db, "Магазин Б", "b@notify.test", PASSWORD).await.unwrap();
    let owner_a = login(&app, &a, "a@notify.test", RoleCode::Owner, "4821").await;
    let owner_b = login(&app, &b, "b@notify.test", RoleCode::Owner, "4821").await;

    // Без расхождения — уведомления нет.
    post(&app, &owner_b, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    let ok = post(
        &app,
        &owner_b,
        "/api/v1/pos/shifts/current/close",
        json!({ "cash_counted": 0, "cash_next": 0, "diff_reason_id": null, "diff_comment": null, "z_sum": null,
                "z_number": null, "drop_held": true }),
    )
    .await;
    assert_eq!(ok.status, StatusCode::OK, "{:?}", ok.body);
    close_short(&app, &owner_a).await;
    module_core::outbox::run_once(&t.db, &retail_server::outbox_handlers(), 100)
        .await
        .unwrap();
    assert_eq!(unread(&app, &owner_a).await.0, 1);
    // Компания Б не видит уведомлений компании А (RLS).
    assert_eq!(unread(&app, &owner_b).await.0, 0);
    let all_b = get(&app, &owner_b, "/api/v1/notify/notifications").await.body;
    assert!(all_b["items"].as_array().unwrap().is_empty(), "{all_b:?}");
    t.drop().await;
}

fn id(v: &Value) -> Uuid {
    Uuid::parse_str(v.as_str().unwrap()).unwrap()
}

fn pin(p: &str) -> Value {
    json!({ "by": "pin", "pin": p })
}

/// Приход «Ботильоны замша» 37 × 2, 38 × 3, продажа 24 000 ₸. Возвращает размеры 37 и 38 и справочники.
async fn receipt(app: &Router, auth: &str) -> (Uuid, Uuid, Value) {
    let refs = get(app, auth, "/api/v1/catalog/references").await.body;
    let category = id(&refs["categories"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["name"] == "Обувь")
        .unwrap()["id"]);
    let scale = refs["size_scales"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "Обувь RU")
        .unwrap()
        .clone();
    let size = |l: &str| {
        id(&scale["values"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["label"] == l)
            .unwrap()["id"])
    };
    let doc = post(
        app,
        auth,
        "/api/v1/stock/receipts",
        json!({ "doc_date": "2026-12-02", "lines": [] }),
    )
    .await;
    let doc_id = id(&doc.body["id"]);
    let p = post(
        app,
        auth,
        &format!("/api/v1/stock/receipts/{doc_id}/products"),
        json!({
            "version": doc.body["version"], "name": "Ботильоны замша", "article": "BT-001", "category_id": category,
            "type_name": "Ботильоны", "gender": "female", "season": "demi", "unit_cost": 1_200_000, "sale_price": 2_400_000,
            "sizes": [{ "size_value_id": size("37"), "qty": 2 }, { "size_value_id": size("38"), "qty": 3 }]
        }),
    )
    .await;
    assert_eq!(p.status, StatusCode::OK, "{:?}", p.body);
    let posted = post(
        app,
        auth,
        &format!("/api/v1/stock/receipts/{doc_id}/post"),
        json!({ "confirmation": pin("4821") }),
    )
    .await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    let lines = posted.body["lines"].as_array().unwrap();
    let sku = |l: &str| id(&lines.iter().find(|x| x["size_label"] == l).unwrap()["sku_id"]);
    (sku("37"), sku("38"), refs)
}

async fn run_outbox(t: &TestDb) {
    module_core::outbox::run_once(&t.db, &retail_server::outbox_handlers(), 100)
        .await
        .unwrap();
}

/// Непрочитанные одного события.
fn of<'a>(items: &'a [Value], event: &str) -> Vec<&'a Value> {
    items.iter().filter(|n| n["event"] == event).collect()
}

/// Задача 5: события кассы и склада — возврат дороже 20 000 ₸, ручная скидка больше 5 000 ₸, остаток в минусе,
/// размер заканчивается; ниже порога — ничего; отложенный чек — ничего. Получают владелец и управляющий, продавец — нет.
#[tokio::test]
async fn pos_and_stock_events_follow_thresholds() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let manager = login(&app, &s, "owner@notify.test", RoleCode::Manager, "5937").await;
    let seller = login(&app, &s, "owner@notify.test", RoleCode::Seller, "6048").await;
    let (sku37, sku38, refs) = receipt(&app, &owner).await;
    let opened = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);

    // Скидка 1 000 ₸ — ниже порога; остаток 38: 3 → 2 — «размер заканчивается».
    let small = post(&app, &owner, "/api/v1/pos/checks", json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku38, "qty": 1, "discount": 100_000 }],
        "payments": [{ "method": "card", "amount": 2_300_000, "cash_given": null }], "discount_confirmation": pin("4821") })).await;
    assert_eq!(small.status, StatusCode::OK, "{:?}", small.body);
    // Скидка 6 000 ₸ — выше порога 5 000 ₸; остаток 38: 2 → 1.
    let big = post(&app, &owner, "/api/v1/pos/checks", json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku38, "qty": 1, "discount": 600_000 }],
        "payments": [{ "method": "card", "amount": 1_800_000, "cash_given": null }], "discount_confirmation": pin("4821") })).await;
    assert_eq!(big.status, StatusCode::OK, "{:?}", big.body);
    // 37 × 3 при остатке 2 — с PIN, остаток −1.
    let a = Uuid::now_v7();
    let minus = post(&app, &owner, "/api/v1/pos/checks", json!({ "id": a, "lines": [{ "sku_id": sku37, "qty": 3 }],
        "payments": [{ "method": "card", "amount": 7_200_000, "cash_given": null }], "no_stock_confirmation": pin("4821") })).await;
    assert_eq!(minus.status, StatusCode::OK, "{:?}", minus.body);
    // Отложенный чек — не проведён, уведомлений нет.
    let held = post(
        &app,
        &owner,
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku38, "qty": 1 }], "hold": true }),
    )
    .await;
    assert_eq!(held.status, StatusCode::OK, "{:?}", held.body);
    // Возврат 1 пары на 24 000 ₸ — дороже 20 000 ₸; причина — своими словами (замечание 612).
    let reason = id(&refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "return" && x["name"] == "другое")
        .unwrap()["id"]);
    let line = id(&minus.body["lines"][0]["id"]);
    let ret = post(&app, &owner, "/api/v1/pos/returns", json!({ "id": Uuid::now_v7(), "original_check_id": a,
        "lines": [{ "line_id": line, "qty": 1 }], "reason_id": reason, "reason_text": "жмёт в подъёме", "confirmation": pin("4821") })).await;
    assert_eq!(ret.status, StatusCode::OK, "{:?}", ret.body);
    run_outbox(&t).await;
    run_outbox(&t).await;

    let (_, items) = unread(&app, &owner).await;
    let discount = of(&items, "pos.manual_discount");
    assert_eq!(discount.len(), 1, "{items:?}");
    assert!(
        discount[0]["title"]
            .as_str()
            .unwrap()
            .starts_with("Ручная скидка 6\u{a0}000\u{a0}₸"),
        "{discount:?}"
    );
    assert_eq!(discount[0]["level"], "warning");
    let returned = of(&items, "pos.return");
    assert_eq!(returned.len(), 1, "{items:?}");
    assert!(
        returned[0]["title"].as_str().unwrap().contains("24\u{a0}000\u{a0}₸"),
        "{returned:?}"
    );
    assert_eq!(returned[0]["object_kind"], "shift");
    assert!(
        returned[0]["sub"].as_str().unwrap().contains("жмёт в подъёме"),
        "{returned:?}"
    );
    let negative = of(&items, "stock.negative");
    assert_eq!(negative.len(), 1, "{items:?}");
    assert_eq!(negative[0]["title"], "Остаток в минусе: Ботильоны замша, 37");
    assert_eq!(negative[0]["object_kind"], "product");
    assert_eq!(negative[0]["section"], "stock");
    // 38: остаток 2, затем 1 — одно уведомление за день на размер.
    let low = of(&items, "stock.low");
    assert_eq!(low.len(), 1, "{items:?}");
    assert_eq!(low[0]["title"], "Размер заканчивается: Ботильоны замша, 38");
    assert_eq!(low[0]["level"], "info");
    assert_eq!(items.len(), 4, "{items:?}");
    assert_eq!(unread(&app, &manager).await.0, 4);
    assert_eq!(unread(&app, &seller).await.0, 0);
    t.drop().await;
}

/// Замечание 443: приход отменён и проведён снова, затем продажа 3 пар при остатке 2 — в уведомлении «−1 пара».
#[tokio::test]
async fn negative_stock_is_right_after_receipt_is_posted_again() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let (sku37, _, _) = receipt(&app, &owner).await;
    let doc: Uuid = sqlx::query_scalar("SELECT id FROM documents WHERE tenant_id = $1 AND doc_type = 'receipt'")
        .bind(s.tenant_id)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    let undone = post(
        &app,
        &owner,
        &format!("/api/v1/stock/documents/{doc}/unpost"),
        json!({ "confirmation": pin("4821"), "reason": "ошибка в документе" }),
    )
    .await;
    assert_eq!(undone.status, StatusCode::OK, "{:?}", undone.body);
    let again = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/post"),
        json!({ "confirmation": pin("4821") }),
    )
    .await;
    assert_eq!(again.status, StatusCode::OK, "{:?}", again.body);
    let opened = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    let sold = post(&app, &owner, "/api/v1/pos/checks", json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku37, "qty": 3 }],
        "payments": [{ "method": "card", "amount": 7_200_000, "cash_given": null }], "no_stock_confirmation": pin("4821") })).await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
    run_outbox(&t).await;
    let (_, items) = unread(&app, &owner).await;
    let negative = of(&items, "stock.negative");
    assert_eq!(negative.len(), 1, "{items:?}");
    assert!(
        negative[0]["sub"].as_str().unwrap().starts_with("−1 пара "),
        "{negative:?}"
    );
    t.drop().await;
}

/// Замечание 438 к b1.13: возврат трёх пар поднял остаток с −1 до 2 — «Размер заканчивается» не приходит: остаток
/// вырос. Следующая продажа до 1 — приходит.
#[tokio::test]
async fn return_does_not_warn_about_low_stock() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let (sku37, sku38, refs) = receipt(&app, &owner).await;
    let opened = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    let a = Uuid::now_v7();
    let minus = post(&app, &owner, "/api/v1/pos/checks", json!({ "id": a, "lines": [{ "sku_id": sku37, "qty": 3 }],
        "payments": [{ "method": "card", "amount": 7_200_000, "cash_given": null }], "no_stock_confirmation": pin("4821") })).await;
    assert_eq!(minus.status, StatusCode::OK, "{:?}", minus.body);
    run_outbox(&t).await;
    let reason = id(&refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "return" && x["name"] != "другое")
        .unwrap()["id"]);
    let ret = post(
        &app,
        &owner,
        "/api/v1/pos/returns",
        json!({ "id": Uuid::now_v7(), "original_check_id": a,
        "lines": [{ "line_id": minus.body["lines"][0]["id"], "qty": 3 }], "reason_id": reason, "reason_text": null,
        "confirmation": pin("4821") }),
    )
    .await;
    assert_eq!(ret.status, StatusCode::OK, "{:?}", ret.body);
    run_outbox(&t).await;
    let (_, items) = unread(&app, &owner).await;
    assert_eq!(of(&items, "stock.negative").len(), 1, "{items:?}");
    assert!(of(&items, "stock.low").is_empty(), "{items:?}");
    assert_eq!(of(&items, "pos.return").len(), 1, "{items:?}");

    let sold = post(
        &app,
        &owner,
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku37, "qty": 1 }],
        "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] }),
    )
    .await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
    run_outbox(&t).await;
    let (_, items) = unread(&app, &owner).await;
    let low = of(&items, "stock.low");
    assert_eq!(low.len(), 1, "{items:?}");
    assert_eq!(low[0]["sub"], "осталось 1 пара");

    // Замечание 510: пару вернули, порог 2 — уведомление говорит об остатке на сейчас, а не об остатке после продажи.
    let back = |check: &Value| {
        json!({ "id": Uuid::now_v7(), "original_check_id": check["id"], "lines": [{ "line_id": check["lines"][0]["id"], "qty": 1 }],
                "reason_id": reason, "reason_text": null, "confirmation": pin("4821") })
    };
    let ret = post(&app, &owner, "/api/v1/pos/returns", back(&sold.body)).await;
    assert_eq!(ret.status, StatusCode::OK, "{:?}", ret.body);
    run_outbox(&t).await;
    let (_, items) = unread(&app, &owner).await;
    assert_eq!(of(&items, "stock.low")[0]["sub"], "осталось 2 пары");
    // Остаток стал больше порога — сообщать не о чем: в непрочитанных нет, в журнале осталось.
    let sold = post(
        &app,
        &owner,
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku38, "qty": 1 }],
        "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] }),
    )
    .await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
    run_outbox(&t).await;
    let (_, items) = unread(&app, &owner).await;
    assert_eq!(of(&items, "stock.low").len(), 2, "{items:?}");
    let ret = post(&app, &owner, "/api/v1/pos/returns", back(&sold.body)).await;
    assert_eq!(ret.status, StatusCode::OK, "{:?}", ret.body);
    run_outbox(&t).await;
    let (_, items) = unread(&app, &owner).await;
    let low = of(&items, "stock.low");
    assert_eq!(low.len(), 1, "{items:?}");
    assert_eq!(low[0]["title"], "Размер заканчивается: Ботильоны замша, 37");
    let all = get(&app, &owner, "/api/v1/notify/notifications").await.body;
    assert_eq!(of(all["items"].as_array().unwrap(), "stock.low").len(), 2);
    t.drop().await;
}

/// Задача 5: «Неверный PIN-код подряд» — на пятой ошибке, только владельцу; «Смена не закрыта» — по местному
/// времени магазина, раз за день; «Нет связи», «Резервная копия не создана» — всем ролям; принтер — всем, выгрузка —
/// только тому, кто запросил.
#[tokio::test]
async fn staff_and_system_events() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let manager = login(&app, &s, "owner@notify.test", RoleCode::Manager, "5937").await;
    let seller = login(&app, &s, "owner@notify.test", RoleCode::Seller, "6048").await;

    // Пять неверных PIN продавца при входе.
    let r = call(
        &app,
        "POST",
        "/api/v1/auth/devices/register",
        &[],
        Some(json!({"email": "owner@notify.test", "password": PASSWORD,
        "device_name": "Касса 2", "platform": "windows", "app_version": "0.1.0"})),
    )
    .await;
    let device = r.body["device_token"].as_str().unwrap().to_owned();
    let sel = s.users.iter().find(|u| u.role == RoleCode::Seller).unwrap();
    for n in 1..=5 {
        let w = call(
            &app,
            "POST",
            "/api/v1/auth/login/pin",
            &[("x-device-token", &device)],
            Some(json!({"user_id": sel.user_id, "pin": "0000"})),
        )
        .await;
        assert_ne!(w.status, StatusCode::OK, "попытка {n}");
        if n == 4 {
            run_outbox(&t).await;
            assert_eq!(unread(&app, &owner).await.0, 0, "до порога — ничего");
        }
    }
    run_outbox(&t).await;
    let (_, items) = unread(&app, &owner).await;
    let pin_items = of(&items, "staff.wrong_pin");
    assert_eq!(pin_items.len(), 1, "{items:?}");
    assert!(
        pin_items[0]["title"]
            .as_str()
            .unwrap()
            .starts_with("5 неверных PIN-кодов подряд: "),
        "{pin_items:?}"
    );
    assert_eq!(pin_items[0]["object_kind"], "user");
    assert_eq!(unread(&app, &manager).await.0, 0);

    // Смена открыта; порог «к 00:00» — уже наступил в любом часовом поясе. Повторная проверка — без второго.
    let opened = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    sqlx::query("INSERT INTO notify_events (tenant_id, event, threshold) VALUES ($1, 'pos.shift_open', 0)")
        .bind(s.tenant_id)
        .execute(&t.owner)
        .await
        .unwrap();
    assert_eq!(module_notify::check_open_shifts(&t.db).await.unwrap(), 2);
    assert_eq!(module_notify::check_open_shifts(&t.db).await.unwrap(), 0);
    let (_, items) = unread(&app, &manager).await;
    let open = of(&items, "pos.shift_open");
    assert_eq!(open.len(), 1, "{items:?}");
    assert_eq!(open[0]["title"], "Смена № 1 не закрыта к 00:00");
    // 360: время открытия — по часовому поясу магазина, без «UTC».
    let opened_at: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT opened_at FROM shifts WHERE tenant_id = $1 ORDER BY opened_at DESC LIMIT 1")
            .bind(s.tenant_id)
            .fetch_one(&t.owner)
            .await
            .unwrap();
    let tz: String = sqlx::query_scalar("SELECT timezone FROM tenants WHERE id = $1")
        .bind(s.tenant_id)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    let local: String = sqlx::query_scalar(
        "SELECT to_char($1 AT TIME ZONE $2, 'DD.MM') || ' в ' || to_char($1 AT TIME ZONE $2, 'HH24:MI')",
    )
    .bind(opened_at)
    .bind(&tz)
    .fetch_one(&t.owner)
    .await
    .unwrap();
    assert_eq!(open[0]["sub"], format!("открыта {local}"), "{tz}");
    assert_eq!(unread(&app, &seller).await.0, 0);

    // Нет связи 30 минут — рано; 2 часа — всем ролям, раз на перерыв связи.
    let now = chrono::Utc::now();
    assert_eq!(
        module_notify::offline(&t.db, s.tenant_id, now - chrono::Duration::minutes(30))
            .await
            .unwrap(),
        0
    );
    let since = now - chrono::Duration::hours(2);
    assert!(module_notify::offline(&t.db, s.tenant_id, since).await.unwrap() >= 3);
    assert_eq!(module_notify::offline(&t.db, s.tenant_id, since).await.unwrap(), 0);
    assert!(module_notify::backup_failed(&t.db, s.tenant_id, true).await.unwrap() >= 3);
    let (_, items) = unread(&app, &seller).await;
    assert_eq!(
        of(&items, "system.offline")[0]["title"],
        "Нет связи с сервером дольше 1 ч"
    );
    assert_eq!(of(&items, "system.offline")[0]["level"], "error");
    assert_eq!(of(&items, "system.backup_failed").len(), 1);

    // Принтер не отвечает — всем; выгрузка готова — только запросившему; другое событие программа не передаёт.
    let r = post(
        &app,
        &seller,
        "/api/v1/notify/client-events",
        json!({ "event": "system.printer", "title": "Чековый принтер не отвечает" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    let r = post(
        &app,
        &manager,
        "/api/v1/notify/client-events",
        json!({ "event": "system.export_ready", "title": "Выгрузка готова: остатки" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    // Работа без связи не запустилась (ADR-0074) — владельцу и управляющему, продавец видит это у точки связи.
    let r = post(
        &app,
        &seller,
        "/api/v1/notify/client-events",
        json!({ "event": "system.pc_server", "title": "Работа без связи не запустилась" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    let bad = post(
        &app,
        &seller,
        "/api/v1/notify/client-events",
        json!({ "event": "pos.return", "title": "x" }),
    )
    .await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", bad.body);
    let (_, o) = unread(&app, &owner).await;
    let (_, m) = unread(&app, &manager).await;
    assert_eq!(of(&o, "system.printer").len(), 1);
    assert_eq!(of(&m, "system.printer").len(), 1);
    assert_eq!(of(&o, "system.pc_server")[0]["level"], "error");
    assert_eq!(of(&m, "system.pc_server").len(), 1);
    let (_, items) = unread(&app, &seller).await;
    assert!(of(&items, "system.pc_server").is_empty());
    assert_eq!(of(&o, "system.export_ready").len(), 0);
    assert_eq!(of(&m, "system.export_ready").len(), 1);
    assert_eq!(of(&m, "system.export_ready")[0]["level"], "info");
    t.drop().await;
}

fn ev<'a>(s: &'a Value, code: &str) -> &'a Value {
    s["events"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["code"] == code)
        .unwrap()
}

/// Тело «Сохранить» из полученных настроек с правками `patch(code, событие)`.
fn save_body(s: &Value, patch: impl Fn(&str, &mut Value)) -> Value {
    let events: Vec<Value> = s["events"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| {
            let mut x = json!({ "code": e["code"], "threshold": e["threshold"], "level": e["level"], "receive": e["receive"],
                "in_app": e["in_app"], "desktop": e["desktop"], "telegram": e["telegram"] });
            patch(e["code"].as_str().unwrap(), &mut x);
            x
        })
        .collect();
    json!({ "role_id": s["role_id"], "events": events, "mine": { "desktop": s["mine"]["desktop"], "quiet_from": s["mine"]["quiet_from"], "quiet_to": s["mine"]["quiet_to"] } })
}

/// Задача 6: «Настройки › Уведомления» — выбор роли с правом «Настройки уведомлений», без него — своя роль; порог и
/// уровень едины для всех ролей и меняются только с правом; системную ошибку не снять; «Ошибка» в программе и в
/// Telegram не отключается; «Получает» и каналы роли действуют на новые уведомления; «Мои каналы» — личные.
#[tokio::test]
async fn notify_settings_by_role() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let manager = login(&app, &s, "owner@notify.test", RoleCode::Manager, "5937").await;
    let seller = login(&app, &s, "owner@notify.test", RoleCode::Seller, "6048").await;

    // Право «Настройки уведомлений» — у владельца, в разделе «Настройки».
    let me = get(&app, &owner, "/api/v1/auth/me").await.body;
    assert!(
        me["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p == "settings.notify"),
        "{me:?}"
    );

    let own = get(&app, &owner, "/api/v1/notify/settings").await;
    assert_eq!(own.status, StatusCode::OK, "{:?}", own.body);
    assert_eq!(own.body["can_manage"], true);
    assert_eq!(own.body["events"].as_array().unwrap().len(), 24);
    assert!(own.body["roles"].as_array().unwrap().len() >= 3);
    assert_eq!(own.body["mine"]["quiet_from"].as_i64(), Some(22 * 60));
    assert_eq!(own.body["mine"]["quiet_to"].as_i64(), Some(8 * 60));
    let ret = ev(&own.body, "pos.return");
    assert_eq!(
        (ret["threshold"].as_i64(), ret["unit"].as_str()),
        (Some(2_000_000), Some("tiyn"))
    );
    assert_eq!(ev(&own.body, "pos.shift_diff")["pinned"], true);

    // Продавец: только своя роль — чужая не открывается; системные ошибки получает без возможности снять.
    let sel = get(&app, &seller, "/api/v1/notify/settings").await.body;
    assert_eq!(sel["can_manage"], false);
    assert_eq!(sel["roles"].as_array().unwrap().len(), 1);
    let seller_role = sel["role_id"].as_str().unwrap().to_owned();
    let owner_role = own.body["role_id"].as_str().unwrap().to_owned();
    assert_eq!(
        get(&app, &seller, &format!("/api/v1/notify/settings?role_id={owner_role}"))
            .await
            .status,
        StatusCode::FORBIDDEN
    );
    assert_eq!(ev(&sel, "system.offline")["receive_locked"], true);
    assert_eq!(ev(&sel, "pos.return")["receive"], false);
    assert_eq!(ev(&sel, "system.printer")["receive"], true);

    // Владелец для роли «Продавец»: принтер не получает, снять «Нет связи» нельзя; возврат — порог 30 000 ₸.
    let for_seller = get(&app, &owner, &format!("/api/v1/notify/settings?role_id={seller_role}"))
        .await
        .body;
    let body = save_body(&for_seller, |code, e| match code {
        "system.printer" | "system.offline" => e["receive"] = json!(false),
        "pos.return" => e["threshold"] = json!(3_000_000),
        "stock.low" => e["level"] = json!("warning"),
        "pos.shift_diff" => e["level"] = json!("info"),
        _ => {}
    });
    let saved = post(&app, &owner, "/api/v1/notify/settings", body).await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    assert_eq!(ev(&saved.body, "system.printer")["receive"], false);
    assert_eq!(ev(&saved.body, "system.offline")["receive"], true);
    assert_eq!(ev(&saved.body, "pos.return")["threshold"].as_i64(), Some(3_000_000));
    assert_eq!(ev(&saved.body, "stock.low")["level"], "warning");
    assert_eq!(ev(&saved.body, "pos.shift_diff")["level"], "error", "уровень закреплён");
    // Порог и уровень — едины для всех ролей.
    let mgr = get(&app, &manager, "/api/v1/notify/settings").await.body;
    assert_eq!(ev(&mgr, "pos.return")["threshold"].as_i64(), Some(3_000_000));

    // Управляющий без права: свою роль — может, порог не меняет, чужую — нет; «Ошибка» в программе и Telegram не
    // отключается.
    let body = save_body(&mgr, |code, e| match code {
        "pos.return" => e["threshold"] = json!(100),
        "system.backup_failed" => {
            e["in_app"] = json!(false);
            e["telegram"] = json!(false);
        }
        "system.printer" => e["desktop"] = json!(false),
        _ => {}
    });
    let mut other = body.clone();
    other["role_id"] = json!(owner_role);
    assert_eq!(
        post(&app, &manager, "/api/v1/notify/settings", other).await.status,
        StatusCode::FORBIDDEN
    );
    let mut body = body;
    body["mine"]["desktop"] = json!(false);
    let saved = post(&app, &manager, "/api/v1/notify/settings", body).await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    assert_eq!(ev(&saved.body, "pos.return")["threshold"].as_i64(), Some(3_000_000));
    let backup = ev(&saved.body, "system.backup_failed");
    assert_eq!(
        (backup["in_app"].as_bool(), backup["telegram"].as_bool()),
        (Some(true), Some(true))
    );
    assert_eq!(saved.body["mine"]["desktop"], false);
    let audited: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_log WHERE entity = 'notify_settings'")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(audited, 2);

    // Действует на новые уведомления: продавец принтер не получает; у управляющего — без системного уведомления.
    let r = post(
        &app,
        &owner,
        "/api/v1/notify/client-events",
        json!({ "event": "system.printer", "title": "Принтер этикеток не отвечает" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    let (_, sl) = unread(&app, &seller).await;
    assert!(of(&sl, "system.printer").is_empty(), "{sl:?}");
    let (_, ml) = unread(&app, &manager).await;
    assert_eq!(of(&ml, "system.printer")[0]["desktop"], false);
    let (_, ol) = unread(&app, &owner).await;
    assert_eq!(of(&ol, "system.printer")[0]["desktop"], true);
    t.drop().await;
}

/// Подставной Bot API Telegram: очередь входящих сообщений боту и записанные вызовы (путь, тело).
#[derive(Clone, Default)]
struct FakeBot {
    updates: std::sync::Arc<std::sync::Mutex<Vec<Value>>>,
    calls: std::sync::Arc<std::sync::Mutex<Vec<(String, Value)>>>,
}

impl FakeBot {
    async fn serve(&self) -> String {
        let me = self.clone();
        let app = Router::new().route(
            "/{bot}/{method}",
            axum::routing::post(
                move |axum::extract::Path((bot, method)): axum::extract::Path<(String, String)>,
                      axum::Json(body): axum::Json<Value>| {
                    let me = me.clone();
                    async move {
                        me.calls.lock().unwrap().push((format!("/{bot}/{method}"), body));
                        let result = match method.as_str() {
                            "getUpdates" => Value::Array(std::mem::take(&mut *me.updates.lock().unwrap())),
                            "getMe" => json!({ "username": "retail_test_bot" }),
                            _ => json!({ "message_id": 1 }),
                        };
                        axum::Json(json!({ "ok": true, "result": result }))
                    }
                },
            ),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}")
    }

    fn sent(&self) -> Vec<(String, Value)> {
        self.calls
            .lock()
            .unwrap()
            .iter()
            .filter(|(p, _)| p.ends_with("/sendMessage"))
            .cloned()
            .collect()
    }
}

/// Задача 7: Telegram — привязка одноразовым кодом, отправка по каналу Telegram без дублей, тихие часы (только ошибки),
/// «Отвязать»; токен — только тот, что задан серверу; в тексте нет телефона покупателя.
#[tokio::test]
async fn telegram_binding_and_delivery() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let fake = FakeBot::default();
    let base = fake.serve().await;
    let tg = module_notify::telegram::Telegram::new(&base, "TEST-TOKEN").unwrap();
    module_notify::telegram::set_bot_name("retail_test_bot");

    // «Подключить»: код из 6 цифр на 10 минут; боту пришёл «/start <код>» — привязано, бот ответил.
    let c = post(&app, &owner, "/api/v1/notify/telegram/code", json!({})).await;
    assert_eq!(c.status, StatusCode::OK, "{:?}", c.body);
    let code = c.body["code"].as_str().unwrap().to_owned();
    assert_eq!(code.len(), 6);
    assert_eq!(c.body["bot"], "@retail_test_bot");
    assert_eq!(c.body["minutes"].as_i64(), Some(10));
    fake.updates.lock().unwrap().extend([
        json!({ "update_id": 7, "message": { "chat": { "id": 111 }, "from": { "first_name": "Михаил" }, "text": "123456" } }),
        json!({ "update_id": 8, "message": { "chat": { "id": 111 }, "from": { "first_name": "Михаил" }, "text": format!("/start {code}") } }),
    ]);
    let mut offset = 0;
    module_notify::telegram::poll_once(&t.db, &tg, &mut offset, 0)
        .await
        .unwrap();
    assert_eq!(offset, 9);
    let replies = fake.sent();
    assert!(
        replies[0].1["text"].as_str().unwrap().starts_with("Код не найден"),
        "{replies:?}"
    );
    assert!(
        replies[1].1["text"].as_str().unwrap().starts_with("Готово"),
        "{replies:?}"
    );
    let mine = get(&app, &owner, "/api/v1/notify/settings").await.body;
    assert_eq!(mine["mine"]["telegram"], "Михаил");
    assert_eq!(mine["mine"]["bot"], "@retail_test_bot");
    // Код одноразовый.
    assert!(
        module_notify::telegram::bind(&t.db, &code, 222, "Чужой")
            .await
            .unwrap()
            .is_none()
    );

    // Расхождение на закрытии смены — уровень «Ошибка», в Telegram всегда; второй раз не отправляется.
    close_short(&app, &owner).await;
    run_outbox(&t).await;
    fake.calls.lock().unwrap().clear();
    assert_eq!(module_notify::telegram::deliver_once(&t.db, &tg).await.unwrap(), 1);
    let sent = fake.sent();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].0, "/botTEST-TOKEN/sendMessage");
    assert_eq!(sent[0].1["chat_id"].as_i64(), Some(111));
    assert!(
        sent[0].1["text"]
            .as_str()
            .unwrap()
            .starts_with("Смена № 1 закрыта с недостачей 100\u{a0}₸"),
        "{sent:?}"
    );
    assert_eq!(module_notify::telegram::deliver_once(&t.db, &tg).await.unwrap(), 0);

    // Тихие часы сейчас (±1 ч от времени магазина): предупреждение ждёт, ошибка уходит.
    sqlx::query(
        "INSERT INTO notify_user_prefs (user_id, tenant_id, quiet_from, quiet_to)
         SELECT u.id, u.tenant_id, (m + 1380) % 1440, (m + 60) % 1440
         FROM users u JOIN tenants t ON t.id = u.tenant_id,
              LATERAL (SELECT (extract(hour FROM now() AT TIME ZONE t.timezone) * 60
                               + extract(minute FROM now() AT TIME ZONE t.timezone))::int AS m) x
         WHERE u.id = (SELECT user_id FROM notify_telegram LIMIT 1)",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    // Принтер — предупреждение: в Telegram у владельца по умолчанию не уходит; включим канал роли.
    let own = get(&app, &owner, "/api/v1/notify/settings").await.body;
    let body = save_body(&own, |code, e| {
        if code == "system.printer" {
            e["telegram"] = json!(true);
        }
    });
    let mut body = body;
    body["mine"]["quiet_from"] = own["mine"]["quiet_from"].clone();
    body["mine"]["quiet_to"] = own["mine"]["quiet_to"].clone();
    assert_eq!(
        post(&app, &owner, "/api/v1/notify/settings", body).await.status,
        StatusCode::OK
    );
    let r = post(&app, &owner, "/api/v1/notify/client-events", json!({ "event": "system.printer", "title": "Принтер не отвечает", "sub": "Позвонить покупателю +7 701 234 56 78" })).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    module_notify::backup_failed(&t.db, s.tenant_id, true).await.unwrap();
    fake.calls.lock().unwrap().clear();
    assert_eq!(module_notify::telegram::deliver_once(&t.db, &tg).await.unwrap(), 1);
    let sent = fake.sent();
    assert!(
        sent[0].1["text"].as_str().unwrap().starts_with("Резервная копия"),
        "{sent:?}"
    );
    // Тихие часы кончились — отложенное уходит; телефона в тексте нет.
    sqlx::query("UPDATE notify_user_prefs SET quiet_from = 0, quiet_to = 0")
        .execute(&t.owner)
        .await
        .unwrap();
    fake.calls.lock().unwrap().clear();
    assert_eq!(module_notify::telegram::deliver_once(&t.db, &tg).await.unwrap(), 1);
    let text = fake.sent()[0].1["text"].as_str().unwrap().to_owned();
    assert!(text.starts_with("Принтер не отвечает"), "{text}");
    assert!(!text.contains("701") && text.contains("•••"), "{text}");

    // Все вызовы — только с токеном этого сервера.
    assert!(
        fake.calls
            .lock()
            .unwrap()
            .iter()
            .all(|(p, _)| p.starts_with("/botTEST-TOKEN/"))
    );

    // «Отвязать»: больше не отправляется.
    assert_eq!(
        post(&app, &owner, "/api/v1/notify/telegram/unlink", json!({}))
            .await
            .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        get(&app, &owner, "/api/v1/notify/settings").await.body["mine"]["telegram"],
        Value::Null
    );
    module_notify::backup_failed(&t.db, s.tenant_id, true).await.unwrap();
    close_short(&app, &owner).await;
    run_outbox(&t).await;
    assert_eq!(module_notify::telegram::deliver_once(&t.db, &tg).await.unwrap(), 0);
    t.drop().await;
}

/// Замечание 342: демо-набор уведомлений — все разделы и уровни, у владельца в журнале; запись в журнал действий;
/// повтор в тот же день не дублирует; магазин не «Демо…» не затрагивается.
#[tokio::test]
async fn demo_notifications_cover_sections_and_levels() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо-магазин обуви", "owner@demo-notify.test", PASSWORD)
        .await
        .unwrap();
    let other = seed::demo(&t.db, "Магазин Б", "b@demo-notify.test", PASSWORD)
        .await
        .unwrap();
    let ids: Vec<Uuid> = {
        let mut tx = t.db.system_tx().await.unwrap();
        let ids = sqlx::query_scalar("SELECT notify_demo_tenants()")
            .fetch_all(&mut *tx)
            .await
            .unwrap();
        tx.commit().await.unwrap();
        ids
    };
    assert!(ids.contains(&s.tenant_id) && !ids.contains(&other.tenant_id), "{ids:?}");
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let n = module_notify::demo(&mut tx, s.tenant_id, "2026-12-21").await.unwrap();
    let again = module_notify::demo(&mut tx, s.tenant_id, "2026-12-21").await.unwrap();
    tx.commit().await.unwrap();
    assert!(n > 0);
    assert_eq!(again, 0);
    let owner = login(&app, &s, "owner@demo-notify.test", RoleCode::Owner, "4821").await;
    let list = get(&app, &owner, "/api/v1/notify/notifications?days=1&limit=500").await;
    let items = list.body["items"].as_array().unwrap();
    let demo: Vec<&Value> = items
        .iter()
        .filter(|i| i["title"].as_str().unwrap_or("").starts_with("Демо: "))
        .collect();
    // Замечание 399: время у всех одно — порядок постоянный, новые сверху.
    for pair in items.windows(2) {
        assert!(
            pair[0]["at"] != pair[1]["at"] || pair[0]["id"].as_str() > pair[1]["id"].as_str(),
            "{pair:?}"
        );
    }
    for section in ["pos", "stock", "staff", "system"] {
        assert!(demo.iter().any(|i| i["section"] == section), "{section}: {demo:?}");
    }
    for level in ["error", "warning", "info"] {
        assert!(demo.iter().any(|i| i["level"] == level), "{level}: {demo:?}");
    }
    let logged: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_log WHERE entity = 'notifications' AND tenant_id = $1 AND comment LIKE 'Демо-уведомления%'")
        .bind(s.tenant_id)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(logged, 2);
    t.drop().await;
}
