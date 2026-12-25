//! Общий поиск (ТЗ §9.10, решение владельца 23.12.2026; ADR-0056): товар, штрихкод, номер, документы, поставщики, места,
//! сотрудники — и права: продавец не находит чужих чеков, сотрудников и переоценок, закупочных цен в ответе нет.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{Resp, TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@search.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";
const SELLER_PIN: &str = "6048";

async fn get(app: &Router, auth: &str, path: &str) -> Value {
    let r = call(app, "GET", path, &[("authorization", auth)], None).await;
    assert_eq!(r.status, StatusCode::OK, "{path}: {:?}", r.body);
    r.body
}

async fn post(app: &Router, auth: &str, path: &str, body: Value) -> Resp {
    call(app, "POST", path, &[("authorization", auth)], Some(body)).await
}

async fn ok(app: &Router, auth: &str, path: &str, body: Value) -> Value {
    let r = post(app, auth, path, body).await;
    assert_eq!(r.status, StatusCode::OK, "{path}: {:?}", r.body);
    r.body
}

async fn find(app: &Router, auth: &str, q: &str) -> Value {
    let q: String = q.bytes().map(|b| format!("%{b:02X}")).collect();
    get(app, auth, &format!("/api/v1/search?q={q}")).await
}

/// Группы ответа по порядку.
fn kinds(r: &Value) -> Vec<&str> {
    let groups = r["groups"].as_array().unwrap();
    groups.iter().map(|g| g["kind"].as_str().unwrap()).collect()
}

fn group<'a>(r: &'a Value, kind: &str) -> &'a Value {
    let groups = r["groups"].as_array().unwrap();
    groups
        .iter()
        .find(|g| g["kind"] == kind)
        .unwrap_or_else(|| panic!("нет группы {kind}: {r}"))
}

fn by_name<'a>(list: &'a Value, name: &str) -> &'a Value {
    list.as_array().unwrap().iter().find(|x| x["name"] == name).unwrap()
}

struct Shop {
    app: Router,
    seeded: Seeded,
    owner: String,
    seller: String,
    receipt: Uuid,
}

impl Shop {
    fn user(&self, role: RoleCode) -> Uuid {
        self.seeded.users.iter().find(|u| u.role == role).unwrap().user_id
    }

    /// Проведённый приход одного товара: 37 × 2, 38 × 3 на месте A1.
    async fn new(t: &TestDb) -> Shop {
        let app = t.app();
        let seeded = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
        let mut auth = Vec::new();
        for (role, pin) in [(RoleCode::Owner, PIN), (RoleCode::Seller, SELLER_PIN)] {
            let u = seeded.users.iter().find(|u| u.role == role).unwrap();
            auth.push(sign_in(&app, EMAIL, PASSWORD, u.user_id, &u.temporary_pin, pin).await.1);
        }
        let [owner, seller] = <[String; 2]>::try_from(auth).unwrap();
        let refs = get(&app, &owner, "/api/v1/catalog/references").await;
        let scale = by_name(&refs["size_scales"], "Обувь RU");
        let size = |l: &str| {
            let v = scale["values"].as_array().unwrap().iter().find(|v| v["label"] == l);
            v.unwrap()["id"].clone()
        };
        let supplier = ok(
            &app,
            &owner,
            "/api/v1/catalog/suppliers",
            json!({ "name": "ТОО «Обувь Опт»", "contact_name": "Ержан", "phone": "+77015554433", "city": "Алматы" }),
        )
        .await;
        let zone = ok(
            &app,
            &owner,
            "/api/v1/catalog/locations/zones",
            json!({ "letter": "Q", "name": "Витрина" }),
        )
        .await;
        let place = ok(
            &app,
            &owner,
            "/api/v1/catalog/locations",
            json!({ "zone_id": zone["id"], "rack": 7, "shelf": null, "description": "у примерочной" }),
        )
        .await;
        let doc = ok(
            &app,
            &owner,
            "/api/v1/stock/receipts",
            json!({ "doc_date": "2026-12-02", "supplier_id": supplier["id"], "lines": [] }),
        )
        .await;
        let receipt = Uuid::parse_str(doc["id"].as_str().unwrap()).unwrap();
        ok(
            &app,
            &owner,
            &format!("/api/v1/stock/receipts/{receipt}/products"),
            json!({
                "version": doc["version"], "name": "Сапоги «Поиск»", "article": "SRCH-77",
                "category_id": by_name(&refs["categories"], "Обувь")["id"], "type_name": "Сапоги", "gender": "female",
                "season": "winter", "unit_cost": 1_234_500, "sale_price": 2_400_000, "location_id": place["id"],
                "sizes": [{ "size_value_id": size("37"), "qty": 2 }, { "size_value_id": size("38"), "qty": 3 }]
            }),
        )
        .await;
        ok(
            &app,
            &owner,
            &format!("/api/v1/stock/receipts/{receipt}/post"),
            json!({ "confirmation": { "by": "pin", "pin": PIN } }),
        )
        .await;
        Shop {
            app,
            seeded,
            owner,
            seller,
            receipt,
        }
    }
}

#[tokio::test]
async fn finds_goods_documents_suppliers_places_and_staff() {
    let t = TestDb::new().await;
    let s = Shop::new(&t).await;

    // Название — в любом порядке слов; артикул — без дефиса; и то и другое — в чужой раскладке (замечание 608).
    for q in ["поиск сапоги", "srch77", "SRCH-77", "ыкср-77", "cfgjub", "Gjbcr cfg"] {
        let r = find(&s.app, &s.owner, q).await;
        assert_eq!(r["open"], false);
        let hit = &group(&r, "products")["hits"][0];
        assert_eq!(hit["name"], "Сапоги «Поиск»", "{q}: {r}");
        assert_eq!(hit["sizes"], json!(["37", "38"]));
        assert_eq!(hit["places"], json!(["Q7"]));
        assert_eq!(
            (hit["qty"].as_i64(), hit["amount"].as_i64()),
            (Some(5), Some(2_400_000))
        );
    }

    // Касса и окна документов ищут товар так же.
    let r = get(&s.app, &s.owner, "/api/v1/stock/products?q=cfgjub").await;
    assert_eq!(r[0]["name"], "Сапоги «Поиск»", "{r}");

    // Штрихкод — одна находка, сразу размер.
    let goods = get(&s.app, &s.owner, "/api/v1/stock/products?q=SRCH-77").await;
    let sku = &goods[0]["skus"][1];
    let r = find(&s.app, &s.owner, sku["barcode"].as_str().unwrap()).await;
    assert_eq!((r["open"].clone(), kinds(&r)), (json!(true), vec!["products"]), "{r}");
    assert_eq!(r["groups"][0]["hits"][0]["sku_id"], sku["sku_id"]);
    let r = find(&s.app, &s.owner, "4870000000000").await;
    assert_eq!((r["open"].clone(), kinds(&r).len()), (json!(false), 0), "{r}");

    // Документ — по номеру, виду с номером и поставщику.
    for q in ["1", "№ 1", "приёмка 1", "приемка", "Приёмка", "приход 1", "обувь опт"]
    {
        let r = find(&s.app, &s.owner, q).await;
        let hit = &group(&r, "documents")["hits"][0];
        assert_eq!(hit["id"], json!(s.receipt), "{q}: {r}");
        assert_eq!(
            (&hit["kind"], &hit["status"], &hit["at"]),
            (&json!("receipt"), &json!("posted"), &json!("2026-12-02"))
        );
        assert_eq!(hit["notes"], json!(["ТОО «Обувь Опт»"]));
    }
    let r = find(&s.app, &s.owner, "списание 1").await;
    assert!(kinds(&r).is_empty(), "{r}");

    // Поставщик — по названию, контакту и телефону в любом виде.
    for q in ["обувь опт", "Ержан", "8 701 555 44 33", "+7 701 555"] {
        let r = find(&s.app, &s.owner, q).await;
        assert_eq!(group(&r, "suppliers")["hits"][0]["name"], "ТОО «Обувь Опт»", "{q}: {r}");
    }
    // Место — по коду, метке (и в русской раскладке, замечание 473) и описанию.
    for q in ["q7", "LQ7", "ДЙ7", "примерочной"] {
        let r = find(&s.app, &s.owner, q).await;
        assert_eq!(group(&r, "places")["hits"][0]["name"], "Q7", "{q}: {r}");
    }
    let r = find(&s.app, &s.owner, "Дарья").await;
    assert_eq!(
        group(&r, "staff")["hits"][0]["id"],
        json!(s.user(RoleCode::Owner)),
        "{r}"
    );

    // Пустой запрос и одна буква — без результатов.
    for q in ["", "  ", "с"] {
        assert!(kinds(&find(&s.app, &s.owner, q).await).is_empty(), "{q}");
    }
}

/// Замечание 522 к b1.17: «туфли» не находило «Туфли» в базе Mac (локаль «C»). Тестовые базы — с той же локалью.
#[tokio::test]
async fn letter_case_does_not_matter_in_any_database_locale() {
    let t = TestDb::new().await;
    let locale: String =
        sqlx::query_scalar("SELECT datctype::text FROM pg_database WHERE datname = current_database()")
            .fetch_one(&t.owner)
            .await
            .unwrap();
    assert_eq!(locale, "C");
    let s = Shop::new(&t).await;
    let enc = |q: &str| -> String { q.bytes().map(|b| format!("%{b:02X}")).collect() };
    for q in ["сапоги", "САПОГИ", "сапо", "поиск"] {
        // Касса и списки товаров, общий поиск, список приёмок.
        for path in ["stock/products", "stock/catalog", "stock/receipts"] {
            let r = get(&s.app, &s.owner, &format!("/api/v1/{path}?q={}", enc(q))).await;
            assert!(r.to_string().contains("Сапоги «Поиск»"), "{path} {q}: {r}");
        }
        let r = find(&s.app, &s.owner, q).await;
        assert_eq!(group(&r, "products")["hits"][0]["name"], "Сапоги «Поиск»", "{q}: {r}");
    }
    // Русские, казахские и латинские буквы.
    let (upper, lower) = ("ЁЖИК ЩЪЫЬЭЮЯ ӘҒҚҢӨҰҮҺІ BT-01", "ёжик щъыьэюя әғқңөұүһі bt-01");
    let got: String = sqlx::query_scalar("SELECT app_lower($1)")
        .bind(upper)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(got, lower);
}

#[tokio::test]
async fn more_than_five_offers_the_list() {
    let t = TestDb::new().await;
    let s = Shop::new(&t).await;
    for n in 0..6 {
        ok(
            &s.app,
            &s.owner,
            "/api/v1/catalog/suppliers",
            json!({ "name": format!("Фабрика {n}") }),
        )
        .await;
    }
    let r = find(&s.app, &s.owner, "фабрика").await;
    let g = group(&r, "suppliers");
    assert_eq!(g["hits"].as_array().unwrap().len(), 5);
    assert_eq!(g["more"], json!([{ "list": "suppliers", "q": "фабрика" }]));
    let all = get(
        &s.app,
        &s.owner,
        "/api/v1/stock/suppliers?q=%D1%84%D0%B0%D0%B1%D1%80%D0%B8%D0%BA%D0%B0",
    )
    .await;
    assert_eq!(all["count"], 6);
    let r = find(&s.app, &s.owner, "SRCH-77").await;
    assert_eq!(group(&r, "products")["more"], json!([]));
}

#[tokio::test]
async fn results_follow_the_rights_of_the_role() {
    let t = TestDb::new().await;
    let s = Shop::new(&t).await;
    ok(&s.app, &s.owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    let goods = get(&s.app, &s.owner, "/api/v1/stock/products?q=SRCH-77").await;
    let sale = ok(
        &s.app,
        &s.owner,
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": goods[0]["skus"][0]["sku_id"], "qty": 1 }],
                "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] }),
    )
    .await;
    let number = sale["number"].as_i64().unwrap();
    let scan = format!("99{number:010}");

    // Владелец: число — сначала чеки, потом документы; штрихкод чека открывает его сразу.
    let r = find(&s.app, &s.owner, &number.to_string()).await;
    assert_eq!(&kinds(&r)[..2], ["checks", "documents"], "{r}");
    let hit = &group(&r, "checks")["hits"][0];
    assert_eq!(
        (&hit["kind"], &hit["id"], hit["amount"].as_i64()),
        (&json!("sale"), &sale["id"], Some(2_400_000))
    );
    let r = find(&s.app, &s.owner, &scan).await;
    assert_eq!((r["open"].clone(), kinds(&r)), (json!(true), vec!["checks"]), "{r}");
    let r = find(&s.app, &s.owner, &format!("возврат {number}")).await;
    assert!(kinds(&r).is_empty(), "{r}");

    // Продавец: чужого чека нет ни по номеру, ни по штрихкоду, ни по слову; сотрудников — нет.
    for q in [number.to_string(), scan.clone(), "чек".to_owned(), "Дарья".to_owned()] {
        let r = find(&s.app, &s.seller, &q).await;
        assert!(
            !kinds(&r).contains(&"checks") && !kinds(&r).contains(&"staff"),
            "{q}: {r}"
        );
    }
    // Товар он видит, закупочной цены нет ни у кого.
    for auth in [&s.owner, &s.seller] {
        let r = find(&s.app, auth, "сапоги").await;
        assert_eq!(group(&r, "products")["hits"][0]["name"], "Сапоги «Поиск»");
        assert!(!r.to_string().contains("1234500"), "{r}");
    }
    // Чек, где он продавец, — его.
    sqlx::query("UPDATE pos_checks SET seller_id = $1")
        .bind(s.user(RoleCode::Seller))
        .execute(&t.owner)
        .await
        .unwrap();
    let r = find(&s.app, &s.seller, &number.to_string()).await;
    assert_eq!(group(&r, "checks")["hits"][0]["id"], sale["id"], "{r}");

    // Без права на товары и документы — ни товаров, ни документов, ни поставщиков, ни мест.
    sqlx::query("DELETE FROM role_permissions WHERE permission LIKE 'stock.%'")
        .execute(&t.owner)
        .await
        .unwrap();
    for q in ["сапоги", "приёмка", "обувь опт", "q7"] {
        let r = find(&s.app, &s.seller, q).await;
        assert!(kinds(&r).is_empty(), "{q}: {r}");
    }
    // Без входа поиска нет.
    let r = call(&s.app, "GET", "/api/v1/search?q=1", &[], None).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
}
