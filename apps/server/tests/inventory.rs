//! Инвентаризация (ADR-0052): полная исправляет остатки и останавливает продажи; частичная меняет только места,
//! расхождения ждут решения «На проверке». Остатки, партии и деньги сверяются до тиына.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@inventory.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";
const SELLER_PIN: &str = "6048";
const BOOTS: i64 = 1_200_000;
const SNEAKERS: i64 = 987_600;
const INV: &str = "/api/v1/stock/inventories";
const SETTING: &str = "/api/v1/core/settings/inventory";
const REVIEWS: &str = "/api/v1/stock/inventory-reviews";

async fn get(app: &Router, auth: &str, path: &str) -> common::Resp {
    call(app, "GET", path, &[("authorization", auth)], None).await
}

async fn post(app: &Router, auth: &str, path: &str, body: Value) -> common::Resp {
    call(app, "POST", path, &[("authorization", auth)], Some(body)).await
}

async fn ok(app: &Router, auth: &str, path: &str, body: Value) -> Value {
    let r = post(app, auth, path, body).await;
    assert_eq!(r.status, StatusCode::OK, "{path}: {:?}", r.body);
    r.body
}

fn id(v: &Value) -> Uuid {
    Uuid::parse_str(v.as_str().unwrap()).unwrap()
}

fn pin(p: &str) -> Value {
    json!({ "confirmation": { "by": "pin", "pin": p } })
}

/// Магазин с двумя местами и товаром: ботильоны 37 × 2, 38 × 3 и кроссовки 37 × 2, 38 × 2 — всё на A1.
struct Shop {
    t: TestDb,
    app: Router,
    s: Seeded,
    /// Токен компьютера владельца.
    device: String,
    owner: String,
    seller: String,
    a1: Uuid,
    a2: Uuid,
    boots: Uuid,
    boots37: Uuid,
    boots38: Uuid,
    sneakers37: Uuid,
    sneakers38: Uuid,
}

impl Shop {
    async fn new() -> Shop {
        let t = TestDb::new().await;
        let app = t.app();
        let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
        let user = |role: RoleCode| s.users.iter().find(|u| u.role == role).unwrap();
        let o = user(RoleCode::Owner);
        let (device, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
        let u = user(RoleCode::Seller);
        let (_, seller) = sign_in(&app, EMAIL, PASSWORD, u.user_id, &u.temporary_pin, SELLER_PIN).await;
        let zone = ok(
            &app,
            &owner,
            "/api/v1/catalog/locations/zones",
            json!({ "letter": "A", "name": "Торговый зал" }),
        )
        .await;
        let mut places = Vec::new();
        for rack in [1, 2] {
            let p = ok(
                &app,
                &owner,
                "/api/v1/catalog/locations",
                json!({ "zone_id": zone["id"], "rack": rack, "shelf": null, "description": null }),
            )
            .await;
            places.push(id(&p["id"]));
        }
        let (boots, b) = receipt(&app, &owner, "Ботильоны замша", "BT-1", BOOTS, [2, 3], places[0]).await;
        let (_, n) = receipt(&app, &owner, "Кроссовки белые", "KR-1", SNEAKERS, [2, 2], places[0]).await;
        Shop {
            t,
            app,
            s,
            device,
            owner,
            seller,
            a1: places[0],
            a2: places[1],
            boots,
            boots37: b[0],
            boots38: b[1],
            sneakers37: n[0],
            sneakers38: n[1],
        }
    }

    async fn start(&self, kind: &str) -> String {
        let mut b = pin(PIN);
        b["kind"] = json!(kind);
        let v = ok(&self.app, &self.owner, INV, b).await;
        assert_eq!(v["status"], "counting");
        let path = format!("{INV}/{}", id(&v["id"]));
        // Кто начал, тот и считает: второй раз не спрашивают (замечание 450).
        assert_ne!(v["counter"], Value::Null);
        path
    }

    async fn act(&self, path: &str, what: &str, body: Value) -> Value {
        ok(&self.app, &self.owner, &format!("{path}/{what}"), body).await
    }

    /// Посчитать место целиком: метка, товары, «Место готово».
    async fn count(&self, path: &str, place: Uuid, goods: &[(Uuid, i32)]) -> Value {
        self.act(path, "place", json!({ "location_id": place })).await;
        for (sku, qty) in goods {
            self.act(path, "add", json!({ "sku_id": sku, "qty": qty })).await;
        }
        self.act(path, "done", json!({})).await
    }

    /// «Продажи при полной инвентаризации» — «остановлены» (ADR-0147).
    async fn stop_sales(&self) {
        ok(&self.app, &self.owner, SETTING, json!({ "stop_sales": true })).await;
    }

    async fn open_shift(&self) {
        ok(
            &self.app,
            &self.owner,
            "/api/v1/pos/shifts/open",
            json!({ "cash_start": 0 }),
        )
        .await;
    }

    async fn sell(&self, sku: Uuid) -> common::Resp {
        let body = json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": 1 }],
            "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] });
        post(&self.app, &self.owner, "/api/v1/pos/checks", body).await
    }

    async fn scalar(&self, sql: &str, arg: Uuid) -> i64 {
        let mut tx = self.t.db.tenant_tx(self.s.tenant_id).await.unwrap();
        let v: Option<i64> = sqlx::query_scalar(sql).bind(arg).fetch_one(&mut *tx).await.unwrap();
        tx.commit().await.unwrap();
        v.unwrap_or(0)
    }

    /// Остаток и его себестоимость; партии, движения и остаток обязаны сходиться.
    async fn stock(&self, sku: Uuid) -> (i64, i64) {
        let qty = self
            .scalar("SELECT sum(qty)::bigint FROM stock_balances WHERE sku_id = $1", sku)
            .await;
        let cost = self
            .scalar(
                "SELECT sum(cost_amount)::bigint FROM stock_balances WHERE sku_id = $1",
                sku,
            )
            .await;
        for (what, table, q, c) in [
            ("движения", "stock_moves", "qty", "cost_amount"),
            ("партии", "batches", "qty_left", "qty_left * unit_cost"),
        ] {
            let sum = |x: &str| format!("SELECT sum({x})::bigint FROM {table} WHERE sku_id = $1");
            assert_eq!(self.scalar(&sum(q), sku).await, qty, "{what}: количество");
            assert_eq!(self.scalar(&sum(c), sku).await, cost, "{what}: себестоимость");
        }
        (qty, cost)
    }

    async fn place_of(&self, sku: Uuid) -> Uuid {
        let mut tx = self.t.db.tenant_tx(self.s.tenant_id).await.unwrap();
        let v: Uuid = sqlx::query_scalar(
            "SELECT COALESCE(k.location_id, p.location_id) FROM skus k JOIN products p ON p.id = k.product_id
             WHERE k.id = $1",
        )
        .bind(sku)
        .fetch_one(&mut *tx)
        .await
        .unwrap();
        tx.commit().await.unwrap();
        v
    }
}

async fn receipt(
    app: &Router,
    auth: &str,
    name: &str,
    article: &str,
    cost: i64,
    qty: [i32; 2],
    place: Uuid,
) -> (Uuid, Vec<Uuid>) {
    let refs = get(app, auth, "/api/v1/catalog/references").await.body;
    let find =
        |list: &Value, key: &str, val: &str| list.as_array().unwrap().iter().find(|x| x[key] == val).unwrap().clone();
    let scale = find(&refs["size_scales"], "name", "Обувь RU");
    let size = |l: &str| find(&scale["values"], "label", l)["id"].clone();
    let doc = ok(
        app,
        auth,
        "/api/v1/stock/receipts",
        json!({ "doc_date": "2026-12-02", "lines": [] }),
    )
    .await;
    let path = format!("/api/v1/stock/receipts/{}", id(&doc["id"]));
    ok(
        app,
        auth,
        &format!("{path}/products"),
        json!({
            "version": doc["version"], "name": name, "article": article,
            "category_id": find(&refs["categories"], "name", "Обувь")["id"], "type_name": "Ботильоны",
            "gender": "female", "season": "demi", "unit_cost": cost, "sale_price": 2_400_000, "location_id": place,
            "sizes": [{ "size_value_id": size("37"), "qty": qty[0] }, { "size_value_id": size("38"), "qty": qty[1] }]
        }),
    )
    .await;
    let posted = ok(app, auth, &format!("{path}/post"), pin(PIN)).await;
    let sku = |l: &str| id(&find(&posted["lines"], "size_label", l)["sku_id"]);
    (id(&posted["lines"][0]["product_id"]), vec![sku("37"), sku("38")])
}

fn rows<'a>(v: &'a Value, kind: &str) -> Vec<&'a Value> {
    let list = v["review"]["rows"].as_array().unwrap();
    list.iter().filter(|x| x["kind"] == kind).collect()
}

/// Полная, продажи остановлены настройкой: касса не продаёт, без непосчитанных мест не завершается; недостача — списанием, излишек — партией,
/// пересортица — зачётом; остатки, партии и деньги сходятся до тиына.
#[tokio::test]
async fn full_fixes_stock_and_stops_register() {
    let x = Shop::new().await;
    x.stop_sales().await;
    x.open_shift().await;
    let path = x.start("full").await;

    let sale = x.sell(x.boots37).await;
    assert_eq!(sale.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", sale.body);
    let state = get(&x.app, &x.owner, "/api/v1/pos/state").await.body;
    assert_eq!(state["inventory"], 1);
    let second = {
        let mut b = pin(PIN);
        b["kind"] = json!("partial");
        post(&x.app, &x.owner, INV, b).await
    };
    assert_eq!(
        second.status,
        StatusCode::CONFLICT,
        "пока идёт полная, другая не начинается"
    );

    x.count(
        &path,
        x.a1,
        &[(x.boots37, 1), (x.boots38, 4), (x.sneakers37, 1), (x.sneakers38, 3)],
    )
    .await;
    // 37-го ботильона нет, 38-й лишний — пересортица; у кроссовок тоже, поэтому зачёт кроссовок снимаем при сверке.
    let early = post(&x.app, &x.owner, &format!("{path}/finish"), json!({})).await;
    assert_eq!(early.status, StatusCode::UNPROCESSABLE_ENTITY, "не посчитано место A2");
    x.count(&path, x.a2, &[]).await;
    let v = x.act(&path, "finish", json!({})).await;
    assert_eq!(v["status"], "review");
    assert_eq!(rows(&v, "regrade").len(), 4);
    let v = x
        .act(
            &path,
            "regrade",
            json!({ "sku_from": x.sneakers37, "sku_to": x.sneakers38, "off": true }),
        )
        .await;
    assert_eq!(rows(&v, "regrade").len(), 2);
    assert_eq!(rows(&v, "shortage")[0]["cost_diff"], -SNEAKERS);
    assert_eq!(rows(&v, "surplus")[0]["cost_diff"], SNEAKERS);
    assert_eq!(v["review"]["shortage"], -SNEAKERS);
    // До проведения остатки прежние.
    assert_eq!(x.stock(x.sneakers37).await, (2, 2 * SNEAKERS));

    let no_pin = post(
        &x.app,
        &x.owner,
        &format!("{path}/post"),
        json!({ "confirmation": null }),
    )
    .await;
    assert_ne!(no_pin.status, StatusCode::OK);
    let v = x.act(&path, "post", pin(PIN)).await;
    assert_eq!(v["status"], "posted");
    assert_eq!(v["writeoffs"].as_array().unwrap().len(), 1);
    assert_eq!(x.stock(x.boots37).await, (1, BOOTS));
    assert_eq!(x.stock(x.boots38).await, (4, 4 * BOOTS));
    assert_eq!(x.stock(x.sneakers37).await, (1, SNEAKERS));
    assert_eq!(x.stock(x.sneakers38).await, (3, 3 * SNEAKERS));

    // Списание — документ со ссылкой; отменить его отдельно нельзя, как и проведённую инвентаризацию.
    let w = id(&v["writeoffs"][0]["id"]);
    let doc = get(&x.app, &x.owner, &format!("/api/v1/stock/documents/{w}"))
        .await
        .body;
    assert_eq!(
        (&doc["status"], doc["lines"][0]["qty"].as_i64()),
        (&json!("posted"), Some(1))
    );
    assert_eq!(doc["lines"][0]["sku_id"], json!(x.sneakers37));
    let mut undo = pin(PIN);
    undo["reason"] = json!("ошибка");
    let undo = post(&x.app, &x.owner, &format!("/api/v1/stock/documents/{w}/unpost"), undo).await;
    assert_eq!(undo.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", undo.body);
    let cancel = post(&x.app, &x.owner, &format!("{path}/cancel"), pin(PIN)).await;
    assert_eq!(cancel.status, StatusCode::CONFLICT);

    // Касса снова продаёт, список показывает итог.
    assert_eq!(x.sell(x.boots37).await.status, StatusCode::OK);
    let list = get(&x.app, &x.owner, INV).await.body;
    assert_eq!(
        (list["count"].as_i64(), list["shortage"].as_i64()),
        (Some(1), Some(-SNEAKERS))
    );
    x.t.drop().await;
}

/// Полная: ненайденное обнуляется и закрывает строки «На проверке».
#[tokio::test]
async fn full_zeroes_missing_and_closes_reviews() {
    let x = Shop::new().await;
    let all = [(x.boots37, 2), (x.boots38, 3), (x.sneakers37, 2)];
    let p = x.start("partial").await;
    x.count(&p, x.a1, &all).await;
    x.act(&p, "finish", json!({})).await;
    x.act(&p, "post", pin(PIN)).await;
    assert_eq!(get(&x.app, &x.owner, REVIEWS).await.body["count"], 1);

    let f = x.start("full").await;
    x.count(&f, x.a1, &all).await;
    x.count(&f, x.a2, &[]).await;
    x.act(&f, "finish", json!({})).await;
    let v = x.act(&f, "post", pin(PIN)).await;
    assert_eq!(rows(&v, "shortage")[0]["qty_diff"], -2);
    assert_eq!(x.stock(x.sneakers38).await, (0, 0));
    assert_eq!(get(&x.app, &x.owner, REVIEWS).await.body["count"], 0);
    x.t.drop().await;
}

/// Частичная: продажа после «Место готово» не даёт недостачи; остатки и себестоимость не меняются до подтверждения;
/// подтверждение проводит недостачу, излишек и пересортицу.
#[tokio::test]
async fn partial_changes_places_only_until_confirmed() {
    let x = Shop::new().await;
    x.open_shift().await;
    let p = x.start("partial").await;
    // Продажа до «Место готово» в остаток входит, после — уже нет.
    assert_eq!(x.sell(x.boots38).await.status, StatusCode::OK);
    x.count(&p, x.a1, &[(x.boots37, 2), (x.boots38, 2), (x.sneakers37, 1)])
        .await;
    assert_eq!(
        x.sell(x.boots37).await.status,
        StatusCode::OK,
        "частичная кассу не останавливает"
    );
    x.count(&p, x.a2, &[(x.sneakers38, 2)]).await;
    let v = x.act(&p, "finish", json!({})).await;
    assert_eq!(v["review"]["rows"].as_array().unwrap().len(), 1, "{:?}", v["review"]);
    assert_eq!(rows(&v, "shortage")[0]["sku_id"], json!(x.sneakers37));
    assert_eq!(v["review"]["moved"][0]["to"], "A2");

    let v = x.act(&p, "post", pin(PIN)).await;
    assert_eq!((&v["status"], v["reviews_open"].as_i64()), (&json!("posted"), Some(1)));
    assert_eq!(x.stock(x.sneakers37).await, (2, 2 * SNEAKERS), "остаток ждёт решения");
    assert_eq!(x.stock(x.boots37).await, (1, BOOTS));
    assert_eq!(x.place_of(x.sneakers38).await, x.a2);
    assert_eq!(x.place_of(x.sneakers37).await, x.a1);
    // Сумма видна в списке сразу, строка — «На проверке».
    let row = get(&x.app, &x.owner, INV).await.body["rows"][0].clone();
    assert_eq!((&row["shortage"], &row["reviews_open"]), (&json!(-SNEAKERS), &json!(1)));

    let list = get(&x.app, &x.owner, REVIEWS).await.body;
    let row = &list["rows"][0];
    assert_eq!(
        (row["overdue"].as_bool(), row["qty_diff"].as_i64()),
        (Some(false), Some(-1))
    );
    let mut b = pin(PIN);
    b["ids"] = json!([row["id"]]);
    let left = ok(&x.app, &x.owner, &format!("{REVIEWS}/confirm"), b.clone()).await;
    assert_eq!(left["count"], 0);
    assert_eq!(x.stock(x.sneakers37).await, (1, SNEAKERS));
    let again = post(&x.app, &x.owner, &format!("{REVIEWS}/confirm"), b).await;
    assert_eq!(again.status, StatusCode::CONFLICT, "второй раз не списывается");
    x.t.drop().await;
}

/// Подтверждение пересортицы и излишка: общее количество и деньги товара сходятся; карточка товара показывает пометку.
#[tokio::test]
async fn confirmed_regrade_and_surplus_keep_money() {
    let x = Shop::new().await;
    let p = x.start("partial").await;
    x.count(
        &p,
        x.a1,
        &[(x.boots37, 1), (x.boots38, 4), (x.sneakers37, 2), (x.sneakers38, 3)],
    )
    .await;
    x.act(&p, "finish", json!({})).await;
    x.act(&p, "post", pin(PIN)).await;
    let list = get(&x.app, &x.owner, REVIEWS).await.body;
    let all = list["rows"].as_array().unwrap();
    assert_eq!(all.len(), 2, "пересортица — одна строка: {list:?}");
    let g = all.iter().find(|r| r["kind"] == "regrade").unwrap();
    assert_eq!(
        (&g["size_label"], &g["pair_size"], &g["cost_diff"]),
        (&json!("37"), &json!("38"), &json!(0))
    );
    let card = get(&x.app, &x.owner, &format!("/api/v1/stock/products/{}/card", x.boots)).await;
    assert_eq!(
        card.body["reviews"].as_array().map(Vec::len),
        Some(1),
        "{:?}",
        card.status
    );

    let mut b = pin(PIN);
    b["ids"] = all.iter().map(|r| r["id"].clone()).collect();
    ok(&x.app, &x.owner, &format!("{REVIEWS}/confirm"), b).await;
    assert_eq!(x.stock(x.boots37).await, (1, BOOTS));
    assert_eq!(x.stock(x.boots38).await, (4, 4 * BOOTS));
    assert_eq!(x.stock(x.sneakers38).await, (3, 3 * SNEAKERS));
    x.t.drop().await;
}

/// 539, 540: забытая пустая инвентаризация решению не мешает; начатый счёт мешает — причина видна в списке до PIN-кода.
/// 542: отклонить можно и при счёте, остаток прежний, кто отклонил — в истории.
#[tokio::test]
async fn reviews_wait_only_for_a_real_count_and_can_be_rejected() {
    let x = Shop::new().await;
    let first = x.start("partial").await;
    x.count(
        &first,
        x.a1,
        &[(x.boots37, 1), (x.boots38, 3), (x.sneakers37, 2), (x.sneakers38, 1)],
    )
    .await;
    x.act(&first, "finish", json!({})).await;
    x.act(&first, "post", pin(PIN)).await;
    let list = async || get(&x.app, &x.owner, REVIEWS).await.body;
    let review = async |sku: Uuid| {
        let l = list().await;
        let row = l["rows"].as_array().unwrap().iter().find(|r| r["sku_id"] == json!(sku));
        let mut b = pin(PIN);
        b["ids"] = json!([row.unwrap()["id"]]);
        b
    };

    let empty = x.start("partial").await;
    x.act(&empty, "place", json!({ "location_id": x.a2 })).await;
    assert_eq!(list().await["blocked"], Value::Null, "места не посчитаны");
    let b = review(x.boots37).await;
    ok(&x.app, &x.owner, &format!("{REVIEWS}/confirm"), b).await;
    assert_eq!(x.stock(x.boots37).await, (1, BOOTS));

    x.act(&empty, "add", json!({ "sku_id": x.boots38, "qty": 1 })).await;
    let blocked = list().await["blocked"].clone();
    assert!(
        empty.ends_with(blocked["document"]["id"].as_str().unwrap()),
        "{blocked}"
    );
    let b = review(x.sneakers38).await;
    let r = post(&x.app, &x.owner, &format!("{REVIEWS}/confirm"), b.clone()).await;
    assert_eq!(
        (r.status, &r.body["message"]),
        (StatusCode::CONFLICT, &blocked["message"])
    );

    let reject = format!("{REVIEWS}/reject");
    let mut no_pin = b.clone();
    no_pin["confirmation"] = Value::Null;
    let r = post(&x.app, &x.owner, &reject, no_pin).await;
    assert_eq!(r.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", r.body);
    assert_eq!(
        post(&x.app, &x.seller, &reject, b.clone()).await.status,
        StatusCode::FORBIDDEN
    );
    assert_eq!(ok(&x.app, &x.owner, &reject, b.clone()).await["count"], 0);
    assert_eq!(x.stock(x.sneakers38).await, (2, 2 * SNEAKERS), "остаток прежний");
    assert_eq!(
        post(&x.app, &x.owner, &reject, b).await.status,
        StatusCode::CONFLICT,
        "второй раз — список изменился"
    );
    // В итоге отклонена только эта строка, сосчитанное количество видно.
    let view = get(&x.app, &x.owner, &first).await.body;
    for r in view["review"]["rows"].as_array().unwrap() {
        assert_eq!(r["rejected"], json!(r["sku_id"] == json!(x.sneakers38)), "{r}");
        if r["rejected"] == json!(true) {
            assert_eq!((&r["qty_book"], &r["qty_fact"]), (&json!(2), &json!(1)));
        }
    }
    // Сумма недостачи — без отклонённой строки: в отчёте и в списке.
    assert_eq!(view["review"]["shortage"], json!(-BOOTS));
    let all = get(&x.app, &x.owner, "/api/v1/stock/inventories").await.body;
    let row = |id: &str| {
        all["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == json!(id))
            .cloned()
    };
    let doc = first.rsplit('/').next().unwrap();
    assert_eq!(row(doc).unwrap()["shortage"], json!(-BOOTS));
    assert_eq!(all["shortage"], json!(-BOOTS));
    let history = get(&x.app, &x.owner, &format!("/api/v1/stock/documents/{doc}/history")).await;
    let last = &history.body[0];
    assert_eq!(
        last["comment"], "Отклонены строки «На проверке»: 1, остаток не изменён",
        "новые записи сверху: {:?}",
        history.body
    );
    assert!(!last["author"].as_str().unwrap().is_empty());
    x.t.drop().await;
}

/// Отклонённая пересортица: в отчёте отклонены обе её строки, соседний излишек — нет.
#[tokio::test]
async fn rejected_regrade_marks_both_sizes() {
    let x = Shop::new().await;
    let p = x.start("partial").await;
    x.count(
        &p,
        x.a1,
        &[(x.boots37, 1), (x.boots38, 4), (x.sneakers37, 2), (x.sneakers38, 3)],
    )
    .await;
    x.act(&p, "finish", json!({})).await;
    x.act(&p, "post", pin(PIN)).await;
    let list = get(&x.app, &x.owner, REVIEWS).await.body;
    let g = list["rows"].as_array().unwrap().iter().find(|r| r["kind"] == "regrade");
    let mut b = pin(PIN);
    b["ids"] = json!([g.unwrap()["id"]]);
    ok(&x.app, &x.owner, &format!("{REVIEWS}/reject"), b).await;
    let view = get(&x.app, &x.owner, &p).await.body;
    let rows = view["review"]["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 3, "{rows:?}");
    for r in rows {
        assert_eq!(r["rejected"], json!(r["kind"] == "regrade"), "{r}");
    }
    assert_eq!(view["review"]["regrade_qty"], json!([]));
    assert_eq!(view["review"]["surplus"], json!(SNEAKERS));
    let list = async |diff: &str| {
        get(&x.app, &x.owner, &format!("/api/v1/stock/inventories?diff={diff}"))
            .await
            .body["rows"]
            .clone()
    };
    assert_eq!(list("surplus").await[0]["regrade"], json!([]));
    assert_eq!(list("regrade%3Bsurplus").await.as_array().map(Vec::len), Some(1));
    // «На проверке» — вместе с другими статусами (ADR-0102).
    let status = async |s: &str| {
        let r = get(&x.app, &x.owner, &format!("/api/v1/stock/inventories?status={s}")).await;
        r.body["count"].as_i64()
    };
    assert_eq!(status("reviews").await, Some(1));
    assert_eq!(status("counting%3Breviews").await, Some(1));
    assert_eq!(status("counting%3Breview").await, Some(0));
    assert_eq!(
        list("regrade").await,
        json!([]),
        "отклонённой пересортицы в фильтре нет"
    );
    assert_eq!(x.stock(x.boots37).await.0, 2, "остаток прежний");
    x.t.drop().await;
}

/// 540: место уже посчитано в другой незаконченной инвентаризации — при счёте видно, в какой.
#[tokio::test]
async fn place_counted_in_another_inventory_is_shown() {
    let x = Shop::new().await;
    let first = x.start("partial").await;
    x.count(&first, x.a1, &[(x.boots37, 2)]).await;
    let number = get(&x.app, &x.owner, &first).await.body["number"].clone();
    let second = x.start("partial").await;
    let v = x.act(&second, "place", json!({ "location_id": x.a1 })).await;
    assert_eq!(v["current"]["also_in"], number);
    x.act(&second, "done", json!({})).await;
    let v = x.act(&second, "place", json!({ "location_id": x.a2 })).await;
    assert_eq!(v["current"]["also_in"], Value::Null);
    x.t.drop().await;
}

/// Товар не на своём месте, основное не посчитано — не расхождение, а предложение посчитать основное место.
#[tokio::test]
async fn partial_suggests_main_place() {
    let x = Shop::new().await;
    let p = x.start("partial").await;
    x.count(&p, x.a2, &[(x.boots37, 1)]).await;
    let v = x.act(&p, "finish", json!({})).await;
    assert_eq!(v["review"]["rows"], json!([]));
    assert_eq!(v["review"]["suggest"][0]["from"], "A1");
    let v = x.act(&p, "post", pin(PIN)).await;
    assert_eq!(v["reviews_open"], 0);
    assert_eq!(x.place_of(x.boots37).await, x.a1);
    x.t.drop().await;
}

/// Строка «На проверке» закрывается сама, когда товар нашёлся при следующем счёте.
#[tokio::test]
async fn review_closes_when_found() {
    let x = Shop::new().await;
    for (n, open) in [(1, 1), (2, 0)] {
        let p = x.start("partial").await;
        x.count(
            &p,
            x.a1,
            &[(x.boots37, n), (x.boots38, 3), (x.sneakers37, 2), (x.sneakers38, 2)],
        )
        .await;
        x.act(&p, "finish", json!({})).await;
        x.act(&p, "post", pin(PIN)).await;
        assert_eq!(get(&x.app, &x.owner, REVIEWS).await.body["count"], open);
    }
    assert_eq!(x.stock(x.boots37).await, (2, 2 * BOOTS));
    x.t.drop().await;
}

/// Двое считают разные места одновременно, одно место — только один; продавец считает вслепую и не проводит.
#[tokio::test]
async fn two_people_count_different_places() {
    let x = Shop::new().await;
    let p = x.start("partial").await;
    x.act(&p, "place", json!({ "location_id": x.a1 })).await;
    ok(&x.app, &x.seller, &format!("{p}/counter"), pin(SELLER_PIN)).await;
    let busy = post(&x.app, &x.seller, &format!("{p}/place"), json!({ "location_id": x.a1 })).await;
    assert_eq!(busy.status, StatusCode::CONFLICT, "{:?}", busy.body);
    // Код места, набранный вручную с маленькой буквы, — то же, что метка сканером (LA2); единица — вручную; последнее сканирование отменяется.
    let v = ok(&x.app, &x.seller, &format!("{p}/scan"), json!({ "code": "a2" })).await;
    assert_eq!(v["current"]["location_code"], "A2");
    let add = json!({ "sku_id": x.sneakers37, "qty": 2 });
    let v = ok(&x.app, &x.seller, &format!("{p}/add"), add.clone()).await;
    assert_eq!(v["current"]["lines"][0]["manual"], true);
    let v = ok(&x.app, &x.seller, &format!("{p}/undo"), json!({})).await;
    assert_eq!(v["current"]["lines"], json!([]));
    ok(&x.app, &x.seller, &format!("{p}/add"), add).await;
    let v = ok(&x.app, &x.seller, &format!("{p}/done"), json!({})).await;
    assert_eq!(v["review"], Value::Null, "числящееся продавцу не отдаётся");
    assert!(!v.to_string().contains("qty_book"));

    // Чужое начатое место не даёт завершить счёт, пока на нём есть товар.
    x.act(&p, "add", json!({ "sku_id": x.boots37, "qty": 2 })).await;
    let open = post(&x.app, &x.owner, &format!("{p}/finish"), json!({})).await;
    assert_eq!(open.status, StatusCode::UNPROCESSABLE_ENTITY);
    for (what, body) in [
        ("finish", json!({})),
        ("post", pin(SELLER_PIN)),
        ("cancel", pin(SELLER_PIN)),
    ] {
        let r = post(&x.app, &x.seller, &format!("{p}/{what}"), body).await;
        assert_eq!(r.status, StatusCode::FORBIDDEN, "{what}");
    }
    assert_eq!(get(&x.app, &x.seller, REVIEWS).await.status, StatusCode::FORBIDDEN);
    let sheet = get(&x.app, &x.seller, &format!("{p}/sheet")).await.body;
    assert!(
        sheet.as_array().unwrap().iter().all(|r| r["qty"].is_null()),
        "{sheet:?}"
    );

    // 480: незаконченная мешает полной — программа узнаёт об этом до PIN-кода; частичной не мешает.
    let ask = async |kind: &str| {
        get(&x.app, &x.owner, &format!("{INV}/can-start?kind={kind}"))
            .await
            .body
    };
    let b = ask("full").await;
    assert!(
        b["message"].as_str().unwrap().contains("Не закончена инвентаризация"),
        "{b}"
    );
    assert!(p.ends_with(b["document"]["id"].as_str().unwrap()));
    assert_eq!(ask("partial").await, Value::Null);
    let own = p.rsplit('/').next().unwrap();
    let r = get(&x.app, &x.owner, &format!("{INV}/can-start?kind=full&except={own}")).await;
    assert_eq!(r.body, Value::Null);

    // «Отменить счёт» стирает посчитанное; черновик начинается заново или удаляется.
    let v = x.act(&p, "cancel", pin(PIN)).await;
    assert_eq!((&v["status"], &v["places_done"]), (&json!("draft"), &json!(0)));
    assert_eq!(v["counter"], Value::Null);
    let v = x.act(&p, "start", pin(PIN)).await;
    assert_eq!(v["status"], "counting");
    assert_ne!(v["counter"], Value::Null);
    x.act(&p, "cancel", pin(PIN)).await;
    x.act(&p, "delete", json!({})).await;
    assert_eq!(get(&x.app, &x.owner, &p).await.status, StatusCode::NOT_FOUND);
    x.t.drop().await;
}

/// Замечание 471: на том же компьютере вошёл другой — считающего называют снова; вошёл прежний — он и считает дальше.
#[tokio::test]
async fn counter_is_asked_again_after_another_login() {
    let x = Shop::new().await;
    let who = |role: RoleCode| x.s.users.iter().find(|u| u.role == role).unwrap().user_id;
    let (owner, seller) = (who(RoleCode::Owner), who(RoleCode::Seller));
    let login = async |user: Uuid, code: &str| {
        let r = call(
            &x.app,
            "POST",
            "/api/v1/auth/login/pin",
            &[("x-device-token", &x.device)],
            Some(json!({ "user_id": user, "pin": code })),
        )
        .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        common::bearer(r.body["session_token"].as_str().unwrap())
    };
    let p = x.start("partial").await;
    x.act(&p, "place", json!({ "location_id": x.a1 })).await;

    // Вошёл продавец: считающего нет, товар и место от имени владельца не добавить.
    let auth = login(seller, SELLER_PIN).await;
    assert_eq!(get(&x.app, &auth, &p).await.body["counter"], Value::Null);
    let add = json!({ "sku_id": x.boots37, "qty": 1 });
    let r = post(&x.app, &auth, &format!("{p}/add"), add.clone()).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY);

    // При продавце в программе считает владелец по своему PIN-коду: его начатое место продолжается.
    let mut b = pin(PIN);
    b["confirmation"]["user_id"] = json!(owner);
    let v = ok(&x.app, &auth, &format!("{p}/counter"), b).await;
    assert_eq!(v["current"]["location_code"], "A1");
    ok(&x.app, &auth, &format!("{p}/add"), add).await;
    // Тот же вошедший после блокировки — считающий прежний.
    let again = login(seller, SELLER_PIN).await;
    assert_eq!(get(&x.app, &again, &p).await.body["counter"]["id"], json!(owner));

    // Вошёл сам считающий — спрашивать не о чем.
    let auth = login(owner, PIN).await;
    assert_eq!(get(&x.app, &auth, &p).await.body["counter"]["id"], json!(owner));
    x.t.drop().await;
}

/// Сотрудник не закончил место: его освобождает тот, кто проводит, следующий считает заново, а отметка хранит обоих.
#[tokio::test]
async fn released_place_is_counted_again_by_another() {
    let x = Shop::new().await;
    let p = x.start("partial").await;
    ok(&x.app, &x.seller, &format!("{p}/counter"), pin(SELLER_PIN)).await;
    let v = ok(&x.app, &x.seller, &format!("{p}/place"), json!({ "location_id": x.a1 })).await;
    let seller = v["counter"]["id"].clone();
    ok(
        &x.app,
        &x.seller,
        &format!("{p}/add"),
        json!({ "sku_id": x.boots37, "qty": 9 }),
    )
    .await;
    let release = |user: &Value, code: &str| {
        let mut b = pin(code);
        b["location_id"] = json!(x.a1);
        b["user_id"] = user.clone();
        b
    };
    let path = format!("{p}/release");
    // Сам сотрудник без права проведения, без PIN-кода и «считает уже другой» — нельзя.
    let r = post(&x.app, &x.seller, &path, release(&seller, SELLER_PIN)).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    let mut no_pin = release(&seller, PIN);
    no_pin["confirmation"] = Value::Null;
    assert_ne!(post(&x.app, &x.owner, &path, no_pin).await.status, StatusCode::OK);
    let other = release(&json!(Uuid::now_v7()), PIN);
    assert_eq!(post(&x.app, &x.owner, &path, other).await.status, StatusCode::CONFLICT);

    let v = ok(&x.app, &x.owner, &path, release(&seller, PIN)).await;
    assert_eq!(
        (&v["places"][0]["state"], &v["places_done"]),
        (&json!("todo"), &json!(0))
    );
    let turn = &v["handovers"][0]["turns"][0];
    assert_eq!((&turn["released"], &turn["qty"][0]["qty"]), (&json!(true), &json!(9)));
    assert!(turn["to"].is_string() && turn["released_by"].is_string());
    // Прежний сотрудник больше не добавляет товар на это место и не видит посчитанного: счёт — вслепую.
    let late = post(
        &x.app,
        &x.seller,
        &format!("{p}/add"),
        json!({ "sku_id": x.boots37, "qty": 1 }),
    )
    .await;
    assert_eq!(late.status, StatusCode::UNPROCESSABLE_ENTITY);
    let blind = get(&x.app, &x.seller, &p).await.body;
    assert_eq!(blind["handovers"][0]["turns"][0]["qty"], Value::Null);

    // Следующий считает с нуля; в итоге — только его счёт, в отметке — оба по порядку.
    let all = [(x.boots37, 2), (x.boots38, 3), (x.sneakers37, 2), (x.sneakers38, 2)];
    x.count(&p, x.a1, &all).await;
    let v = x.act(&p, "finish", json!({})).await;
    assert_eq!(v["review"]["rows"], json!([]));
    let v = x.act(&p, "post", pin(PIN)).await;
    let turns = v["handovers"][0]["turns"].as_array().unwrap();
    assert_eq!(turns.len(), 2);
    assert_eq!(
        (&turns[1]["released"], &turns[1]["qty"][0]["qty"]),
        (&json!(false), &json!(9))
    );
    assert_ne!(turns[0]["name"], turns[1]["name"]);
    x.t.drop().await;
}

/// Готовое место открыли заново и ничего не отсканировали: после освобождения прежний счёт в силе.
#[tokio::test]
async fn released_empty_place_keeps_previous_count() {
    let x = Shop::new().await;
    let p = x.start("partial").await;
    let v = x.count(&p, x.a1, &[(x.boots37, 2)]).await;
    let owner = v["counter"]["id"].clone();
    x.act(&p, "place", json!({ "location_id": x.a1 })).await;
    let mut b = pin(PIN);
    b["location_id"] = json!(x.a1);
    b["user_id"] = owner;
    let v = x.act(&p, "release", b).await;
    assert_eq!(
        (&v["places"][0]["state"], &v["places_done"]),
        (&json!("done"), &json!(1))
    );
    assert_eq!(v["handovers"], json!([]));
    x.t.drop().await;
}

/// «Пересчитать выбранные»: место снова «не начато», прошлый счёт заменяется новым.
#[tokio::test]
async fn recount_replaces_place() {
    let x = Shop::new().await;
    let p = x.start("partial").await;
    let rest = [(x.boots38, 3), (x.sneakers37, 2), (x.sneakers38, 2)];
    x.count(&p, x.a1, &[&[(x.boots37, 1)][..], &rest[..]].concat()).await;
    x.act(&p, "finish", json!({})).await;
    let v = x.act(&p, "recount", json!({ "skus": [x.boots37], "places": [] })).await;
    assert_eq!((&v["status"], &v["places_done"]), (&json!("counting"), &json!(0)));
    x.count(&p, x.a1, &[&[(x.boots37, 2)][..], &rest[..]].concat()).await;
    let v = x.act(&p, "finish", json!({})).await;
    assert_eq!(v["review"]["rows"], json!([]));

    // Вернуться к счёту без строк — посчитанное остаётся, можно досчитать другое место; место заново — только оно.
    let v = x.act(&p, "recount", json!({ "skus": [], "places": [] })).await;
    assert_eq!((&v["status"], &v["places_done"]), (&json!("counting"), &json!(1)));
    x.count(&p, x.a2, &[]).await;
    x.act(&p, "finish", json!({})).await;
    let v = x.act(&p, "recount", json!({ "skus": [], "places": [x.a2] })).await;
    assert_eq!((&v["status"], &v["places_done"]), (&json!("counting"), &json!(1)));
    x.t.drop().await;
}

/// «Исправить» начинает с посчитанного, «Очистить» возвращает место в «не посчитано»; чужое начатое место не очистить.
#[tokio::test]
async fn counted_place_is_corrected_and_cleared() {
    let x = Shop::new().await;
    let p = x.start("partial").await;
    x.count(&p, x.a1, &[(x.boots37, 2), (x.boots38, 1)]).await;
    let keep = json!({ "location_id": x.a1, "keep": true });
    let v = x.act(&p, "place", keep.clone()).await;
    assert_eq!(v["current"]["lines"].as_array().map(Vec::len), Some(2));
    // Открыли ещё раз — посчитанное не удваивается.
    let v = x.act(&p, "place", keep).await;
    assert_eq!(v["current"]["qty"][0]["qty"], json!(3));
    x.act(&p, "add", json!({ "sku_id": x.boots38, "qty": 1 })).await;
    let v = x.act(&p, "done", json!({})).await;
    assert_eq!(v["places"][0]["qty"][0]["qty"], json!(4));
    // «−» убирает одну штуку одним шагом, остальное остаётся.
    x.act(&p, "place", json!({ "location_id": x.a1, "keep": true })).await;
    x.act(&p, "remove", json!({ "sku_id": x.boots38, "qty": 1 })).await;
    let v = x.act(&p, "remove", json!({ "sku_id": x.boots37, "qty": 5 })).await;
    assert_eq!(v["current"]["qty"][0]["qty"], json!(1));
    x.act(&p, "done", json!({})).await;

    let v = x.act(&p, "clear", json!({ "places": [x.a1] })).await;
    assert_eq!(v["places_done"], json!(0));
    // Очистили место, которое считают сами: прежний счёт тоже не возвращается.
    x.count(&p, x.a1, &[(x.boots37, 2)]).await;
    x.act(&p, "place", json!({ "location_id": x.a1 })).await;
    let v = x.act(&p, "clear", json!({ "places": [x.a1] })).await;
    assert_eq!((&v["places_done"], &v["current"]), (&json!(0), &Value::Null));

    ok(&x.app, &x.seller, &format!("{p}/counter"), pin(SELLER_PIN)).await;
    ok(&x.app, &x.seller, &format!("{p}/place"), json!({ "location_id": x.a1 })).await;
    let r = post(&x.app, &x.owner, &format!("{p}/clear"), json!({ "places": [x.a1] })).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{:?}", r.body);
    x.t.drop().await;
}

/// Посчитанное место открыли и закрыли без правок: прежний счёт остаётся со своим временем, и проданное после него
/// излишком не становится.
#[tokio::test]
async fn opened_without_changes_keeps_the_count() {
    let x = Shop::new().await;
    x.open_shift().await;
    let p = x.start("partial").await;
    x.count(&p, x.a1, &[(x.boots37, 2), (x.boots38, 1)]).await;
    let v = x.act(&p, "finish", json!({})).await;
    let before = v["review"]["rows"].clone();
    x.act(&p, "recount", json!({ "skus": [], "places": [] })).await;
    assert_eq!(x.sell(x.boots37).await.status, StatusCode::OK);
    x.act(&p, "place", json!({ "location_id": x.a1, "keep": true })).await;
    x.act(&p, "done", json!({})).await;
    let v = x.act(&p, "finish", json!({})).await;
    let diff =
        |rows: &Value| -> Vec<Value> { rows.as_array().unwrap().iter().map(|r| r["qty_diff"].clone()).collect() };
    assert_eq!(diff(&v["review"]["rows"]), diff(&before));
    x.t.drop().await;
}

/// Полная останавливает и возвраты; отменили счёт — возврат проходит.
#[tokio::test]
async fn full_stops_returns() {
    let x = Shop::new().await;
    x.stop_sales().await;
    x.open_shift().await;
    let sale = x.sell(x.boots37).await.body;
    let refs = get(&x.app, &x.owner, "/api/v1/catalog/references").await.body;
    let reasons = refs["reasons"].as_array().unwrap();
    let reason = reasons
        .iter()
        .find(|r| r["operation"] == "return" && r["name"] != "другое")
        .unwrap();
    let ret = || {
        let mut b = pin(PIN);
        b["id"] = json!(Uuid::now_v7());
        b["original_check_id"] = sale["id"].clone();
        b["lines"] = json!([{ "line_id": sale["lines"][0]["id"], "qty": 1 }]);
        b["reason_id"] = reason["id"].clone();
        b["reason_text"] = Value::Null;
        b
    };
    let path = x.start("full").await;
    let stopped = post(&x.app, &x.owner, "/api/v1/pos/returns", ret()).await;
    assert_eq!(stopped.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", stopped.body);
    assert!(
        stopped.body.to_string().contains("инвентаризация № 1"),
        "{:?}",
        stopped.body
    );
    assert_eq!(x.stock(x.boots37).await, (1, BOOTS));
    x.act(&path, "cancel", pin(PIN)).await;
    ok(&x.app, &x.owner, "/api/v1/pos/returns", ret()).await;
    assert_eq!(x.stock(x.boots37).await, (2, 2 * BOOTS));
    x.t.drop().await;
}

/// ADR-0147: по умолчанию касса во время полной продаёт. Проданное, пока считали его место, помечено в сверке, в зачёт
/// пересортицы не входит и после пересчёта сходится; настоящая недостача списывается.
#[tokio::test]
async fn full_sells_and_recounts_what_was_sold() {
    let x = Shop::new().await;
    x.open_shift().await;
    let path = x.start("full").await;
    let state = get(&x.app, &x.owner, "/api/v1/pos/state").await.body;
    assert_eq!(state["inventory"], Value::Null, "касса о полной не предупреждает");

    // 37-й отсканировали дважды, и одну из этих пар продали до «Место готово»; одной пары 38-го нет.
    x.act(&path, "place", json!({ "location_id": x.a1 })).await;
    for (sku, qty) in [(x.boots37, 2), (x.boots38, 2), (x.sneakers37, 2), (x.sneakers38, 2)] {
        x.act(&path, "add", json!({ "sku_id": sku, "qty": qty })).await;
    }
    let sale = x.sell(x.boots37).await;
    assert_eq!(sale.status, StatusCode::OK, "{:?}", sale.body);
    x.act(&path, "done", json!({})).await;
    x.count(&path, x.a2, &[]).await;
    let v = x.act(&path, "finish", json!({})).await;
    assert_eq!(
        rows(&v, "regrade").len(),
        0,
        "проданное не зачитывается: {:?}",
        v["review"]
    );
    let sold = rows(&v, "surplus")[0];
    assert_eq!((&sold["sku_id"], &sold["sold"]), (&json!(x.boots37), &json!(true)));
    let short = rows(&v, "shortage")[0];
    assert_eq!((&short["sku_id"], &short["sold"]), (&json!(x.boots38), &json!(false)));

    // «Пересчитать выбранные»: место A1 заново, теперь без продаж.
    x.act(&path, "recount", json!({ "skus": [x.boots37], "places": [] }))
        .await;
    x.count(
        &path,
        x.a1,
        &[(x.boots37, 1), (x.boots38, 2), (x.sneakers37, 2), (x.sneakers38, 2)],
    )
    .await;
    let v = x.act(&path, "finish", json!({})).await;
    assert_eq!(v["review"]["rows"].as_array().unwrap().len(), 1, "{:?}", v["review"]);
    let v = x.act(&path, "post", pin(PIN)).await;
    assert_eq!((&v["status"], &v["reviews_open"]), (&json!("posted"), &json!(0)));
    assert_eq!(x.stock(x.boots37).await, (1, BOOTS));
    assert_eq!(x.stock(x.boots38).await, (2, 2 * BOOTS));
    x.t.drop().await;
}

/// ADR-0147: провели, не пересчитав проданное, — ложное расхождение остаток не меняет и ждёт решения «На проверке»,
/// остальное исправлено сразу.
#[tokio::test]
async fn full_leaves_sold_sizes_for_a_decision() {
    let x = Shop::new().await;
    x.open_shift().await;
    let path = x.start("full").await;
    x.act(&path, "place", json!({ "location_id": x.a1 })).await;
    // Пару 37-го покупатель примерял: на полке одна, продали сразу после счёта. Пары 38-го кроссовок нет.
    for (sku, qty) in [(x.boots37, 0), (x.boots38, 3), (x.sneakers37, 1), (x.sneakers38, 1)] {
        if qty > 0 {
            x.act(&path, "add", json!({ "sku_id": sku, "qty": qty })).await;
        }
    }
    x.act(&path, "done", json!({})).await;
    assert_eq!(x.sell(x.sneakers37).await.status, StatusCode::OK);
    x.count(&path, x.a2, &[]).await;
    let v = x.act(&path, "finish", json!({})).await;
    let sold: Vec<&Value> = rows(&v, "shortage").into_iter().filter(|r| r["sold"] == true).collect();
    assert_eq!((sold.len(), &sold[0]["sku_id"]), (1, &json!(x.sneakers37)));

    let v = x.act(&path, "post", pin(PIN)).await;
    assert_eq!((&v["status"], &v["reviews_open"]), (&json!("posted"), &json!(1)));
    assert_eq!(x.stock(x.boots37).await, (0, 0), "не нашли — списано");
    assert_eq!(x.stock(x.sneakers38).await, (1, SNEAKERS));
    assert_eq!(x.stock(x.sneakers37).await, (1, SNEAKERS), "продажа учтена один раз");
    let list = get(&x.app, &x.owner, REVIEWS).await.body;
    assert_eq!(list["rows"][0]["sku_id"], json!(x.sneakers37));
    let mut b = pin(PIN);
    b["ids"] = json!([list["rows"][0]["id"]]);
    let left = ok(&x.app, &x.owner, &format!("{REVIEWS}/reject"), b).await;
    assert_eq!(left["count"], 0);
    assert_eq!(x.stock(x.sneakers37).await, (1, SNEAKERS));
    x.t.drop().await;
}

/// ADR-0147: настройку видят все, кто считает, меняет — право «Компания»; действует и на уже начатую.
#[tokio::test]
async fn stop_sales_setting_needs_the_company_right() {
    let x = Shop::new().await;
    x.open_shift().await;
    assert_eq!(
        get(&x.app, &x.seller, SETTING).await.body,
        json!({ "stop_sales": false })
    );
    let no = post(&x.app, &x.seller, SETTING, json!({ "stop_sales": true })).await;
    assert_eq!(no.status, StatusCode::FORBIDDEN);
    x.start("full").await;
    x.stop_sales().await;
    assert_eq!(x.sell(x.boots37).await.status, StatusCode::UNPROCESSABLE_ENTITY);
    ok(&x.app, &x.owner, SETTING, json!({ "stop_sales": false })).await;
    assert_eq!(x.sell(x.boots37).await.status, StatusCode::OK);
    x.t.drop().await;
}
