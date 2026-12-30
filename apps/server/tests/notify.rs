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
    let items = r.body["items"].as_array().unwrap().clone();
    assert_eq!(r.body["unread"].as_i64(), Some(items.len() as i64));
    // Каждый вход в тестах — с нового компьютера: о них — отдельный тест.
    let items: Vec<Value> = items.into_iter().filter(|i| i["event"] != "system.device").collect();
    (items.len() as i64, items)
}

/// Собрать сводки, не дожидаясь их времени.
async fn digest(t: &TestDb) -> usize {
    sqlx::query("UPDATE notifications SET due = now() - interval '1 minute' WHERE due IS NOT NULL")
        .execute(&t.owner)
        .await
        .unwrap();
    module_notify::digest::send(&t.db, 0).await.unwrap()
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
    assert_eq!(it["title"], "Недостача 100\u{a0}₸, смена № 1");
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
    let all = of(all["items"].as_array().unwrap(), "pos.shift_diff");
    assert_eq!(all.len(), 1);
    assert_eq!(all[0]["read"], true);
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
    assert_eq!(of(read["items"].as_array().unwrap(), "pos.shift_diff").len(), 1);
    // Поиск в журнале — без учёта регистра (замечание 522 к b1.17).
    let read = of(read["items"].as_array().unwrap(), "pos.shift_diff");
    let title = read[0]["title"].as_str().unwrap();
    for q in [title.to_uppercase(), title.to_lowercase()] {
        let q: String = q.bytes().map(|b| format!("%{b:02X}")).collect();
        let found = get(&app, &owner, &format!("/api/v1/notify/notifications?q={q}"))
            .await
            .body;
        assert_eq!(
            of(found["items"].as_array().unwrap(), "pos.shift_diff").len(),
            1,
            "{title}"
        );
    }
    let none = get(&app, &owner, "/api/v1/notify/notifications?status=unread&days=90")
        .await
        .body;
    assert!(of(none["items"].as_array().unwrap(), "pos.shift_diff").is_empty());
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
    assert!(removed >= 2);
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
    assert!(
        of(all_b["items"].as_array().unwrap(), "pos.shift_diff").is_empty(),
        "{all_b:?}"
    );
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
    // «Низкий остаток» по умолчанию — раз в день: до сводки его нет.
    assert!(of(&unread(&app, &owner).await.1, "stock.low").is_empty());
    assert_eq!(digest(&t).await, 2);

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
    assert_eq!(discount[0]["level"], "control");
    // Оформил сам владелец: ему — «Возврат проведён», контрольное — управляющему (замечание 622).
    assert!(of(&items, "pos.return").is_empty(), "{items:?}");
    let (_, others) = unread(&app, &manager).await;
    let returned = of(&others, "pos.return");
    assert_eq!(returned.len(), 1, "{others:?}");
    assert!(
        returned[0]["title"].as_str().unwrap().contains("24\u{a0}000\u{a0}₸"),
        "{returned:?}"
    );
    // Нажатие открывает сам чек, а не смену (замечание 570).
    assert_eq!(
        (&returned[0]["object_kind"], &returned[0]["object_id"]),
        (&json!("check"), &ret.body["id"])
    );
    assert_eq!(discount[0]["object_id"], big.body["id"]);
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
    // Ещё три пары в чеке — не ниже закупочной; открыл смену сам владелец: ему об этом не пишем.
    assert_eq!(items.len(), 3, "{items:?}");
    assert_eq!(others.len(), 4, "{others:?}");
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
    // Свой возврат — только в «Моих операциях» (замечание 622).
    assert!(of(&items, "pos.return").is_empty(), "{items:?}");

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
    digest(&t).await;
    let (_, items) = unread(&app, &owner).await;
    let low = of(&items, "stock.low");
    assert_eq!(low.len(), 1, "{items:?}");
    assert_eq!(low[0]["sub"], "остаток: 1 пара");

    // Замечание 510: пару вернули, порог 2 — уведомление говорит об остатке на сейчас, а не об остатке после продажи.
    let back = |check: &Value| {
        json!({ "id": Uuid::now_v7(), "original_check_id": check["id"], "lines": [{ "line_id": check["lines"][0]["id"], "qty": 1 }],
                "reason_id": reason, "reason_text": null, "confirmation": pin("4821") })
    };
    let ret = post(&app, &owner, "/api/v1/pos/returns", back(&sold.body)).await;
    assert_eq!(ret.status, StatusCode::OK, "{:?}", ret.body);
    run_outbox(&t).await;
    let (_, items) = unread(&app, &owner).await;
    assert_eq!(of(&items, "stock.low")[0]["sub"], "остаток: 2 пары");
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
    digest(&t).await;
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
/// времени магазина, раз за день; «Нет связи» — всем ролям, «Резервная копия не создана» — не продавцу; принтер — всем, выгрузка —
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
    assert_eq!(of(&unread(&app, &manager).await.1, "staff.wrong_pin").len(), 1);
    assert_eq!(unread(&app, &seller).await.0, 0);

    // Смена открыта; порог «к 00:00» — уже наступил в любом часовом поясе. Повторная проверка — без второго.
    let opened = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    sqlx::query("INSERT INTO notify_events (tenant_id, event, threshold) VALUES ($1, 'pos.shift_open', 0)")
        .bind(s.tenant_id)
        .execute(&t.owner)
        .await
        .unwrap();
    // Открыта сегодня после назначенного времени — предупреждать рано (замечание 550); открыта вчера — пора.
    assert_eq!(module_notify::check_open_shifts(&t.db).await.unwrap(), 0);
    sqlx::query("UPDATE shifts SET opened_at = opened_at - interval '1 day' WHERE tenant_id = $1")
        .bind(s.tenant_id)
        .execute(&t.owner)
        .await
        .unwrap();
    assert_eq!(module_notify::check_open_shifts(&t.db).await.unwrap(), 3);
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
    // Резервная копия — владельцу и управляющему, продавцу — нет.
    assert_eq!(module_notify::backup_failed(&t.db, s.tenant_id, true).await.unwrap(), 2);
    let (_, items) = unread(&app, &seller).await;
    assert_eq!(of(&items, "system.offline")[0]["title"], "Нет связи дольше 1 ч");
    assert_eq!(of(&items, "system.offline")[0]["level"], "error");
    assert!(of(&items, "system.backup_failed").is_empty());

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

/// Тело «Сохранить»: одно событие с правками.
fn one(s: &Value, code: &str, patch: Value) -> Value {
    let e = ev(s, code);
    let mut x = json!({ "code": code, "threshold": null, "freq": e["freq"], "till": e["till"],
        "everyone": e["everyone"], "roles": e["roles"], "users": e["users"] });
    x.as_object_mut().unwrap().extend(patch.as_object().unwrap().clone());
    json!({ "events": [x] })
}

fn setting<'a>(s: &'a Value, code: &str, field: &str) -> &'a Value {
    &ev(s, code)[field]
}

/// Получатели события по названиям ролей.
fn to_roles(s: &Value, code: &str) -> Vec<String> {
    let ids = setting(s, code, "roles").as_array().unwrap();
    s["roles"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| ids.contains(&r["id"]))
        .map(|r| r["name"].as_str().unwrap().to_owned())
        .collect()
}

const URL: &str = "/api/v1/notify/settings";

/// «Настройки › Уведомления» (ADR-0103): событие настраивается один раз на магазин, получатели — «Все», роли и
/// отдельные сотрудники; без права «Настройки уведомлений» — только «Мои устройства».
#[tokio::test]
async fn an_event_has_its_own_recipients() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let manager = login(&app, &s, "owner@notify.test", RoleCode::Manager, "5937").await;
    let seller = login(&app, &s, "owner@notify.test", RoleCode::Seller, "6048").await;
    let save = async |auth: &str, body: Value| post(&app, auth, URL, body).await;

    let set = get(&app, &owner, URL).await;
    assert_eq!(set.status, StatusCode::OK, "{:?}", set.body);
    let set = set.body;
    assert_eq!((&set["can_manage"], &set["whole"]), (&json!(true), &json!(true)));
    assert_eq!(set["events"].as_array().unwrap().len(), 46);
    assert_eq!(set["digest"], json!({ "minute": 540, "weekday": 1 }));
    assert_eq!(setting(&set, "pos.return", "threshold").as_i64(), Some(2_000_000));
    assert_eq!(
        setting(&set, "pos.shift_open", "threshold").as_i64(),
        Some(21 * 60 + 30)
    );
    // Пока не меняли — как в реестре.
    assert_eq!(*setting(&set, "orders.new", "everyone"), json!(true));
    assert_eq!(to_roles(&set, "pos.return"), ["Владелец", "Управляющий"]);
    assert_eq!(*setting(&set, "pos.shift_total", "freq"), json!("off"));
    assert_eq!(*setting(&set, "stock.low", "freqs"), json!(["now", "day", "week"]));
    assert_eq!(*setting(&set, "my.sale", "personal"), json!(true));

    // Без права: ни событий, ни ролей, ни времени сводок.
    let own = get(&app, &seller, URL).await.body;
    assert_eq!(own["can_manage"], false);
    assert_eq!((&own["events"], &own["roles"]), (&json!([]), &json!([])));
    for body in [
        one(&set, "system.printer", json!({ "freq": "off" })),
        json!({ "digest": { "minute": 0, "weekday": 1 } }),
    ] {
        assert_eq!(save(&manager, body).await.status, StatusCode::FORBIDDEN);
    }

    // Два компьютера правят разное: чужая правка цела (замечание 563). Порог `null` — не менялся.
    for body in [
        one(&set, "pos.return", json!({ "threshold": 3_000_000 })),
        one(&set, "pos.return", json!({ "freq": "off" })),
        one(&set, "pos.cash", json!({ "threshold": 7_000_000 })),
        json!({ "digest": { "minute": 1110, "weekday": 5 } }),
        // Не о текущей работе: в кассе не показывается, даже если попросить.
        one(&set, "stock.low", json!({ "till": true })),
    ] {
        let r = save(&owner, body).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    }
    let now = get(&app, &owner, URL).await.body;
    assert_eq!(*setting(&now, "pos.return", "freq"), json!("off"));
    assert_eq!(setting(&now, "pos.return", "threshold").as_i64(), Some(3_000_000));
    assert_eq!(setting(&now, "pos.cash", "threshold").as_i64(), Some(7_000_000));
    assert_eq!(*setting(&now, "stock.low", "till"), json!(false));
    assert_eq!(now["digest"], json!({ "minute": 1110, "weekday": 5 }));

    // Не сохраняются: никому, ошибка без получателя или выключенная, чужая периодичность.
    let nobody = json!({ "everyone": false, "roles": [], "users": [] });
    for (code, patch) in [
        ("pos.cash", nobody.clone()),
        ("system.backup_failed", nobody),
        ("system.backup_failed", json!({ "freq": "off" })),
        ("orders.new", json!({ "freq": "week" })),
    ] {
        let r = save(&owner, one(&set, code, patch)).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{code}: {:?}", r.body);
    }

    // Принтер — управляющему по роли и одному продавцу лично; владелец больше не получает.
    let seller_id = set["roles"][2]["users"][0]["id"].clone();
    let only = json!({ "everyone": false, "roles": [set["roles"][1]["id"]], "users": [seller_id] });
    let r = save(&owner, one(&set, "system.printer", only)).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let printer = json!({ "event": "system.printer", "title": "Принтер этикеток не отвечает" });
    let r = post(&app, &owner, "/api/v1/notify/client-events", printer).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    assert!(of(&unread(&app, &owner).await.1, "system.printer").is_empty());
    for auth in [&manager, &seller] {
        assert_eq!(of(&unread(&app, auth).await.1, "system.printer").len(), 1);
    }
    t.drop().await;
}

/// Право «Настройки уведомлений» на выбранные роли (ADR-0103): чужих получателей не добавить и не убрать, событие с
/// чужими получателями не выключить.
#[tokio::test]
async fn the_right_may_cover_chosen_roles_only() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let manager = login(&app, &s, "owner@notify.test", RoleCode::Manager, "5937").await;
    let set = get(&app, &owner, URL).await.body;
    let role = |i: usize| set["roles"][i]["id"].clone();
    let path = format!("/api/v1/auth/roles/{}", role(1).as_str().unwrap());
    let head = get(&app, &owner, &path).await.body;
    assert_eq!(head["notify"], json!({ "all": true, "roles": [] }));
    let mut rights: Vec<Value> = head["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|p| p["granted"] == true)
        .map(|p| p["code"].clone())
        .collect();
    rights.extend([json!("settings.notify"), json!("settings.roles")]);
    let give = async |auth: &str, code: &str, scope: Value| {
        let body = json!({ "name": "Управляющий", "permissions": rights, "home_blocks": head["home_blocks"],
            "confirmation": pin(code), "notify": scope });
        post(&app, auth, &path, body).await
    };
    let none = give(&owner, "4821", json!({ "all": false, "roles": [] })).await;
    assert_eq!(none.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", none.body);
    let sellers = give(&owner, "4821", json!({ "all": false, "roles": [role(2)] })).await;
    assert_eq!(sellers.status, StatusCode::OK, "{:?}", sellers.body);
    assert_eq!(sellers.body["notify"], json!({ "all": false, "roles": [role(2)] }));
    // Сам себе управляющий больше не выдаст.
    let wider = give(&manager, "5937", json!({ "all": true, "roles": [] })).await;
    assert_eq!(wider.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", wider.body);

    let mine = get(&app, &manager, URL).await.body;
    assert_eq!((&mine["can_manage"], &mine["whole"]), (&json!(true), &json!(false)));
    let allowed: Vec<bool> = mine["roles"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["allowed"].as_bool().unwrap())
        .collect();
    assert_eq!(allowed, [false, false, true]);
    assert_eq!(*setting(&mine, "pos.return", "editable"), json!(false));
    let save = async |patch: Value| post(&app, &manager, URL, one(&mine, "pos.return", patch)).await;
    // Продавцов добавить можно, порог и чужих — нет.
    let r = save(json!({ "roles": [role(0), role(1), role(2)] })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    for patch in [
        json!({ "roles": [role(2)] }),
        json!({ "everyone": true }),
        json!({ "roles": [role(0), role(1), role(2)], "threshold": 100 }),
        json!({ "roles": [role(0), role(1), role(2)], "freq": "off" }),
    ] {
        let r = save(patch).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    }
    let digest = json!({ "digest": { "minute": 0, "weekday": 1 } });
    assert_eq!(post(&app, &manager, URL, digest).await.status, StatusCode::FORBIDDEN);
    t.drop().await;
}

/// «Мои устройства» (ADR-0103): категории, «Различные для моих устройств», тихие часы; в центре уведомлений есть всё.
#[tokio::test]
async fn each_device_may_have_its_own_settings() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let pc = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let u = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    // Второе устройство того же сотрудника: PIN-код уже свой.
    let phone = sign_in(&app, "owner@notify.test", PASSWORD, u.user_id, "4821", "4821")
        .await
        .1;
    let mine = async |auth: &str| get(&app, auth, URL).await.body["mine"].clone();
    let save = async |auth: &str, m: Value| {
        let r = post(&app, auth, URL, json!({ "mine": m })).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body["mine"].clone()
    };
    let device =
        |levels: Value, from: i32| json!({ "levels": levels, "sound": true, "quiet_from": from, "quiet_to": from });
    let start = mine(&pc).await;
    assert_eq!(start["differ"], false);
    assert_eq!(start["device"]["levels"].as_array().unwrap().len(), 6);
    assert_eq!(start["telegram_levels"], json!(["error", "warning"]));

    // Одинаковые: меняется везде.
    save(&pc, json!({ "device": device(json!(["error", "warning"]), 0) })).await;
    assert_eq!(mine(&phone).await["device"]["levels"], json!(["error", "warning"]));
    // Различные: с компьютера телефон не изменить, и наоборот. «Ошибки» остаются всегда.
    save(&pc, json!({ "differ": true })).await;
    let own = save(&pc, json!({ "device": device(json!([]), 0) })).await;
    assert_eq!(own["device"]["levels"], json!(["error"]));
    let other = mine(&phone).await;
    assert_eq!(
        (&other["differ"], &other["device"]["levels"]),
        (&json!(true), &json!(["error", "warning"]))
    );

    let printer = json!({ "event": "system.printer", "title": "Принтер этикеток не отвечает" });
    post(&app, &phone, "/api/v1/notify/client-events", printer).await;
    module_notify::backup_failed(&t.db, s.tenant_id, true).await.unwrap();
    let news = async |auth: &str| {
        let r = get(&app, auth, "/api/v1/notify/notifications?news=true").await.body;
        (r["items"].as_array().unwrap().clone(), r["sound"].clone())
    };
    let (on_pc, sound) = news(&pc).await;
    let backup = of(&on_pc, "system.backup_failed")[0];
    assert_eq!((&backup["in_app"], &backup["desktop"]), (&json!(true), &json!(true)));
    assert_eq!(sound, json!(true));
    // В кассе принтер виден по настройке магазина, на рабочем столе — нет: предупреждения здесь выключены.
    let p = of(&on_pc, "system.printer")[0];
    assert_eq!(
        (&p["till"], &p["in_app"], &p["desktop"]),
        (&json!(true), &json!(false), &json!(false))
    );
    let (on_phone, _) = news(&phone).await;
    assert_eq!(of(&on_phone, "system.printer")[0]["desktop"], json!(true));
    // В центре уведомлений есть всё.
    assert_eq!(of(&unread(&app, &pc).await.1, "system.printer").len(), 1);

    // Тихие часы сейчас: только ошибки и без звука.
    let minute: i32 = sqlx::query_scalar(
        "SELECT (extract(hour FROM now() AT TIME ZONE timezone) * 60 + extract(minute FROM now() AT TIME ZONE timezone))::int FROM tenants",
    )
    .fetch_one(&t.owner)
    .await
    .unwrap();
    let quiet = json!({ "levels": ["error", "warning"], "sound": true, "quiet_from": (minute + 1380) % 1440, "quiet_to": (minute + 60) % 1440 });
    save(&phone, json!({ "device": quiet })).await;
    let (on_phone, sound) = news(&phone).await;
    assert_eq!(sound, json!(false));
    assert_eq!(of(&on_phone, "system.printer")[0]["desktop"], json!(false));
    assert_eq!(of(&on_phone, "system.backup_failed")[0]["desktop"], json!(true));

    // Выключили «Различные» на компьютере — везде как на нём.
    save(&pc, json!({ "differ": false })).await;
    let other = mine(&phone).await;
    assert_eq!(
        (&other["differ"], &other["device"]["levels"]),
        (&json!(false), &json!(["error"]))
    );
    for bad in [
        json!({ "device": { "levels": [], "sound": true, "quiet_from": 1440, "quiet_to": 0 } }),
        json!({ "telegram_levels": ["sms"] }),
    ] {
        let r = post(&app, &pc, URL, json!({ "mine": bad })).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    }
    t.drop().await;
}

/// До ADR-0103 событие настраивали у каждой роли: эти настройки действуют, пока событие не изменят. Роль по образцу
/// получает то же, что образец.
#[tokio::test]
async fn role_settings_become_recipients() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let roles = get(&app, &owner, URL).await.body["roles"].clone();
    let id = |i: usize| Uuid::parse_str(roles[i]["id"].as_str().unwrap()).unwrap();
    for (role, event, freq) in [
        (1, "pos.return", "off"),
        (0, "stock.low", "week"),
        (2, "stock.low", "day"),
    ] {
        sqlx::query("INSERT INTO notify_rules (tenant_id, role_id, event, freq, in_app, till, desktop, telegram) VALUES ($1, $2, $3, $4, true, false, true, false)")
            .bind(s.tenant_id)
            .bind(id(role))
            .bind(event)
            .bind(freq)
            .execute(&t.owner)
            .await
            .unwrap();
    }
    let set = get(&app, &owner, URL).await.body;
    assert_eq!(to_roles(&set, "pos.return"), ["Владелец"]);
    assert_eq!(*setting(&set, "stock.low", "everyone"), json!(true));
    assert_eq!(*setting(&set, "stock.low", "freq"), json!("week"));

    let both = one(&set, "pos.cash", json!({ "roles": [roles[0]["id"], roles[1]["id"]] }));
    assert_eq!(post(&app, &owner, URL, both).await.status, StatusCode::OK);
    let made = json!({ "name": "Старший", "copy_from": roles[1]["id"] });
    assert!(post(&app, &owner, "/api/v1/auth/roles", made).await.status.is_success());
    run_outbox(&t).await;
    let set = get(&app, &owner, URL).await.body;
    assert_eq!(to_roles(&set, "pos.cash"), ["Владелец", "Управляющий", "Старший"]);
    assert_eq!(to_roles(&set, "pos.return"), ["Владелец"]);
    assert_eq!(to_roles(&set, "stock.negative"), ["Владелец", "Управляющий", "Старший"]);
    t.drop().await;
}

/// ADR-0084: сводка — одно уведомление о нескольких событиях; сами события — в журнале прочитанными.
#[tokio::test]
async fn a_digest_is_one_notification_about_many_events() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let (sku37, sku38, _) = receipt(&app, &owner).await;
    post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    for sku in [sku37, sku38] {
        let sold = post(
            &app,
            &owner,
            "/api/v1/pos/checks",
            json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": 1 }],
            "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] }),
        )
        .await;
        assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
    }
    run_outbox(&t).await;
    let low = |items: &[Value]| -> Vec<Value> { of(items, "stock.low").into_iter().cloned().collect() };
    assert!(low(&unread(&app, &owner).await.1).is_empty());
    let all = get(&app, &owner, "/api/v1/notify/notifications").await.body;
    assert!(
        low(all["items"].as_array().unwrap()).is_empty(),
        "до сводки в журнале нет"
    );
    digest(&t).await;
    assert_eq!(digest(&t).await, 0);
    let got = low(&unread(&app, &owner).await.1);
    assert_eq!(got.len(), 1, "{got:?}");
    assert_eq!(got[0]["title"], "Низкий остаток размера: 2");
    assert_eq!(got[0]["sub"], "Ботильоны замша, 37, Ботильоны замша, 38");
    assert_eq!(got[0]["object_kind"], "digest");
    let all = get(&app, &owner, "/api/v1/notify/notifications").await.body;
    assert_eq!(low(all["items"].as_array().unwrap()).len(), 3);
    t.drop().await;
}

/// 1056: в сводке о наличных видно, сколько внесено и сколько изъято.
#[tokio::test]
async fn the_cash_digest_names_what_was_put_in_and_taken_out() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let (_, _, refs) = receipt(&app, &owner).await;
    post(
        &app,
        &owner,
        "/api/v1/pos/shifts/open",
        json!({ "cash_start": 5_000_000 }),
    )
    .await;
    for (kind, amount) in [("in", 2_000_000), ("in", 2_000_000), ("out", 4_500_000)] {
        let reason = refs["reasons"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| {
                x["operation"] == format!("cash_{kind}") && x["name"] != "другое" && x["name"] != "аванс или зарплата"
            })
            .unwrap()["id"]
            .clone();
        let r = post(
            &app,
            &owner,
            "/api/v1/pos/cash-ops",
            json!({ "id": Uuid::now_v7(), "kind": kind, "amount": amount,
            "reason_id": reason, "comment": null, "confirmation": pin("4821") }),
        )
        .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    }
    run_outbox(&t).await;
    sqlx::query("UPDATE notifications SET due = now() WHERE event = 'pos.cash'")
        .execute(&t.owner)
        .await
        .unwrap();
    digest(&t).await;
    let (_, items) = unread(&app, &owner).await;
    let got = of(&items, "pos.cash");
    assert_eq!(got.len(), 1, "{got:?}");
    assert_eq!(got[0]["title"], "Внесение и изъятие наличных: 3");
    assert_eq!(
        got[0]["sub"].as_str().unwrap().replace('\u{a0}', " "),
        "внесено 40 000 ₸, изъято 45 000 ₸"
    );
    t.drop().await;
}

/// ADR-0084: касса видит только текущую работу; подтверждение получает тот, кто провёл, и в непрочитанные оно не входит.
#[tokio::test]
async fn the_till_shows_current_work_and_own_operations() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let (sku37, _, _) = receipt(&app, &owner).await;
    let seller = login(&app, &s, "owner@notify.test", RoleCode::Seller, "6048").await;
    let opened = post(&app, &seller, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    let sold = post(
        &app,
        &seller,
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku37, "qty": 1 }],
        "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] }),
    )
    .await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
    let printer = json!({ "event": "system.printer", "title": "Чековый принтер не отвечает" });
    post(&app, &owner, "/api/v1/notify/client-events", printer).await;
    run_outbox(&t).await;

    let till = get(&app, &seller, "/api/v1/notify/notifications?till=true").await.body;
    let events: Vec<&str> = till["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["event"].as_str().unwrap())
        .collect();
    // Принтер не отвечает на компьютере владельца: в кассе продавца об этом не пишем (замечание 580).
    assert_eq!(events, ["my.sale"], "{till:?}");
    assert_eq!(till["unread_till"].as_i64(), Some(0), "подтверждение не считается");
    assert_eq!(till["items"][0]["object_kind"], "check");
    assert!(
        till["items"][0]["title"]
            .as_str()
            .unwrap()
            .starts_with("Продажа: чек № 1")
    );
    // Новые: подтверждение показывается, хотя уже прочитано.
    let news = get(&app, &seller, "/api/v1/notify/notifications?news=true").await.body;
    assert_eq!(of(news["items"].as_array().unwrap(), "my.sale").len(), 1);
    // Владельцу — об открытии смены, но не о продаже продавца.
    let all = get(&app, &owner, "/api/v1/notify/notifications").await.body;
    let all = all["items"].as_array().unwrap();
    let printer = of(all, "system.printer")[0];
    assert_eq!(printer["till"], true);
    let device: String = sqlx::query_scalar("SELECT name FROM devices ORDER BY created_at LIMIT 1")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(printer["sub"], format!("Компьютер: {device}"));
    assert!(of(all, "my.sale").is_empty());
    assert_eq!(of(all, "my.receipt").len(), 1);
    assert_eq!(of(all, "pos.shift_start").len(), 1);
    // «Прочитать все» в кассе не трогает остальные.
    post(&app, &owner, "/api/v1/notify/read-all", json!({ "till": true })).await;
    let (_, left) = unread(&app, &owner).await;
    assert!(
        of(&left, "system.printer").is_empty() && of(&left, "pos.shift_start").len() == 1,
        "{left:?}"
    );
    t.drop().await;
}

/// ADR-0084: контроль операций — цена, наличные, права, новый компьютер; роль, созданная магазином, начинает с
/// настроек продавца.
#[tokio::test]
async fn control_events_reach_the_owner() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let manager = login(&app, &s, "owner@notify.test", RoleCode::Manager, "5937").await;
    let (sku37, _, refs) = receipt(&app, &owner).await;
    post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    let reason = refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "cash_in" && x["name"] != "другое")
        .unwrap()["id"]
        .clone();
    for amount in [1_999_900, 2_000_000] {
        let r = post(
            &app,
            &owner,
            "/api/v1/pos/cash-ops",
            json!({ "id": Uuid::now_v7(), "kind": "in", "amount": amount,
            "reason_id": reason, "comment": null, "confirmation": pin("4821") }),
        )
        .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    }
    // Продажа за 6 000 ₸ при закупочной 12 000 ₸ — ниже закупочной.
    let cheap = post(&app, &owner, "/api/v1/pos/checks", json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku37, "qty": 1, "discount": 1_800_000 }],
        "payments": [{ "method": "card", "amount": 600_000, "cash_given": null }], "discount_confirmation": pin("4821") })).await;
    assert_eq!(cheap.status, StatusCode::OK, "{:?}", cheap.body);
    let seller = get(&app, &owner, "/api/v1/notify/settings").await.body["roles"][2]["id"].clone();
    let made = json!({ "name": "Кассир", "copy_from": seller });
    let made = post(&app, &owner, "/api/v1/auth/roles", made).await;
    assert!(made.status.is_success(), "{:?}", made.body);
    let set = get(&app, &owner, URL).await.body;
    assert_eq!(*setting(&set, "system.printer", "everyone"), json!(true));
    assert_eq!(to_roles(&set, "pos.return"), ["Владелец", "Управляющий"]);
    run_outbox(&t).await;
    let (_, items) = unread(&app, &owner).await;
    let cash = of(&items, "pos.cash");
    assert_eq!(cash.len(), 1, "{items:?}");
    assert_eq!(cash[0]["title"], "Внесение наличных: 20\u{a0}000\u{a0}₸");
    let below = of(&items, "pos.below_cost");
    assert_eq!(below.len(), 1, "{items:?}");
    assert!(!below[0]["sub"].as_str().unwrap().contains('₸'), "{below:?}");
    assert!(of(&unread(&app, &manager).await.1, "pos.below_cost").is_empty());
    let all = get(
        &app,
        &owner,
        "/api/v1/notify/notifications?section=system%3Bpos&limit=5000",
    )
    .await
    .body;
    assert_eq!(
        of(all["items"].as_array().unwrap(), "system.device").len(),
        1,
        "первый компьютер — не событие"
    );
    t.drop().await;
}

/// ADR-0084: день рождения — за 3 дня и в сам день; самому сотруднику не пишем; срок
/// ежемесячного расхода — один раз за месяц.
#[tokio::test]
async fn birthdays_and_expense_dates() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let manager = login(&app, &s, "owner@notify.test", RoleCode::Manager, "5937").await;
    let seller = login(&app, &s, "owner@notify.test", RoleCode::Seller, "6048").await;
    let user = |r: RoleCode| s.users.iter().find(|u| u.role == r).unwrap().user_id;
    // Сводка в 00:00 — время уже наступило в любом часовом поясе.
    sqlx::query("INSERT INTO notify_digest (tenant_id, minute, weekday) VALUES ($1, 0, 1)")
        .bind(s.tenant_id)
        .execute(&t.owner)
        .await
        .unwrap();
    for (who, days) in [(user(RoleCode::Manager), 3), (user(RoleCode::Seller), 0)] {
        sqlx::query(
            "INSERT INTO staff_profiles (user_id, tenant_id, birth_date)
             SELECT $1, t.id, ((now() AT TIME ZONE t.timezone)::date + $2 - interval '30 years')::date FROM tenants t WHERE t.id = $3
             ON CONFLICT (user_id) DO UPDATE SET birth_date = EXCLUDED.birth_date",
        )
        .bind(who)
        .bind(days)
        .bind(s.tenant_id)
        .execute(&t.owner)
        .await
        .unwrap();
    }
    sqlx::query(
        "INSERT INTO expense_plans (id, tenant_id, store_id, category_id, amount, method, day, since)
         SELECT gen_random_uuid(), $1, s.id, (SELECT id FROM expense_categories WHERE tenant_id = $1 ORDER BY name LIMIT 1),
                15000000, 'bank', 1, date_trunc('month', now() - interval '40 days')::date FROM stores s WHERE s.tenant_id = $1 LIMIT 1",
    )
    .bind(s.tenant_id)
    .execute(&t.owner)
    .await
    .unwrap();
    assert!(module_notify::digest::check_dates(&t.db).await.unwrap() > 0);
    assert_eq!(module_notify::digest::check_dates(&t.db).await.unwrap(), 0);
    let titles = |items: &[Value], code: &str| of(items, code).len();
    let o = unread(&app, &owner).await.1;
    assert_eq!(
        (titles(&o, "staff.birthday"), titles(&o, "money.expense_due")),
        (2, 1),
        "{o:?}"
    );
    let m = unread(&app, &manager).await.1;
    assert_eq!(
        (titles(&m, "staff.birthday"), titles(&m, "money.expense_due")),
        (1, 0),
        "{m:?}"
    );
    // Срок у события один для всех получателей: продавцу — о дне рождения управляющего, а о своём — нет.
    assert_eq!(titles(&unread(&app, &seller).await.1, "staff.birthday"), 1);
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
                        // Сотрудник с этим чатом заблокировал бота.
                        let blocked = body["chat_id"].as_i64() == Some(403);
                        me.calls.lock().unwrap().push((format!("/{bot}/{method}"), body));
                        if blocked {
                            let no = json!({ "ok": false, "error_code": 403, "description": "Forbidden" });
                            return (StatusCode::FORBIDDEN, axum::Json(no));
                        }
                        let result = match method.as_str() {
                            "getUpdates" => Value::Array(std::mem::take(&mut *me.updates.lock().unwrap())),
                            "getMe" => json!({ "username": "retail_test_bot" }),
                            _ => json!({ "message_id": 1 }),
                        };
                        (StatusCode::OK, axum::Json(json!({ "ok": true, "result": result })))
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

    // В Telegram по умолчанию — ошибки и предупреждения. Второй раз не отправляется.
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
            .starts_with("Недостача 100\u{a0}₸, смена № 1"),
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
         WHERE u.id = (SELECT user_id FROM notify_telegram LIMIT 1)
         ON CONFLICT (user_id) DO UPDATE SET quiet_from = EXCLUDED.quiet_from, quiet_to = EXCLUDED.quiet_to",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    let r = post(&app, &owner, "/api/v1/notify/client-events", json!({ "event": "system.printer", "title": "Принтер не отвечает", "sub": "Позвонить покупателю +7 701 234 56 78" })).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    module_notify::backup_failed(&t.db, s.tenant_id, true).await.unwrap();
    fake.calls.lock().unwrap().clear();
    assert_eq!(module_notify::telegram::deliver_once(&t.db, &tg).await.unwrap(), 1);
    let sent = fake.sent();
    assert!(
        sent[0].1["text"]
            .as_str()
            .unwrap()
            .starts_with("Не создана резервная копия"),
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
    for section in ["pos", "orders", "staff", "system"] {
        assert!(demo.iter().any(|i| i["section"] == section), "{section}: {demo:?}");
    }
    for level in ["error", "warning", "control", "info"] {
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

/// Права роли, новая роль и новый сотрудник: владелец видит, что именно изменилось (замечания 571, 576).
#[tokio::test]
async fn rights_changes_are_named() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let made = post(
        &app,
        &owner,
        "/api/v1/auth/roles",
        json!({ "name": "Кассир", "copy_from": null }),
    )
    .await;
    let role = made.body["role_id"].as_str().unwrap().to_owned();
    let save = async |rights: Value, own: Value| {
        let body = json!({ "name": "Кассир", "permissions": rights, "own": own, "home_blocks": [], "confirmation": pin("4821") });
        let r = post(&app, &owner, &format!("/api/v1/auth/roles/{role}"), body).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    };
    // Без заказов и кассы уведомления о них роли не приходят, в настройках так и сказано (замечание 706).
    let closed = async |code: &'static str| {
        let set = get(&app, &owner, URL).await.body;
        let roles = set["roles"].as_array().unwrap();
        let r = roles.iter().find(|r| r["id"] == role.as_str()).unwrap();
        json!(r["closed"].as_array().unwrap().contains(&json!(code)))
    };
    save(json!(["stock.products.view"]), json!([])).await;
    for (code, no) in [
        ("orders.new", true),
        ("pos.shift_open", true),
        ("stock.low", false),
        ("system.offline", false),
    ] {
        assert_eq!(closed(code).await, json!(no), "{code}");
    }
    save(json!(["pos.sell", "sales.receipts.view"]), json!([])).await;
    assert_eq!(closed("pos.shift_open").await, json!(false));
    save(
        json!(["sales.receipts.view", "stock.products.view"]),
        json!(["sales.receipts.view"]),
    )
    .await;
    let hired = post(
        &app,
        &owner,
        "/api/v1/staff/employees",
        json!({ "first_name": "Алия", "role_id": role }),
    )
    .await;
    assert_eq!(hired.status, StatusCode::OK, "{:?}", hired.body);
    run_outbox(&t).await;
    let got: Vec<(String, String)> = sqlx::query_as(
        "SELECT n.title, n.sub FROM notifications n JOIN users u ON u.id = n.user_id JOIN roles r ON r.id = u.role_id
         WHERE n.event = 'staff.rights' AND r.code = 'owner' ORDER BY n.id",
    )
    .fetch_all(&t.owner)
    .await
    .unwrap();
    let titles: Vec<&str> = got.iter().map(|g| g.0.as_str()).collect();
    assert_eq!(
        titles,
        [
            "Новая роль: Кассир",
            "Изменены права роли: Кассир",
            "Изменены права роли: Кассир",
            "Изменены права роли: Кассир",
            "Новый сотрудник: Алия"
        ]
    );
    let name = |code: &str| contracts::Permission::from_code(code).unwrap().def().title();
    let expected = format!(
        "добавлено: {} · снято: {} · только свои: {} · ",
        name("stock.products.view"),
        name("pos.sell"),
        name("sales.receipts.view")
    );
    assert!(got[3].1.starts_with(&expected), "{got:?}");
    assert!(got[4].1.starts_with("роль: Кассир"), "{got:?}");
    t.drop().await;
}

/// Смену закрыли — «Смена не закрыта» больше не ждёт (замечание 568); время сводок сменили — накопленное придёт
/// в новое время (замечание 578).
#[tokio::test]
async fn what_is_done_no_longer_waits_and_digests_follow_the_new_time() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let (_, sku38, _) = receipt(&app, &owner).await;
    post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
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
    let set = get(&app, &owner, URL).await.body;
    let mut body = one(&set, "pos.shift_open", json!({ "threshold": 0 }));
    body["digest"] = json!({ "minute": 1111, "weekday": 5 });
    let saved = post(&app, &owner, URL, body).await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    let minutes: Vec<i32> = sqlx::query_scalar(
        "SELECT DISTINCT (extract(hour FROM due AT TIME ZONE tz) * 60 + extract(minute FROM due AT TIME ZONE tz))::int
         FROM notifications, (SELECT timezone AS tz FROM tenants) z WHERE due IS NOT NULL",
    )
    .fetch_all(&t.owner)
    .await
    .unwrap();
    assert_eq!(minutes, [1111]);

    // Открыта вчера: о сегодняшней до назначенного времени не напоминают (замечание 550).
    sqlx::query("UPDATE shifts SET opened_at = opened_at - interval '1 day'")
        .execute(&t.owner)
        .await
        .unwrap();
    assert!(module_notify::check_open_shifts(&t.db).await.unwrap() > 0);
    assert_eq!(of(&unread(&app, &owner).await.1, "pos.shift_open").len(), 1);
    let close = json!({ "cash_counted": 0, "cash_next": 0, "diff_reason_id": null, "diff_comment": null, "z_sum": null, "z_number": null });
    let closed = post(&app, &owner, "/api/v1/pos/shifts/current/close", close).await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    run_outbox(&t).await;
    assert!(of(&unread(&app, &owner).await.1, "pos.shift_open").is_empty());
    t.drop().await;
}

/// Бот заблокирован — чат отвязан, и «Настройки» снова предлагают подключить (замечание 628).
#[tokio::test]
async fn a_blocked_bot_is_unlinked() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let fake = FakeBot::default();
    let tg = module_notify::telegram::Telegram::new(&fake.serve().await, "TEST-TOKEN").unwrap();
    sqlx::query(
        "INSERT INTO notify_telegram (user_id, tenant_id, chat_id, name)
         SELECT u.id, u.tenant_id, 403, 'Михаил' FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'owner'",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    module_notify::backup_failed(&t.db, s.tenant_id, true).await.unwrap();
    sqlx::query("UPDATE notifications SET telegram = true")
        .execute(&t.owner)
        .await
        .unwrap();
    assert_eq!(get(&app, &owner, URL).await.body["mine"]["telegram"], "Михаил");
    assert_eq!(module_notify::telegram::deliver_once(&t.db, &tg).await.unwrap(), 0);
    assert_eq!(fake.sent().len(), 1);
    assert_eq!(get(&app, &owner, URL).await.body["mine"]["telegram"], Value::Null);
    assert_eq!(module_notify::telegram::deliver_once(&t.db, &tg).await.unwrap(), 0);
    assert_eq!(fake.sent().len(), 1);
    t.drop().await;
}

/// Черновик продавца, который он провести не может: управляющий узнаёт, что документ ждёт, автор — что его провели
/// (замечание 634). Возврат, оформленный самим владельцем, — одно уведомление, а не два (замечание 622).
#[tokio::test]
async fn drafts_wait_for_someone_with_the_right_and_own_return_is_told_once() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let manager = login(&app, &s, "owner@notify.test", RoleCode::Manager, "5937").await;
    let seller = login(&app, &s, "owner@notify.test", RoleCode::Seller, "6048").await;
    let (_, sku38, refs) = receipt(&app, &owner).await;
    let author = s.users.iter().find(|u| u.role == RoleCode::Seller).unwrap().user_id;
    let boss = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap().user_id;

    // Проведённую приёмку «вернули» продавцу черновиком: набор строк здесь не проверяется.
    let doc: Uuid = sqlx::query_scalar(
        "UPDATE documents SET created_by = $1, status = 'draft', updated_at = now() - interval '5 minutes' RETURNING id",
    )
    .bind(author)
    .fetch_one(&t.owner)
    .await
    .unwrap();
    // Ещё набирает — рано.
    assert_eq!(module_notify::check_drafts(&t.db).await.unwrap(), 0);
    let late = "UPDATE documents SET updated_at = now() - interval '1 hour'";
    sqlx::query(late).execute(&t.owner).await.unwrap();
    assert!(module_notify::check_drafts(&t.db).await.unwrap() > 0);
    assert_eq!(module_notify::check_drafts(&t.db).await.unwrap(), 0);
    let told = unread(&app, &manager).await.1;
    let note = of(&told, "stock.draft_waiting");
    assert_eq!(note.len(), 1, "{told:?}");
    assert!(
        note[0]["title"].as_str().unwrap().contains("ждёт проведения") && note[0]["object_kind"] == "receipt",
        "{note:?}"
    );
    assert!(of(&unread(&app, &seller).await.1, "stock.draft_waiting").is_empty());

    // Провёл владелец: «ждёт» погасло, автору — подтверждение с именем того, кто провёл.
    sqlx::query("UPDATE documents SET status = 'posted', posted_by = $1, posted_at = now()")
        .bind(boss)
        .execute(&t.owner)
        .await
        .unwrap();
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    module_core::outbox::publish(&mut tx, s.tenant_id, "stock.document.posted", json!({ "doc_id": doc }))
        .await
        .unwrap();
    tx.commit().await.unwrap();
    run_outbox(&t).await;
    assert!(of(&unread(&app, &manager).await.1, "stock.draft_waiting").is_empty());
    // Свои операции — в журнале сразу прочитанными.
    const ALL: &str = "/api/v1/notify/notifications";
    let mine = get(&app, &seller, ALL).await.body;
    let mine = of(mine["items"].as_array().unwrap(), "my.receipt");
    assert_eq!(mine.len(), 1);
    assert!(!mine[0]["sub"].as_str().unwrap().is_empty());

    post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    let sold = post(
        &app,
        &owner,
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku38, "qty": 1 }],
                "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] }),
    )
    .await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
    let reason = refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "return" && x["name"] != "другое")
        .unwrap();
    let back = post(
        &app,
        &owner,
        "/api/v1/pos/returns",
        json!({ "id": Uuid::now_v7(), "original_check_id": sold.body["id"],
                "lines": [{ "line_id": sold.body["lines"][0]["id"], "qty": 1 }], "reason_id": reason["id"],
                "reason_text": null, "confirmation": pin("4821") }),
    )
    .await;
    assert_eq!(back.status, StatusCode::OK, "{:?}", back.body);
    run_outbox(&t).await;
    let own = get(&app, &owner, ALL).await.body;
    let own = own["items"].as_array().unwrap();
    assert_eq!((of(own, "my.return").len(), of(own, "pos.return").len()), (1, 0));
    assert_eq!(of(&unread(&app, &manager).await.1, "pos.return").len(), 1);
    t.drop().await;
}

/// Подписка телефона: ключи настоящие, адрес — у известной службы.
fn phone_subscription(path: &str) -> Value {
    json!({
        "endpoint": format!("https://web.push.apple.com/{path}"),
        "p256dh": "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        "auth": "BTBZMqHH6r4Tts7J_aSIgg",
    })
}

/// ADR-0104: телефон подписывается, сервер отправляет зашифрованное один раз; категории и тихие часы — «Моих
/// устройств», прочитанное и пришедшее до включения не отправляется, отказ телефона снимает подписку.
#[tokio::test]
async fn push_to_the_locked_phone() {
    use axum::http::HeaderMap;
    type Calls = std::sync::Arc<std::sync::Mutex<Vec<(HeaderMap, axum::body::Bytes)>>>;
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;

    // Служба уведомлений: «/gone» — телефон отказался, «/busy» — занята.
    let calls = Calls::default();
    let seen = calls.clone();
    let service = axum::Router::new().route(
        "/{phone}",
        axum::routing::post(
            move |axum::extract::Path(phone): axum::extract::Path<String>, h: HeaderMap, body: axum::body::Bytes| {
                seen.lock().unwrap().push((h, body));
                async move {
                    match phone.as_str() {
                        "gone" => StatusCode::GONE,
                        "busy" => StatusCode::SERVICE_UNAVAILABLE,
                        _ => StatusCode::CREATED,
                    }
                }
            },
        ),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });

    let push =
        module_notify::push::Push::new(&module_notify::push::new_key().unwrap(), "mailto:push@example.com").unwrap();
    module_notify::push::set_public_key(push.public());
    let printer = async || {
        let r = post(
            &app,
            &owner,
            "/api/v1/notify/client-events",
            json!({ "event": "system.printer", "title": "Принтер не отвечает" }),
        )
        .await;
        assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    };
    let deliver = async || module_notify::push::deliver_once(&t.db, &push).await.unwrap();
    let sql = async |q: String| {
        sqlx::query(&q).execute(&t.owner).await.unwrap();
    };
    sql("UPDATE tenants SET timezone = 'UTC'".into()).await;
    sql("INSERT INTO notify_user_prefs (user_id, tenant_id, quiet_from, quiet_to) SELECT id, tenant_id, 0, 0 FROM users ON CONFLICT (user_id) DO UPDATE SET quiet_from = 0, quiet_to = 0".into()).await;

    // Чужой адрес — не служба уведомлений: сервер туда не ходит.
    let mut foreign = phone_subscription("a");
    foreign["endpoint"] = json!("https://127.0.0.1/a");
    assert_eq!(
        post(&app, &owner, "/api/v1/notify/push", foreign).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    // Общее устройство: заблокированный экран видят все, поэтому не включается (ADR-0107).
    let shared = get(&app, &owner, "/api/v1/notify/settings").await.body["mine"]["own_device"].clone();
    assert_eq!(shared, false);
    let refused = post(&app, &owner, "/api/v1/notify/push", phone_subscription("a")).await;
    assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY);
    sql("UPDATE devices SET owner_user_id = (SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'owner')".into()).await;

    printer().await;
    let mine = get(&app, &owner, "/api/v1/notify/settings").await.body["mine"].clone();
    assert_eq!(mine["own_device"], true);
    assert_eq!(mine["push_here"], false);
    assert!(mine["push_key"].as_str().is_some_and(|k| k.len() == 87), "{mine}");
    assert_eq!(
        post(&app, &owner, "/api/v1/notify/push", phone_subscription("a"))
            .await
            .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        get(&app, &owner, "/api/v1/notify/settings").await.body["mine"]["push_here"],
        true
    );
    sql(format!("UPDATE notify_push SET endpoint = '{base}/ok'")).await;
    // Пришло до включения — не отправляется.
    assert_eq!(deliver().await, 0);

    printer().await;
    assert_eq!(deliver().await, 1);
    assert_eq!(deliver().await, 0);
    {
        let calls = calls.lock().unwrap();
        let (h, body) = &calls[0];
        assert_eq!(calls.len(), 1);
        assert_eq!(h["content-encoding"], "aes128gcm");
        assert!(h["authorization"].to_str().unwrap().starts_with("vapid t="));
        // Текст зашифрован: в запросе его нет.
        assert!(!String::from_utf8_lossy(body).contains("Принтер"));
    }

    // Прочитано на компьютере раньше, чем ушло, — телефон молчит.
    printer().await;
    post(&app, &owner, "/api/v1/notify/read-all", json!({ "section": null })).await;
    assert_eq!(deliver().await, 0);

    // Категория снята — приходят только ошибки.
    sql("UPDATE notify_user_prefs SET levels = '{error}'".into()).await;
    printer().await;
    assert_eq!(deliver().await, 0);
    module_notify::backup_failed(&t.db, s.tenant_id, true).await.unwrap();
    assert_eq!(deliver().await, 1);

    // Тихие часы: предупреждение ждёт их конца.
    sql("UPDATE notify_user_prefs SET levels = '{error,warning}', quiet_from = (m + 1380) % 1440, quiet_to = (m + 60) % 1440
         FROM (SELECT (extract(hour FROM now() AT TIME ZONE 'UTC') * 60 + extract(minute FROM now() AT TIME ZONE 'UTC'))::int AS m) x".into()).await;
    assert_eq!(deliver().await, 0);
    sql("UPDATE notify_user_prefs SET quiet_from = 0, quiet_to = 0".into()).await;
    // Служба занята — повтор позже, уведомление не теряется.
    sql(format!("UPDATE notify_push SET endpoint = '{base}/busy'")).await;
    assert_eq!(deliver().await, 0);
    sql(format!("UPDATE notify_push SET endpoint = '{base}/ok'")).await;
    assert_eq!(deliver().await, 1);

    // 1117: программа на экране телефона — о событии говорит она сама, система молчит. Не показала — уведомление уйдёт,
    // как только программу закроют или она перестанет спрашивать новое.
    let news = async || {
        get(&app, &owner, "/api/v1/notify/notifications?news=true&open=true")
            .await
            .body
    };
    let done = async |b: serde_json::Value| {
        assert_eq!(
            post(&app, &owner, "/api/v1/notify/push/shown", b).await.status,
            StatusCode::NO_CONTENT
        );
    };
    news().await;
    printer().await;
    assert_eq!(deliver().await, 0);
    let fresh = news().await["items"][0].clone();
    assert_eq!(fresh["in_app"], true);
    done(json!({ "ids": [fresh["id"]] })).await;
    done(json!({ "closed": true })).await;
    assert_eq!(deliver().await, 0);
    news().await;
    printer().await;
    done(json!({ "closed": true })).await;
    assert_eq!(deliver().await, 1);
    // Телефон уже показал — открытая после этого программа строкой не повторяет, но в списке уведомление есть.
    assert_eq!(news().await["items"][0]["in_app"], false);
    assert_eq!(
        get(&app, &owner, "/api/v1/notify/notifications").await.body["items"][0]["in_app"],
        true
    );
    printer().await;
    assert_eq!(deliver().await, 0);
    sql("UPDATE notify_push SET open_until = now() - interval '1 second'".into()).await;
    assert_eq!(deliver().await, 1);

    // У телефона свои настройки — действуют они, а не общие.
    sql("UPDATE notify_user_prefs SET differ = true".into()).await;
    sql(
        "INSERT INTO notify_user_devices (user_id, device_id, tenant_id, levels, sound, quiet_from, quiet_to)
         SELECT user_id, device_id, tenant_id, '{error}', true, 0, 0 FROM notify_push"
            .into(),
    )
    .await;
    printer().await;
    assert_eq!(deliver().await, 0);
    sql("DELETE FROM notify_user_devices".into()).await;

    // Телефон отказался — подписки нет, в «Моих устройствах» выключено.
    sql(format!("UPDATE notify_push SET endpoint = '{base}/gone'")).await;
    assert_eq!(deliver().await, 0);
    assert_eq!(
        get(&app, &owner, "/api/v1/notify/settings").await.body["mine"]["push_here"],
        false
    );

    // Телефон сделали общим, отвязали или сотрудник выключил — не отправляется.
    post(&app, &owner, "/api/v1/notify/push", phone_subscription("b")).await;
    sql(format!("UPDATE notify_push SET endpoint = '{base}/ok'")).await;
    printer().await;
    sql("UPDATE devices SET owner_user_id = NULL".into()).await;
    assert_eq!(deliver().await, 0);
    sql("UPDATE devices SET owner_user_id = (SELECT user_id FROM notify_push)".into()).await;
    sql("UPDATE devices SET revoked_at = now()".into()).await;
    assert_eq!(deliver().await, 0);
    sql("UPDATE devices SET revoked_at = NULL".into()).await;
    assert_eq!(
        post(&app, &owner, "/api/v1/notify/push/off", json!({})).await.status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(deliver().await, 0);
    t.drop().await;
}

/// Новая версия программы (ADR-0105): сервер отдаёт опубликованную сборку, о версии магазин узнаёт один раз.
#[tokio::test]
async fn new_program_version_is_offered_and_told_once() {
    let t = TestDb::new().await;
    let s = seed::demo(&t.db, "Магазин", "owner@demo.test", PASSWORD).await.unwrap();
    let app = t.app();
    let owner = login(&app, &s, "owner@demo.test", RoleCode::Owner, "4821").await;
    let path = "/api/v1/core/desktop-release";
    assert_eq!(call(&app, "GET", path, &[], None).await.status, StatusCode::NO_CONTENT);

    let mut tx = t.db.system_tx().await.unwrap();
    let release = |url: &str| {
        json!({ "version": "0.1.0-b1.22",
                "platforms": { "windows-x86_64": { "url": url, "signature": "подпись" } } })
    };
    // Файл без шифрования и сборка без файлов не публикуются.
    for bad in [release("http://files.test/a.exe"), json!({ "version": "1" }), json!({})] {
        assert!(module_core::desktop::set(&mut tx, &bad).await.is_err());
    }
    let good = release("https://files.test/a.exe");
    let version = module_core::desktop::set(&mut tx, &good).await.unwrap();
    tx.commit().await.unwrap();
    // Программа спрашивает и до входа сотрудника, без токена.
    assert_eq!(call(&app, "GET", path, &[], None).await.body, good);
    // О версии написано, что изменилось (ADR-0140): названия — в ответе, страница открывается без входа.
    let mut told = good.clone();
    told["version"] = json!("0.1.0-b1.24");
    let mut tx = t.db.system_tx().await.unwrap();
    module_core::desktop::set(&mut tx, &told).await.unwrap();
    tx.commit().await.unwrap();
    let offer = call(&app, "GET", path, &[], None).await.body;
    assert_eq!(offer["changes"]["ru"][0], "История действий");
    assert_eq!(offer["changes"]["kk"][0], "Әрекеттер тарихы");
    let page = offer["page"].as_str().unwrap().replace("{lang}", "kk");
    assert_eq!(call(&app, "GET", &page, &[], None).await.status, StatusCode::OK);
    let unknown = "/api/v1/core/changes/0.1.0-b9.99";
    assert_eq!(
        call(&app, "GET", unknown, &[], None).await.status,
        StatusCode::NOT_FOUND
    );

    // Владельцу и управляющему, продавцу — нет; повторная публикация не повторяет уведомление.
    assert_eq!(module_notify::update_available(&t.db, &version).await.unwrap(), 2);
    assert_eq!(module_notify::update_available(&t.db, &version).await.unwrap(), 0);
    let (_, items) = unread(&app, &owner).await;
    assert_eq!(
        of(&items, "system.update")[0]["title"],
        "Вышла новая версия программы: 0.1.0-b1.22"
    );

    let mut tx = t.db.system_tx().await.unwrap();
    module_core::desktop::clear(&mut tx).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(call(&app, "GET", path, &[], None).await.status, StatusCode::NO_CONTENT);
}

/// Замечания 1123, 1124: добавление в черновик переоценки пишется без «× 0», а уведомление называет пары, а не штуки.
#[tokio::test]
async fn a_revaluation_is_told_in_pairs() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let (sku37, sku38, refs) = receipt(&app, &owner).await;
    let reason = refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "revalue")
        .unwrap()["id"]
        .clone();
    let draft = post(
        &app,
        &owner,
        "/api/v1/stock/revaluations",
        json!({ "doc_date": "2026-12-02", "lines": [] }),
    )
    .await;
    let doc = id(&draft.body["id"]);
    let saved = post(
        &app,
        &owner,
        &format!("/api/v1/stock/revaluations/{doc}"),
        json!({ "version": draft.body["version"], "doc_date": "2026-12-02", "reason_id": reason, "lines": [
            { "sku_id": sku37, "new_price": 1_900_000 }, { "sku_id": sku38, "new_price": 1_900_000 }
        ] }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    let history = get(&app, &owner, &format!("/api/v1/stock/documents/{doc}/history"))
        .await
        .body;
    let comments = history.to_string();
    assert!(comments.contains("добавлено: Ботильоны замша · 37"), "{comments}");
    assert!(!comments.contains("× 0"), "{comments}");

    let posted = post(
        &app,
        &owner,
        &format!("/api/v1/stock/revaluations/{doc}/post"),
        json!({ "confirmation": pin("4821") }),
    )
    .await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    run_outbox(&t).await;
    let all = get(&app, &owner, "/api/v1/notify/notifications").await.body;
    let mine = of(all["items"].as_array().unwrap(), "my.revalue");
    let sub = mine[0]["sub"].as_str().unwrap();
    assert!(sub.contains("5 пар") && !sub.contains("шт"), "{sub}");
}
