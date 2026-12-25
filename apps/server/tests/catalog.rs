//! Каталог (веха В1): справочники по умолчанию, товар с размерами и штрихкодами, поставщики, места хранения.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::http::StatusCode;
use common::{TestDb, call, sign_in};
use contracts::RoleCode;
use domain::Money;
use domain::money::Currency;
use module_catalog::{NewProduct, NewSku, create_product};
use platform::{Ctx, Granted};
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@catalog.test";
const PASSWORD: &str = "owner-password-123";

fn owner(s: &Seeded) -> &seed::SeededUser {
    s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap()
}

fn ctx(s: &Seeded) -> Ctx {
    Ctx {
        tenant_id: s.tenant_id,
        store_id: Some(s.store_id),
        device_id: None,
        user_id: Some(owner(s).user_id),
        granted: Granted::default(),
        pin_free: false,
    }
}

fn product(category_id: Uuid, article: &str, sizes: Vec<NewSku>) -> NewProduct {
    NewProduct {
        name: "Ботильоны замша".into(),
        article: article.into(),
        factory_article: None,
        category_id,
        type_name: "Ботильоны".into(),
        gender: "female".into(),
        season: "demi".into(),
        color: Some("чёрный".into()),
        material: Some("замша".into()),
        brand: None,
        country: None,
        attributes: vec![("Каблук".into(), "7 см".into())],
        description: None,
        sale_price: Money::new(2_400_000, Currency::KZT),
        location_id: None,
        supplier_id: None,
        draft_doc_id: None,
        photo_file_ids: Vec::new(),
        sizes,
        unit_code: None,
    }
}

async fn refs(app: &axum::Router, auth: &str) -> Value {
    let r = call(
        app,
        "GET",
        "/api/v1/catalog/references",
        &[("authorization", auth)],
        None,
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    r.body
}

fn category(refs: &Value, name: &str) -> Uuid {
    let c = refs["categories"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == name)
        .unwrap();
    Uuid::parse_str(c["id"].as_str().unwrap()).unwrap()
}

fn size(refs: &Value, scale: &str, label: &str) -> Uuid {
    let s = refs["size_scales"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == scale)
        .unwrap();
    let v = s["values"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["label"] == label)
        .unwrap();
    Uuid::parse_str(v["id"].as_str().unwrap()).unwrap()
}

#[tokio::test]
async fn new_store_gets_default_references() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let (_, auth) = sign_in(
        &app,
        EMAIL,
        PASSWORD,
        owner(&s).user_id,
        &owner(&s).temporary_pin,
        "4821",
    )
    .await;
    let r = refs(&app, &auth).await;
    let cats: Vec<&str> = r["categories"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        cats,
        [
            "Обувь",
            "Одежда",
            "Носки и колготки",
            "Сумки",
            "Головные уборы",
            "Аксессуары"
        ]
    );
    // 25 причин ТЗ 7.6 и «другое» для списания (ADR-0019 п. 2), возврата, расхождения, внесения и изъятия (замечание 286);
    // 5 причин отмены заказа (ADR-0072).
    assert_eq!(r["reasons"].as_array().unwrap().len(), 35);
    let writeoffs = r["expense_categories"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["name"] == "Списания")
        .unwrap();
    assert_eq!(
        (writeoffs["pnl_group"].as_str(), writeoffs["is_system"].as_bool()),
        (Some("writeoff"), Some(true))
    );
    let shoes = r["size_scales"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "Обувь RU")
        .unwrap();
    assert_eq!(shoes["values"].as_array().unwrap().len(), 69);
    assert_eq!(shoes["values"][1]["label"], "16,5");
    assert_eq!(r["units"].as_array().unwrap().len(), 3);
    t.drop().await;
}

#[tokio::test]
async fn product_with_sizes_gets_sequential_internal_barcodes_and_can_be_found() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let (_, auth) = sign_in(
        &app,
        EMAIL,
        PASSWORD,
        owner(&s).user_id,
        &owner(&s).temporary_pin,
        "4821",
    )
    .await;
    let r = refs(&app, &auth).await;
    let shoes = category(&r, "Обувь");
    let (s37, s38) = (size(&r, "Обувь RU", "37"), size(&r, "Обувь RU", "38"));

    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let created = create_product(
        &mut tx,
        &ctx(&s),
        product(
            shoes,
            "BT-001",
            vec![
                NewSku {
                    size_value_id: Some(s37),
                    ..Default::default()
                },
                NewSku {
                    size_value_id: Some(s38),
                    factory_barcode: Some("4006381333931".into()),
                    ..Default::default()
                },
            ],
        ),
    )
    .await
    .unwrap();
    let second = create_product(
        &mut tx,
        &ctx(&s),
        product(
            shoes,
            "BT-002",
            vec![NewSku {
                size_value_id: Some(s37),
                ..Default::default()
            }],
        ),
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();

    assert_eq!(created.unit_code, "pair", "единица — по категории «Обувь»");
    assert_eq!(
        created.skus[0].barcode, "2000000000015",
        "первый внутренний EAN-13 магазина"
    );
    assert_eq!(
        created.skus[1].barcode, "4006381333931",
        "заводской штрихкод сохраняется как есть"
    );
    assert_eq!(second.skus[0].barcode, "2000000000022", "счётчик продолжается");

    let found = call(
        &app,
        "GET",
        "/api/v1/catalog/barcodes/2000000000015",
        &[("authorization", &auth)],
        None,
    )
    .await;
    assert_eq!(found.status, StatusCode::OK);
    assert_eq!(
        (found.body["article"].as_str(), found.body["size_label"].as_str()),
        (Some("BT-001"), Some("37"))
    );
    assert_eq!(found.body["sale_price"], 2_400_000);
    let missing = call(
        &app,
        "GET",
        "/api/v1/catalog/barcodes/2000000099999",
        &[("authorization", &auth)],
        None,
    )
    .await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);

    let card = call(
        &app,
        "GET",
        &format!("/api/v1/catalog/products/{}", created.product_id),
        &[("authorization", &auth)],
        None,
    )
    .await;
    assert_eq!(card.status, StatusCode::OK);
    assert_eq!(card.body["product_type"], "Ботильоны");
    let labels: Vec<&str> = card.body["skus"]
        .as_array()
        .unwrap()
        .iter()
        .map(|k| k["size_label"].as_str().unwrap())
        .collect();
    assert_eq!(labels, ["37", "38"]);

    let audit: i64 =
        sqlx::query_scalar("SELECT count(*) FROM audit_log WHERE entity = 'products' AND action = 'create'")
            .fetch_one(&t.owner)
            .await
            .unwrap();
    assert_eq!(audit, 2);
    t.drop().await;
}

#[tokio::test]
async fn product_validation_errors() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let (_, auth) = sign_in(
        &app,
        EMAIL,
        PASSWORD,
        owner(&s).user_id,
        &owner(&s).temporary_pin,
        "4821",
    )
    .await;
    let r = refs(&app, &auth).await;
    let (shoes, bags) = (category(&r, "Обувь"), category(&r, "Сумки"));
    let (s37, xs) = (size(&r, "Обувь RU", "37"), size(&r, "Одежда буквенная", "XS"));

    let try_create = |p: NewProduct| {
        let db = t.db.clone();
        let c = ctx(&s);
        async move {
            let mut tx = db.tenant_tx(c.tenant_id).await.unwrap();
            let res = create_product(&mut tx, &c, p).await.map(|_| ());
            if res.is_ok() {
                tx.commit().await.unwrap();
            }
            res.map_err(|e| e.to_string())
        }
    };
    try_create(product(
        shoes,
        "A-1",
        vec![NewSku {
            size_value_id: Some(s37),
            ..Default::default()
        }],
    ))
    .await
    .unwrap();
    assert_eq!(
        try_create(product(
            shoes,
            "A-1",
            vec![NewSku {
                size_value_id: Some(s37),
                ..Default::default()
            }]
        ))
        .await,
        Err("Товар с артикулом «A-1» уже есть".into())
    );
    assert_eq!(
        try_create(product(
            shoes,
            "A-2",
            vec![NewSku {
                size_value_id: Some(xs),
                ..Default::default()
            }]
        ))
        .await,
        Err("Размер не из шкалы категории".into())
    );
    assert_eq!(
        try_create(product(
            shoes,
            "A-3",
            vec![
                NewSku {
                    size_value_id: Some(s37),
                    ..Default::default()
                },
                NewSku {
                    size_value_id: Some(s37),
                    ..Default::default()
                }
            ]
        ))
        .await,
        Err("Размер повторяется".into())
    );
    assert_eq!(
        try_create(product(
            bags,
            "A-4",
            vec![NewSku {
                size_value_id: Some(s37),
                ..Default::default()
            }]
        ))
        .await,
        Err("У товара этой категории нет размеров — один вариант без размера".into())
    );
    try_create(product(bags, "A-5", vec![NewSku::default()])).await.unwrap();
    assert_eq!(
        try_create(product(
            shoes,
            "A-6",
            vec![NewSku {
                size_value_id: Some(s37),
                ntin: Some("12".into()),
                ..Default::default()
            }]
        ))
        .await,
        Err("Код НКТ: NTIN — 13–14 цифр, GTIN — 8, 13 или 14 цифр".into())
    );
    t.drop().await;
}

#[tokio::test]
async fn suppliers_and_places_follow_permissions() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let (device, auth) = sign_in(
        &app,
        EMAIL,
        PASSWORD,
        owner(&s).user_id,
        &owner(&s).temporary_pin,
        "4821",
    )
    .await;
    let seller = s.users.iter().find(|u| u.role == RoleCode::Seller).unwrap();
    let login = call(
        &app,
        "POST",
        "/api/v1/auth/login/badge",
        &[("x-device-token", &device)],
        Some(json!({"code": seller.badge})),
    )
    .await;
    let seller_auth = common::bearer(login.body["session_token"].as_str().unwrap());
    call(
        &app,
        "POST",
        "/api/v1/auth/pin/change",
        &[("authorization", &seller_auth)],
        Some(json!({"current_pin": seller.temporary_pin, "new_pin": "5937"})),
    )
    .await;

    let input = json!({"name": "  ТОО «Обувь Опт»  ", "tax_id": "123456789013", "contact_name": null, "phone": "+7 701 123-45-67",
                       "whatsapp": null, "city": "Алматы", "address": null, "payment_delay_days": 14, "delivery_terms": null});
    let denied = call(
        &app,
        "POST",
        "/api/v1/catalog/suppliers",
        &[("authorization", &seller_auth)],
        Some(input.clone()),
    )
    .await;
    assert_eq!(
        denied.status,
        StatusCode::FORBIDDEN,
        "продавцу поставщики не разрешены (5.2)"
    );
    let created = call(
        &app,
        "POST",
        "/api/v1/catalog/suppliers",
        &[("authorization", &auth)],
        Some(input),
    )
    .await;
    assert_eq!(created.status, StatusCode::OK, "{:?}", created.body);
    assert_eq!(
        (created.body["name"].as_str(), created.body["phone"].as_str()),
        (Some("ТОО «Обувь Опт»"), Some("+77011234567"))
    );
    let bad = call(
        &app,
        "POST",
        "/api/v1/catalog/suppliers",
        &[("authorization", &auth)],
        Some(json!({"name": "X", "phone": "8701"})),
    )
    .await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY);
    let list = call(
        &app,
        "GET",
        "/api/v1/catalog/suppliers",
        &[("authorization", &seller_auth)],
        None,
    )
    .await;
    assert_eq!(
        list.body.as_array().unwrap().len(),
        1,
        "список виден и продавцу — для черновика приёмки"
    );

    let zone = call(
        &app,
        "POST",
        "/api/v1/catalog/locations/zones",
        &[("authorization", &auth)],
        Some(json!({"letter": null, "name": "Зал"})),
    )
    .await;
    assert_eq!(zone.body["letter"], "A");
    let zone_id = zone.body["id"].as_str().unwrap();
    let rack = call(
        &app,
        "POST",
        "/api/v1/catalog/locations/racks",
        &[("authorization", &auth)],
        Some(json!({"zone_id": zone_id, "rack": 5, "shelves": 3})),
    )
    .await;
    let codes: Vec<&str> = rack
        .body
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["code"].as_str().unwrap())
        .collect();
    assert_eq!(codes, ["A5-1", "A5-2", "A5-3"]);
    assert_eq!(rack.body[0]["label_code"], "LA5-1");
    let dup = call(
        &app,
        "POST",
        "/api/v1/catalog/locations/racks",
        &[("authorization", &auth)],
        Some(json!({"zone_id": zone_id, "rack": 5, "shelves": 1})),
    )
    .await;
    assert_eq!(dup.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(dup.body["message"], "Место A5-1 уже есть");
    let seller_zone = call(
        &app,
        "POST",
        "/api/v1/catalog/locations/zones",
        &[("authorization", &seller_auth)],
        Some(json!({"letter": "B", "name": "Склад"})),
    )
    .await;
    assert_eq!(seller_zone.status, StatusCode::FORBIDDEN);
    let id = rack.body[2]["id"].as_str().unwrap();
    let off = call(
        &app,
        "POST",
        &format!("/api/v1/catalog/locations/{id}/disable"),
        &[("authorization", &auth)],
        None,
    )
    .await;
    assert_eq!(off.status, StatusCode::NO_CONTENT);
    let places = call(
        &app,
        "GET",
        "/api/v1/catalog/locations",
        &[("authorization", &seller_auth)],
        None,
    )
    .await;
    assert_eq!(places.body[0]["locations"][2]["disabled"], true);
    t.drop().await;
}
