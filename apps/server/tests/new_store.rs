//! Новый пустой магазин командой `create-store`: только владелец, всё нужное для первой приёмки уже есть.
#![allow(clippy::unwrap_used, clippy::expect_used, dead_code)]

mod common;

use axum::http::StatusCode;
use common::{TestDb, call, sign_in};
use retail_server::new_store::{self, StoreFile};
use serde_json::{Value, json};

const EMAIL: &str = "owner@new-store.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";

fn file(change: impl FnOnce(&mut Value)) -> StoreFile {
    let mut v = json!({ "name": "Новый магазин", "city": "Астана", "owner_email": EMAIL, "owner_first_name": "Дарья",
                        "new_product_gender": "female" });
    change(&mut v);
    serde_json::from_value(v).unwrap()
}

#[tokio::test]
async fn new_store_is_empty_and_ready_for_first_receipt() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = new_store::create(&t.db, &file(|_| {}), PASSWORD).await.unwrap();
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let count: (i64, i64, i64) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM products), (SELECT count(*) FROM documents)",
    )
    .fetch_one(&mut *tx)
    .await
    .unwrap();
    assert_eq!(count, (1, 0, 0));
    drop(tx);

    let auth = sign_in(&app, EMAIL, PASSWORD, s.owner_id, &s.temporary_pin, PIN)
        .await
        .1;
    let get = async |path: &str| {
        let r = call(&app, "GET", path, &[("authorization", &auth)], None).await;
        assert_eq!(r.status, StatusCode::OK, "{path}: {:?}", r.body);
        r.body
    };
    let post = async |path: &str, body: Value| {
        let r = call(&app, "POST", path, &[("authorization", &auth)], Some(body)).await;
        assert_eq!(r.status, StatusCode::OK, "{path}: {:?}", r.body);
        r.body
    };
    let company = get("/api/v1/core/company").await;
    assert_eq!(company["name"], "Новый магазин");

    // Первая приёмка из Excel с правкой справочников не требует: категория, размеры и причины есть.
    let d = call(
        &app,
        "POST",
        "/api/v1/stock/receipts",
        &[("authorization", &auth)],
        Some(json!({ "doc_date": "2026-12-02", "lines": [] })),
    )
    .await
    .body;
    let doc = d["id"].as_str().unwrap();
    let row = json!({ "line": 2, "article": "7001", "factory_article": "AB-1", "name": "Туфли", "category": "Обувь",
        "product_type": "Туфли", "gender": "", "season": "", "color": "", "brand": "", "material": "", "country": "",
        "attributes": [{ "name": "№ в тетради", "value": "7001" }], "sizes": "35, 36×2, 45", "cost": "1000",
        "price": "2100", "barcode": "" });
    post(
        &format!("/api/v1/stock/receipts/{doc}/import"),
        json!({ "version": d["version"], "file_name": "a.xlsx", "rows": [row], "columns": [] }),
    )
    .await;
    let posted = post(
        &format!("/api/v1/stock/receipts/{doc}/post"),
        json!({ "confirmation": { "by": "pin", "pin": PIN } }),
    )
    .await;
    assert_eq!(posted["total_qty"], 4);
    t.drop().await;
}

#[tokio::test]
async fn new_store_refuses_bad_data() {
    let t = TestDb::new().await;
    new_store::create(&t.db, &file(|_| {}), PASSWORD).await.unwrap();
    let error = async |f: StoreFile| match new_store::create(&t.db, &f, PASSWORD).await {
        Err(e) => e.to_string(),
        Ok(_) => panic!("магазин создан"),
    };
    assert!(error(file(|_| {})).await.contains("e-mail уже у владельца"));
    assert!(
        error(file(|v| v["name"] = json!(" ")))
            .await
            .contains("название магазина")
    );
    assert!(
        error(file(|v| v["legal_form"] = json!("ooo")))
            .await
            .contains("legal_form")
    );
    let bin = file(|v| {
        v["owner_email"] = json!("second@new-store.test");
        v["tax_id"] = json!("123");
    });
    assert!(error(bin).await.contains("12"));
    // Неудачная попытка следов не оставляет.
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM tenants")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(n, 1);
    t.drop().await;
}
