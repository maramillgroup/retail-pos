//! Складские документы (веха В1): приёмка с новым товаром, приёмка найденного товара, списание по FIFO,
//! переоценка, отмена проведения, подтверждение PIN, права, конфликт версий.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::collections::HashMap;

use axum::Router;
use axum::http::StatusCode;
use common::{TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@stock.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";
const DATE: &str = "2026-12-02";

fn user(s: &Seeded, role: RoleCode) -> &seed::SeededUser {
    s.users.iter().find(|u| u.role == role).unwrap()
}

async fn login(app: &Router, s: &Seeded, role: RoleCode, pin: &str) -> String {
    let u = user(s, role);
    sign_in(app, EMAIL, PASSWORD, u.user_id, &u.temporary_pin, pin).await.1
}

async fn get(app: &Router, auth: &str, path: &str) -> common::Resp {
    call(app, "GET", path, &[("authorization", auth)], None).await
}

async fn post(app: &Router, auth: &str, path: &str, body: Value) -> common::Resp {
    call(app, "POST", path, &[("authorization", auth)], Some(body)).await
}

fn id(v: &Value) -> Uuid {
    Uuid::parse_str(v.as_str().unwrap()).unwrap()
}

struct Refs {
    shoes: Uuid,
    s37: Uuid,
    s38: Uuid,
    writeoff_reason: Uuid,
    revalue_reason: Uuid,
}

async fn refs(app: &Router, auth: &str) -> Refs {
    let r = get(app, auth, "/api/v1/catalog/references").await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let b = r.body;
    let find = |list: &str, key: &str, val: &str| {
        id(&b[list].as_array().unwrap().iter().find(|x| x[key] == val).unwrap()["id"])
    };
    let scale = b["size_scales"]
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
    Refs {
        shoes: find("categories", "name", "Обувь"),
        s37: size("37"),
        s38: size("38"),
        writeoff_reason: find("reasons", "operation", "writeoff"),
        revalue_reason: find("reasons", "operation", "revalue"),
    }
}

/// Остаток и себестоимость остатка варианта (`stock_balances`).
async fn balance(t: &TestDb, s: &Seeded, sku: Uuid) -> (i32, i64) {
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let r: Option<(i32, i64)> = sqlx::query_as("SELECT qty, cost_amount FROM stock_balances WHERE sku_id = $1")
        .bind(sku)
        .fetch_optional(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    r.unwrap_or((0, 0))
}

async fn scalar(t: &TestDb, s: &Seeded, sql: &str, arg: Uuid) -> i64 {
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let (v,): (i64,) = sqlx::query_as(sql).bind(arg).fetch_one(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();
    v
}

fn pin(p: &str) -> Value {
    json!({ "confirmation": { "by": "pin", "pin": p } })
}

/// Приёмка № 1: новый товар «Ботильоны» 37 × 2 и 38 × 3 по 12 000 ₸, продажа 24 000 ₸; проведён.
async fn first_receipt(app: &Router, auth: &str, r: &Refs) -> (Uuid, Uuid, Uuid, Value) {
    let doc = post(
        app,
        auth,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    assert_eq!(doc.status, StatusCode::OK, "{:?}", doc.body);
    // Пустой «Новая приёмка» — без номера; номер выдаётся при первом сохранении с товаром (замечание 34 к b1.2).
    assert_eq!(
        (doc.body["number"].as_i64(), doc.body["status"].as_str()),
        (None, Some("draft"))
    );
    let doc_id = id(&doc.body["id"]);
    let with_product = post(
        app,
        auth,
        &format!("/api/v1/stock/receipts/{doc_id}/products"),
        json!({
            "version": doc.body["version"], "name": "Ботильоны замша", "article": "BT-001", "category_id": r.shoes,
            "type_name": "Ботильоны", "gender": "female", "season": "demi", "unit_cost": 1_200_000, "sale_price": 2_400_000,
            "sizes": [{ "size_value_id": r.s37, "qty": 2 }, { "size_value_id": r.s38, "qty": 3 }]
        }),
    )
    .await;
    assert_eq!(with_product.status, StatusCode::OK, "{:?}", with_product.body);
    let b = &with_product.body;
    assert_eq!(b["number"].as_i64(), Some(1));
    assert_eq!(
        (b["total_qty"].as_i64(), b["total_cost"].as_i64()),
        (Some(5), Some(6_000_000))
    );
    assert_eq!(b["total_sale"].as_i64(), Some(12_000_000));
    assert_eq!(
        (b["markup_bp"].as_i64(), b["lines"][1]["amount"].as_i64()),
        (Some(10_000), Some(3_600_000))
    );
    let (sku37, sku38) = (id(&b["lines"][0]["sku_id"]), id(&b["lines"][1]["sku_id"]));
    assert_eq!(b["lines"][0]["size_label"], "37");

    let path = format!("/api/v1/stock/receipts/{doc_id}/post");
    // Приёмка проводится без PIN-кода (ADR-0119).
    let posted = post(app, auth, &path, json!({ "confirmation": null })).await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    assert_eq!(posted.body["status"], "posted");
    (doc_id, sku37, sku38, posted.body)
}

#[tokio::test]
async fn receipt_writeoff_and_unpost_follow_fifo_and_balances() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let auth = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &auth).await;

    let (receipt1, sku37, sku38, posted) = first_receipt(&app, &auth, &r).await;
    assert_eq!(posted.body_lines_cost(), vec![2_400_000, 3_600_000]);
    assert_eq!(balance(&t, &s, sku37).await, (2, 2_400_000));
    assert_eq!(balance(&t, &s, sku38).await, (3, 3_600_000));
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM audit_log WHERE entity_id = $1 AND action = 'post' AND confirmed_by = 'none'",
            receipt1
        )
        .await,
        1
    );

    // Приёмка № 2: найденный товар 37 × 2 по 15 000 ₸, новая цена продажи 26 000 ₸ → история цены.
    let doc2 = post(
        &app,
        &auth,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 2, "unit_cost": 1_500_000, "sale_price": 2_600_000 }] }),
    )
    .await;
    assert_eq!(doc2.body["number"].as_i64(), Some(2), "{:?}", doc2.body);
    let receipt2 = id(&doc2.body["id"]);
    let p2 = post(
        &app,
        &auth,
        &format!("/api/v1/stock/receipts/{receipt2}/post"),
        pin(PIN),
    )
    .await;
    assert_eq!(p2.status, StatusCode::OK, "{:?}", p2.body);
    assert_eq!(balance(&t, &s, sku37).await, (4, 5_400_000));
    let product = id(&p2.body["lines"][0]["product_id"]);
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM price_history WHERE product_id = $1 AND old_price = 2400000 AND new_price = 2600000",
            product
        )
        .await,
        1
    );

    // Списание 37 × 3: FIFO — 2 по 12 000 из приёмки № 1 и 1 по 15 000 из приёмки № 2.
    let w = post(
        &app,
        &auth,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 3, "reason_id": r.writeoff_reason }] }),
    )
    .await;
    assert_eq!(w.status, StatusCode::OK, "{:?}", w.body);
    let writeoff = id(&w.body["id"]);
    let wp = post(
        &app,
        &auth,
        &format!("/api/v1/stock/writeoffs/{writeoff}/post"),
        pin(PIN),
    )
    .await;
    assert_eq!(wp.status, StatusCode::OK, "{:?}", wp.body);
    assert_eq!(wp.body["lines"][0]["cost_amount"].as_i64(), Some(3_900_000));
    assert_eq!(wp.body["total_cost"].as_i64(), Some(3_900_000));
    assert_eq!(balance(&t, &s, sku37).await, (1, 1_500_000));
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM stock_moves WHERE source_id = $1 AND qty < 0",
            writeoff
        )
        .await,
        2
    );

    // Больше остатка не списать.
    let w2 = post(
        &app,
        &auth,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 5, "reason_id": r.writeoff_reason }] }),
    )
    .await;
    let too_much = post(
        &app,
        &auth,
        &format!("/api/v1/stock/writeoffs/{}/post", id(&w2.body["id"])),
        pin(PIN),
    )
    .await;
    assert_eq!(too_much.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        too_much.body["message"],
        "Не хватает остатка: «Ботильоны замша», размер 37 — есть 1, списывается 5"
    );
    assert_eq!(balance(&t, &s, sku37).await, (1, 1_500_000));

    // Приёмка № 1 расходовался — отменить нельзя; окно отмены узнаёт это заранее (ADR-0017).
    let check = |doc: Uuid| format!("/api/v1/stock/documents/{doc}/unpost-check");
    let c = get(&app, &auth, &check(receipt1)).await;
    assert_eq!(c.status, StatusCode::OK, "{:?}", c.body);
    assert_eq!(
        c.body,
        json!({ "allowed": false, "reason": "Товар из этой приёмки уже продан или списан — отменить проведение нельзя", "notes": [] })
    );
    assert_eq!(
        get(&app, &auth, &check(writeoff)).await.body,
        json!({ "allowed": true, "reason": null, "notes": [] })
    );
    let unpost = |doc: Uuid| format!("/api/v1/stock/documents/{doc}/unpost");
    let blocked = post(
        &app,
        &auth,
        &unpost(receipt1),
        json!({ "confirmation": { "by": "pin", "pin": PIN }, "reason": "ошибка" }),
    )
    .await;
    assert_eq!(blocked.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        blocked.body["message"],
        "Товар из этой приёмки уже продан или списан — отменить проведение нельзя"
    );
    let no_reason = post(
        &app,
        &auth,
        &unpost(writeoff),
        json!({ "confirmation": { "by": "pin", "pin": PIN }, "reason": " " }),
    )
    .await;
    assert_eq!(no_reason.status, StatusCode::UNPROCESSABLE_ENTITY);

    // Отмена списания возвращает единицы в свои партии; после неё можно отменить приёмка № 1.
    let wu = post(
        &app,
        &auth,
        &unpost(writeoff),
        json!({ "confirmation": { "by": "pin", "pin": PIN }, "reason": "списали не тот размер" }),
    )
    .await;
    assert_eq!(wu.status, StatusCode::OK, "{:?}", wu.body);
    assert_eq!(
        (wu.body["status"].as_str(), wu.body["unpost_reason"].as_str()),
        (Some("draft"), Some("списали не тот размер"))
    );
    assert_eq!(balance(&t, &s, sku37).await, (4, 5_400_000));
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM batches WHERE sku_id = $1 AND qty_left = qty_in",
            sku37
        )
        .await,
        2
    );
    assert_eq!(get(&app, &auth, &check(receipt1)).await.body["allowed"], true);
    let ru = post(
        &app,
        &auth,
        &unpost(receipt1),
        json!({ "confirmation": { "by": "pin", "pin": PIN }, "reason": "ошибка в накладной" }),
    )
    .await;
    assert_eq!(ru.status, StatusCode::OK, "{:?}", ru.body);
    assert_eq!(balance(&t, &s, sku37).await, (2, 3_000_000));
    assert_eq!(balance(&t, &s, sku38).await, (0, 0));
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM stock_moves WHERE source_id = $1 AND is_reversal",
            receipt1
        )
        .await,
        2
    );
    // Повторное проведение списания после отмены — FIFO заново (37: 2 шт. по 15 000 после отмены приёмки № 1).
    let again = post(
        &app,
        &auth,
        &format!("/api/v1/stock/writeoffs/{writeoff}/post"),
        pin(PIN),
    )
    .await;
    assert_eq!(again.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", again.body);
    t.drop().await;
}

#[tokio::test]
async fn permissions_revaluation_conflicts_and_drafts() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let manager = login(&app, &s, RoleCode::Manager, "5937").await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let r = refs(&app, &owner).await;
    let (_, sku37, sku38, _) = first_receipt(&app, &owner, &r).await;

    // Продавец заводит черновик приёмки, но не проводит; закупку не указывает и не видит (замечания 132, 133 к b1.6).
    let d = post(
        &app,
        &seller,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku38, "qty": 1, "unit_cost": 1_100_000 }] }),
    )
    .await;
    assert_eq!(d.status, StatusCode::OK, "{:?}", d.body);
    assert!(d.body["lines"][0]["unit_cost"].is_null(), "{:?}", d.body);
    assert_eq!(d.body["lines"][0]["sale_price"].as_i64(), Some(2_400_000));
    let draft = id(&d.body["id"]);
    let seller_post = post(
        &app,
        &seller,
        &format!("/api/v1/stock/receipts/{draft}/post"),
        pin("6048"),
    )
    .await;
    assert_eq!(seller_post.status, StatusCode::FORBIDDEN);
    // После проведения управляющим (с PIN) продавец закупочную цену не видит.
    let mp = post(
        &app,
        &manager,
        &format!("/api/v1/stock/receipts/{draft}/post"),
        pin("5937"),
    )
    .await;
    assert_eq!(mp.status, StatusCode::OK, "{:?}", mp.body);
    let seen = get(&app, &seller, &format!("/api/v1/stock/documents/{draft}")).await;
    assert_eq!(
        (
            seen.body["lines"][0]["unit_cost"].is_null(),
            seen.body["total_cost"].is_null()
        ),
        (true, true)
    );
    let list = get(&app, &seller, "/api/v1/stock/receipts").await;
    assert_eq!(list.body["rows"].as_array().unwrap().len(), 2);
    // Отменить проведение может только владелец.
    let mu = post(
        &app,
        &manager,
        &format!("/api/v1/stock/documents/{draft}/unpost"),
        json!({ "confirmation": null, "reason": "x" }),
    )
    .await;
    assert_eq!(mu.status, StatusCode::FORBIDDEN);
    // Продавцу переоценка недоступна.
    let sr = post(
        &app,
        &seller,
        "/api/v1/stock/revaluations",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    assert_eq!(sr.status, StatusCode::FORBIDDEN);

    // Переоценка: цена одна на товар, количество — текущий остаток; проведение меняет цену, отмена возвращает.
    let rv = post(
        &app,
        &manager,
        "/api/v1/stock/revaluations",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    assert_eq!(rv.status, StatusCode::OK, "{:?}", rv.body);
    let rv_id = id(&rv.body["id"]);
    let save = |version: &Value, prices: (i64, i64)| {
        json!({ "version": version, "doc_date": DATE, "reason_id": r.revalue_reason, "lines": [
            { "sku_id": sku37, "new_price": prices.0 }, { "sku_id": sku38, "new_price": prices.1 }
        ] })
    };
    let mixed = post(
        &app,
        &manager,
        &format!("/api/v1/stock/revaluations/{rv_id}"),
        save(&rv.body["version"], (1_900_000, 2_000_000)),
    )
    .await;
    assert_eq!(mixed.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        mixed.body["message"],
        "У «Ботильоны замша» разные цены продажи по размерам — цена одна на товар"
    );
    let saved = post(
        &app,
        &manager,
        &format!("/api/v1/stock/revaluations/{rv_id}"),
        save(&rv.body["version"], (1_900_000, 1_900_000)),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    let b = &saved.body;
    assert_eq!(
        (b["lines"][0]["qty"].as_i64(), b["lines"][1]["qty"].as_i64()),
        (Some(2), Some(4))
    );
    assert_eq!(
        (b["total_sale"].as_i64(), b["total_sale_new"].as_i64()),
        (Some(14_400_000), Some(11_400_000))
    );
    assert_eq!(
        (b["total_change"].as_i64(), b["lines"][1]["amount"].as_i64()),
        (Some(-3_000_000), Some(-2_000_000))
    );
    // Старая версия — конфликт (документ изменили на другом компьютере).
    let stale = post(
        &app,
        &manager,
        &format!("/api/v1/stock/revaluations/{rv_id}"),
        save(&rv.body["version"], (1_900_000, 1_900_000)),
    )
    .await;
    assert_eq!(
        (stale.status, stale.body["code"].as_str()),
        (StatusCode::CONFLICT, Some("conflict"))
    );
    let rp = post(
        &app,
        &manager,
        &format!("/api/v1/stock/revaluations/{rv_id}/post"),
        pin("5937"),
    )
    .await;
    assert_eq!(rp.status, StatusCode::OK, "{:?}", rp.body);
    let card = get(
        &app,
        &owner,
        &format!(
            "/api/v1/catalog/products/{}",
            b["lines"][0]["product_id"].as_str().unwrap()
        ),
    )
    .await;
    assert_eq!(card.body["sale_price"].as_i64(), Some(1_900_000));
    let ru = post(
        &app,
        &owner,
        &format!("/api/v1/stock/documents/{rv_id}/unpost"),
        json!({ "confirmation": { "by": "pin", "pin": PIN }, "reason": "акция отменена" }),
    )
    .await;
    assert_eq!(ru.status, StatusCode::OK, "{:?}", ru.body);
    let card = get(
        &app,
        &owner,
        &format!(
            "/api/v1/catalog/products/{}",
            b["lines"][0]["product_id"].as_str().unwrap()
        ),
    )
    .await;
    assert_eq!(card.body["sale_price"].as_i64(), Some(2_400_000));

    // Черновик удаляется; списание без причины не сохраняется; чужой вид документа по пути — не найден.
    let wd = post(
        &app,
        &seller,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 1 }] }),
    )
    .await;
    assert_eq!(wd.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(wd.body["message"], "«Ботильоны замша»: укажите причину списания");
    let wd = post(
        &app,
        &seller,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let wd_id = id(&wd.body["id"]);
    let wrong_kind = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{wd_id}/delete"),
        json!({}),
    )
    .await;
    assert_eq!(wrong_kind.status, StatusCode::NOT_FOUND);
    let del = post(
        &app,
        &seller,
        &format!("/api/v1/stock/writeoffs/{wd_id}/delete"),
        json!({}),
    )
    .await;
    assert_eq!(del.status, StatusCode::NO_CONTENT);
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM audit_log WHERE entity_id = $1 AND action = 'delete'",
            wd_id
        )
        .await,
        1
    );
    t.drop().await;
}

trait LinesCost {
    fn body_lines_cost(&self) -> Vec<i64>;
}

impl LinesCost for Value {
    fn body_lines_cost(&self) -> Vec<i64> {
        self["lines"]
            .as_array()
            .unwrap()
            .iter()
            .map(|l| l["cost_amount"].as_i64().unwrap())
            .collect()
    }
}

#[tokio::test]
async fn draft_products_appear_only_after_posting_and_vanish_with_the_draft() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let new_product = |version: &Value, article: &str| {
        json!({
            "version": version, "name": "Лоферы", "article": article, "category_id": r.shoes, "type_name": "Лоферы",
            "gender": "female", "season": "all", "unit_cost": 900_000, "sale_price": 1_900_000,
            "sizes": [{ "size_value_id": r.s37, "qty": 1, "factory_barcode": format!("46{article}") }]
        })
    };

    // Черновик приёмки с новым товаром: товар черновой — по штрихкоду не находится.
    let d1 = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let doc1 = id(&d1.body["id"]);
    let p1 = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc1}/products"),
        new_product(&d1.body["version"], "00000000015"),
    )
    .await;
    assert_eq!(p1.status, StatusCode::OK, "{:?}", p1.body);
    let product1 = p1.body["lines"][0]["product_id"].as_str().unwrap().to_owned();
    let sku1 = id(&p1.body["lines"][0]["sku_id"]);
    let card = get(&app, &owner, &format!("/api/v1/catalog/products/{product1}")).await;
    assert_eq!(card.body["is_draft"], true);
    let scan = get(&app, &owner, "/api/v1/catalog/barcodes/4600000000015").await;
    assert_eq!(scan.status, StatusCode::NOT_FOUND);
    // В другом документе черновой товар использовать нельзя.
    let w = post(
        &app,
        &owner,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku1, "qty": 1, "reason_id": r.writeoff_reason }] }),
    )
    .await;
    assert_eq!(w.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        w.body["message"],
        "«Лоферы» заведён в другой приёмке, которая ещё не проведена"
    );

    // Проведение делает товар действующим.
    let posted = post(&app, &owner, &format!("/api/v1/stock/receipts/{doc1}/post"), pin(PIN)).await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    let card = get(&app, &owner, &format!("/api/v1/catalog/products/{product1}")).await;
    assert_eq!(card.body["is_draft"], false);
    let scan = get(&app, &owner, "/api/v1/catalog/barcodes/4600000000015").await;
    assert_eq!(scan.status, StatusCode::OK, "{:?}", scan.body);

    // Удалили черновик — его черновой товар удаляется; действующий товар из другой приёмки остаётся.
    let d2 = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku1, "qty": 1, "unit_cost": 900_000 }] }),
    )
    .await;
    let doc2 = id(&d2.body["id"]);
    let p2 = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc2}/products"),
        new_product(&d2.body["version"], "00000000022"),
    )
    .await;
    assert_eq!(p2.status, StatusCode::OK, "{:?}", p2.body);
    let product2 = id(&p2.body["lines"][1]["product_id"]);
    let del = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc2}/delete"),
        json!({}),
    )
    .await;
    assert_eq!(del.status, StatusCode::NO_CONTENT);
    let gone = get(&app, &owner, &format!("/api/v1/catalog/products/{product2}")).await;
    assert_eq!(gone.status, StatusCode::NOT_FOUND);
    let kept = get(&app, &owner, &format!("/api/v1/catalog/products/{product1}")).await;
    assert_eq!(kept.status, StatusCode::OK);
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM audit_log WHERE entity_id = $1 AND action = 'delete'",
            product2
        )
        .await,
        1
    );
    t.drop().await;
}

#[tokio::test]
async fn search_history_and_labels_for_screens() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let r = refs(&app, &owner).await;
    let (receipt, sku37, _, posted) = first_receipt(&app, &owner, &r).await;
    let barcode37 = {
        let card = get(
            &app,
            &owner,
            &format!(
                "/api/v1/catalog/products/{}",
                posted["lines"][0]["product_id"].as_str().unwrap()
            ),
        )
        .await;
        card.body["skus"][0]["barcodes"][0]["code"].as_str().unwrap().to_owned()
    };

    // 309: пол — в строке списка товаров и фильтр по нему.
    let female = get(&app, &owner, "/api/v1/stock/catalog?gender=female").await;
    assert_eq!(female.status, StatusCode::OK, "{:?}", female.body);
    let rows = female.body["rows"].as_array().unwrap();
    assert!(
        !rows.is_empty() && rows.iter().all(|r| r["gender"] == "female"),
        "{:?}",
        female.body
    );
    let male = get(&app, &owner, "/api/v1/stock/catalog?gender=male").await;
    assert!(
        male.body["rows"]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["gender"] == "male")
    );

    // Поиск по части артикула и по штрихкоду — с остатками по размерам; одна буква — пусто.
    for q in ["bt-0", "Ботиль", barcode37.as_str()] {
        let found = get(&app, &seller, &format!("/api/v1/stock/products?q={}", urlencode(q))).await;
        assert_eq!(found.status, StatusCode::OK, "{:?}", found.body);
        let p = &found.body[0];
        assert_eq!(
            (p["article"].as_str(), p["product_type"].as_str()),
            (Some("BT-001"), Some("Ботильоны")),
            "{q}"
        );
        assert_eq!(
            (p["skus"][0]["size_label"].as_str(), p["skus"][0]["qty"].as_i64()),
            (Some("37"), Some(2))
        );
        assert_eq!(p["skus"][1]["qty"].as_i64(), Some(3));
    }
    // Замечания 111, 113 к b1.6: слова не подряд, артикул без дефиса и в русской раскладке («ие» — клавиши «bt»).
    for q in ["замша ботильоны", "ботильоны bt001", "bt001", "ие-001", "ие 001"] {
        let found = get(&app, &seller, &format!("/api/v1/stock/products?q={}", urlencode(q))).await;
        assert_eq!(
            found.body[0]["article"].as_str(),
            Some("BT-001"),
            "{q}: {:?}",
            found.body
        );
    }
    let none = get(
        &app,
        &seller,
        &format!("/api/v1/stock/products?q={}", urlencode("ботильоны кеды")),
    )
    .await;
    assert_eq!(none.body.as_array().map(Vec::len), Some(0), "{:?}", none.body);
    // Замечание 114: число — номер документа целиком, «№1» тоже.
    for q in ["1", "№1", "№ 1"] {
        let docs = get(&app, &owner, &format!("/api/v1/stock/receipts?q={}", urlencode(q))).await;
        assert_eq!(docs.body["count"].as_i64(), Some(1), "{q}: {:?}", docs.body);
        assert_eq!(docs.body["rows"][0]["number"].as_i64(), Some(1), "{q}");
    }
    let docs = get(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts?q={}", urlencode("замша bt001")),
    )
    .await;
    assert_eq!(docs.body["count"].as_i64(), Some(1), "{:?}", docs.body);
    let short = get(&app, &seller, "/api/v1/stock/products?q=B").await;
    assert_eq!(short.body.as_array().unwrap().len(), 0);
    let pct = get(&app, &seller, "/api/v1/stock/products?q=%25%25").await;
    assert_eq!(pct.body.as_array().unwrap().len(), 0);

    // Список приёмок: типы товаров и отметка этикеток.
    let list = get(&app, &owner, "/api/v1/stock/receipts").await;
    assert_eq!(
        (
            list.body["rows"][0]["products"].as_str(),
            list.body["rows"][0]["labels_printed"].as_bool()
        ),
        (Some("Ботильоны"), Some(false))
    );

    // Этикетки приёмки: по строке на размер, количество = количеству в приёмке.
    let labels = get(&app, &seller, &format!("/api/v1/stock/documents/{receipt}/labels")).await;
    assert_eq!(labels.status, StatusCode::OK, "{:?}", labels.body);
    let l = &labels.body[0];
    assert_eq!(
        (l["size_label"].as_str(), l["qty"].as_i64(), l["price"].as_i64()),
        (Some("37"), Some(2), Some(2_400_000))
    );
    assert_eq!(l["barcode"].as_str(), Some(barcode37.as_str()));
    let printed = post(
        &app,
        &seller,
        &format!("/api/v1/stock/documents/{receipt}/labels-printed"),
        json!({ "count": 5, "printer": " Xprinter 58 " }),
    )
    .await;
    assert_eq!(printed.status, StatusCode::NO_CONTENT, "{:?}", printed.body);
    // В истории — сколько этикеток и на какой принтер (ADR-0049).
    let hist = get(&app, &owner, &format!("/api/v1/stock/documents/{receipt}/history")).await;
    assert_eq!(
        (
            hist.body[0]["action"].as_str(),
            hist.body[0]["labels"].as_i64(),
            hist.body[0]["printer"].as_str()
        ),
        (Some("print"), Some(5), Some("Xprinter 58")),
        "{:?}",
        hist.body
    );
    let list = get(&app, &owner, "/api/v1/stock/receipts").await;
    assert_eq!(list.body["rows"][0]["labels_printed"].as_bool(), Some(true));
    // Сколько напечатано: повторная печать прибавляется (замечание 1019).
    let path = format!("/api/v1/stock/documents/{receipt}");
    assert_eq!(
        get(&app, &owner, &path).await.body["labels_printed_count"].as_i64(),
        Some(5)
    );

    // Списание — без этикеток.
    let w = post(
        &app,
        &owner,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 1, "reason_id": r.writeoff_reason }] }),
    )
    .await;
    let wid = id(&w.body["id"]);
    let wl = get(&app, &owner, &format!("/api/v1/stock/documents/{wid}/labels")).await;
    assert_eq!(wl.status, StatusCode::UNPROCESSABLE_ENTITY);

    // История: создание, правки черновика одной записью «Изменение» (замечание 50 к b1.6), проведение,
    // печать; новое сверху.
    let h = get(&app, &owner, &format!("/api/v1/stock/documents/{receipt}/history")).await;
    let actions: Vec<&str> = h
        .body
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["action"].as_str().unwrap())
        .collect();
    assert_eq!(actions, ["print", "post", "update", "create"], "{:?}", h.body);
    assert!(h.body[2]["comment"].as_str().is_some(), "{:?}", h.body);
    assert_eq!(
        (h.body[1]["confirmed_by"].as_str(), h.body[1]["author"].as_str()),
        (Some("none"), Some("Дарья С."))
    );
    assert_eq!(h.body[0]["author"], "Татьяна");
    assert_eq!(
        (h.body[0]["labels"].as_i64(), h.body[1]["labels"].as_i64()),
        (Some(5), None)
    );
    t.drop().await;
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[tokio::test]
async fn list_filters_totals_size_range_and_photos() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let r = refs(&app, &owner).await;

    // Диапазон размеров по умолчанию: до первой приёмки типа — пусто.
    let path = format!(
        "/api/v1/stock/size-range?category_id={}&type_name={}",
        r.shoes,
        urlencode("ботильоны")
    );
    let none = get(&app, &owner, &path).await;
    assert_eq!(
        (none.status, none.body.is_null()),
        (StatusCode::OK, true),
        "{:?}",
        none.body
    );
    let (receipt, sku37, _, _) = first_receipt(&app, &owner, &r).await;
    let range = get(&app, &owner, &path).await;
    assert_eq!(range.body["from_id"].as_str(), Some(r.s37.to_string().as_str()));
    assert_eq!(range.body["to_id"].as_str(), Some(r.s38.to_string().as_str()));

    // Черновик второго приёмки: в списке два документа; суммы и количество — только проведённого, черновик —
    // отдельной цифрой (замечание 121 к b1.6); количество — по единицам.
    let d2 = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": "2026-11-15", "lines": [{ "sku_id": sku37, "qty": 4, "unit_cost": 1_000_000 }] }),
    )
    .await;
    assert_eq!(d2.status, StatusCode::OK, "{:?}", d2.body);
    let all = get(&app, &owner, "/api/v1/stock/receipts").await;
    let b = &all.body;
    assert_eq!(
        (b["count"].as_i64(), b["total_cost"].as_i64()),
        (Some(2), Some(6_000_000))
    );
    assert_eq!(
        (b["draft_count"].as_i64(), b["draft_cost"].as_i64()),
        (Some(1), Some(4_000_000))
    );
    assert_eq!(b["qty"][0]["unit_code"], "pair");
    assert_eq!(b["qty"][0]["qty"].as_i64(), Some(5));
    let first = &b["rows"][0];
    assert_eq!(first["number"].as_i64(), Some(1));
    assert_eq!(
        (first["product_count"].as_i64(), first["type_qty"][0]["qty"].as_i64()),
        (Some(1), Some(5))
    );
    assert_eq!(first["items"][0], "Ботильоны замша · 37 × 2, 38 × 3");
    assert_eq!(b["authors"][0]["name"], "Дарья С.");

    // Фильтры: статус, период, поиск по номеру и товару, этикетки.
    let q = |query: &str| format!("/api/v1/stock/receipts?{query}");
    let drafts = get(&app, &owner, &q("status=draft")).await;
    assert_eq!(drafts.body["count"].as_i64(), Some(1));
    let any = get(&app, &owner, &q("status=draft%3Bposted")).await;
    assert_eq!(any.body["count"].as_i64(), Some(2));
    let november = get(&app, &owner, &q("from=2026-11-01&to=2026-11-30")).await;
    assert_eq!(november.body["rows"][0]["number"].as_i64(), Some(2));
    let by_number = get(&app, &owner, &q(&format!("q={}", urlencode("№1")))).await;
    assert_eq!(by_number.body["count"].as_i64(), Some(1));
    let by_product = get(&app, &owner, &q(&format!("q={}", urlencode("замш")))).await;
    assert_eq!(by_product.body["count"].as_i64(), Some(2));
    let not_printed = get(&app, &owner, &q("labels=not_printed&status=posted")).await;
    assert_eq!(not_printed.body["count"].as_i64(), Some(1));
    let bad = get(&app, &owner, &q("from=01.11.2026")).await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY);
    // Продавец закупку не видит и в итогах.
    let seen = get(&app, &seller, "/api/v1/stock/receipts").await;
    assert!(seen.body["total_cost"].is_null());

    // Фото: загрузка, чтение, неверный тип; фото в строке списания и в списке.
    let up = common::call_raw(
        &app,
        "POST",
        "/api/v1/core/files",
        &owner,
        "image/png",
        b"\x89PNG fake".to_vec(),
    )
    .await;
    assert_eq!(up.status, StatusCode::OK, "{:?}", up.body);
    let file = id(&up.body["id"]);
    let bad_type = common::call_raw(&app, "POST", "/api/v1/core/files", &owner, "text/plain", b"x".to_vec()).await;
    assert_eq!(bad_type.status, StatusCode::UNPROCESSABLE_ENTITY);
    let back = common::call_raw(
        &app,
        "GET",
        &format!("/api/v1/core/files/{file}"),
        &owner,
        "",
        Vec::new(),
    )
    .await;
    assert_eq!(back.status, StatusCode::OK);
    let w = post(
        &app,
        &owner,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 1, "reason_id": r.writeoff_reason, "photo_file_ids": [file] }] }),
    )
    .await;
    assert_eq!(w.status, StatusCode::OK, "{:?}", w.body);
    assert_eq!(w.body["lines"][0]["photo_file_ids"], json!([file.to_string()]));
    assert_eq!(w.body["lines"][0]["supplier_name"], Value::Null);
    let wl = get(&app, &owner, "/api/v1/stock/writeoffs").await;
    assert_eq!(wl.body["rows"][0]["photo_count"].as_i64(), Some(1));
    let _ = receipt;
    t.drop().await;
}

#[tokio::test]
async fn new_product_card_is_corrected_in_draft_and_suggested_later() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let doc = id(&d.body["id"]);
    let body = |version: &Value, name: &str, qty: i32| {
        json!({
            "version": version, "name": name, "article": "SP-1", "category_id": r.shoes, "type_name": "Сапоги",
            "gender": "female", "season": "winter", "color": "чёрный", "material": "кожа",
            "attributes": [{ "name": "Высота голенища", "value": "32 см" }],
            "unit_cost": 2_000_000, "sale_price": 3_500_000,
            "sizes": [{ "size_value_id": r.s37, "qty": qty }]
        })
    };
    let added = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/products"),
        body(&d.body["version"], "Сапоги", 2),
    )
    .await;
    assert_eq!(added.status, StatusCode::OK, "{:?}", added.body);
    let product = id(&added.body["lines"][0]["product_id"]);

    // Карточка для панели «Изменить товар»: категория, свои характеристики, фото.
    let card = get(&app, &owner, &format!("/api/v1/catalog/products/{product}")).await;
    assert_eq!(card.body["category_id"], json!(r.shoes));
    assert_eq!(
        card.body["attributes"],
        json!([{ "name": "Высота голенища", "value": "32 см" }])
    );
    assert_eq!(card.body["photo_ids"], json!([]));

    // Исправленная карточка заменяет черновой товар и его строки.
    let fixed = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/products/{product}"),
        body(&added.body["version"], "Сапоги зимние", 3),
    )
    .await;
    assert_eq!(fixed.status, StatusCode::OK, "{:?}", fixed.body);
    assert_eq!(fixed.body["lines"].as_array().unwrap().len(), 1);
    assert_eq!(fixed.body["lines"][0]["name"], "Сапоги зимние");
    assert_eq!(fixed.body["total_qty"], 3);
    let old = get(&app, &owner, &format!("/api/v1/catalog/products/{product}")).await;
    assert_eq!(old.status, StatusCode::NOT_FOUND);

    // Товар из базы (не черновой этого документа) так не меняется.
    let other = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/products/{}", Uuid::now_v7()),
        body(&fixed.body["version"], "Чужой", 1),
    )
    .await;
    assert_eq!(other.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", other.body);

    // Подсказки формы товара — из введённых значений.
    let sug = get(&app, &owner, "/api/v1/catalog/suggestions").await;
    assert_eq!(sug.status, StatusCode::OK, "{:?}", sug.body);
    assert!(sug.body["colors"].as_array().unwrap().contains(&json!("чёрный")));
    assert!(
        sug.body["attribute_names"]
            .as_array()
            .unwrap()
            .contains(&json!("Высота голенища"))
    );
    t.drop().await;
}

#[tokio::test]
async fn suppliers_list_shows_posted_receipts_and_filters() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let mk = |name: &str, city: &str| {
        json!({ "name": name, "tax_id": null, "contact_name": null, "phone": "+7 701 111 22 33",
        "whatsapp": null, "city": city, "address": null, "payment_delay_days": null, "delivery_terms": null })
    };
    let a = post(&app, &owner, "/api/v1/catalog/suppliers", mk("Обувь Опт", "Алматы")).await;
    assert_eq!(a.status, StatusCode::OK, "{:?}", a.body);
    let b = post(&app, &owner, "/api/v1/catalog/suppliers", mk("Сапоги Плюс", "Астана")).await;
    assert_eq!(b.status, StatusCode::OK, "{:?}", b.body);
    let supplier = id(&a.body["id"]);

    // Проведённая приёмка от первого поставщика.
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "supplier_id": supplier, "supplier_doc_no": "Н-15", "comment": "первая партия", "lines": [] }),
    )
    .await;
    assert_eq!(d.status, StatusCode::OK, "{:?}", d.body);
    let doc = id(&d.body["id"]);
    let added = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/products"),
        json!({
            "version": d.body["version"], "name": "Ботильоны", "article": "SUP-1", "category_id": r.shoes,
            "type_name": "Ботильоны", "gender": "female", "season": "demi", "unit_cost": 1_500_000, "sale_price": 2_400_000,
            "sizes": [{ "size_value_id": r.s37, "qty": 2 }, { "size_value_id": r.s38, "qty": 1 }]
        }),
    )
    .await;
    assert_eq!(added.status, StatusCode::OK, "{:?}", added.body);
    let posted = post(&app, &owner, &format!("/api/v1/stock/receipts/{doc}/post"), pin(PIN)).await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    let cost = posted.body["total_cost"].as_i64().unwrap();
    assert_eq!(cost, 4_500_000);

    // Замечание 63 к b1.2: в списке списаний — поставщик партии (черновик — по старейшей партии с остатком).
    let sku = id(&posted.body["lines"][0]["sku_id"]);
    let wo = post(
        &app,
        &owner,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku, "qty": 1, "reason_id": r.writeoff_reason }] }),
    )
    .await;
    assert_eq!(wo.status, StatusCode::OK, "{:?}", wo.body);
    let wl = get(&app, &owner, "/api/v1/stock/writeoffs").await;
    assert_eq!(wl.body["rows"][0]["supplier_name"], "Обувь Опт", "{:?}", wl.body);
    let gone = post(
        &app,
        &owner,
        &format!("/api/v1/stock/writeoffs/{}/delete", id(&wo.body["id"])),
        json!({}),
    )
    .await;
    assert_eq!(gone.status, StatusCode::NO_CONTENT);

    let all = get(&app, &owner, "/api/v1/stock/suppliers").await;
    assert_eq!(all.status, StatusCode::OK, "{:?}", all.body);
    assert_eq!(all.body["count"], 2);
    assert_eq!(all.body["cities"], json!(["Алматы", "Астана"]));
    assert_eq!(all.body["year_cost"], cost);
    let row = all.body["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["supplier"]["name"] == "Обувь Опт")
        .unwrap();
    assert_eq!(row["receipts"], 1);
    assert_eq!(row["year_cost"], cost);
    assert_eq!(row["last_receipt"], posted.body["doc_date"]);
    // Столбцы задачи 4 пакета b1.14: остаток его товара и «Распродано, %»; у поставщика без приёмок доли нет.
    assert_eq!(
        (row["stock_qty"].as_i64(), row["sold_percent"].as_i64()),
        (Some(3), Some(0))
    );
    let empty = all.body["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["supplier"]["name"] == "Сапоги Плюс")
        .unwrap();
    assert_eq!(
        (empty["stock_qty"].as_i64(), &empty["sold_percent"]),
        (Some(0), &Value::Null)
    );
    // Приёмка: № накладной, комментарий, время проведения и наценка 15 000 → 24 000 — 60 %.
    let receipts = get(&app, &owner, "/api/v1/stock/receipts").await.body;
    let rec = &receipts["rows"][0];
    assert_eq!(
        (
            rec["supplier_doc_no"].as_str(),
            rec["comment"].as_str(),
            rec["markup_bp"].as_i64()
        ),
        (Some("Н-15"), Some("первая партия"), Some(6_000))
    );
    assert!(rec["posted_at"].is_string(), "{rec:?}");

    let none = get(&app, &owner, "/api/v1/stock/suppliers?receipts=none").await;
    assert_eq!(none.body["count"], 1);
    assert_eq!(none.body["rows"][0]["supplier"]["name"], "Сапоги Плюс");
    let city = get(
        &app,
        &owner,
        "/api/v1/stock/suppliers?city=%D0%90%D0%BB%D0%BC%D0%B0%D1%82%D1%8B",
    )
    .await;
    assert_eq!(city.body["count"], 1);
    let cities = get(
        &app,
        &owner,
        "/api/v1/stock/suppliers?city=%D0%90%D0%BB%D0%BC%D0%B0%D1%82%D1%8B%3B%D0%90%D1%81%D1%82%D0%B0%D0%BD%D0%B0",
    )
    .await;
    assert_eq!(cities.body["count"], 2);
    let q = get(&app, &owner, "/api/v1/stock/suppliers?q=%D1%81%D0%B0%D0%BF%D0%BE%D0%B3").await;
    assert_eq!(q.body["rows"][0]["supplier"]["name"], "Сапоги Плюс");

    // Список списаний (ADR-0018): «Поставщик» — по приёмке, из которого списано; причины — «Разные»;
    // «С фото»; поиск по комментарию.
    let (sku, sku38) = (
        id(&posted.body["lines"][0]["sku_id"]),
        id(&posted.body["lines"][1]["sku_id"]),
    );
    let refs_all = get(&app, &owner, "/api/v1/catalog/references").await.body;
    let reasons: Vec<Uuid> = refs_all["reasons"]
        .as_array()
        .unwrap()
        .iter()
        // «другое» требует текст — здесь нужны обычные причины.
        .filter(|x| x["operation"] == "writeoff" && x["name"] != "другое")
        .map(|x| id(&x["id"]))
        .collect();
    let w = post(
        &app,
        &owner,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "comment": "витринный образец", "lines": [
            { "sku_id": sku, "qty": 1, "reason_id": reasons[0] },
            { "sku_id": sku38, "qty": 1, "reason_id": reasons[1] }
        ] }),
    )
    .await;
    assert_eq!(w.status, StatusCode::OK, "{:?}", w.body);
    let wid = id(&w.body["id"]);
    let list = |query: String| {
        let app = app.clone();
        let owner = owner.clone();
        async move { get(&app, &owner, &format!("/api/v1/stock/writeoffs{query}")).await.body }
    };
    let other = id(&b.body["id"]);
    // Черновик — по партии, из которой спишется.
    assert_eq!(list(format!("?supplier_id={supplier}")).await["count"], 1);
    assert_eq!(list(format!("?supplier_id={other}")).await["count"], 0);
    let posted_w = post(&app, &owner, &format!("/api/v1/stock/writeoffs/{wid}/post"), pin(PIN)).await;
    assert_eq!(posted_w.status, StatusCode::OK, "{:?}", posted_w.body);
    // Проведённое — по партиям списания.
    let by_supplier = list(format!("?supplier_id={supplier}")).await;
    assert_eq!(by_supplier["count"], 1);
    assert_eq!(by_supplier["rows"][0]["reason_count"], 2);
    assert_eq!(list(format!("?supplier_id={other}")).await["count"], 0);
    // Причина — если есть хотя бы в одной строке.
    assert_eq!(list(format!("?reason_id={}", reasons[1])).await["count"], 1);
    // Несколько значений сразу — подходит любое (ADR-0102).
    assert_eq!(list(format!("?supplier_id={other}%3B{supplier}")).await["count"], 1);
    assert_eq!(
        list(format!("?reason_id={}%3B{}", reasons[0], reasons[1])).await["count"],
        1
    );
    assert_eq!(list("?photos=with".into()).await["count"], 0);
    assert_eq!(list("?photos=without".into()).await["count"], 1);
    assert_eq!(list(format!("?q={}", urlencode("витринный"))).await["count"], 1);

    // Черновик — расчётная себестоимость по самым старым партиям с остатком (ADR-0018 п. 5).
    // Размера 37 осталась 1 пара из 3 нужных — считается то, что есть: 1 × 15 000 ₸.
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku, "qty": 3, "reason_id": reasons[0] }] }),
    )
    .await;
    assert_eq!(d.status, StatusCode::OK, "{:?}", d.body);
    let drafts = list("?status=draft".into()).await;
    assert_eq!(drafts["rows"][0]["total_cost"], 1_500_000);
    // Итог — только проведённые; расчёт черновика — отдельной цифрой (замечание 121 к b1.6).
    assert_eq!(
        (drafts["total_cost"].clone(), drafts["draft_cost"].clone()),
        (json!(0), json!(1_500_000))
    );
    let all = list(String::new()).await;
    assert_eq!(
        (all["total_cost"].clone(), all["draft_cost"].clone()),
        (json!(3_000_000), json!(1_500_000))
    );
    t.drop().await;
}

#[tokio::test]
async fn places_show_goods_and_are_edited_by_code() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let zone = post(
        &app,
        &owner,
        "/api/v1/catalog/locations/zones",
        json!({ "letter": "A", "name": "Торговый зал" }),
    )
    .await;
    let zone_id = id(&zone.body["id"]);
    // «Новое место» — одно место с описанием; код собирается сам.
    let a1 = post(
        &app,
        &owner,
        "/api/v1/catalog/locations",
        json!({ "zone_id": zone_id, "rack": 1, "shelf": null, "description": "у примерочной" }),
    )
    .await;
    assert_eq!(a1.status, StatusCode::OK, "{:?}", a1.body);
    assert_eq!(
        (a1.body["code"].as_str(), a1.body["label_code"].as_str()),
        (Some("A1"), Some("LA1"))
    );
    let place = id(&a1.body["id"]);
    let dup = post(
        &app,
        &owner,
        "/api/v1/catalog/locations",
        json!({ "zone_id": zone_id, "rack": 1, "shelf": null, "description": null }),
    )
    .await;
    assert_eq!(dup.body["message"], "Место A1 уже есть");
    let rack = post(
        &app,
        &owner,
        "/api/v1/catalog/locations/racks",
        json!({ "zone_id": zone_id, "rack": 2, "shelves": 2 }),
    )
    .await;
    assert_eq!(rack.status, StatusCode::OK, "{:?}", rack.body);

    // Приёмка с товаром на месте A1: 2 пары.
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let doc = id(&d.body["id"]);
    let added = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/products"),
        json!({
            "version": d.body["version"], "name": "Ботильоны замша", "article": "PL-1", "category_id": r.shoes,
            "type_name": "Ботильоны", "gender": "female", "season": "demi", "unit_cost": 1_000_000, "sale_price": 2_000_000,
            "location_id": place, "sizes": [{ "size_value_id": r.s37, "qty": 1 }, { "size_value_id": r.s38, "qty": 1 }]
        }),
    )
    .await;
    assert_eq!(added.status, StatusCode::OK, "{:?}", added.body);
    let posted = post(&app, &owner, &format!("/api/v1/stock/receipts/{doc}/post"), pin(PIN)).await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);

    let list = get(&app, &owner, "/api/v1/stock/places").await;
    assert_eq!(list.status, StatusCode::OK, "{:?}", list.body);
    assert_eq!(
        (
            list.body["count"].as_i64(),
            list.body["with_goods"].as_i64(),
            list.body["empty"].as_i64()
        ),
        (Some(3), Some(1), Some(2))
    );
    let row = list.body["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["place"]["code"] == "A1")
        .unwrap();
    assert_eq!((row["products"].as_i64(), row["qty"].as_i64()), (Some(1), Some(2)));
    // «В ценах продажи»: 2 × 20 000 ₸.
    assert_eq!(row["amount"].as_i64(), Some(4_000_000));
    assert_eq!(row["zone_name"], "Торговый зал");
    assert_eq!(row["place"]["description"], "у примерочной");
    let empty = get(&app, &owner, "/api/v1/stock/places?goods=empty").await;
    assert_eq!(empty.body["count"], 2);
    let both = get(&app, &owner, "/api/v1/stock/places?goods=empty%3Bwith").await;
    assert_eq!(both.body["count"], 3);
    let never = get(&app, &owner, "/api/v1/stock/places?counted=never").await;
    assert_eq!(never.body["count"], 3);
    let q = get(
        &app,
        &owner,
        "/api/v1/stock/places?q=%D0%BF%D1%80%D0%B8%D0%BC%D0%B5%D1%80",
    )
    .await;
    assert_eq!(q.body["count"], 1);

    let goods = get(&app, &owner, &format!("/api/v1/stock/places/{place}/goods")).await;
    assert_eq!(goods.body[0]["name"], "Ботильоны замша");
    assert_eq!(goods.body[0]["sizes"], json!(["37", "38"]));
    assert_eq!(goods.body[0]["qty"], 2);

    // Правка: стеллаж 3, полка 1 → код A3-1, метка LA3-1; с товаром место не убирается.
    let upd = post(
        &app,
        &owner,
        &format!("/api/v1/catalog/locations/{place}"),
        json!({ "zone_id": zone_id, "rack": 3, "shelf": 1, "description": "у окна" }),
    )
    .await;
    assert_eq!(upd.status, StatusCode::NO_CONTENT, "{:?}", upd.body);
    let after = get(&app, &owner, "/api/v1/catalog/locations").await;
    let l = after.body[0]["locations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["id"] == json!(place))
        .unwrap();
    assert_eq!(
        (l["code"].as_str(), l["label_code"].as_str(), l["description"].as_str()),
        (Some("A3-1"), Some("LA3-1"), Some("у окна"))
    );
    let off = post(
        &app,
        &owner,
        &format!("/api/v1/catalog/locations/{place}/disable"),
        json!({}),
    )
    .await;
    assert_eq!(off.status, StatusCode::UNPROCESSABLE_ENTITY);

    // Метки напечатаны — место уже не «новое, без метки».
    let printed = post(
        &app,
        &owner,
        "/api/v1/catalog/locations/labels-printed",
        json!({ "ids": [place] }),
    )
    .await;
    assert_eq!(printed.status, StatusCode::NO_CONTENT);
    let after = get(&app, &owner, "/api/v1/catalog/locations").await;
    let l = after.body[0]["locations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["id"] == json!(place))
        .unwrap();
    assert_eq!(l["label_printed"], true);

    // 293: убранное пустое место создаётся снова — возвращается то же место, без «уже есть».
    let a21 = after.body[0]["locations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["code"] == "A2-1")
        .unwrap()["id"]
        .clone();
    let off = post(
        &app,
        &owner,
        &format!("/api/v1/catalog/locations/{}/disable", a21.as_str().unwrap()),
        json!({}),
    )
    .await;
    assert_eq!(off.status, StatusCode::NO_CONTENT, "{:?}", off.body);
    // 412: в списке его нет, а фильтр неиспользуемых мест показывает — оттуда его и возвращают.
    let codes = |b: &Value| -> Vec<String> {
        b["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["place"]["code"].as_str().unwrap().to_owned())
            .collect()
    };
    let used = get(&app, &owner, "/api/v1/stock/places").await.body;
    assert!(!codes(&used).contains(&"A2-1".to_owned()));
    let unused = get(&app, &owner, "/api/v1/stock/places?goods=unused").await.body;
    assert_eq!(codes(&unused), ["A2-1"]);
    let any = get(&app, &owner, "/api/v1/stock/places?goods=with%3Bempty%3Bunused")
        .await
        .body;
    assert_eq!(codes(&any).len(), codes(&used).len() + 1);
    let back = post(
        &app,
        &owner,
        "/api/v1/catalog/locations",
        json!({ "zone_id": zone_id, "rack": 2, "shelf": 1, "description": "возвращено" }),
    )
    .await;
    assert_eq!(back.status, StatusCode::OK, "{:?}", back.body);
    assert_eq!((&back.body["id"], back.body["code"].as_str()), (&a21, Some("A2-1")));
    let after = get(&app, &owner, "/api/v1/catalog/locations").await;
    let l = after.body[0]["locations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["id"] == a21)
        .unwrap();
    assert_eq!(
        (l["disabled"].as_bool(), l["description"].as_str()),
        (Some(false), Some("возвращено"))
    );
    let again = post(
        &app,
        &owner,
        "/api/v1/catalog/locations",
        json!({ "zone_id": zone_id, "rack": 2, "shelf": 1, "description": null }),
    )
    .await;
    assert_eq!(again.body["message"], "Место A2-1 уже есть");
    t.drop().await;
}

#[tokio::test]
async fn writeoff_draft_estimates_shortage_other_reason_and_photos() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let (_, sku37, _, _) = first_receipt(&app, &owner, &r).await;
    let all = get(&app, &owner, "/api/v1/catalog/references").await.body;
    let other = id(&all["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "writeoff" && x["name"] == "другое")
        .unwrap()["id"]);
    let photo = || async {
        let up = common::call_raw(
            &app,
            "POST",
            "/api/v1/core/files",
            &owner,
            "image/png",
            b"\x89PNG fake".to_vec(),
        )
        .await;
        assert_eq!(up.status, StatusCode::OK, "{:?}", up.body);
        id(&up.body["id"])
    };
    let mut five = Vec::new();
    for _ in 0..5 {
        five.push(photo().await);
    }
    let create = |lines: Value| {
        let app = app.clone();
        let owner = owner.clone();
        async move {
            post(
                &app,
                &owner,
                "/api/v1/stock/writeoffs",
                json!({ "doc_date": DATE, "lines": lines }),
            )
            .await
        }
    };

    // «Другое» без текста и пять фото — отказ (ADR-0019 п. 2, 5).
    let no_text = create(json!([{ "sku_id": sku37, "qty": 1, "reason_id": other }])).await;
    assert_eq!(no_text.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        no_text.body["message"],
        "«Ботильоны замша»: напишите причину своими словами"
    );
    let too_many =
        create(json!([{ "sku_id": sku37, "qty": 1, "reason_id": r.writeoff_reason, "photo_file_ids": five }])).await;
    assert_eq!(too_many.status, StatusCode::UNPROCESSABLE_ENTITY);

    // Тот же размер двумя строками с разными причинами; 4 фото; «Другое» с текстом.
    // Размера 37 на складе 2 пары по 12 000 ₸, в черновике 1 + 2: вторая строка берёт оставшуюся пару.
    let d = create(json!([
        { "sku_id": sku37, "qty": 1, "reason_id": r.writeoff_reason, "photo_file_ids": &five[..4] },
        { "sku_id": sku37, "qty": 2, "reason_id": other, "reason_text": "  пятно на заднике  " }
    ]))
    .await;
    assert_eq!(d.status, StatusCode::OK, "{:?}", d.body);
    let l = &d.body["lines"];
    assert_eq!(l[0]["photo_file_ids"].as_array().unwrap().len(), 4);
    assert_eq!(l[1]["reason_text"], "пятно на заднике");
    assert_eq!(
        (l[0]["amount"].as_i64(), l[1]["amount"].as_i64()),
        (Some(1_200_000), Some(1_200_000))
    );
    assert_eq!(
        (l[0]["available"].as_i64(), l[1]["available"].as_i64()),
        (Some(2), Some(2))
    );
    assert_eq!(d.body["total_cost"], 2_400_000);
    let list = get(&app, &owner, "/api/v1/stock/writeoffs").await.body;
    assert_eq!(list["rows"][0]["photo_count"], 4);
    assert_eq!(list["rows"][0]["reason_count"], 2);
    assert_eq!(list["rows"][0]["total_cost"], 2_400_000);

    // Сервер при проведении сам проверяет остаток.
    let posted = post(
        &app,
        &owner,
        &format!("/api/v1/stock/writeoffs/{}/post", id(&d.body["id"])),
        pin(PIN),
    )
    .await;
    assert_eq!(posted.status, StatusCode::UNPROCESSABLE_ENTITY);
    t.drop().await;
}

/// Партии размера: (партия, остаток) по порядку FIFO.
async fn batches_of(t: &TestDb, s: &Seeded, sku: Uuid) -> Vec<(Uuid, i32)> {
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let rows: Vec<(Uuid, i32)> =
        sqlx::query_as("SELECT id, qty_left FROM batches WHERE sku_id = $1 ORDER BY received_at, seq")
            .bind(sku)
            .fetch_all(&mut *tx)
            .await
            .unwrap();
    tx.commit().await.unwrap();
    rows
}

#[tokio::test]
async fn writeoff_unpost_restores_batches_and_balances_exactly() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let auth = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &auth).await;
    let (_, sku37, _, _) = first_receipt(&app, &auth, &r).await;
    // Вторая партия размера 37 — по другой цене: списание 37 × 3 возьмёт обе партии.
    let doc2 = post(
        &app,
        &auth,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 2, "unit_cost": 1_500_000, "sale_price": 2_400_000 }] }),
    )
    .await;
    let p2 = post(
        &app,
        &auth,
        &format!("/api/v1/stock/receipts/{}/post", id(&doc2.body["id"])),
        pin(PIN),
    )
    .await;
    assert_eq!(p2.status, StatusCode::OK, "{:?}", p2.body);

    // Исходное состояние: партии 2 × 12 000 и 2 × 15 000; остаток 4 пары на 54 000 ₸.
    let batches_before = batches_of(&t, &s, sku37).await;
    let balance_before = balance(&t, &s, sku37).await;
    assert_eq!(batches_before.iter().map(|b| b.1).collect::<Vec<_>>(), vec![2, 2]);
    assert_eq!(balance_before, (4, 5_400_000));

    let w = post(
        &app,
        &auth,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 3, "reason_id": r.writeoff_reason }] }),
    )
    .await;
    let wid = id(&w.body["id"]);
    let posted = post(&app, &auth, &format!("/api/v1/stock/writeoffs/{wid}/post"), pin(PIN)).await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    // FIFO: 2 × 12 000 + 1 × 15 000; поставщиков у партий нет — поставщик строки пуст.
    assert_eq!(posted.body["total_cost"], 3_900_000);
    assert_eq!(
        batches_of(&t, &s, sku37).await.iter().map(|b| b.1).collect::<Vec<_>>(),
        vec![0, 1]
    );
    assert_eq!(balance(&t, &s, sku37).await, (1, 1_500_000));

    // Проверка перед окном отмены: можно; отмена с причиной из справочника — партии и остаток как были.
    let check = get(&app, &auth, &format!("/api/v1/stock/documents/{wid}/unpost-check")).await;
    assert_eq!(check.body, json!({ "allowed": true, "reason": null, "notes": [] }));
    let unposted = post(
        &app,
        &auth,
        &format!("/api/v1/stock/documents/{wid}/unpost"),
        json!({ "confirmation": { "by": "pin", "pin": PIN }, "reason": "ошибка в количестве" }),
    )
    .await;
    assert_eq!(unposted.status, StatusCode::OK, "{:?}", unposted.body);
    assert_eq!(
        (
            unposted.body["status"].as_str(),
            unposted.body["unpost_reason"].as_str()
        ),
        (Some("draft"), Some("ошибка в количестве"))
    );
    assert_eq!(batches_of(&t, &s, sku37).await, batches_before);
    assert_eq!(balance(&t, &s, sku37).await, balance_before);
    // Движения: каждое списание погашено сторно — сумма по партиям равна нулю.
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT COALESCE(sum(qty), 0)::bigint FROM stock_moves WHERE source_id = $1",
            wid
        )
        .await,
        0
    );
    t.drop().await;
}

#[tokio::test]
async fn revalue_list_line_reasons_suppliers_and_size_ranges() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let refs_body = get(&app, &owner, "/api/v1/catalog/references").await.body;
    let reason = |name: &str| {
        id(&refs_body["reasons"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["operation"] == "revalue" && x["name"] == name)
            .unwrap()["id"])
    };
    let size = |label: &str| {
        id(&refs_body["size_scales"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["name"] == "Обувь RU")
            .unwrap()["values"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["label"] == label)
            .unwrap()["id"])
    };
    let supplier = |name: &str| {
        json!({ "name": name, "tax_id": null, "contact_name": null, "phone": "+7 701 111 22 33",
        "whatsapp": null, "city": "Алматы", "address": null, "payment_delay_days": null, "delivery_terms": null })
    };
    let shoes = r.shoes;
    let a = id(&post(&app, &owner, "/api/v1/catalog/suppliers", supplier("Обувь Опт"))
        .await
        .body["id"]);
    let b = id(
        &post(&app, &owner, "/api/v1/catalog/suppliers", supplier("Сапоги Плюс"))
            .await
            .body["id"],
    );

    // Два приёмки от разных поставщиков: кроссовки 36–39 и 41 по одной паре, ботильоны 36 и 37 × 2.
    let receipt = |sup: Uuid, name: &'static str, article: &'static str, sizes: Vec<(&'static str, i32)>| {
        let app = app.clone();
        let owner = owner.clone();
        let sizes: Vec<Value> = sizes
            .into_iter()
            .map(|(l, q)| json!({ "size_value_id": size(l), "qty": q }))
            .collect();
        async move {
            let d = post(
                &app,
                &owner,
                "/api/v1/stock/receipts",
                json!({ "doc_date": DATE, "supplier_id": sup, "lines": [] }),
            )
            .await;
            let doc = id(&d.body["id"]);
            let added = post(
                &app,
                &owner,
                &format!("/api/v1/stock/receipts/{doc}/products"),
                json!({
                    "version": d.body["version"], "name": name, "article": article, "category_id": shoes,
                    "type_name": "Ботильоны", "gender": "female", "season": "demi", "unit_cost": 1_000_000,
                    "sale_price": 2_000_000, "sizes": sizes
                }),
            )
            .await;
            assert_eq!(added.status, StatusCode::OK, "{:?}", added.body);
            let posted = post(&app, &owner, &format!("/api/v1/stock/receipts/{doc}/post"), pin(PIN)).await;
            assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
            posted.body["lines"]
                .as_array()
                .unwrap()
                .iter()
                .map(|l| (l["size_label"].as_str().unwrap().to_string(), id(&l["sku_id"])))
                .collect::<HashMap<String, Uuid>>()
        }
    };
    let sneakers = receipt(
        a,
        "Кроссовки",
        "RV-1",
        vec![("36", 1), ("37", 1), ("38", 1), ("39", 1), ("41", 1)],
    )
    .await;
    let boots = receipt(b, "Ботильоны лак", "RV-2", vec![("36", 1), ("37", 2)]).await;

    let revalue = |lines: Value| {
        let app = app.clone();
        let owner = owner.clone();
        async move {
            let d = post(
                &app,
                &owner,
                "/api/v1/stock/revaluations",
                json!({ "doc_date": DATE, "lines": [] }),
            )
            .await;
            let doc = id(&d.body["id"]);
            let saved = post(
                &app,
                &owner,
                &format!("/api/v1/stock/revaluations/{doc}"),
                json!({ "version": d.body["version"], "doc_date": DATE, "lines": lines }),
            )
            .await;
            assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
            (doc, saved.body)
        }
    };
    // № 1 — кроссовки, одна причина у всех строк.
    let new_cost = reason("новая закупочная цена");
    let (n1, _) = revalue(json!(
        ["36", "37", "38", "39", "41"]
            .iter()
            .map(|l| json!({ "sku_id": sneakers[*l], "new_price": 2_200_000, "reason_id": new_cost }))
            .collect::<Vec<_>>()
    ))
    .await;
    // № 2 — ботильоны, у строк разные причины; строка без причины не проводится.
    let (n2, saved) = revalue(json!([
        { "sku_id": boots["36"], "new_price": 1_600_000, "reason_id": reason("конец сезона") },
        { "sku_id": boots["37"], "new_price": 1_600_000, "reason_id": reason("мелкий дефект") }
    ]))
    .await;
    assert_eq!(saved["lines"][1]["reason_id"], json!(reason("мелкий дефект")));
    let wrong = post(
        &app,
        &owner,
        &format!("/api/v1/stock/revaluations/{n2}"),
        json!({ "version": saved["version"], "doc_date": DATE, "lines": [
            { "sku_id": boots["36"], "new_price": 1_600_000, "reason_id": r.writeoff_reason }
        ] }),
    )
    .await;
    assert_eq!(wrong.body["message"], "Причина не подходит для этого документа");
    let (n3, saved3) = revalue(json!([{ "sku_id": boots["36"], "new_price": 1_500_000 }])).await;
    let no_reason = post(&app, &owner, &format!("/api/v1/stock/revaluations/{n3}/post"), pin(PIN)).await;
    assert_eq!(no_reason.body["message"], "«Ботильоны лак»: укажите причину переоценки");
    // Причина из шапки (прежняя страница документа) переходит в строки без своей причины.
    let header = post(
        &app,
        &owner,
        &format!("/api/v1/stock/revaluations/{n3}"),
        json!({ "version": saved3["version"], "doc_date": DATE, "reason_id": reason("залежался"),
                "lines": [{ "sku_id": boots["36"], "new_price": 1_500_000 }] }),
    )
    .await;
    assert_eq!(header.body["lines"][0]["reason_id"], json!(reason("залежался")));
    let posted = post(&app, &owner, &format!("/api/v1/stock/revaluations/{n1}/post"), pin(PIN)).await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);

    // Список: «Разные» по строкам, размеры диапазоном, изменение в ценах продажи.
    let list = get(&app, &owner, "/api/v1/stock/revaluations").await.body;
    let first = list["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| id(&x["id"]) == n1)
        .unwrap();
    // Проведённая переоценка: поставщик партий и «Изменение, %».
    assert!(first["supplier_name"].is_string(), "{first:?}");
    assert!(first["change_bp"].is_i64(), "{first:?}");
    assert_eq!(list["count"].as_i64(), Some(3));
    let row = |doc: Uuid| {
        list["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["id"] == json!(doc))
            .unwrap()
            .clone()
    };
    assert_eq!(row(n1)["items"], json!(["Кроссовки · 36–39, 41"]));
    assert_eq!(
        (row(n1)["reason_count"].as_i64(), row(n1)["reasons"].as_str()),
        (Some(1), Some("новая закупочная цена"))
    );
    assert_eq!(row(n2)["items"], json!(["Ботильоны лак · 36, 37 × 2"]));
    assert_eq!(row(n2)["reason_count"].as_i64(), Some(2));
    // Итог — только проведённая № 1: +2 000 × 5 пар; черновики № 2 и № 3 — отдельным счётчиком (замечание 121 к b1.6).
    assert_eq!(list["total_change"].as_i64(), Some(1_000_000));
    assert_eq!(list["draft_count"].as_i64(), Some(2));

    // Фильтр «Причина» — по строкам; «Поставщик» — по партиям товаров переоценки.
    let numbers = |path: String| {
        let app = app.clone();
        let owner = owner.clone();
        async move {
            let mut n: Vec<i64> = get(&app, &owner, &path).await.body["rows"]
                .as_array()
                .unwrap()
                .iter()
                .map(|x| x["number"].as_i64().unwrap())
                .collect();
            n.sort_unstable();
            n
        }
    };
    let q = |k: &str, v: Uuid| format!("/api/v1/stock/revaluations?{k}={v}");
    assert_eq!(numbers(q("reason_id", reason("мелкий дефект"))).await, vec![2]);
    assert_eq!(numbers(q("reason_id", reason("залежался"))).await, vec![3]);
    assert_eq!(numbers(q("supplier_id", a)).await, vec![1]);
    assert_eq!(numbers(q("supplier_id", b)).await, vec![2, 3]);
    t.drop().await;
}

#[tokio::test]
async fn revalue_draft_takes_whole_product_follows_stock_and_prices_by_percent() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let r = refs(&app, &owner).await;
    let refs_body = get(&app, &owner, "/api/v1/catalog/references").await.body;
    let size = |label: &str| {
        id(&refs_body["size_scales"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["name"] == "Обувь RU")
            .unwrap()["values"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["label"] == label)
            .unwrap()["id"])
    };
    let season = id(&refs_body["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "revalue" && x["name"] == "конец сезона")
        .unwrap()["id"]);

    // Приёмка: сапоги 38 × 1, 39 × 2, 40 × 1 по 17 500 ₸, продажа 35 000 ₸; полусапожки 36 и 37.
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let receipt = id(&d.body["id"]);
    let mut version = d.body["version"].clone();
    for (name, article, cost, sizes) in [
        ("Сапоги", "RD-1", 1_750_000, vec![("38", 1), ("39", 2), ("40", 1)]),
        ("Полусапожки", "RD-2", 1_100_000, vec![("36", 1), ("37", 1)]),
    ] {
        let added = post(
            &app,
            &owner,
            &format!("/api/v1/stock/receipts/{receipt}/products"),
            json!({
                "version": version, "name": name, "article": article, "category_id": r.shoes,
                "type_name": "Сапоги", "gender": "female", "season": "winter", "unit_cost": cost, "sale_price": cost * 2,
                "sizes": sizes.iter().map(|(l, q)| json!({ "size_value_id": size(l), "qty": q })).collect::<Vec<_>>()
            }),
        )
        .await;
        assert_eq!(added.status, StatusCode::OK, "{:?}", added.body);
        version = added.body["version"].clone();
    }
    let posted = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{receipt}/post"),
        pin(PIN),
    )
    .await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    let sku: HashMap<String, Uuid> = posted.body["lines"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| {
            (
                format!("{} {}", l["name"].as_str().unwrap(), l["size_label"].as_str().unwrap()),
                id(&l["sku_id"]),
            )
        })
        .collect();

    // Цена по проценту и процент по цене — на сервере, до целых тенге (ADR-0022 п. 3); продавцу недоступно.
    let price = |body: Value| {
        let app = app.clone();
        let owner = owner.clone();
        async move { post(&app, &owner, "/api/v1/stock/revaluations/price", body).await }
    };
    let p = price(json!({ "sale_price": 3_500_000, "change_bp": -2000 })).await;
    assert_eq!(p.body, json!({ "new_price": 2_800_000, "change_bp": -2000 }));
    let p = price(json!({ "sale_price": 1_999_000, "change_bp": -1500 })).await;
    assert_eq!(p.body["new_price"].as_i64(), Some(1_699_200));
    let p = price(json!({ "sale_price": 3_500_000, "new_price": 2_625_000 })).await;
    assert_eq!(p.body["change_bp"].as_i64(), Some(-2500));
    let p = price(json!({ "sale_price": 3_500_000, "change_bp": -10_001 })).await;
    assert_eq!(p.status, StatusCode::UNPROCESSABLE_ENTITY);
    let denied = post(
        &app,
        &seller,
        "/api/v1/stock/revaluations/price",
        json!({ "sale_price": 1, "change_bp": 0 }),
    )
    .await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN);

    // Переоценка на весь товар: выбрали размер 38 — в документе все размеры с остатком, количество = остаток.
    let rv = post(
        &app,
        &owner,
        "/api/v1/stock/revaluations",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let rv_id = id(&rv.body["id"]);
    let saved = post(
        &app,
        &owner,
        &format!("/api/v1/stock/revaluations/{rv_id}"),
        json!({ "version": rv.body["version"], "doc_date": DATE, "lines": [
            { "sku_id": sku["Сапоги 38"], "new_price": 2_800_000, "reason_id": season, "comment": "конец зимы" }
        ] }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    let lines = |b: &Value| {
        b["lines"]
            .as_array()
            .unwrap()
            .iter()
            .map(|l| {
                (
                    l["size_label"].as_str().unwrap().to_string(),
                    l["qty"].as_i64().unwrap(),
                )
            })
            .collect::<Vec<_>>()
    };
    let b = &saved.body;
    assert_eq!(lines(b), vec![("38".into(), 1), ("39".into(), 2), ("40".into(), 1)]);
    // Новые строки — с ценой, причиной и комментарием товара; «закупочная» — средняя себестоимость остатка.
    let l40 = &b["lines"][2];
    assert_eq!(
        (
            l40["new_price"].as_i64(),
            l40["reason_id"].clone(),
            l40["comment"].as_str()
        ),
        (Some(2_800_000), json!(season), Some("конец зимы"))
    );
    assert_eq!(l40["unit_cost"].as_i64(), Some(1_750_000));
    assert_eq!(l40["change_bp"].as_i64(), Some(-2000));
    assert_eq!(
        (b["total_qty"].as_i64(), b["total_change"].as_i64()),
        (Some(4), Some(-2_800_000))
    );
    let saved_version = b["version"].clone();

    // Пока черновик лежит, остаток меняется: списали 39 и 38 — количество пересчитано, 38 осталась с 0;
    // пришли ещё две пары 40 — тоже. Версия документа не меняется: это не правка продавца.
    let writeoff = |lines: Value| {
        let app = app.clone();
        let owner = owner.clone();
        async move {
            let w = post(
                &app,
                &owner,
                "/api/v1/stock/writeoffs",
                json!({ "doc_date": DATE, "lines": lines }),
            )
            .await;
            let p = post(
                &app,
                &owner,
                &format!("/api/v1/stock/writeoffs/{}/post", id(&w.body["id"])),
                pin(PIN),
            )
            .await;
            assert_eq!(p.status, StatusCode::OK, "{:?}", p.body);
        }
    };
    writeoff(json!([
        { "sku_id": sku["Сапоги 39"], "qty": 1, "reason_id": r.writeoff_reason },
        { "sku_id": sku["Сапоги 38"], "qty": 1, "reason_id": r.writeoff_reason }
    ]))
    .await;
    let more = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku["Сапоги 40"], "qty": 2, "unit_cost": 1_750_000 }] }),
    )
    .await;
    let mp = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{}/post", id(&more.body["id"])),
        pin(PIN),
    )
    .await;
    assert_eq!(mp.status, StatusCode::OK, "{:?}", mp.body);
    let now = get(&app, &owner, &format!("/api/v1/stock/documents/{rv_id}"))
        .await
        .body;
    assert_eq!(lines(&now), vec![("38".into(), 0), ("39".into(), 1), ("40".into(), 3)]);
    assert_eq!(
        (
            now["total_qty"].as_i64(),
            now["total_change"].as_i64(),
            now["version"].clone()
        ),
        (Some(4), Some(-2_800_000), saved_version.clone())
    );
    // Список — по тому же остатку.
    let list = get(&app, &owner, "/api/v1/stock/revaluations").await.body;
    assert_eq!(list["rows"][0]["total_qty"].as_i64(), Some(4));
    assert_eq!(list["rows"][0]["items"], json!(["Сапоги · 38, 39, 40 × 3"]));

    // Проведение — с PIN (ТЗ 5.2); количество фиксируется на момент проведения.
    let no_pin = post(
        &app,
        &owner,
        &format!("/api/v1/stock/revaluations/{rv_id}/post"),
        json!({ "confirmation": null }),
    )
    .await;
    assert_eq!(no_pin.body["code"], "confirm_required");
    let done = post(
        &app,
        &owner,
        &format!("/api/v1/stock/revaluations/{rv_id}/post"),
        pin(PIN),
    )
    .await;
    assert_eq!(done.status, StatusCode::OK, "{:?}", done.body);
    writeoff(json!([{ "sku_id": sku["Сапоги 40"], "qty": 1, "reason_id": r.writeoff_reason }])).await;
    let after = get(&app, &owner, &format!("/api/v1/stock/documents/{rv_id}"))
        .await
        .body;
    assert_eq!(
        lines(&after),
        vec![("38".into(), 0), ("39".into(), 1), ("40".into(), 3)]
    );

    // Остатка товара больше нет — строки с 0, провести можно: новая цена записывается в товар.
    writeoff(json!([
        { "sku_id": sku["Полусапожки 36"], "qty": 1, "reason_id": r.writeoff_reason }
    ]))
    .await;
    let rv2 = post(
        &app,
        &owner,
        "/api/v1/stock/revaluations",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let rv2_id = id(&rv2.body["id"]);
    let s2 = post(
        &app,
        &owner,
        &format!("/api/v1/stock/revaluations/{rv2_id}"),
        json!({ "version": rv2.body["version"], "doc_date": DATE, "lines": [
            { "sku_id": sku["Полусапожки 37"], "new_price": 1_760_000, "reason_id": season }
        ] }),
    )
    .await;
    assert_eq!(lines(&s2.body), vec![("37".into(), 1)]);
    writeoff(json!([
        { "sku_id": sku["Полусапожки 37"], "qty": 1, "reason_id": r.writeoff_reason }
    ]))
    .await;
    let zero = post(
        &app,
        &owner,
        &format!("/api/v1/stock/revaluations/{rv2_id}/post"),
        pin(PIN),
    )
    .await;
    assert_eq!(zero.status, StatusCode::OK, "{:?}", zero.body);
    assert_eq!(lines(&zero.body), vec![("37".into(), 0)]);
    let card = get(
        &app,
        &owner,
        &format!(
            "/api/v1/catalog/products/{}",
            zero.body["lines"][0]["product_id"].as_str().unwrap()
        ),
    )
    .await;
    assert_eq!(card.body["sale_price"].as_i64(), Some(1_760_000));
    t.drop().await;
}

#[tokio::test]
async fn revalue_done_labels_old_price_and_unpost_rules() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let refs_body = get(&app, &owner, "/api/v1/catalog/references").await.body;
    let reason = |name: &str| {
        id(&refs_body["reasons"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["operation"] == "revalue" && x["name"] == name)
            .unwrap()["id"])
    };

    // Приёмка: четыре товара по 2 пары размера 37, продажа 20 000 ₸.
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let receipt = id(&d.body["id"]);
    let mut version = d.body["version"].clone();
    for (name, article) in [
        ("Товар А", "RV-A"),
        ("Товар Б", "RV-B"),
        ("Товар В", "RV-C"),
        ("Товар Г", "RV-D"),
    ] {
        let added = post(
            &app,
            &owner,
            &format!("/api/v1/stock/receipts/{receipt}/products"),
            json!({
                "version": version, "name": name, "article": article, "category_id": r.shoes,
                "type_name": "Ботильоны", "gender": "female", "season": "demi", "unit_cost": 1_000_000,
                "sale_price": 2_000_000, "sizes": [{ "size_value_id": r.s37, "qty": 2 }]
            }),
        )
        .await;
        assert_eq!(added.status, StatusCode::OK, "{:?}", added.body);
        version = added.body["version"].clone();
    }
    let posted = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{receipt}/post"),
        pin(PIN),
    )
    .await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    let line = |name: &str| {
        posted.body["lines"]
            .as_array()
            .unwrap()
            .iter()
            .find(|l| l["name"] == name)
            .unwrap()
            .clone()
    };
    let sku_of = |name: &str| id(&line(name)["sku_id"]);
    let product_of = |name: &str| id(&line(name)["product_id"]);
    let price = |p: Uuid| {
        let t = &t;
        let s = &s;
        async move { scalar(t, s, "SELECT sale_price FROM products WHERE id = $1", p).await }
    };

    let revalue = |lines: Value| {
        let app = app.clone();
        let owner = owner.clone();
        async move {
            let d = post(
                &app,
                &owner,
                "/api/v1/stock/revaluations",
                json!({ "doc_date": DATE, "lines": [] }),
            )
            .await;
            let doc = id(&d.body["id"]);
            let saved = post(
                &app,
                &owner,
                &format!("/api/v1/stock/revaluations/{doc}"),
                json!({ "version": d.body["version"], "doc_date": DATE, "lines": lines }),
            )
            .await;
            assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
            let p = post(
                &app,
                &owner,
                &format!("/api/v1/stock/revaluations/{doc}/post"),
                pin(PIN),
            )
            .await;
            assert_eq!(p.status, StatusCode::OK, "{:?}", p.body);
            doc
        }
    };

    // № 1: уценка «Конец сезона», наценка «Новая закупочная цена», уценка «Ошибка в цене».
    let n1 = revalue(json!([
        { "sku_id": sku_of("Товар А"), "new_price": 1_600_000, "reason_id": reason("конец сезона") },
        { "sku_id": sku_of("Товар Б"), "new_price": 2_200_000, "reason_id": reason("новая закупочная цена") },
        { "sku_id": sku_of("Товар В"), "new_price": 1_800_000, "reason_id": reason("ошибка в цене") }
    ]))
    .await;

    // Этикетки: «было» только у уценки не по «Ошибке в цене» (ADR-0023 п. 3); количество — остаток.
    let labels = get(&app, &owner, &format!("/api/v1/stock/documents/{n1}/labels"))
        .await
        .body;
    let label = |name: &str| {
        labels
            .as_array()
            .unwrap()
            .iter()
            .find(|l| l["name"] == name)
            .unwrap()
            .clone()
    };
    assert_eq!(
        (
            label("Товар А")["price"].as_i64(),
            label("Товар А")["old_price"].as_i64(),
            label("Товар А")["qty"].as_i64()
        ),
        (Some(1_600_000), Some(2_000_000), Some(2))
    );
    assert_eq!(
        (
            label("Товар Б")["price"].as_i64(),
            label("Товар Б")["old_price"].clone()
        ),
        (Some(2_200_000), Value::Null)
    );
    assert_eq!(
        (
            label("Товар В")["price"].as_i64(),
            label("Товар В")["old_price"].clone()
        ),
        (Some(1_800_000), Value::Null)
    );
    // Этикетки по старому приёмке — по текущей цене карточки, а не по цене строки приёмки (замечание 87 к b1.6).
    let by_receipt = get(&app, &owner, &format!("/api/v1/stock/documents/{receipt}/labels"))
        .await
        .body;
    let price_in_receipt = |name: &str| {
        by_receipt
            .as_array()
            .unwrap()
            .iter()
            .find(|l| l["name"] == name)
            .unwrap()["price"]
            .as_i64()
    };
    assert_eq!(
        (price_in_receipt("Товар А"), price_in_receipt("Товар Б")),
        (Some(1_600_000), Some(2_200_000)),
        "{by_receipt:?}"
    );
    // «Было» у уценки — и при печати не из переоценки: из приёмки и поштучно; у «ошибки в цене» и наценки — нет
    // (замечание 128 к b1.6).
    let old_in_receipt = |name: &str| {
        by_receipt
            .as_array()
            .unwrap()
            .iter()
            .find(|l| l["name"] == name)
            .unwrap()["old_price"]
            .clone()
    };
    assert_eq!(
        (
            old_in_receipt("Товар А"),
            old_in_receipt("Товар Б"),
            old_in_receipt("Товар В")
        ),
        (json!(2_000_000), Value::Null, Value::Null),
        "{by_receipt:?}"
    );
    let single = get(
        &app,
        &owner,
        &format!("/api/v1/stock/labels?skus={}", sku_of("Товар А")),
    )
    .await;
    assert_eq!(single.body[0]["old_price"], json!(2_000_000), "{:?}", single.body);
    // Печать отмечается в документе — плашка «Этикетки напечатаны» (ADR-0023 п. 4).
    let printed = post(
        &app,
        &owner,
        &format!("/api/v1/stock/documents/{n1}/labels-printed"),
        json!({ "count": 6 }),
    )
    .await;
    assert!(printed.status.is_success(), "{:?}", printed.body);
    let v1 = get(&app, &owner, &format!("/api/v1/stock/documents/{n1}")).await.body;
    assert!(v1["labels_printed_at"].is_string());
    let check = get(&app, &owner, &format!("/api/v1/stock/documents/{n1}/unpost-check")).await;
    assert_eq!(
        (&check.body["allowed"], &check.body["reason"]),
        (&json!(true), &Value::Null)
    );
    // Цена ещё из этой переоценки — окно отмены говорит, что она вернётся (ADR-0036 п. 5).
    assert!(
        check.body["notes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|n| n.as_str().unwrap().starts_with("Цена «Товар А» вернётся:")),
        "{:?}",
        check.body
    );

    // № 2 — отдельный товар Г: отмена возвращает цене «Было» (запрос — в отчёте).
    let g = product_of("Товар Г");
    let n2 = revalue(json!([
        { "sku_id": sku_of("Товар Г"), "new_price": 1_500_000, "reason_id": reason("залежался") }
    ]))
    .await;
    assert_eq!(price(g).await, 1_500_000);
    let un2 = post(
        &app,
        &owner,
        &format!("/api/v1/stock/documents/{n2}/unpost"),
        json!({ "confirmation": { "by": "pin", "pin": PIN }, "reason": "ошибка в количестве" }),
    )
    .await;
    assert_eq!(un2.status, StatusCode::OK, "{:?}", un2.body);
    assert_eq!(price(g).await, 2_000_000);
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM price_history WHERE product_id = $1 AND old_price = 1500000 AND new_price = 2000000",
            g
        )
        .await,
        1
    );

    // № 3 снова меняет цену товара А — № 1 отменить можно, но цена А останется от № 3, и окно это говорит
    // (ADR-0036 п. 5, заменяет запрет ADR-0023 п. 2).
    revalue(json!([
        { "sku_id": sku_of("Товар А"), "new_price": 1_400_000, "reason_id": reason("залежался") }
    ]))
    .await;
    let check = get(&app, &owner, &format!("/api/v1/stock/documents/{n1}/unpost-check")).await;
    assert_eq!(check.body["allowed"], true);
    assert!(
        check.body["notes"].as_array().unwrap().contains(&json!(
            "Цену «Товар А» после этой переоценки меняли (Переоценка № 3) — останется 14\u{a0}000\u{a0}₸"
        )),
        "{:?}",
        check.body
    );
    let done = post(
        &app,
        &owner,
        &format!("/api/v1/stock/documents/{n1}/unpost"),
        json!({ "confirmation": { "by": "pin", "pin": PIN }, "reason": "ошибка в количестве" }),
    )
    .await;
    assert_eq!(done.status, StatusCode::OK, "{:?}", done.body);
    assert_eq!(done.body["status"], "draft");
    assert_eq!(price(product_of("Товар А")).await, 1_400_000);
    t.drop().await;
}

#[tokio::test]
async fn labels_by_skus_sizes_in_stock_and_store_field_settings() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let r = refs(&app, &owner).await;
    // Приёмка № 1: ботильоны 37 × 2 и 38 × 3; затем 37 списываем целиком — в наличии только 38.
    let (_, sku37, sku38, _) = first_receipt(&app, &owner, &r).await;
    let w = post(
        &app,
        &owner,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 2, "reason_id": r.writeoff_reason }] }),
    )
    .await;
    let wp = post(
        &app,
        &owner,
        &format!("/api/v1/stock/writeoffs/{}/post", id(&w.body["id"])),
        pin(PIN),
    )
    .await;
    assert_eq!(wp.status, StatusCode::OK, "{:?}", wp.body);

    // Этикетки без документа — продавцу тоже можно (печать этикеток — у всех ролей).
    let labels = get(&app, &seller, &format!("/api/v1/stock/labels?skus={sku38},{sku37}")).await;
    assert_eq!(labels.status, StatusCode::OK, "{:?}", labels.body);
    let first = &labels.body[0];
    assert_eq!(
        (
            first["size_label"].as_str(),
            first["price"].as_i64(),
            first["qty"].as_i64(),
            first["old_price"].clone()
        ),
        (Some("38"), Some(2_400_000), Some(1), Value::Null)
    );
    assert_eq!(first["season"], "demi");
    assert_eq!(
        first["sizes"],
        json!([{ "label": "37", "in_stock": false }, { "label": "38", "in_stock": true }])
    );
    assert_eq!(labels.body[1]["size_label"], "37");
    // Из «Товаров» — по остатку размера (замечание 22 к b1.3): 38 — 3 пары, 37 — нет, но этикетка одна.
    let by_stock = get(
        &app,
        &seller,
        &format!("/api/v1/stock/labels?skus={sku38},{sku37}&by_stock=true"),
    )
    .await;
    assert_eq!(
        (by_stock.body[0]["qty"].as_i64(), by_stock.body[1]["qty"].as_i64()),
        (Some(3), Some(1)),
        "{:?}",
        by_stock.body
    );
    let bad = get(&app, &owner, "/api/v1/stock/labels?skus=abc").await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY);

    // Поля вида запоминаются для магазина: видны и другому сотруднику; чужой вид или поле — отказ.
    let empty = get(&app, &owner, "/api/v1/stock/label-settings").await;
    assert_eq!(empty.body, json!([]));
    let saved = post(
        &app,
        &owner,
        "/api/v1/stock/label-settings",
        json!({ "kind": "classic", "fields": ["code", "name", "size", "place"] }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    let other = get(&app, &seller, "/api/v1/stock/label-settings").await;
    assert_eq!(
        other.body,
        json!([{ "kind": "classic", "fields": ["name", "size", "place", "code"] }])
    );
    let denied = post(
        &app,
        &seller,
        "/api/v1/stock/label-settings",
        json!({ "kind": "classic", "fields": ["code"] }),
    )
    .await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN, "поля меняет право «Компания»");
    // «Цена» — такое же поле: снята — этикетка без цены (ADR-0049).
    let priced = post(
        &app,
        &owner,
        "/api/v1/stock/label-settings",
        json!({ "kind": "box", "fields": ["code", "price", "size"] }),
    )
    .await;
    assert_eq!(
        priced.body[1],
        json!({ "kind": "box", "fields": ["size", "price", "code"] })
    );
    let wrong_kind = post(
        &app,
        &owner,
        "/api/v1/stock/label-settings",
        json!({ "kind": "tag", "fields": [] }),
    )
    .await;
    assert_eq!(wrong_kind.status, StatusCode::UNPROCESSABLE_ENTITY);
    let wrong_field = post(
        &app,
        &owner,
        "/api/v1/stock/label-settings",
        json!({ "kind": "mini", "fields": ["cost"] }),
    )
    .await;
    assert_eq!(wrong_field.body["message"], "Нет такого поля этикетки: cost");
    t.drop().await;
}

/// Проведённая приёмка с новым товаром; возвращает (товар, варианты по размерам в порядке `sizes`).
async fn receipt_of(app: &Router, auth: &str, date: &str, product: Value) -> (Uuid, Vec<Uuid>) {
    let d = post(
        app,
        auth,
        "/api/v1/stock/receipts",
        json!({ "doc_date": date, "lines": [] }),
    )
    .await;
    assert_eq!(d.status, StatusCode::OK, "{:?}", d.body);
    let doc = id(&d.body["id"]);
    let mut body = product;
    body["version"] = d.body["version"].clone();
    let added = post(app, auth, &format!("/api/v1/stock/receipts/{doc}/products"), body).await;
    assert_eq!(added.status, StatusCode::OK, "{:?}", added.body);
    let lines = added.body["lines"].as_array().unwrap();
    let product_id = id(&lines[0]["product_id"]);
    let skus = lines.iter().map(|l| id(&l["sku_id"])).collect();
    let posted = post(app, auth, &format!("/api/v1/stock/receipts/{doc}/post"), pin(PIN)).await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    (product_id, skus)
}

#[tokio::test]
async fn product_list_filters_low_stock_idle_days_places_and_totals() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let r = refs(&app, &owner).await;
    let zone = post(
        &app,
        &owner,
        "/api/v1/catalog/locations/zones",
        json!({ "letter": "A", "name": "Торговый зал" }),
    )
    .await;
    let place = |rack: i32| json!({ "zone_id": zone.body["id"], "rack": rack, "shelf": null, "description": null });
    let a1 = id(&post(&app, &owner, "/api/v1/catalog/locations", place(1)).await.body["id"]);
    let a2 = id(&post(&app, &owner, "/api/v1/catalog/locations", place(2)).await.body["id"]);
    let today = chrono::Utc::now().date_naive();
    let ago = |days: i64| (today - chrono::Duration::days(days)).to_string();

    // Ботильоны: пришли сегодня, 37 × 2 и 38 × 3 на A1; 37 списываем целиком.
    let (boots, boots_skus) = receipt_of(
        &app,
        &owner,
        &ago(0),
        json!({ "name": "Ботильоны замша", "article": "BT-1", "category_id": r.shoes, "type_name": "Ботильоны",
                "gender": "female", "season": "demi", "unit_cost": 1_000_000, "sale_price": 2_200_000, "location_id": a1,
                "sizes": [{ "size_value_id": r.s37, "qty": 2 }, { "size_value_id": r.s38, "qty": 3 }] }),
    )
    .await;
    let w = post(
        &app,
        &owner,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": ago(0), "lines": [{ "sku_id": boots_skus[0], "qty": 2, "reason_id": r.writeoff_reason }] }),
    )
    .await;
    let wp = post(
        &app,
        &owner,
        &format!("/api/v1/stock/writeoffs/{}/post", id(&w.body["id"])),
        pin(PIN),
    )
    .await;
    assert_eq!(wp.status, StatusCode::OK, "{:?}", wp.body);
    // Кроссовки: первая приёмка 100 дней назад (37 и 38 на A1), продаж нет; 38 списали, позже 38 пришли на A2.
    let (sneakers, sn_skus) = receipt_of(
        &app,
        &owner,
        &ago(100),
        json!({ "name": "Кроссовки текстиль", "article": "KR-1", "category_id": r.shoes, "type_name": "Кроссовки",
                "gender": "female", "season": "summer", "unit_cost": 700_000, "sale_price": 1_500_000, "location_id": a1,
                "sizes": [{ "size_value_id": r.s37, "qty": 1 }, { "size_value_id": r.s38, "qty": 1 }] }),
    )
    .await;
    let w2 = post(
        &app,
        &owner,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": ago(20), "lines": [{ "sku_id": sn_skus[1], "qty": 1, "reason_id": r.writeoff_reason }] }),
    )
    .await;
    let wp2 = post(
        &app,
        &owner,
        &format!("/api/v1/stock/writeoffs/{}/post", id(&w2.body["id"])),
        pin(PIN),
    )
    .await;
    assert_eq!(wp2.status, StatusCode::OK, "{:?}", wp2.body);
    let d2 = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": ago(10), "lines": [{ "sku_id": sn_skus[1], "qty": 1, "unit_cost": 700_000, "location_id": a2 }] }),
    )
    .await;
    assert_eq!(d2.status, StatusCode::OK, "{:?}", d2.body);
    let p2 = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{}/post", id(&d2.body["id"])),
        pin(PIN),
    )
    .await;
    assert_eq!(p2.status, StatusCode::OK, "{:?}", p2.body);

    let list = |q: &str| {
        let app = app.clone();
        let seller = seller.clone();
        let q = q.to_owned();
        async move {
            let r = get(&app, &seller, &format!("/api/v1/stock/catalog{q}")).await;
            assert_eq!(r.status, StatusCode::OK, "{q}: {:?}", r.body);
            r.body
        }
    };
    let names = |b: &Value| -> Vec<String> {
        b["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["name"].as_str().unwrap().to_owned())
            .collect()
    };

    // Весь список (продавцу тоже — право «товары и остатки»): по названию, итоги в ценах продажи.
    let all = list("").await;
    assert_eq!(names(&all), ["Ботильоны замша", "Кроссовки текстиль"]);
    assert_eq!(
        (all["count"].as_i64(), all["amount"].as_i64()),
        (Some(2), Some(3 * 2_200_000 + 2 * 1_500_000))
    );
    assert_eq!(all["qty"], json!([{ "unit_code": "pair", "qty": 5 }]));
    assert_eq!(all["sizes"], json!(["37", "38"]));
    let b = &all["rows"][0];
    assert_eq!(id(&b["product_id"]), boots);
    assert_eq!(
        (b["product_type"].as_str(), b["category"].as_str(), b["season"].as_str()),
        (Some("Ботильоны"), Some("Обувь"), Some("demi"))
    );
    assert_eq!(
        b["sizes"],
        json!([{ "sku_id": boots_skus[0], "label": "37", "qty": 0 }, { "sku_id": boots_skus[1], "label": "38", "qty": 3 }])
    );
    assert_eq!((b["qty"].as_i64(), b["amount"].as_i64()), (Some(3), Some(6_600_000)));
    assert_eq!(b["places"], json!(["A1"]));
    // Столбцы задачи 4 пакета b1.14: продаж нет — ноль, дни считаются от приёмки; закупки и наценки у продавца нет.
    assert_eq!((b["sold_30"].as_i64(), b["idle_days"].as_i64()), (Some(0), Some(0)));
    assert_eq!((&b["last_cost"], &b["markup_bp"]), (&Value::Null, &Value::Null));
    let full = get(&app, &owner, "/api/v1/stock/catalog").await.body;
    assert_eq!(
        (
            full["rows"][0]["last_cost"].as_i64(),
            full["rows"][0]["markup_bp"].as_i64()
        ),
        (Some(1_000_000), Some(12_000))
    );
    assert_eq!(full["rows"][1]["idle_days"].as_i64(), Some(100));
    // 821: код места или его метка (сканер — и в русской раскладке) — товары с этого места, в списке и в подборе товара.
    let boots_only = vec!["Ботильоны замша".to_owned()];
    let sneakers_only = vec!["Кроссовки текстиль".to_owned()];
    for (place, want) in [
        (
            "A1",
            vec!["Ботильоны замша".to_owned(), "Кроссовки текстиль".to_owned()],
        ),
        ("а2", sneakers_only.clone()),
        ("LA2", sneakers_only.clone()),
        ("ДФ2", sneakers_only),
        ("A3", vec![]),
        ("BT-1", boots_only),
    ] {
        assert_eq!(names(&list(&format!("?q={}", urlencode(place))).await), want, "{place}");
        let found = get(&app, &seller, &format!("/api/v1/stock/products?q={}", urlencode(place))).await;
        assert_eq!(names(&json!({ "rows": found.body })), want, "{place}");
    }
    // Места размеров в наличии: 37 — с первой приёмки (A1), 38 — со второй (A2).
    let sn = &all["rows"][1];
    assert_eq!(id(&sn["product_id"]), sneakers);
    assert_eq!(sn["places"], json!(["A1", "A2"]));

    // «Заканчивается» — 1–2 пары; «Нет в наличии»; «В наличии».
    assert_eq!(names(&list("?stock=low").await), ["Кроссовки текстиль"]);
    assert_eq!(names(&list("?stock=out").await), Vec::<String>::new());
    assert_eq!(names(&list("?stock=in").await).len(), 2);
    // «Размер»: 37 в наличии только у кроссовок; при «Все» — у обоих товаров есть 37.
    assert_eq!(names(&list("?stock=in&size=37").await), ["Кроссовки текстиль"]);
    assert_eq!(names(&list("?size=37").await).len(), 2);
    // Замечание 49 к b1.2: несколько размеров через «;»; количество и сумма — только по выбранным.
    let both = list("?size=37%3B38").await;
    assert_eq!(names(&both).len(), 2);
    assert_eq!(both["qty"], json!([{ "unit_code": "pair", "qty": 5 }]));
    let in37 = list("?stock=in&size=37").await;
    let sn37 = in37["rows"][0]["sizes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["label"] == "37")
        .unwrap()["qty"]
        .as_i64();
    assert_eq!(in37["rows"][0]["qty"].as_i64(), sn37);
    assert_eq!(in37["amount"].as_i64(), sn37.map(|q| q * 1_500_000));
    let wrong = get(
        &app,
        &seller,
        "/api/v1/stock/catalog?price_from=3000000&price_to=1000000",
    )
    .await;
    assert_eq!(wrong.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", wrong.body);
    // «Без продаж 90+»: продаж нет — считается от первой приёмки (100 дней назад).
    assert_eq!(names(&list("?idle_days=90").await), ["Кроссовки текстиль"]);
    assert_eq!(names(&list("?idle_days=30").await), ["Кроссовки текстиль"]);
    // Сезон, цена, категория и тип.
    assert_eq!(names(&list("?season=summer").await), ["Кроссовки текстиль"]);
    assert_eq!(
        names(&list("?price_from=2000000&price_to=2500000").await),
        ["Ботильоны замша"]
    );
    assert_eq!(names(&list(&format!("?category_id={}", r.shoes)).await).len(), 2);
    let types = get(&app, &owner, "/api/v1/catalog/references").await.body["categories"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == "Обувь")
        .unwrap()["types"]
        .clone();
    let boots_type = types
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "Ботильоны")
        .unwrap()["id"]
        .clone();
    assert_eq!(
        names(&list(&format!("?type_id={}", boots_type.as_str().unwrap())).await),
        ["Ботильоны замша"]
    );
    // Несколько значений сразу (ADR-0102): наличие, сезон, категория или тип.
    assert_eq!(names(&list("?stock=low%3Bout").await), ["Кроссовки текстиль"]);
    assert_eq!(names(&list("?season=summer%3Bdemi").await).len(), 2);
    assert_eq!(
        names(
            &list(&format!(
                "?type_id={}&category_id={}",
                boots_type.as_str().unwrap(),
                uuid::Uuid::nil()
            ))
            .await
        ),
        ["Ботильоны замша"]
    );
    assert_eq!(
        get(&app, &owner, "/api/v1/stock/catalog?type_id=x").await.status,
        StatusCode::BAD_REQUEST
    );
    // Поиск: артикул и штрихкод размера.
    assert_eq!(names(&list("?q=kr-1").await), ["Кроссовки текстиль"]);
    let code = get(&app, &seller, &format!("/api/v1/stock/labels?skus={}", boots_skus[1]))
        .await
        .body[0]["barcode"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(names(&list(&format!("?q={code}")).await), ["Ботильоны замша"]);
    // Неверный фильтр — ошибка запроса.
    let bad = get(&app, &seller, "/api/v1/stock/catalog?idle_days=0").await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY);
    t.drop().await;
}

#[tokio::test]
async fn product_card_rights_price_with_pin_sizes_and_revalue_unpost_rule() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let manager = login(&app, &s, RoleCode::Manager, "5937").await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let r = refs(&app, &owner).await;
    // Ботильоны 37 × 2 и 38 × 3, закуп 12 000 ₸, продажа 24 000 ₸.
    let (_, sku37, _, posted) = first_receipt(&app, &owner, &r).await;
    let product = id(&posted["lines"][0]["product_id"]);
    let card = format!("/api/v1/stock/products/{product}/card");
    let edit = format!("/api/v1/stock/products/{product}");

    // Владелец видит закупочную и наценку; история — приёмка и создание товара.
    let o = get(&app, &owner, &card).await;
    assert_eq!(o.status, StatusCode::OK, "{:?}", o.body);
    let b = &o.body;
    assert_eq!(
        (b["qty"].as_i64(), b["amount"].as_i64(), b["in_stock"].as_bool()),
        (Some(5), Some(12_000_000), Some(true))
    );
    assert_eq!(
        (b["last_cost"].as_i64(), b["markup"].as_i64(), b["markup_bp"].as_i64()),
        (Some(1_200_000), Some(1_200_000), Some(10_000))
    );
    assert_eq!(b["sizes_text"], "37–38");
    assert_eq!(b["batches"][0]["qty"].as_i64(), Some(5));
    let kinds: Vec<&str> = b["history"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["kind"].as_str().unwrap())
        .collect();
    assert!(kinds.contains(&"receipt") && kinds.contains(&"created"), "{kinds:?}");
    let receipt = b["history"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["kind"] == "receipt")
        .unwrap();
    assert_eq!(
        (
            receipt["document"].as_str(),
            receipt["sizes"].as_str(),
            receipt["qty"].as_i64()
        ),
        (Some("Приёмка № 1"), Some("37, 38"), Some(5))
    );
    assert_eq!(b["sizes"][0]["removable"], false);
    let version = b["card"]["version"].as_i64().unwrap();

    // Продавец: карточку видит без закупочной и наценки, править не может (ТЗ 5.2).
    let sv = get(&app, &seller, &card).await;
    assert_eq!(sv.status, StatusCode::OK);
    assert_eq!(
        (
            sv.body["last_cost"].clone(),
            sv.body["markup"].clone(),
            sv.body["batches"].clone()
        ),
        (Value::Null, Value::Null, json!([]))
    );
    let body = |version: i64, price: i64, extra: Value| {
        let mut v = json!({
            "version": version, "name": "Ботильоны замша", "article": "BT-001", "category_id": r.shoes,
            "type_name": "Ботильоны", "unit_code": null, "gender": "female", "season": "demi", "color": "чёрный",
            "material": null, "brand": null, "country": null, "attributes": [{ "name": "Высота каблука", "value": "6 см" }],
            "description": "Маломерят на полразмера", "photo_file_ids": [], "add_sizes": [], "remove_skus": [],
            "sale_price": price, "location_id": null, "confirmation": null
        });
        for (k, x) in extra.as_object().unwrap() {
            v[k] = x.clone();
        }
        v
    };
    let denied = post(&app, &seller, &edit, body(version, 2_400_000, json!({}))).await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN);

    // Управляющий меняет данные без цены — без PIN; единицу — только владелец.
    let saved = post(&app, &manager, &edit, body(version, 2_400_000, json!({}))).await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    assert_eq!(saved.body["card"]["color"], "чёрный");
    // 299: «Изменение товара» — что изменилось и кто изменил.
    let edited = saved.body["history"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["kind"] == "edited")
        .unwrap()
        .clone();
    let what = edited["comment"].as_str().unwrap_or_default();
    assert!(what.starts_with("изменено: ") && what.contains("цвет"), "{edited:?}");
    assert_ne!(edited["author"], "");
    let version = saved.body["card"]["version"].as_i64().unwrap();
    let unit = post(
        &app,
        &manager,
        &edit,
        body(version, 2_400_000, json!({ "unit_code": "pcs" })),
    )
    .await;
    assert_eq!(unit.body["message"], "Единицу измерения меняет только владелец");
    // Старая версия — товар уже изменили (§8.6).
    let stale = post(&app, &owner, &edit, body(version - 1, 2_400_000, json!({}))).await;
    assert_eq!(stale.status, StatusCode::CONFLICT, "{:?}", stale.body);

    // Переоценка № 1 до правки цены: 24 000 → 22 000 ₸.
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/revaluations",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let rev = id(&d.body["id"]);
    let rs = post(
        &app,
        &owner,
        &format!("/api/v1/stock/revaluations/{rev}"),
        json!({ "version": d.body["version"], "doc_date": DATE,
                "lines": [{ "sku_id": sku37, "new_price": 2_200_000, "reason_id": r.revalue_reason }] }),
    )
    .await;
    assert_eq!(rs.status, StatusCode::OK, "{:?}", rs.body);
    let rp = post(
        &app,
        &owner,
        &format!("/api/v1/stock/revaluations/{rev}/post"),
        pin(PIN),
    )
    .await;
    assert_eq!(rp.status, StatusCode::OK, "{:?}", rp.body);
    let check = format!("/api/v1/stock/documents/{rev}/unpost-check");
    assert_eq!(get(&app, &owner, &check).await.body["allowed"], true);

    // Цена в карточке — с PIN (ADR-0027 п. 1): без подтверждения — просьба подтвердить; с PIN — сохранено.
    let version = get(&app, &owner, &card).await.body["card"]["version"].as_i64().unwrap();
    let no_pin = post(&app, &manager, &edit, body(version, 2_000_000, json!({}))).await;
    assert_eq!(
        (no_pin.status, no_pin.body["code"].as_str()),
        (StatusCode::PRECONDITION_REQUIRED, Some("confirm_required"))
    );
    let priced = post(
        &app,
        &manager,
        &edit,
        body(
            version,
            2_000_000,
            json!({ "confirmation": { "by": "pin", "pin": "5937" } }),
        ),
    )
    .await;
    assert_eq!(priced.status, StatusCode::OK, "{:?}", priced.body);
    assert_eq!(priced.body["card"]["sale_price"].as_i64(), Some(2_000_000));
    let ev = priced.body["history"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["kind"] == "price")
        .unwrap()
        .clone();
    assert_eq!(
        (ev["title"].as_str(), ev["old_price"].as_i64(), ev["new_price"].as_i64()),
        (Some("Изменение цены"), Some(2_200_000), Some(2_000_000))
    );
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM price_history WHERE product_id = $1 AND source_type = 'product_edit'",
            product
        )
        .await,
        1
    );
    // Цену уже меняли в карточке — переоценку № 1 отменить можно, цена останется из карточки (ADR-0036 п. 5).
    let after = get(&app, &owner, &check).await.body;
    assert_eq!(after["allowed"], true);
    assert!(
        after["notes"]
            .as_array()
            .unwrap()
            .contains(&json!("Цену «Ботильоны замша» после этой переоценки меняли (правка цены в карточке) — останется 20\u{a0}000\u{a0}₸")),
        "{after:?}"
    );

    // Размеры: новый 39 получает штрихкод; 39 без движений — убрать можно; 37 с приёмкой — нельзя.
    let version = priced.body["card"]["version"].as_i64().unwrap();
    let s39 = get(&app, &owner, "/api/v1/catalog/references").await.body["size_scales"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["name"] == "Обувь RU")
        .unwrap()["values"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["label"] == "39")
        .unwrap()["id"]
        .clone();
    let added = post(
        &app,
        &owner,
        &edit,
        body(version, 2_000_000, json!({ "add_sizes": [s39] })),
    )
    .await;
    assert_eq!(added.status, StatusCode::OK, "{:?}", added.body);
    let new39 = added.body["sizes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|z| z["label"] == "39")
        .unwrap()
        .clone();
    assert_eq!(
        (new39["removable"].as_bool(), new39["qty"].as_i64()),
        (Some(true), Some(0))
    );
    assert_eq!(new39["barcode"].as_str().map(str::len), Some(13));
    let version = added.body["card"]["version"].as_i64().unwrap();
    let keep37 = post(
        &app,
        &owner,
        &edit,
        body(version, 2_000_000, json!({ "remove_skus": [sku37] })),
    )
    .await;
    assert_eq!(
        keep37.body["message"],
        "Размер 37 не убрать: по нему уже были приёмки или продажи"
    );
    // Замечание 91 к b1.6: по товару были приёмки — категорию с другой размерной сеткой выбрать нельзя.
    let cats = get(&app, &owner, "/api/v1/catalog/references").await.body["categories"].clone();
    let shoes_scale = cats
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == json!(r.shoes))
        .unwrap()["size_scale_id"]
        .clone();
    let other = cats
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["size_scale_id"] != shoes_scale)
        .expect("категория с другой сеткой");
    let moved = post(
        &app,
        &owner,
        &edit,
        body(version, 2_000_000, json!({ "category_id": other["id"] })),
    )
    .await;
    assert_eq!(moved.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", moved.body);
    assert!(
        moved.body["message"]
            .as_str()
            .unwrap()
            .contains("той же размерной сеткой"),
        "{:?}",
        moved.body
    );
    let removed = post(
        &app,
        &owner,
        &edit,
        body(version, 2_000_000, json!({ "remove_skus": [new39["sku_id"]] })),
    )
    .await;
    assert_eq!(removed.status, StatusCode::OK, "{:?}", removed.body);
    assert_eq!(removed.body["sizes"].as_array().unwrap().len(), 2);
    // Владелец меняет единицу.
    let version = removed.body["card"]["version"].as_i64().unwrap();
    let own = post(
        &app,
        &owner,
        &edit,
        body(version, 2_000_000, json!({ "unit_code": "pcs" })),
    )
    .await;
    assert_eq!(own.body["card"]["unit_code"], "pcs", "{:?}", own.body);
    // Вся история — новые сверху.
    let all = get(&app, &seller, &format!("/api/v1/stock/products/{product}/history")).await;
    assert_eq!(all.status, StatusCode::OK);
    assert_eq!(all.body[all.body.as_array().unwrap().len() - 1]["kind"], "created");
    t.drop().await;
}

/// Файл приёмки на 500 строк (выдуманные данные): ошибки ввода, пустые обязательные поля, оба способа записи пар,
/// половинные размеры, пустая закупка, неузнанный заголовок «Розница», артикул из каталога с другим названием.
fn import_csv() -> String {
    let mut s = String::from(
        "Артикул;Название;Категория;Тип;Пол;Сезон;Цвет;Бренд;Размеры;Закупочная цена;Розница;Штрихкод;Подошва;Подкладка;Материал;Заводской артикул\n",
    );
    for i in 0..500 {
        let mut article = format!("T-{i:04}");
        let mut name = format!("Тестовая модель {i}");
        let mut category = "Обувь".to_owned();
        let mut sizes = "36, 36,5, 37×2".to_owned();
        let mut cost = "12 000".to_owned();
        let mut price = "24000".to_owned();
        match i % 50 {
            7 => price.clear(),
            13 => sizes = "36, 52".into(),
            21 => name.clear(),
            29 => article = format!("T-{:04}", i - 1),
            33 => sizes = "37x2; 38; 38".into(),
            41 => cost.clear(),
            45 => category = "Шляпы".into(),
            _ => {}
        }
        if i == 498 {
            // Артикул содержит «T-0001», название по алфавиту раньше — для проверки «точное совпадение первым».
            article = "T-0001-2".into();
            name = "Ботильоны тестовые 498".into();
        }
        if i == 499 {
            // Артикул из каталога, название в файле другое — предупреждение, товар берётся существующий.
            article = "BT-001".into();
            name = "Ботильоны другие".into();
        }
        s.push_str(&format!(
            "{article};{name};{category};Ботильоны;Женское;Осень-весна;чёрный;;\"{sizes}\";{cost};{price};;резина;{};кожа;FAB {i}\n",
            if i % 2 == 0 { "байка" } else { "" }
        ));
    }
    s
}

#[tokio::test]
async fn excel_import_500_rows_errors_half_sizes_unknown_cost_and_timing() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    first_receipt(&app, &owner, &r).await;
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let doc = id(&d.body["id"]);

    // Файл: «Розница» не узнана — столбец без поля, остальные узнаны.
    let started = std::time::Instant::now();
    let f = common::call_raw(
        &app,
        "POST",
        &format!("/api/v1/stock/receipts/{doc}/import/file?name=prihod.csv"),
        &owner,
        "text/csv",
        import_csv().into_bytes(),
    )
    .await;
    assert_eq!(f.status, StatusCode::OK, "{:?}", f.body);
    let columns: Vec<Option<String>> = serde_json::from_value(f.body["columns"].clone()).unwrap();
    assert_eq!(columns[10], None);
    assert_eq!(columns[8].as_deref(), Some("sizes"));
    // «Подошва», «Подкладка» — не поля шаблона; «Материал» — базовое поле товара (ADR-0028 п. 10).
    assert_eq!((columns[12].as_deref(), columns[13].as_deref()), (None, None));
    assert_eq!(columns[14].as_deref(), Some("material"));
    let headers: Vec<String> = serde_json::from_value(f.body["headers"].clone()).unwrap();
    assert_eq!(f.body["rows"].as_array().unwrap().len(), 500);
    // «Розница» → цена продажи, «Подошва» и «Подкладка» → своя характеристика (как в окне сопоставления).
    let field = |i: usize| match i {
        10 => Some("price".to_owned()),
        12 | 13 => Some("attr".to_owned()),
        _ => columns[i].clone(),
    };
    fn key(f: &str) -> &str {
        match f {
            "type" => "product_type",
            other => other,
        }
    }
    let rows: Vec<Value> = f.body["rows"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
        .map(|(n, cells)| {
            let mut row = json!({ "line": n + 2, "article": "", "name": "", "category": "", "product_type": "", "gender": "",
                "season": "", "color": "", "brand": "", "material": "", "country": "", "attributes": [], "sizes": "",
                "cost": "", "price": "", "barcode": "" });
            for (i, c) in cells.as_array().unwrap().iter().enumerate() {
                match field(i).as_deref() {
                    Some("attr") => row["attributes"]
                        .as_array_mut()
                        .unwrap()
                        .push(json!({ "name": headers[i], "value": c })),
                    Some(fl) => row[key(fl)] = c.clone(),
                    None => {}
                }
            }
            row
        })
        .collect();
    let check = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/import/check"),
        json!({ "rows": rows }),
    )
    .await;
    assert_eq!(check.status, StatusCode::OK, "{:?}", check.body);
    let c = &check.body;
    // 10 строк на 50: 5 ошибок (цена, размер 52, название, дубль, категория) → 50 ошибок, 450 готовы.
    let errors: Vec<String> = c["rows"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|x| x["status"] == "error")
        .map(|x| format!("{}: {}", x["line"], x["error"]))
        .collect();
    assert_eq!(
        (c["ready"].as_i64(), c["errors"].as_i64()),
        (Some(450), Some(50)),
        "{errors:#?}"
    );
    assert_eq!(
        (c["new_count"].as_i64(), c["found_count"].as_i64()),
        (Some(449), Some(1))
    );
    let row = |line: i64| {
        c["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["line"] == line)
            .unwrap()
            .clone()
    };
    // Строка 2 (i = 0): «36, 36,5, 37×2» — половинный и множитель.
    assert_eq!(row(2)["sizes_text"], "36 · 36,5 · 37 ×2");
    assert_eq!(row(2)["qty"].as_i64(), Some(4));
    assert_eq!(
        (row(9)["error"].as_str(), row(9)["error_field"].as_str()),
        (Some("Нет цены продажи"), Some("price"))
    );
    assert_eq!(row(15)["error"], "Размера «52» нет в сетке «Обувь RU»");
    assert_eq!(row(23)["error"], "Нет названия");
    assert_eq!(
        (row(31)["error"].as_str(), row(31)["duplicate_of"].as_i64()),
        (Some("Дубль строки 30 — объединить?"), Some(30))
    );
    // Повтор и множитель вместе: «37x2; 38; 38» — 37 ×2 и 38 ×2.
    assert_eq!(row(35)["sizes_text"], "37 ×2 · 38 ×2");
    // Пустая закупка — строка готова, «закупка не указана».
    assert_eq!(
        (row(43)["status"].as_str(), row(43)["cost"].clone()),
        (Some("new"), Value::Null)
    );
    assert_eq!(row(47)["error"], "Нет такой категории: «Шляпы»");
    assert_eq!(row(501)["status"], "found");
    assert!(
        row(501)["warning"]
            .as_str()
            .unwrap()
            .starts_with("В каталоге — «Ботильоны замша»")
    );

    let version = get(&app, &owner, &format!("/api/v1/stock/documents/{doc}")).await.body["version"].clone();
    let applied = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/import"),
        json!({ "version": version, "file_name": "prihod.csv", "rows": rows, "columns": [
            { "header": "Розница", "field": "price" },
            { "header": "Подошва", "field": "attr" },
            { "header": "Подкладка", "field": "attr" },
            { "header": "Материал", "field": "material" },
        ] }),
    )
    .await;
    assert_eq!(applied.status, StatusCode::OK, "{:?}", applied.body);
    let elapsed = started.elapsed();
    eprintln!(
        "ИМПОРТ: 500 строк — файл, проверка и добавление за {} мс",
        elapsed.as_millis()
    );
    assert!(elapsed.as_secs() < 30, "загрузка 500 строк — {elapsed:?}");
    let b = &applied.body;
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM documents WHERE id = $1 AND source = 'excel'",
            doc
        )
        .await,
        1
    );
    // 449 новых товаров по 3 размера (36, 36,5, 37) + «37x2; 38; 38» у 10 строк по 2 размера; найденный — 3 размера.
    let lines = b["lines"].as_array().unwrap();
    assert!(lines.iter().any(|l| l["size_label"] == "36,5"));
    assert!(lines.iter().any(|l| l["cost_unknown"] == true));
    let history = get(&app, &owner, &format!("/api/v1/stock/documents/{doc}/history")).await;
    assert!(
        history
            .body
            .as_array()
            .unwrap()
            .iter()
            .any(|h| h["comment"] == "Загружено из Excel: 450 строк"),
        "{:?}",
        history.body
    );

    // Свои характеристики и материал — в карточке товара; пустая «Подкладка» — без характеристики.
    for (article, attrs) in [
        (
            "T-0000",
            r#"[{"name":"Подошва","value":"резина"},{"name":"Подкладка","value":"байка"}]"#,
        ),
        ("T-0001", r#"[{"name":"Подошва","value":"резина"}]"#),
    ] {
        let sql = format!(
            "SELECT count(*) FROM products WHERE draft_doc_id = $1 AND article = '{article}' AND material = 'кожа' \
             AND attributes = '{attrs}'::jsonb"
        );
        assert_eq!(scalar(&t, &s, &sql, doc).await, 1, "{article}");
    }
    // Второй файл: «Розница» и свои столбцы узнаются сами — сопоставление запомнено (ADR-0028 п. 11).
    let again = common::call_raw(
        &app,
        "POST",
        &format!("/api/v1/stock/receipts/{doc}/import/file?name=prihod.csv"),
        &owner,
        "text/csv",
        import_csv().into_bytes(),
    )
    .await;
    let columns: Vec<Option<String>> = serde_json::from_value(again.body["columns"].clone()).unwrap();
    assert_eq!(
        (
            columns[10].as_deref(),
            columns[12].as_deref(),
            columns[13].as_deref(),
            columns[14].as_deref()
        ),
        (Some("price"), Some("attr"), Some("attr"), Some("material"))
    );
    assert!(columns.iter().all(Option::is_some), "{columns:?}");

    // Найденный по артикулу BT-001: карточка до проведения не меняется (ADR-0028 п. 12).
    let bt = "SELECT count(*) FROM products WHERE article = 'BT-001' AND name = 'Ботильоны замша' AND sale_price = 2400000 \
              AND material = 'кожа' AND color = 'чёрный' AND attributes = '[{\"name\":\"Подошва\",\"value\":\"резина\"}]'::jsonb \
              AND $1 IS NOT NULL";
    assert_eq!(scalar(&t, &s, bt, doc).await, 0);

    // Проведение: партии без закупки — «закупка не указана»; в карточке — не указана, наценки нет.
    let posted = post(&app, &owner, &format!("/api/v1/stock/receipts/{doc}/post"), pin(PIN)).await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    let unknown = scalar(
        &t,
        &s,
        "SELECT count(*) FROM batches WHERE receipt_doc_id = $1 AND NOT cost_known",
        doc,
    )
    .await;
    assert!(unknown > 0);
    // При проведении: заполненные ячейки — в карточку BT-001 (материал, цвет, «Подошва»), пустая «Подкладка» ничего
    // не добавила; название и цена — прежние; изменение — в аудите.
    assert_eq!(scalar(&t, &s, bt, doc).await, 1);
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM audit_log a JOIN products p ON p.id = a.entity_id WHERE p.article = 'BT-001' \
             AND a.entity = 'products' AND a.action = 'update' AND a.comment LIKE 'Дополнено из Excel при проведении приёмки №%' \
             AND a.diff ? 'material' AND a.diff ? 'Подошва' AND $1 IS NOT NULL",
            doc
        )
        .await,
        1
    );
    let no_cost = lines.iter().find(|l| l["cost_unknown"] == true).unwrap()["product_id"].clone();
    let card = get(
        &app,
        &owner,
        &format!("/api/v1/stock/products/{}/card", no_cost.as_str().unwrap()),
    )
    .await;
    assert_eq!(
        (
            card.body["cost_unknown"].as_bool(),
            card.body["last_cost"].clone(),
            card.body["markup"].clone()
        ),
        (Some(true), Value::Null, Value::Null)
    );
    // Поиск: точное совпадение артикула — первым, частичное («T-0001-2», по названию раньше) — ниже; в списке
    // товаров и в поиске товара для документов.
    let list = get(&app, &owner, "/api/v1/stock/catalog?q=t-0001").await;
    let articles: Vec<&str> = list.body["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["article"].as_str().unwrap())
        .collect();
    assert_eq!(articles, ["T-0001", "T-0001-2"]);
    let found = get(&app, &owner, "/api/v1/stock/products?q=T-0001").await;
    let articles: Vec<&str> = found
        .body
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["article"].as_str().unwrap())
        .collect();
    assert_eq!(articles, ["T-0001", "T-0001-2"]);

    // Половинный размер в остатках и в списке товаров.
    let list = get(&app, &owner, "/api/v1/stock/catalog?q=T-0000").await;
    assert_eq!(list.body["rows"][0]["sizes"][1]["label"], "36,5");
    assert_eq!(list.body["rows"][0]["sizes"][1]["qty"].as_i64(), Some(1));
    t.drop().await;
}

/// Приёмка В1 — эталонный набор §12.4, шаги склада (1, 3, 6, 8; продажи, расходы и инвентаризация — вехи В2, В5,
/// В4), плюс переоценка и отмена приёмки; три роли. В конце — сквозные правила из `docs/acceptance/b1-reconcile.sql`.
#[tokio::test]
async fn reference_set_12_4_b1() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let manager = login(&app, &s, RoleCode::Manager, "5937").await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let r = refs(&app, &owner).await;

    // Шаг 1. Приёмка № 1: Ботильоны 37 × 2, 38 × 2, закуп 12 000 ₸, цена 24 000 ₸ → 4 пары, себестоимость 48 000 ₸.
    let d1 = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let receipt1 = id(&d1.body["id"]);
    let p1 = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{receipt1}/products"),
        json!({
            "version": d1.body["version"], "name": "Ботильоны эталон", "article": "A-124", "category_id": r.shoes,
            "type_name": "Ботильоны", "gender": "female", "season": "demi", "unit_cost": 1_200_000, "sale_price": 2_400_000,
            "sizes": [{ "size_value_id": r.s37, "qty": 2 }, { "size_value_id": r.s38, "qty": 2 }]
        }),
    )
    .await;
    assert_eq!(p1.status, StatusCode::OK, "{:?}", p1.body);
    let (sku37, sku38) = (id(&p1.body["lines"][0]["sku_id"]), id(&p1.body["lines"][1]["sku_id"]));
    let product = id(&p1.body["lines"][0]["product_id"]);
    let posted = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{receipt1}/post"),
        pin(PIN),
    )
    .await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    assert_eq!(balance(&t, &s, sku37).await, (2, 2_400_000));
    assert_eq!(balance(&t, &s, sku38).await, (2, 2_400_000));
    let stock = |sql: &'static str| {
        let (t, s) = (&t, &s);
        async move { scalar(t, s, sql, product).await }
    };
    let total_qty = "SELECT coalesce(sum(b.qty), 0)::bigint FROM stock_balances b JOIN skus k ON k.id = b.sku_id WHERE k.product_id = $1";
    let total_cost = "SELECT coalesce(sum(b.cost_amount), 0)::bigint FROM stock_balances b JOIN skus k ON k.id = b.sku_id WHERE k.product_id = $1";
    assert_eq!((stock(total_qty).await, stock(total_cost).await), (4, 4_800_000));

    // Шаг 3. Приёмка № 2 (управляющий): 37 × 1 по 14 000 ₸ → две партии размера 37.
    let d2 = post(
        &app,
        &manager,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 1, "unit_cost": 1_400_000, "sale_price": 2_400_000 }] }),
    )
    .await;
    let receipt2 = id(&d2.body["id"]);
    let p2 = post(
        &app,
        &manager,
        &format!("/api/v1/stock/receipts/{receipt2}/post"),
        pin("5937"),
    )
    .await;
    assert_eq!(p2.status, StatusCode::OK, "{:?}", p2.body);
    assert_eq!(
        scalar(&t, &s, "SELECT count(*) FROM batches WHERE sku_id = $1", sku37).await,
        2
    );
    assert_eq!(balance(&t, &s, sku37).await, (3, 3_800_000));

    // Шаг 6. Списание 1 пары 38 (брак, управляющий) → себестоимость по партии 12 000 ₸ (доставка 1 000 ₸ — В5).
    let w = post(
        &app,
        &manager,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku38, "qty": 1, "reason_id": r.writeoff_reason }] }),
    )
    .await;
    let writeoff = id(&w.body["id"]);
    let wp = post(
        &app,
        &manager,
        &format!("/api/v1/stock/writeoffs/{writeoff}/post"),
        pin("5937"),
    )
    .await;
    assert_eq!(wp.status, StatusCode::OK, "{:?}", wp.body);
    assert_eq!(wp.body["total_cost"].as_i64(), Some(1_200_000));
    assert_eq!(balance(&t, &s, sku38).await, (1, 1_200_000));

    // Продавец: списание и переоценку не проводит, закупочной не видит.
    let sw = post(
        &app,
        &seller,
        "/api/v1/stock/revaluations",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    assert_eq!(sw.status, StatusCode::FORBIDDEN);
    let seller_card = get(&app, &seller, &format!("/api/v1/stock/products/{product}/card")).await;
    assert_eq!(seller_card.status, StatusCode::OK, "{:?}", seller_card.body);
    assert_eq!(seller_card.body["last_cost"], Value::Null);

    // Переоценка (управляющий): 24 000 → 22 000 ₸ на весь товар; себестоимость не меняется.
    let rv = post(
        &app,
        &manager,
        "/api/v1/stock/revaluations",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let rv_id = id(&rv.body["id"]);
    let saved = post(
        &app,
        &manager,
        &format!("/api/v1/stock/revaluations/{rv_id}"),
        json!({ "version": rv.body["version"], "doc_date": DATE, "reason_id": r.revalue_reason, "lines": [
            { "sku_id": sku37, "new_price": 2_200_000 }, { "sku_id": sku38, "new_price": 2_200_000 }
        ] }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    let rp = post(
        &app,
        &manager,
        &format!("/api/v1/stock/revaluations/{rv_id}/post"),
        pin("5937"),
    )
    .await;
    assert_eq!(rp.status, StatusCode::OK, "{:?}", rp.body);
    assert_eq!(
        get(&app, &owner, &format!("/api/v1/catalog/products/{product}"))
            .await
            .body["sale_price"]
            .as_i64(),
        Some(2_200_000)
    );
    assert_eq!((stock(total_qty).await, stock(total_cost).await), (4, 5_000_000));

    // Шаг 8. Отмена проведения приёмки № 1 — отказ: партия уже расходовалась.
    let unpost = |doc: Uuid| format!("/api/v1/stock/documents/{doc}/unpost");
    let refused = post(
        &app,
        &owner,
        &unpost(receipt1),
        json!({ "confirmation": { "by": "pin", "pin": PIN }, "reason": "проверка" }),
    )
    .await;
    assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        refused.body["message"],
        "Товар из этой приёмки уже продан или списан — отменить проведение нельзя"
    );
    // Приёмка № 2 не расходовался — отменяется; его пара 37 уходит со склада.
    let undone = post(
        &app,
        &owner,
        &unpost(receipt2),
        json!({ "confirmation": { "by": "pin", "pin": PIN }, "reason": "пришёл не тот размер" }),
    )
    .await;
    assert_eq!(undone.status, StatusCode::OK, "{:?}", undone.body);
    assert_eq!(balance(&t, &s, sku37).await, (2, 2_400_000));
    assert_eq!((stock(total_qty).await, stock(total_cost).await), (3, 3_600_000));

    // Сквозные правила учёта (docs/acceptance/b1-reconcile.sql, блоки «@check»): везде 0.
    let sql = include_str!("../../../docs/acceptance/b1-reconcile.sql");
    let checks: Vec<(&str, &str)> = sql
        .split("-- @check ")
        .skip(1)
        .map(|b| {
            let (title, rest) = b.split_once('\n').unwrap();
            (title, rest.split_once(';').unwrap().0)
        })
        .collect();
    assert_eq!(checks.len(), 4);
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    for (title, q) in checks {
        let (n,): (i64,) = sqlx::query_as(q).fetch_one(&mut *tx).await.unwrap();
        assert_eq!(n, 0, "{title}");
    }
    tx.commit().await.unwrap();
    t.drop().await;
}

/// `seed-demo --goods`: наполнение демо-магазина выдуманными товарами и документами проходит все проверки API, учёт
/// сходится (блоки «@check» из docs/acceptance/b1-reconcile.sql), владелец входит с PIN из вывода команды.
#[tokio::test]
async fn demo_goods_fill_posts_documents_and_owner_pin_works() {
    let t = TestDb::new().await;
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = user(&s, RoleCode::Owner);
    let filled = retail_server::demo_goods::fill(t.app(), EMAIL, PASSWORD, owner, DATE)
        .await
        .unwrap();
    assert!(filled.lines.iter().any(|l| l.contains(&filled.owner_pin)));
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let count = |sql: &'static str| sqlx::query_scalar::<_, i64>(sql);
    assert_eq!(
        count("SELECT count(*) FROM products WHERE draft_doc_id IS NULL")
            .fetch_one(&mut *tx)
            .await
            .unwrap(),
        10
    );
    assert_eq!(
        count("SELECT count(*) FROM products")
            .fetch_one(&mut *tx)
            .await
            .unwrap(),
        12
    );
    assert_eq!(
        count("SELECT count(*) FROM documents WHERE status = 'posted'")
            .fetch_one(&mut *tx)
            .await
            .unwrap(),
        4
    );
    assert_eq!(
        count("SELECT count(*) FROM documents WHERE status = 'draft'")
            .fetch_one(&mut *tx)
            .await
            .unwrap(),
        1
    );
    let sql = include_str!("../../../docs/acceptance/b1-reconcile.sql");
    for block in sql.split("-- @check ").skip(1) {
        let (title, rest) = block.split_once('\n').unwrap();
        let (n,): (i64,) = sqlx::query_as(rest.split_once(';').unwrap().0)
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        assert_eq!(n, 0, "{title}");
    }
    tx.commit().await.unwrap();
    // Владелец входит с PIN из вывода команды; задавать свой PIN не требуется.
    let still = common::call(
        &t.app(),
        "POST",
        "/api/v1/auth/devices/register",
        &[],
        Some(json!({"email": EMAIL, "password": PASSWORD, "device_name": "Проверка", "platform": "windows", "app_version": "0.1.0"})),
    )
    .await;
    let device = still.body["device_token"].as_str().unwrap().to_owned();
    let login = common::call(
        &t.app(),
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", &device)],
        Some(json!({"user_id": owner.user_id, "pin": filled.owner_pin})),
    )
    .await;
    assert_eq!(login.body["must_change_pin"], false, "{:?}", login.body);
    t.drop().await;
}

/// Замечания заказчика к сборке b1.1: единицу нового товара в приёмке выбирает владелец (продавцу сервер отказывает);
/// повторное добавление товара в черновик сохраняется суммой (1 + 1 = 2), а не заменой.
#[tokio::test]
async fn new_product_unit_by_owner_only_and_repeat_add_keeps_sum() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let r = refs(&app, &owner).await;
    // Приёмка № 1 с проведённым товаром — до остальных документов (first_receipt ждёт номер 1).
    let (_, sku37, _, _) = first_receipt(&app, &owner, &r).await;
    let body = |version: &Value, article: &str, unit: Option<&str>| {
        let mut b = json!({
            "version": version, "name": "Сапоги", "article": article, "category_id": r.shoes, "type_name": "Сапоги",
            "gender": "female", "season": "winter", "unit_cost": 2_000_000, "sale_price": 3_500_000,
            "sizes": [{ "size_value_id": r.s37, "qty": 1 }]
        });
        if let Some(u) = unit {
            b["unit_code"] = json!(u);
        }
        b
    };

    // Владелец: обувь по категории — «пара», выбрал «шт».
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let doc = id(&d.body["id"]);
    let added = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/products"),
        body(&d.body["version"], "U-1", Some("pcs")),
    )
    .await;
    assert_eq!(added.status, StatusCode::OK, "{:?}", added.body);
    let product = id(&added.body["lines"][0]["product_id"]);
    let card = get(&app, &owner, &format!("/api/v1/catalog/products/{product}")).await;
    assert_eq!(card.body["unit_code"], "pcs");

    // Без выбора — по категории.
    let plain = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/products"),
        body(&added.body["version"], "U-2", None),
    )
    .await;
    assert_eq!(plain.status, StatusCode::OK, "{:?}", plain.body);
    let p2 = plain.body["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["product_id"] != json!(product))
        .map(|l| id(&l["product_id"]))
        .unwrap();
    let card2 = get(&app, &owner, &format!("/api/v1/catalog/products/{p2}")).await;
    assert_eq!(card2.body["unit_code"], "pair");

    // Продавец единицу не выбирает: сервер отказывает, без выбора — можно.
    let sd = post(
        &app,
        &seller,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    assert_eq!(sd.status, StatusCode::OK, "{:?}", sd.body);
    let sdoc = id(&sd.body["id"]);
    let refused = post(&app, &seller, &format!("/api/v1/stock/receipts/{sdoc}/products"), {
        // Без права «видеть себестоимость» закупку не указывают (замечание 132 к b1.6).
        let mut b = body(&sd.body["version"], "U-3", Some("pcs"));
        b["unit_cost"] = Value::Null;
        b
    })
    .await;
    assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", refused.body);
    let allowed = post(&app, &seller, &format!("/api/v1/stock/receipts/{sdoc}/products"), {
        // Без права «видеть себестоимость» закупку не указывают (замечание 132 к b1.6).
        let mut b = body(&sd.body["version"], "U-3", None);
        b["unit_cost"] = Value::Null;
        b
    })
    .await;
    assert_eq!(allowed.status, StatusCode::OK, "{:?}", allowed.body);

    // Повторное добавление существующего товара: строки сохраняются с суммой 1 + 1 = 2.
    let rd = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 1, "unit_cost": 1_000_000 }] }),
    )
    .await;
    let rdoc = id(&rd.body["id"]);
    let saved = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{rdoc}"),
        json!({ "version": rd.body["version"], "doc_date": DATE,
            "lines": [{ "sku_id": sku37, "qty": 2, "unit_cost": 1_000_000 }] }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    assert_eq!(saved.body["total_qty"], 2);
    let again = get(&app, &owner, &format!("/api/v1/stock/documents/{rdoc}")).await;
    assert_eq!(again.body["lines"][0]["qty"], 2);
    t.drop().await;
}

/// Замечание 14 к сборке b1.1: «Обувь Опт» и ««ОБУВЬ  ОПТ»» — один поставщик; тот же БИН — тоже. Предупреждение
/// (409) и «Создать всё равно».
#[tokio::test]
async fn similar_supplier_warns_by_name_and_tax_id() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let body = |name: &str, bin: Option<&str>, anyway: bool| {
        json!({ "name": name, "tax_id": bin, "contact_name": null, "phone": null, "whatsapp": null, "city": null,
            "address": null, "payment_delay_days": null, "delivery_terms": null, "confirm_similar": anyway })
    };
    let first = post(
        &app,
        &owner,
        "/api/v1/catalog/suppliers",
        body("Обувь Север", Some("123456789013"), false),
    )
    .await;
    assert_eq!(first.status, StatusCode::OK, "{:?}", first.body);
    let same_name = post(
        &app,
        &owner,
        "/api/v1/catalog/suppliers",
        body("«ОБУВЬ  север»", None, false),
    )
    .await;
    assert_eq!(same_name.status, StatusCode::CONFLICT, "{:?}", same_name.body);
    assert!(same_name.body["message"].as_str().unwrap().contains("Обувь Север"));
    let same_bin = post(
        &app,
        &owner,
        "/api/v1/catalog/suppliers",
        body("Другая обувь", Some("123456789013"), false),
    )
    .await;
    assert_eq!(same_bin.status, StatusCode::CONFLICT, "{:?}", same_bin.body);
    let anyway = post(
        &app,
        &owner,
        "/api/v1/catalog/suppliers",
        body("«ОБУВЬ  север»", None, true),
    )
    .await;
    assert_eq!(anyway.status, StatusCode::OK, "{:?}", anyway.body);
    // Замечание 71 к b1.2: дубль без приёмок удаляется.
    let dup = id(&anyway.body["id"]);
    let gone = post(
        &app,
        &owner,
        &format!("/api/v1/catalog/suppliers/{dup}/delete"),
        json!({}),
    )
    .await;
    assert_eq!(gone.status, StatusCode::NO_CONTENT, "{:?}", gone.body);
    let other = post(&app, &owner, "/api/v1/catalog/suppliers", body("Сумки Юг", None, false)).await;
    assert_eq!(other.status, StatusCode::OK, "{:?}", other.body);
    // Замечание 59 к b1.2: форма «ТОО», «ИП» и кавычки при сравнении не учитываются.
    let form = post(
        &app,
        &owner,
        "/api/v1/catalog/suppliers",
        body("ТОО \"Сумки Юг\"", None, false),
    )
    .await;
    assert_eq!(form.status, StatusCode::CONFLICT, "{:?}", form.body);
    // Замечание 11 к b1.2: БИН — 12 цифр; телефон 8 701 … приводится к +7 701 ….
    let short = post(
        &app,
        &owner,
        "/api/v1/catalog/suppliers",
        body("Платья Запад", Some("12345"), false),
    )
    .await;
    assert_eq!(short.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", short.body);
    assert!(short.body.to_string().contains("12 цифр"), "{:?}", short.body);
    let mut b = body("Платья Запад", Some("9876 5432 1090"), false);
    b["phone"] = json!("8 701 123 45 67");
    b["whatsapp"] = json!("7011234567");
    let ok = post(&app, &owner, "/api/v1/catalog/suppliers", b).await;
    assert_eq!(ok.status, StatusCode::OK, "{:?}", ok.body);
    assert_eq!(ok.body["tax_id"], json!("987654321090"));
    assert_eq!(ok.body["phone"], json!("+77011234567"));
    assert_eq!(ok.body["whatsapp"], json!("+77011234567"));
    t.drop().await;
}

/// Замечание 1 к сборке b1.2: товар, заведённый в черновике приёмки и убранный «×», не попадает в справочник
/// после проведения — удаляется вместе со своей последней строкой.
#[tokio::test]
async fn draft_product_removed_from_receipt_is_not_published() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let doc = id(&d.body["id"]);
    let card = |version: &Value, article: &str| {
        json!({
            "version": version, "name": "Тест ввода", "article": article, "category_id": r.shoes, "type_name": "Сапоги",
            "gender": "female", "season": "winter", "unit_cost": 1_000_000, "sale_price": 2_000_000,
            "sizes": [{ "size_value_id": r.s37, "qty": 1 }]
        })
    };
    let a = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/products"),
        card(&d.body["version"], "ART-TEST-1"),
    )
    .await;
    assert_eq!(a.status, StatusCode::OK, "{:?}", a.body);
    let b = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/products"),
        card(&a.body["version"], "ART-KEEP-1"),
    )
    .await;
    assert_eq!(b.status, StatusCode::OK, "{:?}", b.body);
    // «×» у строки ART-TEST-1: в черновике остаётся только ART-KEEP-1.
    let keep: Vec<Value> = b.body["lines"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|l| l["article"] == "ART-KEEP-1")
        .map(|l| json!({ "sku_id": l["sku_id"], "qty": l["qty"], "unit_cost": l["unit_cost"], "sale_price": l["sale_price"] }))
        .collect();
    let saved = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}"),
        json!({ "version": b.body["version"], "doc_date": DATE, "lines": keep }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    let posted = post(&app, &owner, &format!("/api/v1/stock/receipts/{doc}/post"), pin(PIN)).await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    let gone = get(&app, &owner, "/api/v1/stock/products?q=ART-TEST-1").await;
    assert_eq!(gone.body.as_array().map(Vec::len), Some(0), "{:?}", gone.body);
    let kept = get(&app, &owner, "/api/v1/stock/products?q=ART-KEEP-1").await;
    assert_eq!(kept.body.as_array().map(Vec::len), Some(1), "{:?}", kept.body);
    t.drop().await;
}

/// Замечания 4, 5, 6, 24 к b1.2: предел цены, переоценка не в ноль, правила дат, закупочная необязательна.
#[tokio::test]
async fn prices_dates_limits_and_optional_cost() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;

    // Даты: будущая и несуществующая — нельзя, год вне 2000–2100 — понятный текст.
    let future = (chrono::Utc::now().date_naive() + chrono::Days::new(5)).to_string();
    for (date, text) in [
        (future.as_str(), "не может быть позже сегодняшней"),
        ("2026-02-30", "такой даты нет"),
        ("1999-12-01", "от 2000 до 2100"),
    ] {
        let d = post(
            &app,
            &owner,
            "/api/v1/stock/receipts",
            json!({ "doc_date": date, "lines": [] }),
        )
        .await;
        assert_eq!(d.status, StatusCode::UNPROCESSABLE_ENTITY, "{date}: {:?}", d.body);
        assert!(d.body.to_string().contains(text), "{date}: {:?}", d.body);
    }

    // Замечание 34: пустой черновик, удалённый при выходе, номер не тратит.
    let empty = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    assert!(empty.body["number"].is_null(), "{:?}", empty.body);
    let gone = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{}/delete", id(&empty.body["id"])),
        json!({}),
    )
    .await;
    assert_eq!(gone.status, StatusCode::NO_CONTENT, "{:?}", gone.body);
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let doc = id(&d.body["id"]);
    let card = |version: &Value, article: &str, cost: Value, price: i64| {
        json!({
            "version": version, "name": "Ботинки", "article": article, "category_id": r.shoes, "type_name": "Ботинки",
            "gender": "female", "season": "winter", "unit_cost": cost, "sale_price": price,
            "sizes": [{ "size_value_id": r.s37, "qty": 1 }]
        })
    };
    let path = format!("/api/v1/stock/receipts/{doc}/products");
    // Цена больше 100 000 000 ₸ за единицу — нельзя.
    let big = post(
        &app,
        &owner,
        &path,
        card(&d.body["version"], "LIM-1", json!(100), 10_000_000_001),
    )
    .await;
    assert_eq!(big.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", big.body);
    assert!(big.body.to_string().contains("100 000 000"), "{:?}", big.body);
    // Закупочная пустая — товар принят, в строке «закупка не указана».
    let ok = post(
        &app,
        &owner,
        &path,
        card(&d.body["version"], "LIM-2", Value::Null, 2_000_000),
    )
    .await;
    assert_eq!(ok.status, StatusCode::OK, "{:?}", ok.body);
    assert_eq!(ok.body["number"].as_i64(), Some(1), "{:?}", ok.body);
    let line = &ok.body["lines"][0];
    assert!(line["unit_cost"].is_null(), "{line:?}");
    assert_eq!(line["cost_unknown"], json!(true), "{line:?}");

    // Замечание 25: «БOTИНКИ» с латинскими O и T находит «Ботинки» — и в товарах, и в списке приёмок.
    let posted = post(&app, &owner, &format!("/api/v1/stock/receipts/{doc}/post"), pin(PIN)).await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    let found = get(
        &app,
        &owner,
        &format!("/api/v1/stock/products?q={}", urlencode("БOTИНКИ")),
    )
    .await;
    assert_eq!(found.body.as_array().map(Vec::len), Some(1), "{:?}", found.body);
    let docs = get(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts?q={}", urlencode("бoтинки")),
    )
    .await;
    assert_eq!(docs.body["count"].as_i64(), Some(1), "{:?}", docs.body);

    // Переоценка: −100 % и ниже, цена 0 — нельзя.
    for body in [
        json!({ "sale_price": 3_500_000, "change_bp": -10_000 }),
        json!({ "sale_price": 3_500_000, "change_bp": -15_000 }),
        json!({ "sale_price": 3_500_000, "new_price": 0 }),
    ] {
        let p = post(&app, &owner, "/api/v1/stock/revaluations/price", body.clone()).await;
        assert_eq!(p.status, StatusCode::UNPROCESSABLE_ENTITY, "{body}: {:?}", p.body);
    }
    t.drop().await;
}

/// Замечание 7 к b1.2: «последняя закупочная» — по дате последней приёмки, от неё наценка; «средняя себестоимость
/// остатка» — отдельно, в карточке и в поиске для переоценки.
#[tokio::test]
async fn last_cost_by_receipt_date_and_average_cost_separately() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    // Приёмка от 02.12: 5 пар по 12 000 ₸. Потом проводят приёмка задним числом (20.11): 2 пары по 15 000 ₸.
    let (_, sku37, _, posted) = first_receipt(&app, &owner, &r).await;
    let product = id(&posted["lines"][0]["product_id"]);
    let old = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": "2026-11-20", "lines": [{ "sku_id": sku37, "qty": 2, "unit_cost": 1_500_000, "sale_price": 2_400_000 }] }),
    )
    .await;
    assert_eq!(old.status, StatusCode::OK, "{:?}", old.body);
    let done = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{}/post", id(&old.body["id"])),
        pin(PIN),
    )
    .await;
    assert_eq!(done.status, StatusCode::OK, "{:?}", done.body);

    let card = get(&app, &owner, &format!("/api/v1/stock/products/{product}/card")).await;
    let b = &card.body;
    assert_eq!(b["last_cost"].as_i64(), Some(1_200_000), "{b:?}");
    assert_eq!(b["markup"].as_i64(), Some(1_200_000), "{b:?}");
    // (5 × 12 000 + 2 × 15 000) / 7 = 12 857,14 ₸.
    assert_eq!(b["avg_cost"].as_i64(), Some(1_285_714), "{b:?}");
    let found = get(&app, &owner, "/api/v1/stock/products?q=BT-001").await;
    let p = &found.body[0];
    assert_eq!(
        (p["last_cost"].as_i64(), p["avg_cost"].as_i64()),
        (Some(1_200_000), Some(1_285_714)),
        "{p:?}"
    );
    t.drop().await;
}

/// Замечания 72, 73 к b1.2: виды списков — на сервере, у каждого сотрудника свои; «Сбросить мои настройки таблиц».
#[tokio::test]
async fn list_views_are_stored_on_server_per_employee() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let (device, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let view = json!({ "order": ["name", "city"], "hidden": ["phone"], "perPage": 50 });
    let saved = post(
        &app,
        &owner,
        "/api/v1/core/prefs",
        json!({ "key": "list.suppliers", "value": view }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::NO_CONTENT, "{:?}", saved.body);
    post(
        &app,
        &owner,
        "/api/v1/core/prefs",
        json!({ "key": "state.receipts", "value": { "period": "month" } }),
    )
    .await;
    post(
        &app,
        &owner,
        "/api/v1/core/prefs",
        json!({ "key": "theme", "value": "dark" }),
    )
    .await;
    let mine = get(&app, &owner, "/api/v1/core/prefs").await;
    assert_eq!(mine.body.as_array().map(Vec::len), Some(3), "{:?}", mine.body);
    assert_eq!(mine.body[0], json!({ "key": "list.suppliers", "value": view }));
    // У продавца своих настроек нет — вид владельца ему не достаётся.
    let other = get(&app, &seller, "/api/v1/core/prefs").await;
    assert_eq!(other.body, json!([]));
    let reset = post(&app, &owner, "/api/v1/core/prefs/reset-tables", json!({})).await;
    assert_eq!(reset.status, StatusCode::NO_CONTENT, "{:?}", reset.body);
    let left = get(&app, &owner, "/api/v1/core/prefs").await;
    assert_eq!(left.body, json!([{ "key": "theme", "value": "dark" }]));
    post(
        &app,
        &owner,
        "/api/v1/core/prefs",
        json!({ "key": "theme", "value": null }),
    )
    .await;
    assert_eq!(get(&app, &owner, "/api/v1/core/prefs").await.body, json!([]));

    // Замечание 74: журнал уходит на сервер без телефонов и e-mail; больше 512 КБ — нельзя.
    let log = json!({ "app_version": "0.1.0-b1.3", "platform": "macos", "body": "ошибка 409 приёмка № 3\nтелефон +7 701 123 45 67, owner@demo.test" });
    let by_device = |path: &'static str, body: Option<Value>| {
        let app = app.clone();
        let device = device.clone();
        async move {
            call(
                &app,
                if body.is_some() { "POST" } else { "GET" },
                path,
                &[("x-device-token", &device)],
                body,
            )
            .await
        }
    };
    let sent = by_device("/api/v1/core/support/logs", Some(log)).await;
    assert_eq!(sent.status, StatusCode::NO_CONTENT, "{:?}", sent.body);
    let mut conn = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let body: String = sqlx::query_scalar("SELECT body FROM support_logs")
        .fetch_one(&mut *conn)
        .await
        .unwrap();
    drop(conn);
    assert!(
        body.contains("ошибка 409 приёмка № 3") && !body.contains("701") && !body.contains("owner@"),
        "{body}"
    );
    let big = json!({ "app_version": "x", "platform": "x", "body": "а".repeat(300_000) });
    assert_eq!(
        by_device("/api/v1/core/support/logs", Some(big)).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        by_device("/api/v1/core/support", None).await.body,
        json!({ "whatsapp": null })
    );
    // Замечание 38 к b1.3: «Отвязать этот компьютер» — токен больше не действует.
    assert_eq!(
        by_device("/api/v1/core/devices/unlink", Some(json!({}))).await.status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        by_device("/api/v1/core/support", None).await.status,
        StatusCode::UNAUTHORIZED
    );
    t.drop().await;
}

/// «Числа и округление» (ADR-0033): без тиынов цена с тиынами — ошибка; цена по проценту — с шагом магазина.
#[tokio::test]
async fn number_settings_tiyn_and_revalue_step() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let n = get(&app, &owner, "/api/v1/core/settings/numbers").await;
    assert_eq!(
        n.body,
        json!({ "tiyn": true, "price_decimals": 2, "percent_decimals": 2, "revalue_step": 100 })
    );
    // По умолчанию тиыны можно: 12 345,67 ₸.
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let card = |version: &Value, article: &str, price: i64| {
        json!({
            "version": version, "name": "Туфли", "article": article, "category_id": r.shoes, "type_name": "Туфли",
            "gender": "female", "season": "all", "unit_cost": null, "sale_price": price,
            "sizes": [{ "size_value_id": r.s37, "qty": 1 }]
        })
    };
    let path = format!("/api/v1/stock/receipts/{}/products", id(&d.body["id"]));
    let ok = post(&app, &owner, &path, card(&d.body["version"], "N-1", 1_234_567)).await;
    assert_eq!(ok.status, StatusCode::OK, "{:?}", ok.body);
    let set = post(
        &app,
        &owner,
        "/api/v1/core/settings/numbers",
        json!({ "tiyn": false, "percent_decimals": 1, "revalue_step": 10000 }),
    )
    .await;
    assert_eq!(set.status, StatusCode::OK, "{:?}", set.body);
    let bad = post(&app, &owner, &path, card(&ok.body["version"], "N-2", 1_234_567)).await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", bad.body);
    assert!(bad.body.to_string().contains("в целых тенге"), "{:?}", bad.body);
    // −15 % от 35 000 = 29 750 → шаг 100 ₸ → 29 800.
    let p = post(
        &app,
        &owner,
        "/api/v1/stock/revaluations/price",
        json!({ "sale_price": 3_500_000, "change_bp": -1500 }),
    )
    .await;
    assert_eq!(p.body["new_price"].as_i64(), Some(2_980_000), "{:?}", p.body);
    let wrong = post(
        &app,
        &owner,
        "/api/v1/core/settings/numbers",
        json!({ "tiyn": true, "percent_decimals": 3, "revalue_step": 100 }),
    )
    .await;
    assert_eq!(wrong.status, StatusCode::UNPROCESSABLE_ENTITY);
    // 310: один знак у цены — 12 345,6 ₸ можно, 12 345,67 ₸ — нет (ADR-0044 п. 2).
    let one = post(
        &app,
        &owner,
        "/api/v1/core/settings/numbers",
        json!({ "tiyn": true, "price_decimals": 1, "percent_decimals": 2, "revalue_step": 100 }),
    )
    .await;
    assert_eq!(one.body["price_decimals"], 1, "{:?}", one.body);
    let n = get(&app, &owner, "/api/v1/core/settings/numbers").await;
    assert_eq!(n.body["price_decimals"], 1);
    let ok1 = post(&app, &owner, &path, card(&ok.body["version"], "N-3", 1_234_560)).await;
    assert_eq!(ok1.status, StatusCode::OK, "{:?}", ok1.body);
    let bad1 = post(&app, &owner, &path, card(&ok1.body["version"], "N-4", 1_234_567)).await;
    assert_eq!(bad1.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", bad1.body);
    assert!(bad1.body.to_string().contains("1 знака"), "{:?}", bad1.body);
    t.drop().await;
}

/// «Отвязать этот компьютер» из меню магазина — только PIN-кодом владельца (замечание 5 к b1.5).
#[tokio::test]
async fn unlink_device_needs_owner_pin() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let wrong = post(&app, &owner, "/api/v1/auth/devices/unlink", pin("0000")).await;
    assert_eq!(wrong.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", wrong.body);
    let no_pin = post(
        &app,
        &owner,
        "/api/v1/auth/devices/unlink",
        json!({ "confirmation": null }),
    )
    .await;
    assert_ne!(no_pin.status, StatusCode::NO_CONTENT, "{:?}", no_pin.body);
    let ok = post(&app, &owner, "/api/v1/auth/devices/unlink", pin(PIN)).await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    // Компьютер отключён на сервере.
    let mut conn = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let revoked: i64 = sqlx::query_scalar("SELECT count(*) FROM devices WHERE revoked_at IS NOT NULL")
        .fetch_one(&mut *conn)
        .await
        .unwrap();
    drop(conn);
    assert_eq!(revoked, 1);
    t.drop().await;
}

/// «Настройки › Компания › Магазин и регион» (замечание 36 к b1.6): страна и валюта — из пакета страны, БИН
/// проверяется, правка — по праву «Компания».
#[tokio::test]
async fn company_settings_region_from_country_pack() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let c = get(&app, &owner, "/api/v1/core/company").await;
    assert_eq!(c.status, StatusCode::OK, "{:?}", c.body);
    assert_eq!(
        (
            c.body["region"]["currency_code"].as_str(),
            c.body["region"]["currency_sign"].as_str()
        ),
        (Some("KZT"), Some("₸"))
    );
    let bad = post(
        &app,
        &owner,
        "/api/v1/core/company",
        json!({ "name": "Обувь", "tax_id": "123456789012", "address": null, "timezone": "Asia/Almaty" }),
    )
    .await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", bad.body);
    let ok = post(
        &app,
        &owner,
        "/api/v1/core/company",
        json!({ "name": "Обувь на Абая", "tax_id": "123456789013", "address": "Алматы, Абая 1", "timezone": "Asia/Almaty" }),
    )
    .await;
    assert_eq!(ok.status, StatusCode::OK, "{:?}", ok.body);
    assert_eq!(
        (ok.body["name"].as_str(), ok.body["tax_id"].as_str()),
        (Some("Обувь на Абая"), Some("123456789013"))
    );
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let denied = post(
        &app,
        &seller,
        "/api/v1/core/company",
        json!({ "name": "X", "tax_id": "123456789013", "address": null, "timezone": "Asia/Almaty" }),
    )
    .await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN);
    t.drop().await;
}

/// Замечание 234 к b1.8: старый БИН, не проходящий проверку, не блокирует «Компанию» — пол и адрес
/// сохраняются, пока БИН не меняют; новый неверный БИН — ошибка. Демо-набор — с верным БИН.
#[tokio::test]
async fn old_invalid_tax_id_does_not_block_company() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let c = get(&app, &owner, "/api/v1/core/company").await;
    assert_eq!(c.body["tax_id"].as_str(), Some("260040000011"));
    // Магазин с опечаткой в старых данных.
    sqlx::query("UPDATE tenants SET tax_id = '000000000000' WHERE id = $1")
        .bind(s.tenant_id)
        .execute(&t.owner)
        .await
        .unwrap();
    let kept = post(
        &app,
        &owner,
        "/api/v1/core/company",
        json!({ "name": "Демо", "tax_id": "000000000000", "address": "ул. Абая, 1", "timezone": "Asia/Almaty", "new_product_gender": "female" }),
    )
    .await;
    assert_eq!(kept.status, StatusCode::OK, "{:?}", kept.body);
    assert_eq!(
        (
            kept.body["new_product_gender"].as_str(),
            kept.body["address"].as_str(),
            kept.body["tax_id"].as_str()
        ),
        (Some("female"), Some("ул. Абая, 1"), Some("000000000000"))
    );
    let changed = post(
        &app,
        &owner,
        "/api/v1/core/company",
        json!({ "name": "Демо", "tax_id": "060240000018", "address": null, "timezone": "Asia/Almaty" }),
    )
    .await;
    assert_eq!(changed.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", changed.body);
    // 234 / 305: демо-магазин с нулевым БИН получает верный БИН миграцией, с записью в журнал.
    sqlx::raw_sql(include_str!(
        "../../../crates/modules/core/migrations/100007_demo_tax_id.up.sql"
    ))
    .execute(&t.owner)
    .await
    .unwrap();
    let c = get(&app, &owner, "/api/v1/core/company").await;
    assert_eq!(c.body["tax_id"].as_str(), Some("260040000011"));
    let logged: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_log WHERE entity = 'tenants' AND entity_id = $1 AND comment LIKE 'Демо-БИН%'",
    )
    .bind(s.tenant_id)
    .fetch_one(&t.owner)
    .await
    .unwrap();
    assert_eq!(logged, 1);
    t.drop().await;
}

/// «Компания» (ТЗ 6.2; ADR-0068): контакты, часы работы и реквизиты; продавцу реквизиты не видны.
#[tokio::test]
async fn company_contacts_and_requisites() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let path = "/api/v1/core/company/details";
    assert_eq!(get(&app, &seller, path).await.status, StatusCode::FORBIDDEN);
    let good = json!({
        "city": " Степногорск ", "phone": "8 701 000 00 00", "whatsapp": "", "instagram": "https://instagram.com/my_shop/",
        "work_hours": { "from": "10:00", "to": "20:00", "days_off": ["sun"] },
        "legal_form": "kz_too", "legal_name": "ТОО «Демо»", "vat_payer": true, "vat_rate_bp": 1600,
        "bank_name": "Банк", "iban": "kz86 125k zt50 0410 0100", "bic": "HSBKKZKX"
    });
    let saved = post(&app, &owner, path, good.clone()).await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    let now = get(&app, &owner, path).await.body;
    assert_eq!(now, saved.body);
    assert_eq!(now["city"], "Степногорск");
    assert_eq!(now["phone"], "+77010000000");
    assert!(now["whatsapp"].is_null());
    assert_eq!(now["instagram"], "my_shop");
    assert_eq!(now["work_hours"]["days_off"], json!(["sun"]));
    assert_eq!(now["vat_rate_bp"], 1600);
    assert_eq!(now["iban"], "KZ86125KZT5004100100");
    // Шапка чека нужна и продавцу (замечание 559): часы и контакты — без банковских реквизитов.
    let head = get(&app, &seller, "/api/v1/core/company").await.body;
    assert_eq!(head["work_hours"], now["work_hours"]);
    assert_eq!((&head["phone"], &head["instagram"]), (&now["phone"], &now["instagram"]));
    assert!(head.get("iban").is_none());
    // Ошибка не сохраняет ничего.
    for (key, bad) in [
        ("city", json!(" ")),
        ("legal_form", json!("es_sl")),
        ("vat_rate_bp", json!(null)),
        ("iban", json!("KZ86125KZT5004100101")),
        // 590, 591: чужая страна, ставка выше основной, пустое наименование.
        ("iban", json!("DE89370400440532013000")),
        ("phone", json!("+7 916 123 45 67")),
        ("vat_rate_bp", json!(10_000)),
        ("legal_name", json!("")),
        ("bic", json!("123")),
        ("work_hours", json!({ "from": "10", "to": "20:00", "days_off": [] })),
    ] {
        let mut b = good.clone();
        b[key] = bad;
        let r = post(&app, &owner, path, b).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{key}: {:?}", r.body);
    }
    assert_eq!(get(&app, &owner, path).await.body, now);
    // Значения, записанные до этих правил, не мешают менять остальное.
    sqlx::raw_sql(
        "UPDATE stores SET phone = '+79161234567'; UPDATE tenants SET vat_rate = 100, legal_name = '', timezone = 'Asia/Oral'",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    let mut old = get(&app, &owner, path).await.body;
    old["city"] = json!("Алматы");
    let r = post(&app, &owner, path, old).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let mut c = get(&app, &owner, "/api/v1/core/company").await.body;
    assert_eq!(c["region"]["timezones"], json!(["Asia/Almaty"]));
    c["address"] = json!("ул. Абая, 1");
    let r = post(&app, &owner, "/api/v1/core/company", c.clone()).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    c["timezone"] = json!("Asia/Aqtau");
    let r = post(&app, &owner, "/api/v1/core/company", c).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY);
    t.drop().await;
}

/// Логотип магазина (ADR-0089): меняет только право «Компания», виден всем вошедшим; без картинки — убирается целиком.
#[tokio::test]
async fn company_logo_is_saved_and_seen_by_everyone() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let (path, me) = ("/api/v1/core/company/logo", "/api/v1/auth/me");
    assert!(get(&app, &seller, me).await.body["store_logo"].is_null());
    let mut ids = Vec::new();
    for (mime, bytes) in [("image/png", b"round".as_slice()), ("image/webp", b"source".as_slice())] {
        let r = common::call_raw(&app, "POST", "/api/v1/core/files", &owner, mime, bytes.to_vec()).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        ids.push(r.body["id"].clone());
    }
    let good = json!({ "logo_file_id": ids[0], "source_file_id": ids[1],
        "crop": { "scale": 12_500, "x": -300, "y": 0, "background": "#ffffff" } });
    assert_eq!(
        post(&app, &seller, path, good.clone()).await.status,
        StatusCode::FORBIDDEN
    );
    let saved = post(&app, &owner, path, good.clone()).await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    assert_eq!(get(&app, &owner, path).await.body, good);
    assert_eq!(get(&app, &seller, me).await.body["store_logo"], ids[0]);
    // Чужой файл, нулевой кадр и цвет не из набора знаков не сохраняются.
    for (key, bad) in [
        ("logo_file_id", json!(uuid::Uuid::now_v7())),
        ("source_file_id", json!(uuid::Uuid::now_v7())),
        ("crop", json!({ "scale": 0, "x": 0, "y": 0, "background": "#ffffff" })),
        ("crop", json!({ "scale": 1, "x": 0, "y": 0, "background": "url(x)" })),
    ] {
        let mut b = good.clone();
        b[key] = bad;
        let r = post(&app, &owner, path, b).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{key}: {:?}", r.body);
    }
    assert_eq!(get(&app, &owner, path).await.body, good);
    // Анимация и шрифт запуска: до выбора — «Росчерк» и обычный; кода не из списка сервер не берёт.
    let look = "/api/v1/core/company/look";
    let first = json!({ "animation": "stroke", "font": "inter" });
    assert_eq!(get(&app, &seller, me).await.body["store_look"], first);
    let chosen = json!({ "animation": "flower", "font": "lobster" });
    assert_eq!(
        post(&app, &seller, look, chosen.clone()).await.status,
        StatusCode::FORBIDDEN
    );
    assert_eq!(post(&app, &owner, look, chosen.clone()).await.body, chosen);
    let unknown = json!({ "animation": "pulse", "font": "arial" });
    assert_eq!(
        post(&app, &owner, look, unknown).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(get(&app, &seller, me).await.body["store_look"], chosen);
    let mut none = good.clone();
    none["logo_file_id"] = json!(null);
    let removed = post(&app, &owner, path, none).await;
    assert_eq!(
        removed.body,
        json!({ "logo_file_id": null, "source_file_id": null, "crop": null })
    );
    assert!(get(&app, &seller, me).await.body["store_logo"].is_null());
    t.drop().await;
}

/// Замечание 132 к b1.6 (ТЗ §5.2): у продавца нет «видеть себестоимость» — сервер не отдаёт закупку ни в одном
/// ответе склада (черновик и проведённая приёмка, списки, карточка, поиск, поставщики), а сохранение продавцом не
/// стирает закупку, которую указал владелец.
#[tokio::test]
async fn seller_never_gets_purchase_cost() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let r = refs(&app, &owner).await;
    let (posted_doc, sku37, _, posted) = first_receipt(&app, &owner, &r).await;
    let product = posted["lines"][0]["product_id"].as_str().unwrap().to_owned();

    // Черновик — у продавца, закупку дописывает владелец (замечания 133, 134 к b1.6).
    let mine = post(
        &app,
        &seller,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 2, "unit_cost": 1_100_000 }] }),
    )
    .await;
    assert_eq!(mine.status, StatusCode::OK, "{:?}", mine.body);
    let doc = id(&mine.body["id"]);
    // Закупка продавца не принимается.
    let by_owner = get(&app, &owner, &format!("/api/v1/stock/documents/{doc}")).await;
    assert!(by_owner.body["lines"][0]["unit_cost"].is_null(), "{:?}", by_owner.body);
    let priced = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}"),
        json!({ "version": by_owner.body["version"], "doc_date": DATE,
            "lines": [{ "sku_id": sku37, "qty": 2, "unit_cost": 1_100_000 }] }),
    )
    .await;
    assert_eq!(priced.status, StatusCode::OK, "{:?}", priced.body);

    let no_cost = |v: &Value, what: &str| {
        assert!(v["total_cost"].is_null(), "{what}: {v:?}");
        assert!(v["markup_bp"].is_null(), "{what}: {v:?}");
        for l in v["lines"].as_array().unwrap() {
            assert!(l["unit_cost"].is_null(), "{what}: {l:?}");
            assert!(l["amount"].is_null(), "{what}: {l:?}");
            assert!(l["cost_amount"].is_null(), "{what}: {l:?}");
            assert_eq!(l["cost_unknown"], json!(false), "{what}: {l:?}");
        }
    };
    let draft = get(&app, &seller, &format!("/api/v1/stock/documents/{doc}")).await;
    assert_eq!(draft.status, StatusCode::OK);
    assert_eq!(draft.body["editable"], json!(true));
    no_cost(&draft.body, "черновик");
    let done = get(&app, &seller, &format!("/api/v1/stock/documents/{posted_doc}")).await;
    no_cost(&done.body, "проведённый");

    // Продавец сохраняет свой черновик — закупка владельца остаётся.
    let saved = post(
        &app,
        &seller,
        &format!("/api/v1/stock/receipts/{doc}"),
        json!({ "version": draft.body["version"], "doc_date": DATE,
            "lines": [{ "sku_id": sku37, "qty": 3, "unit_cost": 100 }] }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    no_cost(&saved.body, "после сохранения");
    let by_owner = get(&app, &owner, &format!("/api/v1/stock/documents/{doc}")).await;
    assert_eq!(by_owner.body["lines"][0]["unit_cost"], json!(1_100_000));
    assert_eq!(by_owner.body["lines"][0]["qty"], json!(3));

    // Чужой черновик (владельца) продавец видит, но не правит и не удаляет (замечание 134 к b1.6).
    let foreign = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 1, "unit_cost": 1_000_000 }] }),
    )
    .await;
    let fid = id(&foreign.body["id"]);
    let seen = get(&app, &seller, &format!("/api/v1/stock/documents/{fid}")).await;
    assert_eq!(
        (seen.status, seen.body["editable"].clone()),
        (StatusCode::OK, json!(false))
    );
    let edit = post(
        &app,
        &seller,
        &format!("/api/v1/stock/receipts/{fid}"),
        json!({ "version": foreign.body["version"], "doc_date": DATE, "lines": [] }),
    )
    .await;
    assert_eq!(edit.status, StatusCode::FORBIDDEN, "{:?}", edit.body);
    let del = post(
        &app,
        &seller,
        &format!("/api/v1/stock/receipts/{fid}/delete"),
        json!({}),
    )
    .await;
    assert_eq!(del.status, StatusCode::FORBIDDEN, "{:?}", del.body);
    let owner_view = get(&app, &owner, &format!("/api/v1/stock/documents/{doc}")).await;
    assert_eq!(owner_view.body["editable"], json!(true));

    // Новый товар с закупкой от продавца — нельзя; без закупки — можно.
    let card = |cost: Value, article: &str| {
        json!({
            "version": saved.body["version"], "name": "Кеды", "article": article, "category_id": r.shoes,
            "type_name": "Кеды", "gender": "female", "season": "summer", "unit_cost": cost, "sale_price": 2_000_000,
            "sizes": [{ "size_value_id": r.s37, "qty": 1 }]
        })
    };
    let with_cost = post(
        &app,
        &seller,
        &format!("/api/v1/stock/receipts/{doc}/products"),
        card(json!(900_000), "KD-1"),
    )
    .await;
    assert_eq!(
        with_cost.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{:?}",
        with_cost.body
    );
    let without = post(
        &app,
        &seller,
        &format!("/api/v1/stock/receipts/{doc}/products"),
        card(Value::Null, "KD-1"),
    )
    .await;
    assert_eq!(without.status, StatusCode::OK, "{:?}", without.body);
    no_cost(&without.body, "новый товар");

    // Списки, карточка, поиск, поставщики.
    let receipts = get(&app, &seller, "/api/v1/stock/receipts").await;
    assert!(
        receipts.body["total_cost"].is_null() && receipts.body["draft_cost"].is_null(),
        "{:?}",
        receipts.body
    );
    for row in receipts.body["rows"].as_array().unwrap() {
        assert!(row["total_cost"].is_null(), "{row:?}");
    }
    let writeoffs = get(&app, &seller, "/api/v1/stock/writeoffs").await;
    assert!(writeoffs.body["total_cost"].is_null(), "{:?}", writeoffs.body);
    let screen = get(&app, &seller, &format!("/api/v1/stock/products/{product}/card")).await;
    assert_eq!(screen.status, StatusCode::OK, "{:?}", screen.body);
    assert!(
        screen.body["avg_cost"].is_null() && screen.body["last_cost"].is_null(),
        "{:?}",
        screen.body
    );
    assert_eq!(screen.body["batches"], json!([]));
    let found = get(&app, &seller, "/api/v1/stock/products?q=BT-001").await;
    assert!(
        found.body[0]["last_cost"].is_null() && found.body[0]["avg_cost"].is_null(),
        "{:?}",
        found.body
    );
    let suppliers = get(&app, &seller, "/api/v1/stock/suppliers").await;
    assert!(suppliers.body["year_cost"].is_null(), "{:?}", suppliers.body);
    t.drop().await;
}

/// Поля закупки и себестоимости: без права «видеть себестоимость» — пусто или нет вовсе (замечание 132 к b1.6).
const COST_KEYS: [&str; 10] = [
    "unit_cost",
    "avg_cost",
    "last_cost",
    "total_cost",
    "cost_amount",
    "markup",
    "markup_bp",
    "year_cost",
    "draft_cost",
    "cost",
];

/// Все места в ответе, где видна закупка: «путь = значение».
fn cost_leaks(v: &Value, at: &str, out: &mut Vec<String>) {
    match v {
        Value::Object(m) => {
            // Документ приёмки и списания: «сумма» строки — это закупка или себестоимость.
            let cost_lines = m
                .get("doc_type")
                .and_then(Value::as_str)
                .is_some_and(|t| t == "receipt" || t == "writeoff");
            for (k, x) in m {
                let here = format!("{at}.{k}");
                let empty = x.is_null() || x == &json!([]) || x == &json!(false);
                if (COST_KEYS.contains(&k.as_str()) || k == "batches" || k == "cost_unknown") && !empty {
                    out.push(format!("{here} = {x}"));
                }
                if cost_lines && k == "lines" {
                    for (i, l) in x.as_array().into_iter().flatten().enumerate() {
                        if !l["amount"].is_null() {
                            out.push(format!("{here}[{i}].amount = {}", l["amount"]));
                        }
                    }
                }
                cost_leaks(x, &here, out);
            }
        }
        Value::Array(a) => {
            for (i, x) in a.iter().enumerate() {
                cost_leaks(x, &format!("{at}[{i}]"), out);
            }
        }
        _ => {}
    }
}

/// Замечание 132 к b1.6: тест сам обходит ВСЕ маршруты склада и каталога из `platform::Routes` (новый маршрут попадает
/// под проверку без правки теста). Продавец: маршрут по праву, которого у него нет, — 403 «нет прав»; доступный
/// GET-маршрут отвечает без закупки и себестоимости (документы всех видов, история, этикетки, поиск, виды, справочники);
/// проверка строк Excel перед загрузкой — тоже без закупки.
#[tokio::test]
async fn every_stock_route_hides_cost_from_seller() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let r = refs(&app, &owner).await;
    let (posted_doc, sku37, _, posted) = first_receipt(&app, &owner, &r).await;
    let product = posted["lines"][0]["product_id"].as_str().unwrap().to_owned();
    // Документы всех видов: черновик приёмки продавца, проведённое списание, черновик переоценки владельца.
    let draft = post(
        &app,
        &seller,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 1 }] }),
    )
    .await;
    assert_eq!(draft.status, StatusCode::OK, "{:?}", draft.body);
    let w = post(
        &app,
        &owner,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 1, "reason_id": r.writeoff_reason }] }),
    )
    .await;
    assert_eq!(w.status, StatusCode::OK, "{:?}", w.body);
    let wp = post(
        &app,
        &owner,
        &format!("/api/v1/stock/writeoffs/{}/post", w.body["id"].as_str().unwrap()),
        pin(PIN),
    )
    .await;
    assert_eq!(wp.status, StatusCode::OK, "{:?}", wp.body);
    let rv = post(
        &app,
        &owner,
        "/api/v1/stock/revaluations",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "new_price": 2_000_000, "reason_id": r.revalue_reason }] }),
    )
    .await;
    assert_eq!(rv.status, StatusCode::OK, "{:?}", rv.body);
    let docs = [id(&draft.body["id"]), posted_doc, id(&w.body["id"]), id(&rv.body["id"])];
    let places = get(&app, &owner, "/api/v1/stock/places").await.body;
    let place = places["rows"][0]["place"]["id"].as_str().map(str::to_owned);
    let suppliers = get(&app, &owner, "/api/v1/stock/suppliers").await.body;
    let supplier = suppliers["rows"][0]["supplier"]["id"].as_str().map(str::to_owned);
    let barcode = get(&app, &owner, &format!("/api/v1/catalog/products/{product}"))
        .await
        .body["skus"][0]["barcodes"][0]["code"]
        .as_str()
        .unwrap_or("0000")
        .to_owned();

    let me = get(&app, &seller, "/api/v1/auth/me").await.body;
    let mine: Vec<String> = me["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p.as_str().unwrap().to_owned())
        .collect();
    assert!(!mine.iter().any(|p| p == "stock.products.view_cost"), "{mine:?}");

    // Подстановка параметров пути: каждый документ, товар, место, поставщик, штрихкод.
    let expand = |path: &str| -> Vec<String> {
        if path.contains("{product_id}") {
            return vec![
                path.replace("{id}", &docs[0].to_string())
                    .replace("{product_id}", &product),
            ];
        }
        if path.contains("{code}") {
            return vec![path.replace("{code}", &barcode)];
        }
        if !path.contains("{id}") {
            return vec![path.to_owned()];
        }
        let ids: Vec<String> = if path.starts_with("/products") {
            vec![product.clone()]
        } else if path.starts_with("/places") || path.starts_with("/locations") {
            place.clone().into_iter().collect()
        } else if path.starts_with("/suppliers") {
            supplier.clone().into_iter().collect()
        } else {
            docs.iter().map(Uuid::to_string).collect()
        };
        ids.iter().map(|x| path.replace("{id}", x)).collect()
    };
    // Запросы с параметрами: поиск, списки с итогами, этикетки по размерам.
    let query = |path: &str| -> &'static str {
        match path {
            "/products" => "?q=BT",
            "/labels" => "",
            _ => "",
        }
    };

    let mut leaks = Vec::new();
    let mut checked = 0;
    for (prefix, specs) in [
        ("/api/v1/stock", module_stock::routes().specs().to_vec()),
        ("/api/v1/catalog", module_catalog::routes().specs().to_vec()),
    ] {
        for spec in specs {
            let allowed = match spec.access {
                platform::Access::Permission(p) => mine.iter().any(|c| c == p.code()),
                _ => true,
            };
            for path in expand(&spec.path) {
                let mut url = format!("{prefix}{path}{}", query(&spec.path));
                if spec.path == "/labels" {
                    url = format!("{prefix}/labels?skus={sku37}");
                }
                let resp = if spec.method == "GET" {
                    get(&app, &seller, &url).await
                } else if allowed {
                    // Изменяющие маршруты продавца проверяются своими тестами; здесь — только «нет прав».
                    continue;
                } else {
                    post(&app, &seller, &url, json!({})).await
                };
                if !allowed {
                    assert_eq!(
                        resp.status,
                        StatusCode::FORBIDDEN,
                        "{} {url}: продавцу нет прав",
                        spec.method
                    );
                    continue;
                }
                assert_ne!(resp.status, StatusCode::FORBIDDEN, "GET {url}: право есть");
                assert!(resp.status.as_u16() < 500, "GET {url}: {:?}", resp.body);
                if resp.status == StatusCode::OK {
                    checked += 1;
                    cost_leaks(&resp.body, &url, &mut leaks);
                }
            }
        }
    }
    assert!(checked >= 20, "проверено ответов: {checked}");

    // Проверка строк Excel перед загрузкой: закупка из файла продавцу не показывается и не принимается.
    let row = json!({ "line": 2, "article": "XL-1", "name": "Кеды тест", "category": "Обувь", "product_type": "Кеды",
        "gender": "", "season": "", "color": "", "brand": "", "material": "", "country": "", "attributes": [],
        "sizes": "37", "cost": "9000", "price": "20000", "barcode": "" });
    let checked_rows = post(
        &app,
        &seller,
        &format!("/api/v1/stock/receipts/{}/import/check", docs[0]),
        json!({ "rows": [row] }),
    )
    .await;
    assert_eq!(checked_rows.status, StatusCode::OK, "{:?}", checked_rows.body);
    cost_leaks(&checked_rows.body, "import/check", &mut leaks);
    assert!(leaks.is_empty(), "закупка видна продавцу:\n{}", leaks.join("\n"));
    t.drop().await;
}

/// Замечания 214–217 к b1.7: цена 0 и больше 100 млн — ошибки; все ошибки строки — списком; строка из пробелов —
/// пропускается молча.
#[tokio::test]
async fn excel_check_price_limits_all_errors_and_blank_rows() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let doc = id(&d.body["id"]);
    let row = |line: i32, article: &str, sizes: &str, cost: &str, price: &str, gender: &str, season: &str| {
        json!({ "line": line, "article": article, "name": format!("Модель {line}"), "category": "Обувь",
            "product_type": "", "gender": gender, "season": season, "color": "", "brand": "", "material": "",
            "country": "", "attributes": [], "sizes": sizes, "cost": cost, "price": price, "barcode": "" })
    };
    let rows = vec![
        row(2, "Z-1", "37", "", "0", "", ""),
        row(3, "Z-2", "37", "", "999 999 999", "", ""),
        row(4, "Z-3", "37×0, 38×1000", "30000", "20000", "космос", "Межсезон"),
        json!({ "line": 5, "article": "   ", "name": "  ", "category": " ", "product_type": "", "gender": " ",
            "season": " ", "color": "", "brand": "", "material": "", "country": "", "attributes": [], "sizes": "  ",
            "cost": " ", "price": "  ", "barcode": "" }),
    ];
    let c = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/import/check"),
        json!({ "rows": rows }),
    )
    .await;
    assert_eq!(c.status, StatusCode::OK, "{:?}", c.body);
    let list = c.body["rows"].as_array().unwrap();
    let line = |n: i64| list.iter().find(|x| x["line"] == n).cloned();
    // 214, 215: цена 0 и 999 999 999 — ошибки, а не «готово».
    assert_eq!(line(2).unwrap()["error"], "Цена продажи должна быть больше нуля");
    assert_eq!(line(3).unwrap()["error"], "Цена продажи — не больше 100 000 000 ₸");
    // 216: все ошибки строки — полностью.
    let errs: Vec<String> = serde_json::from_value(line(4).unwrap()["errors"].clone()).unwrap();
    assert!(errs.len() >= 3, "{errs:?}");
    assert!(errs.iter().any(|e| e.starts_with("Пол «космос»")), "{errs:?}");
    assert!(errs.iter().any(|e| e.starts_with("Сезон «Межсезон»")), "{errs:?}");
    assert!(
        errs.iter().any(|e| e.contains("1000") || e.contains("от 1 до 999")),
        "{errs:?}"
    );
    // 217: строка из пробелов — без ошибки «Нет артикула», её нет в проверке.
    assert!(line(5).is_none(), "{:?}", line(5));
    assert_eq!(c.body["errors"].as_i64(), Some(3));
}

/// ADR-0036 п. 6 (замечание 204 к b1.7): после отмены проведения документ — черновик; удаляется корзиной, как любой,
/// удаление — в журнале действий; движения и сторно отменённого проведения остаются.
#[tokio::test]
async fn unposted_receipt_is_a_draft_and_can_be_deleted() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let auth = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &auth).await;
    let (receipt, sku37, _, _) = first_receipt(&app, &auth, &r).await;
    let un = post(
        &app,
        &auth,
        &format!("/api/v1/stock/documents/{receipt}/unpost"),
        json!({ "confirmation": { "by": "pin", "pin": PIN }, "reason": "ошибка в количестве" }),
    )
    .await;
    assert_eq!(un.status, StatusCode::OK, "{:?}", un.body);
    assert_eq!(un.body["status"], "draft");
    let del = post(
        &app,
        &auth,
        &format!("/api/v1/stock/receipts/{receipt}/delete"),
        json!({}),
    )
    .await;
    assert_eq!(del.status, StatusCode::NO_CONTENT, "{:?}", del.body);
    assert_eq!(
        get(&app, &auth, &format!("/api/v1/stock/documents/{receipt}"))
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM audit_log WHERE entity_id = $1 AND action = 'delete' AND (diff->>'was_posted')::boolean",
            receipt
        )
        .await,
        1
    );
    // Учёт не меняется: остаток после отмены — ноль, движения и сторно на месте.
    assert_eq!(balance(&t, &s, sku37).await, (0, 0));
    assert_eq!(
        scalar(&t, &s, "SELECT count(*) FROM stock_moves WHERE source_id = $1", receipt).await,
        4
    );
}

/// ADR-0036 п. 7 (замечание 212 к b1.7): место — у каждого размера; в карточке правится у размера, в списке —
/// всем размерам выбранных товаров; «Места хранения» считают товары по местам размеров.
#[tokio::test]
async fn place_is_per_size_card_and_bulk() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let (_, sku37, sku38, posted) = first_receipt(&app, &owner, &r).await;
    let product = id(&posted["lines"][0]["product_id"]);
    // В демо-наборе мест нет — два места в своей зоне.
    let zone = post(
        &app,
        &owner,
        "/api/v1/catalog/locations/zones",
        json!({ "letter": "A", "name": "Торговый зал" }),
    )
    .await;
    let zone_id = id(&zone.body["id"]);
    let mut places = Vec::new();
    for rack in [1, 2] {
        let l = post(
            &app,
            &owner,
            "/api/v1/catalog/locations",
            json!({ "zone_id": zone_id, "rack": rack, "shelf": null, "description": null }),
        )
        .await;
        assert_eq!(l.status, StatusCode::OK, "{:?}", l.body);
        places.push(id(&l.body["id"]));
    }
    let (a, b) = (places[0], places[1]);

    // Карточка: место только у 37.
    let one = post(
        &app,
        &owner,
        &format!("/api/v1/stock/products/{product}/sizes/{sku37}/location"),
        json!({ "location_id": a }),
    )
    .await;
    assert_eq!(one.status, StatusCode::OK, "{:?}", one.body);
    let at = |body: &Value, sku: Uuid| {
        body["sizes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|z| id(&z["sku_id"]) == sku)
            .unwrap()["location_id"]
            .clone()
    };
    assert_eq!(at(&one.body, sku37), json!(a));
    assert_ne!(at(&one.body, sku38), json!(a));
    // Замечание 233: в истории товара — что именно изменилось; в шапке карточки — места размеров.
    let h = get(&app, &owner, &format!("/api/v1/stock/products/{product}/history")).await;
    assert!(
        h.body.as_array().unwrap().iter().any(|e| e["comment"]
            .as_str()
            .is_some_and(|c| c.starts_with("Место размера 37: ") && c.ends_with("→ A1"))),
        "{:?}",
        h.body
    );
    assert_eq!(one.body["places"], json!(["A1"]));

    // Список: «Указать место» — всем размерам.
    let bulk = post(
        &app,
        &owner,
        "/api/v1/stock/products/location",
        json!({ "product_ids": [product], "location_id": b }),
    )
    .await;
    assert_eq!(bulk.status, StatusCode::NO_CONTENT, "{:?}", bulk.body);
    let screen = get(&app, &owner, &format!("/api/v1/stock/products/{product}/card"))
        .await
        .body;
    assert_eq!((at(&screen, sku37), at(&screen, sku38)), (json!(b), json!(b)));
    assert_eq!(
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM audit_log WHERE entity_id = $1 AND action = 'update'",
            product
        )
        .await,
        2
    );

    // Продавцу менять место нельзя.
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let denied = post(
        &app,
        &seller,
        &format!("/api/v1/stock/products/{product}/sizes/{sku37}/location"),
        json!({ "location_id": a }),
    )
    .await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN);
}

/// Замечание 229 к b1.8: размер, который черновик из Excel добавил к товару из базы, уходит вместе с удалённым
/// черновиком (со штрихкодом); проведённый — остаётся. Замечание 237: история черновика пишет, что добавлено.
/// Замечание 236: удаление с номером — в журнале и в выгрузке «Отправить журнал» (вид, номер, роль, когда).
#[tokio::test]
async fn draft_sizes_go_with_deleted_draft_and_history_and_journal() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let u = user(&s, RoleCode::Owner);
    let (device, owner) = sign_in(&app, EMAIL, PASSWORD, u.user_id, &u.temporary_pin, PIN).await;
    let r = refs(&app, &owner).await;
    let (_, _, _, posted) = first_receipt(&app, &owner, &r).await;
    let product = id(&posted["lines"][0]["product_id"]);
    let sizes = |t: &TestDb| {
        let pool = t.owner.clone();
        async move {
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM skus WHERE product_id = $1")
                .bind(product)
                .fetch_one(&pool)
                .await
                .unwrap()
        }
    };
    assert_eq!(sizes(&t).await, 2);
    let import = |doc: Uuid| {
        let app = app.clone();
        let owner = owner.clone();
        async move {
            let version = get(&app, &owner, &format!("/api/v1/stock/documents/{doc}")).await.body["version"].clone();
            let row = json!({ "line": 2, "article": "BT-001", "name": "Ботильоны замша", "category": "Обувь",
                "product_type": "", "gender": "", "season": "", "color": "", "brand": "", "material": "",
                "country": "", "attributes": [], "sizes": "39", "cost": "12000", "price": "24000", "barcode": "" });
            post(
                &app,
                &owner,
                &format!("/api/v1/stock/receipts/{doc}/import"),
                json!({ "version": version, "file_name": "prihod.csv", "rows": [row], "columns": [] }),
            )
            .await
        }
    };
    let new_doc = |app: Router, owner: String| async move {
        id(&post(
            &app,
            &owner,
            "/api/v1/stock/receipts",
            json!({ "doc_date": DATE, "lines": [] }),
        )
        .await
        .body["id"])
    };

    // Черновик из Excel: размер 39 у BT-001 появился, черновик удалили — размера нет.
    let doc = new_doc(app.clone(), owner.clone()).await;
    let applied = import(doc).await;
    assert_eq!(applied.status, StatusCode::OK, "{:?}", applied.body);
    assert_eq!(sizes(&t).await, 3);
    let number = applied.body["number"].as_i64();
    assert!(number.is_some(), "{:?}", applied.body);
    // 237: правка черновика — в истории, что добавлено.
    let mut lines = applied.body["lines"].as_array().unwrap().clone();
    lines.push(
        json!({ "sku_id": posted["lines"][0]["sku_id"], "qty": 1, "unit_cost": 1_200_000, "sale_price": 2_400_000 }),
    );
    let saved = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}"),
        json!({ "version": applied.body["version"], "doc_date": DATE, "lines": lines }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    let history = get(&app, &owner, &format!("/api/v1/stock/documents/{doc}/history")).await;
    assert!(
        history.body.as_array().unwrap().iter().any(|h| h["comment"]
            .as_str()
            .is_some_and(|c| c.contains("добавлено: Ботильоны замша · 37 × 1"))),
        "{:?}",
        history.body
    );
    // 295: сохранение шапки — «шапка: № накладной», без «позиций: N»; сохранение без изменений в историю не пишется.
    let header = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}"),
        json!({ "version": saved.body["version"], "doc_date": DATE, "supplier_doc_no": "Н-77", "lines": lines }),
    )
    .await;
    assert_eq!(header.status, StatusCode::OK, "{:?}", header.body);
    let same = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}"),
        json!({ "version": header.body["version"], "doc_date": DATE, "supplier_doc_no": "Н-77", "lines": lines }),
    )
    .await;
    assert_eq!(same.status, StatusCode::OK, "{:?}", same.body);
    let history = get(&app, &owner, &format!("/api/v1/stock/documents/{doc}/history")).await;
    let comments: Vec<String> = history
        .body
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|h| h["comment"].as_str().map(str::to_owned))
        .collect();
    assert!(
        comments.iter().any(|c| c.contains("шапка: № накладной")),
        "{comments:?}"
    );
    assert!(!comments.iter().any(|c| c.contains("позиций:")), "{comments:?}");
    let del = post(&app, &owner, &format!("/api/v1/stock/receipts/{doc}/delete"), json!({})).await;
    assert_eq!(del.status, StatusCode::NO_CONTENT, "{:?}", del.body);
    assert_eq!(sizes(&t).await, 2);
    // 236: в журнале поддержки — вид, номер, роль; без имени.
    let sent = call(
        &app,
        "POST",
        "/api/v1/core/support/logs",
        &[("x-device-token", device.as_str())],
        Some(json!({ "app_version": "0.1.0", "platform": "windows", "body": "журнал" })),
    )
    .await;
    assert_eq!(sent.status, StatusCode::NO_CONTENT, "{:?}", sent.body);
    let body: String = sqlx::query_scalar("SELECT body FROM support_logs ORDER BY created_at DESC LIMIT 1")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    let n = number.unwrap();
    assert!(
        body.contains(&format!("Приёмка № {n}, черновик удалён · Владелец, сотрудник ")),
        "{body}"
    );
    assert!(!body.contains("Дарья"), "{body}");

    // Проведённый черновик из Excel — размер остаётся.
    let doc = new_doc(app.clone(), owner.clone()).await;
    let applied = import(doc).await;
    assert_eq!(applied.status, StatusCode::OK, "{:?}", applied.body);
    let p = post(&app, &owner, &format!("/api/v1/stock/receipts/{doc}/post"), pin(PIN)).await;
    assert_eq!(p.status, StatusCode::OK, "{:?}", p.body);
    assert_eq!(sizes(&t).await, 3);
    t.drop().await;
}

/// Замечание 235 к b1.8: дата накладной в будущем — ошибка, как дата приёмки.
#[tokio::test]
async fn invoice_date_in_future_is_an_error() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let future = (chrono::Utc::now().date_naive() + chrono::Days::new(10)).to_string();
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "supplier_doc_date": future, "lines": [] }),
    )
    .await;
    assert_eq!(d.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", d.body);
    assert_eq!(d.body["message"], "Дата накладной не может быть позже сегодняшней");
    t.drop().await;
}

/// Замечание 226 к b1.8: проведение и отмена документа склада пишут событие в outbox в той же транзакции;
/// исполнитель разбирает очередь; не прошедшее проведение события не оставляет.
#[tokio::test]
async fn posting_writes_outbox_events_in_same_transaction() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let count = |event: &'static str| {
        let pool = t.owner.clone();
        async move {
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM outbox WHERE event = $1")
                .bind(event)
                .fetch_one(&pool)
                .await
                .unwrap()
        }
    };
    let (doc, _, _, _) = first_receipt(&app, &owner, &r).await;
    assert_eq!(count("stock.document.posted").await, 1);
    let payload: Value = sqlx::query_scalar("SELECT payload FROM outbox WHERE event = 'stock.document.posted'")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(payload["doc_id"], json!(doc));
    assert_eq!(payload["doc_type"], "receipt");
    assert_eq!(payload["lines"].as_array().map(Vec::len), Some(2));
    // Не прошедшее проведение (без PIN) — без события.
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let empty = id(&d.body["id"]);
    let failed = post(&app, &owner, &format!("/api/v1/stock/receipts/{empty}/post"), pin(PIN)).await;
    assert_ne!(failed.status, StatusCode::OK);
    assert_eq!(count("stock.document.posted").await, 1);
    // Отмена проведения — своё событие.
    let un = post(
        &app,
        &owner,
        &format!("/api/v1/stock/documents/{doc}/unpost"),
        json!({ "confirmation": { "by": "pin", "pin": PIN }, "reason": "ошибка" }),
    )
    .await;
    assert_eq!(un.status, StatusCode::OK, "{:?}", un.body);
    assert_eq!(count("stock.document.unposted").await, 1);
    // Исполнитель разбирает очередь (в ней могут быть и события других модулей — например, вход по PIN).
    let queued: i64 = sqlx::query_scalar("SELECT count(*) FROM outbox WHERE processed_at IS NULL")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    let done = module_core::outbox::run_once(&t.db, &[], 100).await.unwrap();
    assert_eq!(i64::try_from(done).unwrap(), queued);
    assert!(queued >= 2);
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM outbox WHERE processed_at IS NULL")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(left, 0);
    t.drop().await;
}

/// Замечание 227 к b1.8: наценка и итоги выбранных строк считает сервер; без права «видеть себестоимость» — ни
/// наценки, ни сумм закупа.
#[tokio::test]
async fn markup_and_selection_totals_on_server() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let r = refs(&app, &owner).await;
    let m = post(
        &app,
        &owner,
        "/api/v1/stock/calc/markup",
        json!({ "unit_cost": 1_200_000, "sale_price": 2_400_000 }),
    )
    .await;
    assert_eq!(m.status, StatusCode::OK, "{:?}", m.body);
    assert_eq!(
        (m.body["sum"].as_i64(), m.body["bp"].as_i64()),
        (Some(1_200_000), Some(10_000))
    );
    let denied = post(
        &app,
        &seller,
        "/api/v1/stock/calc/markup",
        json!({ "unit_cost": 1, "sale_price": 2 }),
    )
    .await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN);
    let (doc, _, _, posted) = first_receipt(&app, &owner, &r).await;
    let draft = id(&post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await
    .body["id"]);
    let tot = post(
        &app,
        &owner,
        "/api/v1/stock/receipts/totals",
        json!({ "ids": [doc, draft] }),
    )
    .await;
    assert_eq!(tot.status, StatusCode::OK, "{:?}", tot.body);
    assert_eq!(
        (tot.body["count"].as_i64(), tot.body["draft_count"].as_i64()),
        (Some(2), Some(1))
    );
    assert_eq!(tot.body["qty"], json!([{ "unit_code": "pair", "qty": 5 }]));
    assert_eq!(tot.body["total_cost"].as_i64(), Some(6_000_000));
    let by_seller = post(&app, &seller, "/api/v1/stock/receipts/totals", json!({ "ids": [doc] })).await;
    assert_eq!(by_seller.body["total_cost"], Value::Null);
    let product = id(&posted["lines"][0]["product_id"]);
    let p = post(
        &app,
        &owner,
        "/api/v1/stock/catalog/totals",
        json!({ "ids": [product] }),
    )
    .await;
    assert_eq!(p.status, StatusCode::OK, "{:?}", p.body);
    assert_eq!(
        (p.body["count"].as_i64(), p.body["amount"].as_i64()),
        (Some(1), Some(12_000_000))
    );
    t.drop().await;
}

/// Замечание 376 (ТЗ §10.3): настройки чека магазина — текст внизу, размер текста, логотип; читает продавец,
/// меняет только право «Компания»; длинный текст и неизвестный размер — ошибка.
#[tokio::test]
async fn receipt_settings_footer_size_logo() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let d = get(&app, &seller, "/api/v1/core/settings/receipt").await;
    assert_eq!(d.status, StatusCode::OK, "{:?}", d.body);
    assert_eq!(
        d.body,
        json!({ "footer": "Спасибо за покупку!", "text_size": "m", "logo_file_id": null, "return_copy": true })
    );
    let logo = uuid::Uuid::now_v7();
    let saved = post(
        &app,
        &owner,
        "/api/v1/core/settings/receipt",
        json!({ "footer": "  Обмен — 14 дней  ", "text_size": "l", "logo_file_id": logo }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    assert_eq!(saved.body["footer"], "Обмен — 14 дней");
    let r = get(&app, &seller, "/api/v1/core/settings/receipt").await;
    assert_eq!(
        (r.body["text_size"].as_str(), r.body["logo_file_id"].as_str()),
        (Some("l"), Some(logo.to_string().as_str()))
    );
    let long = post(
        &app,
        &owner,
        "/api/v1/core/settings/receipt",
        json!({ "footer": "я".repeat(201), "text_size": "m", "logo_file_id": null }),
    )
    .await;
    assert_eq!(long.status, StatusCode::UNPROCESSABLE_ENTITY);
    let size = post(
        &app,
        &owner,
        "/api/v1/core/settings/receipt",
        json!({ "footer": "", "text_size": "xl", "logo_file_id": null }),
    )
    .await;
    assert_eq!(size.status, StatusCode::UNPROCESSABLE_ENTITY);
    let denied = post(
        &app,
        &seller,
        "/api/v1/core/settings/receipt",
        json!({ "footer": "", "text_size": "m", "logo_file_id": null }),
    )
    .await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN);
    t.drop().await;
}

/// «Настройки › Печать» (ADR-0049): этикетки, метки и документы на А4 — общие для магазина; читают все, меняет только
/// право «Компания»; неизвестное значение — ошибка.
#[tokio::test]
async fn print_settings_labels_and_a4() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let url = "/api/v1/core/settings/print";
    let d = get(&app, &seller, url).await;
    assert_eq!(d.status, StatusCode::OK, "{:?}", d.body);
    let default = json!({
        "label_kind": "classic", "after_receipt": "ask", "label_price": "sale", "label_shop": false,
        "place_kind": "58x40", "place_desc": true, "place_barcode": true,
        "logo": true, "signatures": true, "margins": "normal", "a4_forms": {}
    });
    assert_eq!(d.body, default);
    let mut next = default.clone();
    next["label_kind"] = json!("bigPrice");
    next["margins"] = json!("binding");
    next["place_kind"] = json!("100x70");
    next["a4_forms"] = json!({ "receipt": "order", "inventory": "inv18" });
    let saved = post(&app, &owner, url, next.clone()).await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    assert_eq!(get(&app, &seller, url).await.body, next);
    for (key, value) in [
        ("label_kind", "huge"),
        ("after_receipt", "later"),
        ("label_price", "none"),
        ("place_kind", "100x50"),
        ("margins", "wide"),
    ] {
        let mut bad = default.clone();
        bad[key] = json!(value);
        let r = post(&app, &owner, url, bad).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{key}: {:?}", r.body);
    }
    for forms in [json!({ "receipt": "inv18" }), json!({ "order": "form" })] {
        let mut bad = default.clone();
        bad["a4_forms"] = forms;
        let r = post(&app, &owner, url, bad).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    }
    assert_eq!(post(&app, &seller, url, default).await.status, StatusCode::FORBIDDEN);
    t.drop().await;
}

/// Поля этикеток, запомненные до b1.14: «Цены» среди них не было, она печаталась всегда — и остаётся (ADR-0049).
#[tokio::test]
async fn label_fields_before_price_field_keep_price() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let me = get(&app, &owner, "/api/v1/auth/me").await;
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let old =
        json!([{ "kind": "classic", "fields": ["name", "code"] }, { "kind": "mini", "fields": ["size", "code"] }]);
    module_core::settings::put(
        &mut tx,
        s.tenant_id,
        &format!("labels.fields:{}", s.store_id),
        &old,
        id(&me.body["user_id"]),
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let got = get(&app, &owner, "/api/v1/stock/label-settings").await;
    assert_eq!(
        got.body,
        json!([{ "kind": "classic", "fields": ["name", "code", "price"] }, { "kind": "mini", "fields": ["size", "code"] }])
    );
    t.drop().await;
}

/// Каждый вывод — запись в журнале: печать, файл, «Поделиться» (ТЗ 10.1, ADR-0049).
#[tokio::test]
async fn every_output_is_audited() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let seller = login(&app, &s, RoleCode::Seller, "6048").await;
    let url = "/api/v1/core/output";
    for (output, file) in [("print", "pdf"), ("save", "xlsx"), ("share", "pdf")] {
        let r = post(
            &app,
            &seller,
            url,
            json!({ "output": output, "file": file, "form": "table", "title": "Приёмки", "section": "receipts" }),
        )
        .await;
        assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    }
    let bad = post(
        &app,
        &seller,
        url,
        json!({ "output": "fax", "file": "pdf", "form": "table", "title": "Приёмки" }),
    )
    .await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY);
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let rows: Vec<(String, Value)> =
        sqlx::query_as("SELECT action::text, diff FROM audit_log WHERE entity = 'output' ORDER BY id")
            .fetch_all(&mut *tx)
            .await
            .unwrap();
    tx.commit().await.unwrap();
    let actions: Vec<&str> = rows.iter().map(|r| r.0.as_str()).collect();
    assert_eq!(actions, ["print", "export", "export"]);
    assert_eq!(
        rows[1].1,
        json!({ "output": "save", "file": "xlsx", "form": "table", "title": "Приёмки", "section": "receipts",
            "object_id": null, "role": "Продавец" })
    );
    t.drop().await;
}

async fn unpost(app: &Router, auth: &str, doc: Uuid, p: &str, reason: &str) -> common::Resp {
    let r = post(
        app,
        auth,
        &format!("/api/v1/stock/documents/{doc}/unpost"),
        json!({ "confirmation": { "by": "pin", "pin": p }, "reason": reason }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    r
}

async fn post_doc(app: &Router, auth: &str, kind: &str, doc: Uuid, p: &str) -> common::Resp {
    let r = post(app, auth, &format!("/api/v1/stock/{kind}/{doc}/post"), pin(p)).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    r
}

/// Замечания 437 и 404 к b1.13: приёмка проведена, отменена и проведена снова — в истории товара три строки, у каждой
/// свои время, сотрудник и количество; отмена названа отменой, с документом и причиной.
#[tokio::test]
async fn every_posting_and_unposting_is_its_own_history_row() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let manager = login(&app, &s, RoleCode::Manager, "5937").await;
    let r = refs(&app, &owner).await;
    let (doc, _, _, posted) = first_receipt(&app, &owner, &r).await;
    let product = id(&posted["lines"][0]["product_id"]);
    unpost(&app, &owner, doc, PIN, "ошибка в количестве").await;
    post_doc(&app, &manager, "receipts", doc, "5937").await;

    let h = get(&app, &owner, &format!("/api/v1/stock/products/{product}/history")).await;
    let rows: Vec<&Value> = h
        .body
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["qty"].is_number())
        .collect();
    let brief: Vec<(&str, i64, &str)> = rows
        .iter()
        .map(|e| {
            (
                e["title"].as_str().unwrap(),
                e["qty"].as_i64().unwrap(),
                e["document"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        brief,
        [
            ("Приёмка", 5, "Приёмка № 1"),
            ("Отмена проведения", -5, "Приёмка № 1"),
            ("Приёмка", 5, "Приёмка № 1"),
        ],
        "{:?}",
        h.body
    );
    assert_eq!(rows[1]["comment"], "ошибка в количестве");
    assert_eq!(rows[1]["author"], rows[2]["author"]);
    assert_ne!(rows[0]["author"], rows[1]["author"], "{:?}", h.body);
    assert!(rows[0]["at"].as_str() > rows[1]["at"].as_str() && rows[1]["at"].as_str() > rows[2]["at"].as_str());
    t.drop().await;
}

/// Замечание 436 к b1.13: продано 3 при остатке 2 — у размера −1 в карточке и в списке, итоги сходятся с суммой по
/// размерам; товар остаётся «в наличии», пока есть другие размеры.
#[tokio::test]
async fn negative_size_is_shown_and_counted_in_totals() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let (_, sku37, _, posted) = first_receipt(&app, &owner, &r).await;
    let product = id(&posted["lines"][0]["product_id"]);
    let opened = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    let sold = post(
        &app,
        &owner,
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku37, "qty": 3 }],
            "payments": [{ "method": "card", "amount": 7_200_000, "cash_given": null }],
            "no_stock_confirmation": { "by": "pin", "pin": PIN } }),
    )
    .await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);

    let sizes = |v: &Value| -> Vec<i64> {
        v["sizes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|z| z["qty"].as_i64().unwrap())
            .collect()
    };
    let card = get(&app, &owner, &format!("/api/v1/stock/products/{product}/card"))
        .await
        .body;
    assert_eq!(sizes(&card), [-1, 3], "{card:?}");
    assert_eq!(
        (
            card["qty"].as_i64(),
            card["amount"].as_i64(),
            card["in_stock"].as_bool()
        ),
        (Some(2), Some(4_800_000), Some(true))
    );
    let list = get(&app, &owner, "/api/v1/stock/catalog?stock=in").await.body;
    assert_eq!(sizes(&list["rows"][0]), [-1, 3], "{list:?}");
    assert_eq!(list["rows"][0]["qty"].as_i64(), Some(2));
    assert_eq!(
        (list["qty"][0]["qty"].as_i64(), list["amount"].as_i64()),
        (Some(2), Some(4_800_000))
    );
    // Только размер с минусом — и количество, и сумма с минусом.
    let one = get(&app, &owner, "/api/v1/stock/catalog?size=37").await.body;
    assert_eq!(
        (one["qty"][0]["qty"].as_i64(), one["amount"].as_i64()),
        (Some(-1), Some(-2_400_000)),
        "{one:?}"
    );
    t.drop().await;
}

/// Замечание 439 к b1.13: 24 000 → приёмка 25 000 → переоценка 21 750; при любом порядке отмены цена возвращается к
/// последней из неотменённых, окно отмены говорит её заранее. Отмена переоценки, после которой цену меняли, цену не
/// трогает, но в истории товара видна.
#[tokio::test]
async fn price_after_unpost_is_the_last_not_cancelled_one() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    let (_, sku37, _, posted) = first_receipt(&app, &owner, &r).await;
    let product = id(&posted["lines"][0]["product_id"]);
    let price = || {
        let (t, s) = (&t, &s);
        async move { scalar(t, s, "SELECT sale_price FROM products WHERE id = $1", product).await }
    };
    let notes = |doc: Uuid| {
        let (app, owner) = (app.clone(), owner.clone());
        async move {
            get(&app, &owner, &format!("/api/v1/stock/documents/{doc}/unpost-check"))
                .await
                .body["notes"]
                .clone()
        }
    };
    let revalue = |new_price: i64| {
        let (app, owner) = (app.clone(), owner.clone());
        let line = json!({ "sku_id": sku37, "new_price": new_price, "reason_id": r.revalue_reason });
        async move {
            let d = post(
                &app,
                &owner,
                "/api/v1/stock/revaluations",
                json!({ "doc_date": DATE, "lines": [line] }),
            )
            .await;
            assert_eq!(d.status, StatusCode::OK, "{:?}", d.body);
            let doc = id(&d.body["id"]);
            post_doc(&app, &owner, "revaluations", doc, PIN).await;
            doc
        }
    };
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku37, "qty": 1, "unit_cost": 1_200_000, "sale_price": 2_500_000 }] }),
    )
    .await;
    let receipt = id(&d.body["id"]);
    post_doc(&app, &owner, "receipts", receipt, PIN).await;
    let first = revalue(2_175_000).await;
    assert_eq!(price().await, 2_175_000);

    // Сначала приёмка, затем переоценка.
    assert_eq!(
        notes(receipt).await,
        json!(["Цену «Ботильоны замша» после этой приёмки меняли (Переоценка № 1) — останется 21\u{a0}750\u{a0}₸"])
    );
    unpost(&app, &owner, receipt, PIN, "ошибка в цене").await;
    assert_eq!(price().await, 2_175_000);
    assert_eq!(
        notes(first).await,
        json!(["Цена «Ботильоны замша» вернётся: 21\u{a0}750\u{a0}₸ → 24\u{a0}000\u{a0}₸"])
    );
    unpost(&app, &owner, first, PIN, "ошибка в цене").await;
    assert_eq!(price().await, 2_400_000);

    // Те же документы ещё раз: сначала переоценка, затем приёмка.
    post_doc(&app, &owner, "receipts", receipt, PIN).await;
    post_doc(&app, &owner, "revaluations", first, PIN).await;
    assert_eq!(price().await, 2_175_000);
    unpost(&app, &owner, first, PIN, "ошибка в цене").await;
    assert_eq!(price().await, 2_500_000);
    unpost(&app, &owner, receipt, PIN, "ошибка в цене").await;
    assert_eq!(price().await, 2_400_000);

    // После переоценки № 1 цену сменила № 2: отмена № 1 цену не меняет, строка об отмене есть.
    post_doc(&app, &owner, "revaluations", first, PIN).await;
    revalue(2_000_000).await;
    unpost(&app, &owner, first, PIN, "не тот товар").await;
    assert_eq!(price().await, 2_000_000);
    let h = get(&app, &owner, &format!("/api/v1/stock/products/{product}/history")).await;
    let last = &h.body[0];
    assert_eq!(
        (
            last["title"].as_str(),
            last["document"].as_str(),
            last["comment"].as_str(),
            last["new_price"].clone()
        ),
        (
            Some("Отмена проведения"),
            Some("Переоценка № 1"),
            Some("не тот товар"),
            Value::Null
        ),
        "{:?}",
        h.body
    );
    // Отмена, вернувшая цену, — тоже «Отмена проведения», а не «Переоценка».
    assert!(
        h.body
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["title"] == "Отмена проведения"
                && e["old_price"].as_i64() == Some(2_175_000)
                && e["new_price"].as_i64() == Some(2_400_000)),
        "{:?}",
        h.body
    );
    t.drop().await;
}

/// Замечание 441 к b1.13: «−15000» — «больше нуля», а не «не число»; у дубля с другой ценой сказано, какая останется.
#[tokio::test]
async fn excel_negative_price_and_duplicate_with_other_price() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let doc = id(&d.body["id"]);
    let row = |line: i32, article: &str, cost: &str, price: &str| {
        json!({ "line": line, "article": article, "name": "Туфли", "category": "Обувь", "product_type": "", "gender": "",
            "season": "", "color": "", "brand": "", "material": "", "country": "", "attributes": [], "sizes": "37",
            "cost": cost, "price": price, "barcode": "" })
    };
    let c = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/import/check"),
        json!({ "rows": [
            row(2, "N-1", "", "−15000"),
            row(3, "N-2", "-5", "20000"),
            row(4, "N-3", "9000", "16 000"),
            row(5, "N-3", "9000", "17000"),
            row(6, "N-3", "9500", "16000"),
            row(7, "N-3", "9000", "16000"),
        ] }),
    )
    .await;
    assert_eq!(c.status, StatusCode::OK, "{:?}", c.body);
    let line = |n: i64| {
        c.body["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["line"] == n)
            .cloned()
            .unwrap()
    };
    assert_eq!(line(2)["error"], "Цена продажи должна быть больше нуля");
    assert_eq!(
        line(3)["error"],
        "Закупочная цена должна быть больше нуля — или оставьте поле пустым"
    );
    assert_eq!(line(5)["error"], "Дубль строки 4 — объединить?");
    assert_eq!(
        line(5)["warning"],
        "Цены продажи разные: 16\u{a0}000\u{a0}₸ и 17\u{a0}000\u{a0}₸. Останется 16\u{a0}000\u{a0}₸ — из строки 4."
    );
    assert_eq!(
        line(6)["warning"],
        "Закупочные цены разные: 9\u{a0}000\u{a0}₸ и 9\u{a0}500\u{a0}₸. Останется 9\u{a0}000\u{a0}₸ — из строки 4."
    );
    assert_eq!(line(7)["warning"], Value::Null);
    t.drop().await;
}

/// Строка файла для проверок заводского артикула: туфли чёрные, размер 37.
fn factory_row(line: i32, article: &str, factory: &str, color: &str) -> Value {
    json!({ "line": line, "article": article, "factory_article": factory, "name": "Туфли лодочки", "category": "Обувь",
        "product_type": "Туфли", "gender": "Женское", "season": "Лето", "color": color, "brand": "", "material": "",
        "country": "", "attributes": [], "sizes": "37", "cost": "9000", "price": "20000", "barcode": "" })
}

/// Заводской артикул (ADR-0083): свой номер назначает программа и продолжает счёт магазина; одинаковый товар
/// складывается сам, похожий ждёт выбора; ни в одном поиске заводской артикул не теряется.
#[tokio::test]
async fn factory_article_numbers_similar_goods_and_search() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let new_doc = async || {
        let d = post(
            &app,
            &owner,
            "/api/v1/stock/receipts",
            json!({ "doc_date": DATE, "lines": [] }),
        )
        .await;
        (id(&d.body["id"]), d.body["version"].clone())
    };
    let check = async |doc: Uuid, rows: Value| {
        let c = post(
            &app,
            &owner,
            &format!("/api/v1/stock/receipts/{doc}/import/check"),
            json!({ "rows": rows }),
        )
        .await;
        assert_eq!(c.status, StatusCode::OK, "{:?}", c.body);
        c.body
    };
    let load = async |doc: Uuid, version: Value, rows: Value| {
        let r = post(
            &app,
            &owner,
            &format!("/api/v1/stock/receipts/{doc}/import"),
            json!({ "version": version, "file_name": "x.csv", "rows": rows, "columns": [] }),
        )
        .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let p = post(&app, &owner, &format!("/api/v1/stock/receipts/{doc}/post"), pin(PIN)).await;
        assert_eq!(p.status, StatusCode::OK, "{:?}", p.body);
        r.body
    };
    let products = async || {
        scalar(
            &t,
            &s,
            "SELECT count(*) FROM products WHERE $1 IS NOT NULL",
            s.tenant_id,
        )
        .await
    };

    // Перенос: свои номера заданы файлом, заводские повторяются, один пуст; вопросов нет.
    let (doc, v) = new_doc().await;
    let rows = json!([
        factory_row(2, "120", "0045 (B-7) XL", "чёрный"),
        factory_row(3, "119-2", "0045 (B-7) XL", "белый"),
        factory_row(4, "118", "", "синий"),
    ]);
    let c = check(doc, rows.clone()).await;
    assert_eq!(
        (c["new_count"].as_i64(), c["choices"].as_i64()),
        (Some(3), Some(0)),
        "{c}"
    );
    load(doc, v, rows).await;

    // Поступление по накладной: первый — тот же товар, второй отличается цветом, третий — новый, четвёртый — повтор третьего.
    let (doc, v) = new_doc().await;
    let mut rows = json!([
        factory_row(2, "", "0045(b7)xl", "Чёрный"),
        factory_row(3, "", "0045 (B-7) XL", "красный"),
        factory_row(4, "", "NEW-1", "чёрный"),
        factory_row(5, "", "NEW-1", "чёрный"),
        factory_row(6, "", "NEW-1", "белый"),
    ]);
    let c = check(doc, rows.clone()).await;
    let status: Vec<&str> = c["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["status"].as_str().unwrap())
        .collect();
    assert_eq!(status[1..], ["choice", "new", "error", "new"], "{c}");
    assert_eq!(c["rows"][3]["duplicate_of"].as_i64(), Some(4));
    let similar = &c["rows"][1]["similar"];
    assert_eq!(similar.as_array().unwrap().len(), 2, "{similar}");
    assert!(
        similar
            .as_array()
            .unwrap()
            .iter()
            .all(|p| p["differs"].as_array().unwrap().len() == 1
                && p["differs"][0]["incoming"] == "красный"
                && p["qty"].as_i64() == Some(1))
    );
    assert_eq!(status[0], "found", "{c}");

    // Добавить к белой карточке: цвет карточки остаётся прежним; остальные новые получают следующие свои номера.
    let white = similar
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["article"] == "119-2")
        .unwrap();
    rows[1]["choice"] = white["product_id"].clone();
    rows.as_array_mut().unwrap().remove(3);
    let c = check(doc, rows.clone()).await;
    assert_eq!(
        (c["found_count"].as_i64(), c["new_count"].as_i64()),
        (Some(2), Some(2)),
        "{c}"
    );
    let b = load(doc, v, rows).await;
    let mut articles: Vec<&str> = b["lines"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["article"].as_str().unwrap())
        .collect();
    articles.sort_unstable();
    assert_eq!(articles, ["119-2", "120", "121", "122"]);
    assert_eq!(products().await, 5);
    let kept = "SELECT count(*) FROM products WHERE id = $1 AND color = 'белый' AND factory_article = '0045 (B-7) XL'";
    assert_eq!(scalar(&t, &s, kept, id(&white["product_id"])).await, 1);

    // Форма приёмки: молча вторую карточку с тем же заводским артикулом не завести, увидев похожие — можно.
    let r = refs(&app, &owner).await;
    let (doc, v) = new_doc().await;
    let mut body = json!({ "version": v, "name": "Туфли лодочки", "factory_article": "new 1", "category_id": r.shoes,
        "type_name": "Туфли", "gender": "female", "season": "summer", "unit_cost": 900_000, "sale_price": 2_000_000,
        "sizes": [{ "size_value_id": r.s37, "qty": 1 }] });
    let path = format!("/api/v1/stock/receipts/{doc}/products");
    let refused = post(&app, &owner, &path, body.clone()).await;
    assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", refused.body);
    assert_eq!(products().await, 5);
    let near = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/similar"),
        json!({ "factory_article": "new 1", "name": "Туфли лодочки", "category_id": r.shoes, "type_name": "Туфли",
            "gender": "female", "season": "summer", "color": "белый", "brand": "", "material": "", "country": "",
            "attributes": [], "except": null }),
    )
    .await;
    assert_eq!(near.body.as_array().unwrap().len(), 2, "{:?}", near.body);
    assert_eq!(near.body[0]["differs"], json!([]), "совпавшая — первой");
    assert_eq!(near.body[0]["color"], "белый");
    body["new_card"] = json!(true);
    let made = post(&app, &owner, &path, body).await;
    assert_eq!(made.status, StatusCode::OK, "{:?}", made.body);
    assert_eq!(made.body["lines"][0]["article"], "123");

    // Поиски: без скобок и дефисов, в русской раскладке; список, документы и касса, общий поиск.
    for q in ["0045b7xl", "0045 (B-7) XL", "0045и7чд"] {
        let q: String = q.bytes().map(|b| format!("%{b:02X}")).collect();
        let list = get(&app, &owner, &format!("/api/v1/stock/catalog?q={q}")).await.body;
        assert_eq!(list["rows"].as_array().unwrap().len(), 2, "список, {q}");
        let docs = get(&app, &owner, &format!("/api/v1/stock/products?q={q}")).await.body;
        assert_eq!(docs.as_array().unwrap().len(), 2, "документы и касса, {q}");
        assert_eq!(docs[0]["factory_article"], "0045 (B-7) XL");
        let all = get(&app, &owner, &format!("/api/v1/search?q={q}")).await.body;
        assert_eq!(
            all["groups"][0]["hits"].as_array().unwrap().len(),
            2,
            "общий, {q}: {all}"
        );
        let docs = get(&app, &owner, &format!("/api/v1/stock/receipts?q={q}")).await.body;
        assert_eq!(docs["rows"].as_array().unwrap().len(), 2, "приёмки, {q}: {docs}");
    }
    // Карточка: заводской артикул меняют и стирают; программа прежней версии его не присылает — он остаётся.
    let edited = &white["product_id"];
    let (card, edit) = (
        format!("/api/v1/catalog/products/{}", edited.as_str().unwrap()),
        format!("/api/v1/stock/products/{}", edited.as_str().unwrap()),
    );
    for (sent, kept) in [(Some("ZZ 1"), Some("ZZ 1")), (None, Some("ZZ 1")), (Some(""), None)] {
        let c = get(&app, &owner, &card).await.body;
        let mut b = json!({ "version": c["version"], "name": c["name"], "article": c["article"], "unit_code": null,
            "category_id": c["category_id"], "type_name": c["product_type"], "gender": c["gender"], "season": c["season"],
            "color": c["color"], "material": null, "brand": null, "country": null, "attributes": [], "description": null,
            "photo_file_ids": [], "add_sizes": [], "remove_skus": [], "sale_price": c["sale_price"], "location_id": null,
            "confirmation": null });
        if let Some(v) = sent {
            b["factory_article"] = json!(v);
        }
        let r = post(&app, &owner, &edit, b).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        assert_eq!(get(&app, &owner, &card).await.body["factory_article"].as_str(), kept);
    }
    t.drop().await;
}

/// Внутренний штрихкод сервера с этим номером счётчика.
fn internal_code(no: u32) -> String {
    let body = format!("2000{no:08}");
    let sum: u32 = body
        .bytes()
        .enumerate()
        .map(|(i, b)| u32::from(b - b'0') * if i % 2 == 0 { 1 } else { 3 })
        .sum();
    format!("{body}{}", (10 - sum % 10) % 10)
}

/// Большой магазин: загрузка из Excel не замедляется от числа уже выданных штрихкодов и записей журнала обмена.
#[tokio::test]
async fn excel_import_stays_fast_with_many_barcodes() {
    const HAVE: u32 = 20_000;
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let r = refs(&app, &owner).await;
    first_receipt(&app, &owner, &r).await;
    let codes: Vec<String> = (1000..1000 + HAVE).map(internal_code).collect();
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    sqlx::query(
        "INSERT INTO barcodes (tenant_id, code, sku_id, kind, is_primary)
         SELECT $1, c, (SELECT id FROM skus LIMIT 1), 'internal', false FROM unnest($2::text[]) c",
    )
    .bind(s.tenant_id)
    .bind(&codes)
    .execute(&mut *tx)
    .await
    .unwrap();
    // Код, выданный до восстановления из копии, занят и больше последнего в таблице.
    sqlx::query("INSERT INTO barcode_used (tenant_id, code) VALUES ($1, $2)")
        .bind(s.tenant_id)
        .bind(internal_code(50_000))
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();

    let rows: Vec<Value> = (0..200)
        .map(|i| {
            json!({ "line": i + 2, "article": format!("BIG-{i}"), "name": "Туфли тестовые", "category": "Обувь",
                "product_type": "", "gender": "", "season": "", "color": "", "brand": "", "material": "", "country": "",
                "attributes": [], "sizes": "36, 37, 38", "cost": "1000", "price": "2000", "barcode": "" })
        })
        .collect();
    let d = post(
        &app,
        &owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let doc = id(&d.body["id"]);
    let started = std::time::Instant::now();
    let applied = post(
        &app,
        &owner,
        &format!("/api/v1/stock/receipts/{doc}/import"),
        json!({ "version": d.body["version"], "file_name": "big.csv", "rows": rows, "columns": [] }),
    )
    .await;
    assert_eq!(applied.status, StatusCode::OK, "{:?}", applied.body);
    let posted = post(&app, &owner, &format!("/api/v1/stock/receipts/{doc}/post"), pin(PIN)).await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    let elapsed = started.elapsed();
    eprintln!("ИМПОРТ в большой магазин: 200 строк за {} мс", elapsed.as_millis());
    assert!(elapsed.as_secs() < 20, "загрузка 200 строк — {elapsed:?}");

    // 600 новых кодов идут подряд после занятого.
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let new: Vec<String> = sqlx::query_scalar(
        "SELECT b.code FROM barcodes b JOIN skus k ON k.id = b.sku_id JOIN products p ON p.id = k.product_id
         WHERE p.article LIKE 'BIG-%' ORDER BY b.code",
    )
    .fetch_all(&mut *tx)
    .await
    .unwrap();
    assert_eq!(new, (50_001..50_601).map(internal_code).collect::<Vec<_>>());
    drop(tx);
    t.drop().await;
}

/// Провести, отменить и сверить можно «только свои» документы, если так выбрано у роли (ADR-0137).
#[tokio::test]
async fn posting_and_cancelling_may_cover_only_own_documents() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = login(&app, &s, RoleCode::Owner, PIN).await;
    let manager = login(&app, &s, RoleCode::Manager, "5937").await;
    let r = refs(&app, &owner).await;
    let (owners_posted, sku, _, _) = first_receipt(&app, &owner, &r).await;

    let by_author = [
        "stock.receipt.post",
        "stock.writeoff.post",
        "stock.revalue.draft",
        "stock.revalue.post",
        "stock.inventory.post",
        "stock.unpost",
    ];
    let roles = get(&app, &owner, "/api/v1/auth/roles").await;
    let role = roles
        .body
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["code"] == "manager")
        .unwrap()["role_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let was = get(&app, &owner, &format!("/api/v1/auth/roles/{role}")).await.body;
    let rights = was["permissions"].as_array().unwrap();
    for code in by_author {
        let p = rights.iter().find(|p| p["code"] == code).unwrap();
        assert_eq!((&p["scoped"], &p["scope"]), (&json!(true), &json!("all")), "{code}");
    }
    let mut codes: Vec<&str> = rights
        .iter()
        .filter(|p| p["granted"] == true)
        .map(|p| p["code"].as_str().unwrap())
        .collect();
    codes.push("stock.unpost");
    let save = |own: Vec<&str>| {
        let body = json!({ "name": was["name"], "permissions": codes, "home_blocks": was["home_blocks"], "own": own,
            "pins": [], "confirmation": { "by": "pin", "pin": PIN } });
        let (app, owner, path) = (app.clone(), owner.clone(), format!("/api/v1/auth/roles/{role}"));
        async move { post(&app, &owner, &path, body).await }
    };

    // «Всех сотрудников»: документ владельца управляющий проводит и отменяет.
    let draft = |auth: String| {
        let app = app.clone();
        async move {
            let d = post(
                &app,
                &auth,
                "/api/v1/stock/receipts",
                json!({ "doc_date": DATE, "lines": [{ "sku_id": sku, "qty": 1, "unit_cost": 1_000_000 }] }),
            )
            .await;
            assert_eq!(d.status, StatusCode::OK, "{:?}", d.body);
            id(&d.body["id"])
        }
    };
    assert_eq!(save(vec![]).await.status, StatusCode::OK);
    let any = draft(owner.clone()).await;
    let seen = get(&app, &manager, &format!("/api/v1/stock/documents/{any}"))
        .await
        .body;
    assert_eq!((&seen["can_post"], &seen["can_unpost"]), (&json!(true), &json!(false)));
    let done = post(&app, &manager, &format!("/api/v1/stock/receipts/{any}/post"), json!({})).await;
    assert_eq!(done.status, StatusCode::OK, "{:?}", done.body);
    assert_eq!(
        (&done.body["can_post"], &done.body["can_unpost"]),
        (&json!(false), &json!(true))
    );

    // «Только свои»: чужой — смотреть, свой — провести и отменить.
    let saved = save(by_author.to_vec()).await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    let foreign = draft(owner.clone()).await;
    let mine = draft(manager.clone()).await;
    let seen = get(&app, &manager, &format!("/api/v1/stock/documents/{foreign}"))
        .await
        .body;
    assert_eq!((&seen["editable"], &seen["can_post"]), (&json!(true), &json!(false)));
    let refused = post(
        &app,
        &manager,
        &format!("/api/v1/stock/receipts/{foreign}/post"),
        json!({}),
    )
    .await;
    assert_eq!(refused.status, StatusCode::FORBIDDEN, "{:?}", refused.body);
    let done = post(
        &app,
        &manager,
        &format!("/api/v1/stock/receipts/{mine}/post"),
        json!({}),
    )
    .await;
    assert_eq!(done.status, StatusCode::OK, "{:?}", done.body);
    let reason = json!({ "reason": "ошибка" });
    for (doc, ok) in [(owners_posted, false), (mine, true)] {
        let check = get(&app, &manager, &format!("/api/v1/stock/documents/{doc}/unpost-check")).await;
        assert_eq!(check.status == StatusCode::OK, ok, "{:?}", check.body);
        let undone = post(
            &app,
            &manager,
            &format!("/api/v1/stock/documents/{doc}/unpost"),
            reason.clone(),
        )
        .await;
        assert_eq!(undone.status == StatusCode::OK, ok, "{:?}", undone.body);
    }
    let list = get(&app, &manager, "/api/v1/stock/receipts").await.body;
    let row = |doc: Uuid| {
        list["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| id(&x["id"]) == doc)
            .unwrap()
    };
    assert_eq!(row(owners_posted)["can_unpost"], json!(false));
    assert_eq!(row(mine)["editable"], json!(true));

    // Черновик переоценки: чужой — только смотреть.
    let price = json!({ "doc_date": DATE, "lines": [{ "sku_id": sku, "qty": 1, "new_price": 2_000_000, "reason_id": r.revalue_reason }] });
    let change = post(&app, &owner, "/api/v1/stock/revaluations", price).await;
    assert_eq!(change.status, StatusCode::OK, "{:?}", change.body);
    let change = id(&change.body["id"]);
    let seen = get(&app, &manager, &format!("/api/v1/stock/documents/{change}"))
        .await
        .body;
    assert_eq!((&seen["editable"], &seen["can_post"]), (&json!(false), &json!(false)));
    let gone = post(
        &app,
        &manager,
        &format!("/api/v1/stock/revaluations/{change}/delete"),
        json!({}),
    )
    .await;
    assert_eq!(gone.status, StatusCode::FORBIDDEN, "{:?}", gone.body);

    // Инвентаризация: чужую не отменить и не завершить, считать в ней можно; свою — отменить.
    let zone = json!({ "letter": "A", "name": "Торговый зал" });
    let zone = post(&app, &owner, "/api/v1/catalog/locations/zones", zone).await;
    let place = json!({ "zone_id": zone.body["id"], "rack": 1, "shelf": null, "description": null });
    let place = post(&app, &owner, "/api/v1/catalog/locations", place).await;
    assert_eq!(place.status, StatusCode::OK, "{:?}", place.body);
    let start = json!({ "kind": "partial" });
    let theirs = post(&app, &owner, "/api/v1/stock/inventories", start.clone()).await;
    assert_eq!(theirs.status, StatusCode::OK, "{:?}", theirs.body);
    let theirs = id(&theirs.body["id"]);
    let seen = get(&app, &manager, &format!("/api/v1/stock/inventories/{theirs}")).await;
    assert_eq!((seen.status, &seen.body["decides"]), (StatusCode::OK, &json!(false)));
    for step in ["cancel", "finish"] {
        let no = post(
            &app,
            &manager,
            &format!("/api/v1/stock/inventories/{theirs}/{step}"),
            json!({}),
        )
        .await;
        assert_eq!(no.status, StatusCode::FORBIDDEN, "{step}: {:?}", no.body);
    }
    let stop = post(
        &app,
        &owner,
        &format!("/api/v1/stock/inventories/{theirs}/cancel"),
        pin(PIN),
    )
    .await;
    assert_eq!(stop.status, StatusCode::OK, "{:?}", stop.body);
    let own = post(&app, &manager, "/api/v1/stock/inventories", start).await;
    assert_eq!(
        (own.status, &own.body["decides"]),
        (StatusCode::OK, &json!(true)),
        "{:?}",
        own.body
    );
    let own = id(&own.body["id"]);
    let stop = post(
        &app,
        &manager,
        &format!("/api/v1/stock/inventories/{own}/cancel"),
        json!({}),
    )
    .await;
    assert_eq!(stop.status, StatusCode::OK, "{:?}", stop.body);
    t.drop().await;
}
