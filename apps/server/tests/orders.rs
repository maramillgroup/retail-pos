//! Заказы онлайн (ТЗ §6.6, §7.2, §9.3; ADR-0072): резерв, сборка, выдача чеком целиком и частично, оплаченный заказ,
//! цена дня заказа, отмена, нехватка, контакты и права. Суммы посчитаны вручную.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{Resp, TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@orders.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";
const SELLER_PIN: &str = "6048";

fn id(v: &Value) -> Uuid {
    Uuid::parse_str(v.as_str().unwrap()).unwrap()
}

fn pin(p: &str) -> Value {
    json!({ "by": "pin", "pin": p })
}

struct Goods {
    sku: Uuid,
    product: Uuid,
}

struct Shop {
    t: TestDb,
    app: Router,
    s: Seeded,
    owner: String,
    /// 24 000 ₸ и 10 000 ₸, закупка 12 000 и 5 000.
    boots: Goods,
    bag: Goods,
    refs: Value,
}

impl Shop {
    async fn new() -> Shop {
        let t = TestDb::new().await;
        let app = t.app();
        let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
        let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
        let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
        let refs = call(
            &app,
            "GET",
            "/api/v1/catalog/references",
            &[("authorization", &owner)],
            None,
        )
        .await
        .body;
        let mut shop = Shop {
            t,
            app,
            s,
            owner,
            boots: Goods {
                sku: Uuid::nil(),
                product: Uuid::nil(),
            },
            bag: Goods {
                sku: Uuid::nil(),
                product: Uuid::nil(),
            },
            refs,
        };
        shop.boots = shop.receipt("Ботильоны замша", "BT-001", 1_200_000, 2_400_000).await;
        shop.bag = shop.receipt("Балетки", "BL-002", 500_000, 1_000_000).await;
        shop.ok("/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
        shop
    }

    async fn get(&self, path: &str) -> Value {
        let r = call(&self.app, "GET", path, &[("authorization", &self.owner)], None).await;
        assert_eq!(r.status, StatusCode::OK, "{path}: {:?}", r.body);
        r.body
    }

    async fn post(&self, path: &str, body: Value) -> Resp {
        call(&self.app, "POST", path, &[("authorization", &self.owner)], Some(body)).await
    }

    async fn ok(&self, path: &str, body: Value) -> Value {
        let r = self.post(path, body).await;
        assert_eq!(r.status, StatusCode::OK, "{path}: {:?}", r.body);
        r.body
    }

    async fn refused(&self, path: &str, body: Value, text: &str) {
        let r = self.post(path, body).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{path}: {:?}", r.body);
        assert_eq!(r.body["message"], text);
    }

    /// Проведённая приёмка: размер 37, 10 пар.
    async fn receipt(&self, name: &str, article: &str, cost: i64, price: i64) -> Goods {
        let pick = |list: &Value, key: &str, val: &str| {
            list.as_array().unwrap().iter().find(|x| x[key] == val).unwrap().clone()
        };
        let scale = pick(&self.refs["size_scales"], "name", "Обувь RU");
        let doc = self
            .ok(
                "/api/v1/stock/receipts",
                json!({ "doc_date": "2026-12-02", "lines": [] }),
            )
            .await;
        let path = format!("/api/v1/stock/receipts/{}", id(&doc["id"]));
        self.ok(
            &format!("{path}/products"),
            json!({ "version": doc["version"], "name": name, "article": article,
                "category_id": pick(&self.refs["categories"], "name", "Обувь")["id"], "type_name": name, "gender": "female",
                "season": "demi", "unit_cost": cost, "sale_price": price,
                "sizes": [{ "size_value_id": pick(&scale["values"], "label", "37")["id"], "qty": 3 }] }),
        )
        .await;
        let posted = self
            .ok(&format!("{path}/post"), json!({ "confirmation": pin(PIN) }))
            .await;
        let sku = id(&posted["lines"][0]["sku_id"]);
        let product: Uuid = sqlx::query_scalar("SELECT product_id FROM skus WHERE id = $1")
            .bind(sku)
            .fetch_one(&self.t.owner)
            .await
            .unwrap();
        Goods { sku, product }
    }

    /// Заказ на `lines`; отвечает карточкой.
    async fn order(&self, lines: Value) -> Value {
        self.ok("/api/v1/sales/orders", input(lines)).await
    }

    async fn card(&self, order: &Value) -> Value {
        self.get(&format!("/api/v1/sales/orders/{}", id(&order["order"]["id"])))
            .await
    }

    async fn act(&self, order: &Value, action: &str, body: Value) -> Value {
        self.ok(&path(order, action), body).await
    }

    async fn quote(&self, lines: Value, order: Option<&Value>) -> Value {
        let order = order.map(|o| o["order"]["id"].clone());
        self.ok("/api/v1/pos/quote", json!({ "lines": lines, "order_id": order }))
            .await
    }

    async fn percent_promo(&self, bp: i64) -> Uuid {
        let r = self
            .ok(
                "/api/v1/sales/promos",
                json!({ "name": "Скидка", "kind": "percent", "percent_bp": bp, "money": null, "check_from": null,
                    "window_days": null, "signup_days": null, "starts_on": "2026-12-01", "ends_on": null,
                    "all_products": true, "products": [], "version": null }),
            )
            .await;
        id(&r["promo"]["id"])
    }

    async fn finish_promo(&self, promo: Uuid) {
        self.ok(
            &format!("/api/v1/sales/promos/{promo}/finish"),
            json!({ "confirmation": pin(PIN) }),
        )
        .await;
    }

    async fn events(&self) {
        module_core::outbox::run_once(&self.t.db, &retail_server::outbox_handlers(), 100)
            .await
            .unwrap();
    }

    async fn stock(&self, g: &Goods) -> (i64, i64) {
        let c = self.get(&format!("/api/v1/stock/products/{}/card", g.product)).await;
        let z = &c["sizes"][0];
        (z["qty"].as_i64().unwrap(), z["reserved"].as_i64().unwrap())
    }

    /// Первая причина операции, кроме «другое».
    fn any_reason(&self, operation: &str) -> Value {
        let list = self.refs["reasons"].as_array().unwrap();
        let hit = |r: &&Value| r["operation"] == operation && r["name"] != "другое";
        list.iter().find(hit).unwrap()["id"].clone()
    }

    fn reason(&self, name: &str) -> Value {
        let list = self.refs["reasons"].as_array().unwrap();
        list.iter()
            .find(|r| r["operation"] == "order_cancel" && r["name"] == name)
            .unwrap()["id"]
            .clone()
    }
}

fn path(order: &Value, action: &str) -> String {
    let p = format!("/api/v1/sales/orders/{}", id(&order["order"]["id"]));
    if action.is_empty() { p } else { format!("{p}/{action}") }
}

fn input(lines: Value) -> Value {
    json!({ "id": Uuid::now_v7(), "channel": "instagram", "contact_name": "Айжан", "contact_phone": "+7 701 123 45 67",
        "delivery": "pickup", "address": null, "comment": "Позвонить после 18:00", "paid": false, "lines": lines,
        "version": null })
}

fn item(g: &Goods, qty: i64) -> Value {
    json!({ "sku_id": g.sku, "qty": qty })
}

fn check(lines: Value, method: &str, total: i64, order: Option<&Value>) -> Value {
    json!({ "id": Uuid::now_v7(), "lines": lines, "order_id": order.map(|o| o["order"]["id"].clone()),
        "payments": [{ "method": method, "amount": total, "cash_given": null }] })
}

const CHECKS: &str = "/api/v1/pos/checks";
const ORDERS: &str = "/api/v1/sales/orders";

#[tokio::test]
async fn order_reserves_goods_until_issued() {
    let shop = Shop::new().await;
    let o = shop.order(json!([item(&shop.boots, 2), item(&shop.bag, 1)])).await;
    assert_eq!(o["order"]["status"], "new");
    assert_eq!(o["order"]["number"], 1);
    assert_eq!(o["order"]["total"], 2 * 2_400_000 + 1_000_000);
    assert_eq!(o["order"]["contact_phone"], "+77011234567");
    assert_eq!(shop.stock(&shop.boots).await, (3, 2));

    // Свободна одна пара: ни второй заказ на две, ни продажа двух без подтверждения не проходят.
    shop.refused(
        ORDERS,
        input(json!([item(&shop.boots, 2)])),
        "Свободного товара не хватает: Ботильоны замша, 37 — свободно 1",
    )
    .await;
    let q = shop.quote(json!([item(&shop.boots, 2)]), None).await;
    let s = &q["shortages"][0];
    assert_eq!(
        (&s["have"], &s["need"], &s["reserved"]),
        (&json!(1), &json!(2), &json!(2))
    );
    // Свой заказ продаётся без вопросов.
    let lines = || json!([item(&shop.boots, 2), item(&shop.bag, 1)]);
    let q = shop.quote(lines(), Some(&o)).await;
    assert_eq!(q["shortages"], json!([]));
    assert_eq!((&q["order"]["number"], &q["order"]["paid"]), (&json!(1), &json!(false)));

    let c = shop.ok(CHECKS, check(lines(), "cash", 5_800_000, Some(&o))).await;
    assert_eq!(c["order"]["number"], 1);
    // Чек проведён — заказ выдан и резерва нет ещё до разбора событий; второй чек по нему не пробить.
    assert_eq!(shop.stock(&shop.boots).await, (1, 0));
    assert_eq!(shop.card(&o).await["order"]["status"], "issued");
    shop.refused(
        CHECKS,
        check(json!([item(&shop.boots, 1)]), "cash", 2_400_000, Some(&o)),
        "Заказ № 1 уже выдан",
    )
    .await;
    shop.events().await;
    let v = shop.card(&o).await;
    assert_eq!(v["check"]["id"], c["id"]);
    assert_eq!(v["history"][0]["event"], "issued");
    let (status, channel): (String, String) = sqlx::query_as(
        "SELECT o.status, c.channel FROM orders o JOIN pos_checks c ON c.id = o.check_id WHERE o.id = $1",
    )
    .bind(id(&o["order"]["id"]))
    .fetch_one(&shop.t.owner)
    .await
    .unwrap();
    assert_eq!((status.as_str(), channel.as_str()), ("issued", "instagram"));
    for action in ["cancel", "status", "paid"] {
        let body =
            json!({ "reason_id": shop.reason("нет товара"), "text": null, "status": "assembling", "paid": true });
        shop.refused(&path(&o, action), body, "Заказ № 1 уже выдан").await;
    }
    shop.t.drop().await;
}

#[tokio::test]
async fn repeated_create_makes_one_order() {
    let shop = Shop::new().await;
    let b = input(json!([item(&shop.boots, 1), item(&shop.boots, 1)]));
    let first = shop.ok(ORDERS, b.clone()).await;
    let again = shop.ok(ORDERS, b).await;
    assert_eq!(first["order"], again["order"]);
    assert_eq!(
        first["lines"].as_array().unwrap().len(),
        1,
        "одинаковые размеры — одной строкой"
    );
    assert_eq!(shop.stock(&shop.boots).await, (3, 2));
    shop.t.drop().await;
}

#[tokio::test]
async fn picking_by_scan_and_by_line() {
    let shop = Shop::new().await;
    let o = shop.order(json!([item(&shop.boots, 2), item(&shop.bag, 1)])).await;
    let code = |sku: Uuid| {
        let db = shop.t.owner.clone();
        async move {
            sqlx::query_scalar::<_, String>("SELECT code FROM barcodes WHERE sku_id = $1 LIMIT 1")
                .bind(sku)
                .fetch_one(&db)
                .await
                .unwrap()
        }
    };
    let boots = json!({ "code": code(shop.boots.sku).await, "line_id": null, "picked": null });
    shop.refused(
        &path(&o, "status"),
        json!({ "status": "assembled" }),
        "Сначала соберите весь товар заказа",
    )
    .await;
    // Первая коробка начинает сборку сама.
    let v = shop.act(&o, "pick", boots.clone()).await;
    assert_eq!(
        (&v["order"]["status"], &v["lines"][0]["picked"]),
        (&json!("assembling"), &json!(1))
    );
    shop.act(&o, "pick", boots.clone()).await;
    shop.refused(&path(&o, "pick"), boots, "Ботильоны замша, 37 — уже собрано полностью")
        .await;
    // Другой размер или товар — отказ.
    let other = shop.receipt("Сандалии", "SN-003", 300_000, 700_000).await;
    let wrong = json!({ "code": code(other.sku).await, "line_id": null, "picked": null });
    shop.refused(&path(&o, "pick"), wrong, "Размер не из этого заказа: Сандалии, 37")
        .await;
    let line = json!({ "code": null, "line_id": v["lines"][1]["id"], "picked": 1 });
    shop.act(&o, "pick", line).await;
    let v = shop.act(&o, "status", json!({ "status": "assembled" })).await;
    assert_eq!(v["order"]["status"], "assembled");
    // Сняли отметку — заказ снова собирается.
    let line = json!({ "code": null, "line_id": v["lines"][1]["id"], "picked": 0 });
    assert_eq!(shop.act(&o, "pick", line).await["order"]["status"], "assembling");
    shop.t.drop().await;
}

#[tokio::test]
async fn price_of_the_order_day_is_kept() {
    let shop = Shop::new().await;
    // 10 % в день заказа: 24 000 → 21 600 за пару.
    let promo = shop.percent_promo(1000).await;
    let o = shop.order(json!([item(&shop.boots, 2)])).await;
    assert_eq!(o["order"]["total"], 4_320_000);
    assert_eq!(o["lines"][0]["promo_name"], "Скидка");
    shop.finish_promo(promo).await;
    // Новая акция 50 %: на заказ не действует, на добавленный в кассе товар — действует.
    let half = shop.percent_promo(5000).await;
    let q = shop
        .quote(json!([item(&shop.boots, 2), item(&shop.bag, 1)]), Some(&o))
        .await;
    assert_eq!(q["lines"][0]["discount"], 480_000);
    assert_eq!(q["lines"][1]["discount"], 500_000);
    assert_eq!(q["total"], 4_320_000 + 500_000);
    // Цена в каталоге выросла — в заказе прежняя.
    sqlx::query("UPDATE products SET sale_price = 3000000 WHERE id = $1")
        .bind(shop.boots.product)
        .execute(&shop.t.owner)
        .await
        .unwrap();
    let q = shop.quote(json!([item(&shop.boots, 1)]), Some(&o)).await;
    assert_eq!(
        (&q["lines"][0]["price"], &q["total"]),
        (&json!(2_400_000), &json!(2_160_000))
    );

    // Правка контактов цену не меняет, правка состава — пересчитывает: 30 000 − 50 %.
    let mut b = input(json!([item(&shop.boots, 2)]));
    b["version"] = o["version"].clone();
    b["contact_name"] = json!("Дана");
    let v = shop.act(&o, "", b.clone()).await;
    assert_eq!(
        (&v["order"]["total"], &v["order"]["contact_name"]),
        (&json!(4_320_000), &json!("Дана"))
    );
    // Старая версия — кто-то уже изменил.
    let r = shop.post(&path(&o, ""), b.clone()).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{:?}", r.body);
    b["version"] = v["version"].clone();
    b["lines"] = json!([item(&shop.boots, 3)]);
    let v = shop.act(&o, "", b).await;
    assert_eq!(
        v["order"]["total"],
        3 * 1_500_000,
        "свой резерв не мешает взять третью пару"
    );
    shop.finish_promo(half).await;
    shop.t.drop().await;
}

#[tokio::test]
async fn unpaid_order_may_be_taken_in_part() {
    let shop = Shop::new().await;
    let o = shop.order(json!([item(&shop.boots, 2), item(&shop.bag, 1)])).await;
    shop.refused(
        "/api/v1/pos/quote",
        json!({ "lines": [item(&shop.boots, 3)], "order_id": o["order"]["id"] }),
        "Ботильоны замша, 37: в заказе только 2, лишнее не добавлено",
    )
    .await;
    let other = shop.receipt("Сандалии", "SN-003", 300_000, 700_000).await;
    shop.refused(
        CHECKS,
        check(json!([item(&other, 1)]), "cash", 700_000, Some(&o)),
        "В чеке нет товара заказа № 1. Уберите заказ из чека или добавьте его товар",
    )
    .await;
    shop.ok(
        CHECKS,
        check(json!([item(&shop.boots, 1)]), "cash", 2_400_000, Some(&o)),
    )
    .await;
    // Остальное снова свободно.
    assert_eq!(shop.stock(&shop.boots).await, (2, 0));
    assert_eq!(shop.stock(&shop.bag).await, (3, 0));
    shop.t.drop().await;
}

#[tokio::test]
async fn paid_order_is_issued_whole_and_by_card() {
    let shop = Shop::new().await;
    let o = shop.order(json!([item(&shop.boots, 2)])).await;
    shop.act(&o, "paid", json!({ "paid": true })).await;
    let part = check(json!([item(&shop.boots, 1)]), "card", 2_400_000, Some(&o));
    shop.refused(CHECKS, part, "Заказ № 1 оплачен: в чеке должен быть весь его товар")
        .await;
    let whole = |method| check(json!([item(&shop.boots, 2)]), method, 4_800_000, Some(&o));
    shop.refused(
        CHECKS,
        whole("cash"),
        "Заказ № 1 уже оплачен безналично: в чеке нужна оплата картой не меньше 48\u{a0}000\u{a0}₸",
    )
    .await;
    shop.ok(CHECKS, whole("card")).await;
    shop.t.drop().await;
}

/// Замечание 526: деньги за оплаченный заказ второй раз не берут — на терминал идёт только товар сверх него.
#[tokio::test]
async fn paid_order_is_not_charged_again() {
    let shop = Shop::new().await;
    let o = shop.order(json!([item(&shop.boots, 2)])).await;
    let ask = async |lines: Value, part: Value| {
        let body = json!({ "lines": lines, "order_id": o["order"]["id"], "cash_part": part });
        let q = shop.ok("/api/v1/pos/quote", body).await;
        (q["total"].clone(), q["due"].clone(), q["terminal"].clone())
    };
    let sums = |total: i64, due: i64, terminal: i64| (json!(total), json!(due), json!(terminal));
    let whole = || json!([item(&shop.boots, 2)]);
    let more = || json!([item(&shop.boots, 2), item(&shop.bag, 1)]);
    assert_eq!(ask(whole(), Value::Null).await, sums(4_800_000, 4_800_000, 4_800_000));

    shop.act(&o, "paid", json!({ "paid": true })).await;
    assert_eq!(ask(whole(), Value::Null).await, sums(4_800_000, 0, 0));
    assert_eq!(ask(more(), Value::Null).await, sums(5_800_000, 1_000_000, 1_000_000));
    // Сверх заказа — частью наличными.
    assert_eq!(ask(more(), json!(400_000)).await, sums(5_800_000, 1_000_000, 600_000));
    shop.t.drop().await;
}

/// Замечание 552: в оплаченном заказе ручную скидку не подтверждают; на товар сверх заказа она действует.
#[tokio::test]
async fn paid_order_takes_no_manual_discount() {
    let shop = Shop::new().await;
    let o = shop.order(json!([item(&shop.boots, 1)])).await;
    let lines = json!([item(&shop.boots, 1), item(&shop.bag, 1)]);
    let prepaid = async || {
        let q = shop
            .ok(
                "/api/v1/pos/quote",
                json!({ "lines": lines, "order_id": o["order"]["id"] }),
            )
            .await;
        (q["lines"][0]["prepaid"].clone(), q["lines"][1]["prepaid"].clone())
    };
    let approve = async |g: &Goods| {
        let line = json!({ "sku_id": g.sku, "qty": 1, "discount": 100_000 });
        let body = json!({ "check_id": Uuid::now_v7(), "kind": "discount", "lines": [line],
            "confirmation": pin(PIN), "order_id": o["order"]["id"] });
        let r = shop.post("/api/v1/pos/approvals", body).await;
        (r.status, r.body["message"].clone())
    };
    assert_eq!(prepaid().await, (json!(false), json!(false)));
    assert!(approve(&shop.boots).await.0.is_success());

    shop.act(&o, "paid", json!({ "paid": true })).await;
    assert_eq!(prepaid().await, (json!(true), json!(false)));
    let refused = json!("Заказ уже оплачен: скидка на его товары не действует");
    assert_eq!(approve(&shop.boots).await, (StatusCode::UNPROCESSABLE_ENTITY, refused));
    assert!(approve(&shop.bag).await.0.is_success());
    shop.t.drop().await;
}

/// Замечание 484: выданный чеком заказ — оплачен; вернули товар — возврат, частичный или полный.
#[tokio::test]
async fn payment_follows_the_check_and_returns() {
    let shop = Shop::new().await;
    let o = shop.order(json!([item(&shop.boots, 2)])).await;
    let numbers = async |paid: &str| {
        let r = shop.get(&format!("{ORDERS}?paid={paid}")).await;
        r.as_array().unwrap().len()
    };
    assert_eq!(o["order"]["payment"], "unpaid");
    assert_eq!((numbers("yes").await, numbers("no").await), (0, 1));

    // В чек добавили товар не из заказа: его возврат оплату заказа не меняет.
    let lines = json!([item(&shop.boots, 2), item(&shop.bag, 1)]);
    let c = shop.ok(CHECKS, check(lines, "cash", 5_800_000, Some(&o))).await;
    let v = shop.card(&o).await;
    assert_eq!(v["order"]["payment"], "paid");
    assert_eq!(v["paid_at"], v["check"]["at"]);
    assert_eq!((numbers("yes").await, numbers("no").await), (1, 0));

    let line = |g: &Goods| {
        let lines = c["lines"].as_array().unwrap();
        lines.iter().find(|l| id(&l["sku_id"]) == g.sku).unwrap()["id"].clone()
    };
    let back = async |line: Value| {
        let body = json!({ "id": Uuid::now_v7(), "original_check_id": c["id"], "lines": [{ "line_id": line, "qty": 1 }],
            "reason_id": shop.any_reason("return"), "reason_text": null, "confirmation": pin(PIN) });
        shop.ok("/api/v1/pos/returns", body).await;
        shop.card(&o).await["order"]["payment"].clone()
    };
    assert_eq!(back(line(&shop.bag)).await, "paid");
    assert_eq!(back(line(&shop.boots)).await, "part_returned");
    let found = (numbers("yes").await, numbers("no").await, numbers("returned").await);
    assert_eq!(found, (1, 0, 1));
    assert_eq!(back(line(&shop.boots)).await, "returned");
    let found = (numbers("yes").await, numbers("no").await, numbers("returned").await);
    assert_eq!(found, (0, 0, 1));
    assert_eq!(shop.card(&o).await["order"]["status"], "issued");
    shop.t.drop().await;
}

#[tokio::test]
async fn cancelled_order_frees_goods_and_held_check() {
    let shop = Shop::new().await;
    let o = shop.order(json!([item(&shop.boots, 3)])).await;
    // Чек выдачи отложен — резерв держится, отложенный помнит заказ.
    let mut held = check(json!([item(&shop.boots, 3)]), "cash", 0, Some(&o));
    held["hold"] = json!(true);
    held["payments"] = json!([]);
    let c = shop.ok(CHECKS, held.clone()).await;
    assert_eq!(c["order"]["number"], 1);
    assert_eq!(shop.stock(&shop.boots).await, (3, 3));

    let other = shop.reason("другое");
    shop.refused(
        &path(&o, "cancel"),
        json!({ "reason_id": other, "text": " " }),
        "Напишите причину своими словами",
    )
    .await;
    let v = shop
        .act(&o, "cancel", json!({ "reason_id": other, "text": "Нашёл дешевле" }))
        .await;
    assert_eq!(
        (&v["order"]["status"], &v["cancel_reason"]),
        (&json!("cancelled"), &json!("Нашёл дешевле"))
    );
    assert_eq!(shop.stock(&shop.boots).await, (3, 0));
    // Набранный чек отменённого заказа не теряется: откладывается обычным.
    let c = shop.ok(CHECKS, held).await;
    assert_eq!(c["order"], Value::Null);
    shop.t.drop().await;
}

/// Замечание 708: в черновике списания видно, сколько отложено и для каких заказов. Списать при этом можно.
#[tokio::test]
async fn writeoff_shows_goods_kept_for_orders() {
    let shop = Shop::new().await;
    shop.order(json!([item(&shop.boots, 2)])).await;
    shop.order(json!([item(&shop.boots, 1)])).await;
    let line = |g: &Goods| json!({ "sku_id": g.sku, "qty": 1, "reason_id": shop.any_reason("writeoff") });
    let d = shop
        .ok(
            "/api/v1/stock/writeoffs",
            json!({ "doc_date": "2026-12-03", "lines": [line(&shop.boots), line(&shop.bag)] }),
        )
        .await;
    let of = |g: &Goods| {
        let l = d["lines"]
            .as_array()
            .unwrap()
            .iter()
            .find(|l| l["sku_id"] == json!(g.sku))
            .unwrap();
        (l["reserved"].clone(), l["reserved_for"].clone())
    };
    assert_eq!(of(&shop.boots), (json!(3), json!(["1", "2"])));
    assert_eq!(of(&shop.bag), (json!(0), json!([])));
    let post = format!("/api/v1/stock/writeoffs/{}/post", d["id"].as_str().unwrap());
    let done = shop.ok(&post, json!({ "confirmation": pin(PIN) })).await;
    assert_eq!(done["lines"][0]["reserved"], 0, "у проведённого — без резерва");
    shop.t.drop().await;
}

#[tokio::test]
async fn shortage_goes_to_the_later_order() {
    let shop = Shop::new().await;
    let first = shop.order(json!([item(&shop.boots, 2)])).await;
    let second = shop.order(json!([item(&shop.boots, 1)])).await;
    // Последнюю пару всё-таки продали с подтверждением.
    let mut sale = check(json!([item(&shop.boots, 1)]), "cash", 2_400_000, None);
    let r = shop.post(CHECKS, sale.clone()).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    sale["no_stock_confirmation"] = pin(PIN);
    shop.ok(CHECKS, sale).await;
    assert_eq!(shop.card(&first).await["order"]["short"], false);
    let late = shop.card(&second).await;
    assert_eq!(
        (&late["order"]["short"], &late["lines"][0]["have"]),
        (&json!(true), &json!(0))
    );

    // Уведомления: нехватка — раз в день; заказ старше трёх дней — один раз; о новом заказе автору не пишем.
    shop.events().await;
    sqlx::query("UPDATE orders SET created_at = created_at - interval '4 days'")
        .execute(&shop.t.owner)
        .await
        .unwrap();
    for _ in 0..2 {
        module_notify::check_orders(&shop.t.db).await.unwrap();
    }
    let owner = shop.s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap().user_id;
    let mut got: Vec<(String, String)> =
        sqlx::query_as("SELECT event, title FROM notifications WHERE user_id = $1 AND event LIKE 'orders.%'")
            .bind(owner)
            .fetch_all(&shop.t.owner)
            .await
            .unwrap();
    got.sort();
    let got: Vec<(&str, &str)> = got.iter().map(|(e, t)| (e.as_str(), t.as_str())).collect();
    assert_eq!(
        got,
        [
            ("orders.short", "Не хватает товара для заказа № 2"),
            ("orders.waiting", "Заказ № 1 ожидает выдачи 4 дня"),
            ("orders.waiting", "Заказ № 2 ожидает выдачи 4 дня"),
        ]
    );
    // Продавцу — о новом заказе и о нехватке товара; настройка та же, что видна на экране роли (вопрос 231).
    let seller = shop
        .s
        .users
        .iter()
        .find(|u| u.role == RoleCode::Seller)
        .unwrap()
        .user_id;
    let told: Vec<String> = sqlx::query_scalar(
        "SELECT event FROM notifications WHERE user_id = $1 AND event LIKE 'orders.%' ORDER BY event, title",
    )
    .bind(seller)
    .fetch_all(&shop.t.owner)
    .await
    .unwrap();
    assert_eq!(
        told,
        [
            "orders.new",
            "orders.new",
            "orders.short",
            "orders.waiting",
            "orders.waiting"
        ]
    );
    let set = shop.get("/api/v1/notify/settings").await;
    let list = set["events"].as_array().unwrap();
    let event = |code: &str| list.iter().find(|e| e["code"] == code).unwrap().clone();
    let seller_role = json!(
        set["roles"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["name"] == "Продавец")
            .unwrap()["id"]
    );
    for code in ["orders.new", "orders.short"] {
        let e = event(code);
        let gets = e["everyone"] == true || e["roles"].as_array().unwrap().contains(&seller_role);
        assert!(gets && e["freq"] == "now", "{e}");
    }
    let promo = event("promos.new");
    assert!(
        promo["everyone"] == false && !promo["roles"].as_array().unwrap().contains(&seller_role),
        "{promo}"
    );
    shop.t.drop().await;
}

#[tokio::test]
async fn contacts_are_erased_with_the_customer() {
    let shop = Shop::new().await;
    let customer = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO customers (id, tenant_id, first_name, phone, registered_at, source)
         VALUES ($1, $2, 'Айжан', '+77011234567', now(), 'qr')",
    )
    .bind(customer)
    .bind(shop.s.tenant_id)
    .execute(&shop.t.owner)
    .await
    .unwrap();
    let o = shop.order(json!([item(&shop.boots, 1)])).await;
    assert_eq!(o["customer_id"], json!(customer), "покупатель найден по телефону");
    let erase = format!("/api/v1/sales/customers/{customer}/erase");
    shop.refused(
        &erase,
        json!({ "confirmation": pin(PIN) }),
        "У покупателя есть невыданный заказ № 1. Сначала выдайте или отмените его",
    )
    .await;
    shop.act(
        &o,
        "cancel",
        json!({ "reason_id": shop.reason("покупатель передумал"), "text": null }),
    )
    .await;
    let r = shop.post(&erase, json!({ "confirmation": pin(PIN) })).await;
    assert!(r.status.is_success(), "{:?}", r.body);
    let v = shop.card(&o).await;
    for k in ["contact_name", "contact_phone", "comment"] {
        assert_eq!(v["order"][k], Value::Null, "{k}");
    }
    let leaks: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_log WHERE diff::text ~ '(Айжан|7011234567)'")
        .fetch_one(&shop.t.owner)
        .await
        .unwrap();
    assert_eq!(leaks, 0, "личных данных в журнале нет");
    shop.t.drop().await;
}

#[tokio::test]
async fn list_search_filters_and_rights() {
    let shop = Shop::new().await;
    let a = shop.order(json!([item(&shop.boots, 1)])).await;
    let mut b = input(json!([item(&shop.bag, 2)]));
    b["channel"] = json!("whatsapp");
    b["contact_name"] = json!("Дана");
    b["contact_phone"] = json!("8 705 765 43 21");
    b["delivery"] = json!("courier");
    shop.refused(ORDERS, b.clone(), "Введите адрес доставки").await;
    b["address"] = json!("Абая, 1");
    b["paid"] = json!(true);
    shop.ok(ORDERS, b).await;
    shop.act(
        &a,
        "cancel",
        json!({ "reason_id": shop.reason("нет товара"), "text": null }),
    )
    .await;
    for (q, want) in [
        ("", vec![2, 1]),
        ("status=active", vec![2]),
        ("status=cancelled", vec![1]),
        // Несколько значений сразу (ADR-0102).
        ("status=new%3Bcancelled", vec![2, 1]),
        ("status=assembled%3Bcancelled", vec![1]),
        ("paid=yes%3Bno", vec![2, 1]),
        ("channel=whatsapp", vec![2]),
        ("paid=no", vec![1]),
        ("q=1", vec![1]),
        ("q=4321", vec![2]),
        ("q=%D0%B4%D0%B0%D0%BD", vec![2]),
        ("q=%D0%B1%D0%BE%D1%82%D0%B8%D0%BB", vec![1]),
        ("from=2020-01-01&to=2020-01-02", vec![]),
    ] {
        let r = shop.get(&format!("{ORDERS}?{q}")).await;
        let got: Vec<i64> = r
            .as_array()
            .unwrap()
            .iter()
            .map(|o| o["number"].as_i64().unwrap())
            .collect();
        assert_eq!(got, want, "{q}");
    }

    // Продавец ведёт заказы; без права раздел закрыт.
    let seller = shop.s.users.iter().find(|u| u.role == RoleCode::Seller).unwrap();
    let (_, token) = sign_in(
        &shop.app,
        EMAIL,
        PASSWORD,
        seller.user_id,
        &seller.temporary_pin,
        SELLER_PIN,
    )
    .await;
    let auth = [("authorization", token.as_str())];
    let ask = || call(&shop.app, "GET", ORDERS, &auth, None);
    assert_eq!(ask().await.status, StatusCode::OK);
    sqlx::query("DELETE FROM role_permissions WHERE permission = 'sales.orders.manage'")
        .execute(&shop.t.owner)
        .await
        .unwrap();
    assert_eq!(ask().await.status, StatusCode::FORBIDDEN);
    shop.t.drop().await;
}

/// Заказ выдан или отменён — «Новый заказ» у сотрудников больше не ждёт (замечание 568).
#[tokio::test]
async fn finished_order_leaves_no_unread_notifications() {
    let shop = Shop::new().await;
    let cancelled = shop.order(json!([item(&shop.boots, 1)])).await;
    let issued = shop.order(json!([item(&shop.bag, 1)])).await;
    shop.events().await;
    let waiting = async || -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM notifications WHERE event = 'orders.new' AND read_at IS NULL")
            .fetch_one(&shop.t.owner)
            .await
            .unwrap()
    };
    let each = waiting().await / 2;
    assert!(each > 0);
    let reason = shop.reason("другое");
    shop.act(
        &cancelled,
        "cancel",
        json!({ "reason_id": reason, "text": "Передумал" }),
    )
    .await;
    shop.events().await;
    assert_eq!(waiting().await, each);
    let c = check(json!([item(&shop.bag, 1)]), "cash", 1_000_000, Some(&issued));
    shop.ok(CHECKS, c).await;
    shop.events().await;
    assert_eq!(waiting().await, 0);
    shop.t.drop().await;
}

/// 1009: общий поиск находит заказ по номеру, слову «заказ», имени и телефону получателя.
#[tokio::test]
async fn search_finds_the_order() {
    let shop = Shop::new().await;
    let o = shop.order(json!([item(&shop.boots, 1)])).await;
    let number = o["order"]["number"].as_i64().unwrap().to_string();
    for q in [
        number.as_str(),
        "заказ",
        &format!("заказ {number}"),
        "айжан",
        "701 123 45",
    ] {
        let q: String = q.bytes().map(|b| format!("%{b:02X}")).collect();
        let r = shop.get(&format!("/api/v1/search?q={q}")).await;
        let groups = r["groups"].as_array().unwrap();
        let hit = &groups
            .iter()
            .find(|g| g["kind"] == "orders")
            .unwrap_or_else(|| panic!("{q}: {r}"))["hits"][0];
        assert_eq!((&hit["id"], &hit["status"]), (&o["order"]["id"], &json!("new")), "{r}");
    }
    shop.t.drop().await;
}
