//! Акции (ТЗ §7.5, §9.3; ADR-0065): каждый вид в чеке, наибольшая из скидок, период по часам магазина, досрочное
//! завершение, возврат, отложенный чек, день рождения, продажи по акции, права. Суммы посчитаны вручную.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use chrono::{Days, NaiveDate, Utc};
use common::{Resp, TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@promo.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";
const SELLER_PIN: &str = "6048";

fn id(v: &Value) -> Uuid {
    Uuid::parse_str(v.as_str().unwrap()).unwrap()
}

fn pin(p: &str) -> Value {
    json!({ "by": "pin", "pin": p })
}

/// Сегодня по часам магазина (Алматы, UTC+5).
fn today() -> NaiveDate {
    (Utc::now() + chrono::Duration::hours(5)).date_naive()
}

fn day(shift: i64) -> String {
    (today() + chrono::Duration::days(shift)).to_string()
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
                "sizes": [{ "size_value_id": pick(&scale["values"], "label", "37")["id"], "qty": 10 }] }),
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

    /// Акция с сегодняшнего дня без срока; `extra` дополняет и заменяет поля.
    async fn promo(&self, name: &str, kind: &str, extra: Value) -> Uuid {
        let r = self.ok("/api/v1/sales/promos", promo_body(name, kind, extra)).await;
        id(&r["promo"]["id"])
    }

    async fn quote(&self, lines: Value) -> Value {
        self.ok("/api/v1/pos/quote", json!({ "lines": lines })).await
    }

    /// Чек картой на `total`.
    async fn sell(&self, lines: Value, total: i64) -> Value {
        self.ok("/api/v1/pos/checks", check(lines, total)).await
    }

    async fn finish(&self, promo: Uuid) {
        self.ok(
            &format!("/api/v1/sales/promos/{promo}/finish"),
            json!({ "confirmation": pin(PIN) }),
        )
        .await;
    }
}

fn promo_body(name: &str, kind: &str, extra: Value) -> Value {
    let mut b = json!({ "name": name, "kind": kind, "percent_bp": null, "money": null, "check_from": null,
        "window_days": null, "signup_days": null, "starts_on": day(0), "ends_on": null, "all_products": true,
        "products": [], "version": null });
    for (k, v) in extra.as_object().unwrap() {
        b[k] = v.clone();
    }
    b
}

fn check(lines: Value, total: i64) -> Value {
    json!({ "id": Uuid::now_v7(), "lines": lines, "payments": [{ "method": "card", "amount": total, "cash_given": null }] })
}

fn item(g: &Goods, qty: i64) -> Value {
    json!({ "sku_id": g.sku, "qty": qty })
}

/// Скидки строк: сумма и вид.
fn discounts(q: &Value) -> Vec<(i64, String)> {
    let lines = q["lines"].as_array().unwrap();
    lines
        .iter()
        .map(|l| {
            (
                l["discount"].as_i64().unwrap(),
                l["discount_kind"].as_str().unwrap_or("").to_owned(),
            )
        })
        .collect()
}

fn of(list: &[(i64, &str)]) -> Vec<(i64, String)> {
    list.iter().map(|(d, k)| (*d, (*k).to_owned())).collect()
}

#[tokio::test]
async fn every_kind_in_the_check() {
    let shop = Shop::new().await;
    let (boots, bag) = (&shop.boots, &shop.bag);
    let both = || json!([item(boots, 1), item(bag, 2)]);

    assert_eq!(discounts(&shop.quote(both()).await), of(&[(0, ""), (0, "")]));

    // 10 % только на выбранный товар: 24 000 → 21 600.
    let only = json!({ "percent_bp": 1000, "all_products": false, "products": [boots.product] });
    let p = shop.promo("Осень", "percent", only).await;
    let q = shop.quote(both()).await;
    assert_eq!(discounts(&q), of(&[(240_000, "promo"), (0, "")]));
    assert_eq!(q["total"], 2_160_000 + 2_000_000);
    assert_eq!(q["lines"][0]["promo_name"], "Осень");
    assert_eq!(q["promos"], json!([{ "id": p, "name": "Осень", "discount": 240_000 }]));
    shop.finish(p).await;

    // 2 000 с каждой пары: на двух — 4 000.
    let p = shop.promo("Минус две", "amount", json!({ "money": 200_000 })).await;
    assert_eq!(
        discounts(&shop.quote(both()).await),
        of(&[(200_000, "promo"), (400_000, "promo")])
    );
    shop.finish(p).await;

    // Новая цена 9 000: дороже — дешевеет; если новая цена выше обычной, скидки нет.
    let p = shop.promo("По 9000", "fixed_price", json!({ "money": 900_000 })).await;
    assert_eq!(
        discounts(&shop.quote(both()).await),
        of(&[(1_500_000, "promo"), (200_000, "promo")])
    );
    shop.finish(p).await;

    // Второй товар −50 %: 24 000 и 10 000 — двойка, третий без пары.
    let p = shop
        .promo("Второй за полцены", "second_item", json!({ "percent_bp": 5000 }))
        .await;
    assert_eq!(discounts(&shop.quote(both()).await), of(&[(0, ""), (500_000, "promo")]));
    assert_eq!(discounts(&shop.quote(json!([item(boots, 1)])).await), of(&[(0, "")]));
    shop.finish(p).await;

    // От 30 000 — 10 % на весь чек; 24 000 — мало.
    let from = json!({ "percent_bp": 1000, "check_from": 3_000_000 });
    let p = shop.promo("Большой чек", "check_sum", from).await;
    assert_eq!(
        discounts(&shop.quote(both()).await),
        of(&[(240_000, "promo"), (200_000, "promo")])
    );
    assert_eq!(discounts(&shop.quote(json!([item(boots, 1)])).await), of(&[(0, "")]));
    shop.finish(p).await;
    assert_eq!(discounts(&shop.quote(both()).await), of(&[(0, ""), (0, "")]));
    shop.t.drop().await;
}

#[tokio::test]
async fn larger_discount_wins_and_only_manual_needs_approval() {
    let shop = Shop::new().await;
    let boots = &shop.boots;
    shop.promo("Десять", "percent", json!({ "percent_bp": 1000 })).await;
    shop.promo("Двадцать", "percent", json!({ "percent_bp": 2000 })).await;
    let manual = |d: i64| json!([{ "sku_id": boots.sku, "qty": 1, "discount": d }]);

    // Не складываются: 20 %, а не 30 %. Ручная меньше акции — остаётся акция, и PIN-код не нужен.
    let q = shop.quote(manual(300_000)).await;
    assert_eq!(discounts(&q), of(&[(480_000, "promo")]));
    assert_eq!(q["lines"][0]["promo_name"], "Двадцать");
    let sold = shop.sell(manual(300_000), 1_920_000).await;
    assert_eq!(sold["lines"][0]["discount_kind"], "promo");
    assert_eq!(sold["lines"][0]["promo_name"], "Двадцать");

    // Ручная больше — действует она, и нужно подтверждение.
    assert_eq!(
        discounts(&shop.quote(manual(700_000)).await),
        of(&[(700_000, "manual")])
    );
    let mut b = check(manual(700_000), 1_700_000);
    let r = shop.post("/api/v1/pos/checks", b.clone()).await;
    assert_eq!(r.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", r.body);
    b["discount_confirmation"] = pin(PIN);
    let sold = shop.ok("/api/v1/pos/checks", b).await;
    assert_eq!(sold["lines"][0]["discount_kind"], "manual");
    assert_eq!(sold["lines"][0]["promo_name"], Value::Null);
    shop.t.drop().await;
}

#[tokio::test]
async fn period_edit_finish_and_checks_of_fields() {
    let shop = Shop::new().await;
    let line = || json!([item(&shop.boots, 1)]);
    let ten = |extra: Value| {
        let mut b = promo_body("Декада", "percent", json!({ "percent_bp": 1000 }));
        for (k, v) in extra.as_object().unwrap() {
            b[k] = v.clone();
        }
        b
    };
    let path = "/api/v1/sales/promos";

    // Завтра — запланирована, в чеке не действует; последний день — действует.
    let p = shop
        .ok(path, ten(json!({ "starts_on": day(1), "ends_on": day(3) })))
        .await;
    assert_eq!(p["promo"]["status"], "planned");
    assert_eq!(discounts(&shop.quote(line()).await), of(&[(0, "")]));
    let one = format!("{path}/{}", id(&p["promo"]["id"]));
    let p = shop
        .ok(
            &one,
            ten(json!({ "starts_on": day(-2), "ends_on": day(0), "version": 1 })),
        )
        .await;
    assert_eq!((&p["promo"]["status"], &p["days_left"]), (&json!("active"), &json!(1)));
    assert_eq!(discounts(&shop.quote(line()).await), of(&[(240_000, "promo")]));

    // Правка действует сразу; чужая версия и смена вида — отказ.
    shop.refused(
        &one,
        ten(json!({ "percent_bp": 1500, "version": 1 })),
        "Акцию уже изменили — откройте её заново",
    )
    .await;
    shop.refused(
        &one,
        ten(json!({ "kind": "amount", "money": 100, "version": 2 })),
        "Вид акции не меняется — завершите её и создайте новую",
    )
    .await;
    let p = shop.ok(&one, ten(json!({ "percent_bp": 1500, "version": 2 }))).await;
    assert_eq!(p["promo"]["status"], "permanent");
    assert_eq!(p["history"][0]["fields"], json!(["discount", "period"]));
    assert_eq!(discounts(&shop.quote(line()).await), of(&[(360_000, "promo")]));

    // Завершить — с PIN-кодом; цены сразу обычные, второй раз и правка — отказ.
    let finish = format!("{one}/finish");
    let r = shop.post(&finish, json!({ "confirmation": null })).await;
    assert_eq!(r.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", r.body);
    let p = shop.ok(&finish, json!({ "confirmation": pin(PIN) })).await;
    assert_eq!(p["promo"]["status"], "finished");
    assert_eq!(p["history"][0]["action"], "finish");
    assert_eq!(discounts(&shop.quote(line()).await), of(&[(0, "")]));
    shop.refused(&finish, json!({ "confirmation": pin(PIN) }), "Акция уже завершена")
        .await;
    shop.refused(&one, ten(json!({})), "Акция уже завершена").await;

    for (bad, text) in [
        (json!({ "name": " " }), "Название акции — от 1 до 80 символов"),
        (json!({ "percent_bp": 0 }), "Скидка — от 0,01 до 100 %"),
        (json!({ "percent_bp": 10_001 }), "Скидка — от 0,01 до 100 %"),
        (json!({ "kind": "amount" }), "Введите сумму больше нуля"),
        (
            json!({ "kind": "check_sum" }),
            "Укажите, от какой суммы чека действует скидка",
        ),
        (
            json!({ "starts_on": day(2), "ends_on": day(1) }),
            "Проверьте период: «По» не раньше «С»",
        ),
        (
            json!({ "starts_on": day(-5), "ends_on": day(-1) }),
            "Период акции уже прошёл — выберите дату не раньше сегодняшней",
        ),
        (
            json!({ "all_products": false }),
            "Выберите товары для акции или включите «Все товары»",
        ),
    ] {
        shop.refused(path, ten(bad), text).await;
    }
    shop.t.drop().await;
}

#[tokio::test]
async fn return_gives_what_was_paid_and_leaves_sales_of_the_promo() {
    let shop = Shop::new().await;
    let p = shop.promo("Десять", "percent", json!({ "percent_bp": 1000 })).await;
    let sold = shop.sell(json!([item(&shop.boots, 2)]), 4_320_000).await;
    let row = |list: Value| {
        list.as_array()
            .unwrap()
            .iter()
            .find(|s| s["promo_id"] == json!(p))
            .cloned()
    };

    let s = row(shop.get("/api/v1/pos/promos").await).unwrap();
    assert_eq!(
        (&s["checks"], &s["qty"], &s["amount"], &s["discount"]),
        (&json!(1), &json!(2), &json!(4_320_000), &json!(480_000))
    );
    // Маржа (43 200 − 24 000) / 43 200 = 44,44 %; без скидки (48 000 − 24 000) / 48 000 = 50 %.
    assert_eq!((&s["margin_bp"], &s["margin_full_bp"]), (&json!(4444), &json!(5000)));

    // Акция закончилась — возвращается уплаченное: 21 600 за пару.
    shop.finish(p).await;
    let reasons = shop.refs["reasons"].as_array().unwrap();
    let reason = reasons
        .iter()
        .find(|x| x["operation"] == "return" && x["name"] != "другое")
        .unwrap();
    let r = shop
        .ok(
            "/api/v1/pos/returns",
            json!({ "id": Uuid::now_v7(), "original_check_id": sold["id"],
                "lines": [{ "line_id": sold["lines"][0]["id"], "qty": 1 }], "reason_id": reason["id"],
                "reason_text": null, "confirmation": pin(PIN) }),
        )
        .await;
    assert_eq!(r["total"], 2_160_000);
    let v = shop.get(&format!("/api/v1/pos/promos/{p}")).await;
    let s = &v["total"];
    assert_eq!(
        (&s["checks"], &s["qty"], &s["amount"], &s["discount"], &s["margin_bp"]),
        (&json!(1), &json!(1), &json!(2_160_000), &json!(240_000), &json!(4444))
    );
    assert_eq!(v["products"], json!([{ "product_id": shop.boots.product, "qty": 1 }]));
    shop.t.drop().await;
}

#[tokio::test]
async fn held_check_is_priced_again_and_is_not_a_sale() {
    let shop = Shop::new().await;
    let p = shop.promo("Десять", "percent", json!({ "percent_bp": 1000 })).await;
    let mut b = check(json!([item(&shop.boots, 1)]), 2_400_000);
    b["hold"] = json!(true);
    let held = shop.ok("/api/v1/pos/checks", b.clone()).await;
    assert_eq!(held["lines"][0]["discount_kind"], "promo");
    assert_eq!(shop.get("/api/v1/pos/promos").await, json!([]));

    // Пока чек был отложен, акция закончилась: продажа по обычной цене.
    shop.finish(p).await;
    b["hold"] = json!(false);
    let sold = shop.ok("/api/v1/pos/checks", b).await;
    assert_eq!(
        (&sold["total"], &sold["discount_total"]),
        (&json!(2_400_000), &json!(0))
    );
    assert_eq!(shop.get("/api/v1/pos/promos").await, json!([]));
    shop.t.drop().await;
}

#[tokio::test]
async fn birthday_by_button_once_and_only_without_other_promo() {
    let shop = Shop::new().await;
    let customer = Uuid::now_v7();
    let birth = NaiveDate::from_ymd_opt(1990, 1, 1).unwrap();
    // День рождения — послезавтра; 29 февраля в год рождения может не быть, тогда 28-е.
    let near = today() + Days::new(2);
    let birth = chrono::Datelike::with_month(&birth, chrono::Datelike::month(&near))
        .and_then(|d| chrono::Datelike::with_day(&d, chrono::Datelike::day(&near).min(28)))
        .unwrap();
    sqlx::query(
        "INSERT INTO customers (id, tenant_id, phone, first_name, last_name, birth_date, registered_at, source)
         VALUES ($1, $2, '+77010000001', 'Айжан', 'Тестова', $3, now() - interval '60 days', 'qr')",
    )
    .bind(customer)
    .bind(shop.s.tenant_id)
    .bind(birth)
    .execute(&shop.t.owner)
    .await
    .unwrap();
    let ask = |birthday: bool, who: Option<Uuid>| json!({ "lines": [item(&shop.boots, 1), item(&shop.bag, 1)], "customer_id": who, "birthday": birthday });
    let quote = "/api/v1/pos/quote";
    assert_eq!(shop.ok(quote, ask(true, Some(customer))).await["birthday"], Value::Null);

    shop.promo("День рождения", "birthday", json!({ "percent_bp": 1500 }))
        .await;
    let on_bag = json!({ "percent_bp": 1000, "all_products": false, "products": [shop.bag.product] });
    shop.promo("Балетки", "percent", on_bag).await;

    // Согласия на действующий текст правил нет — скидке это не мешает (вопрос 152).
    // Сама не применяется; по кнопке — только на товар без другой акции, хотя 15 % больше 10 %.
    let q = shop.ok(quote, ask(false, Some(customer))).await;
    assert_eq!(
        (&q["birthday"]["available"], &q["birthday"]["applied"]),
        (&json!(true), &json!(false))
    );
    assert_eq!(discounts(&q), of(&[(0, ""), (100_000, "promo")]));
    let q = shop.ok(quote, ask(true, Some(customer))).await;
    assert_eq!(discounts(&q), of(&[(360_000, "birthday"), (100_000, "promo")]));
    // Без покупателя — никому.
    let q = shop.ok(quote, ask(true, None)).await;
    assert_eq!(
        (&q["birthday"]["customer"], &q["birthday"]["applied"]),
        (&json!(false), &json!(false))
    );

    // Отложенный чек скидку не тратит, проданный — тратит.
    let mut c = ask(true, Some(customer));
    c["id"] = json!(Uuid::now_v7());
    c["payments"] = json!([{ "method": "card", "amount": 2_940_000, "cash_given": null }]);
    c["hold"] = json!(true);
    shop.ok("/api/v1/pos/checks", c.clone()).await;
    assert_eq!(
        shop.ok(quote, ask(true, Some(customer))).await["birthday"]["unused"],
        true
    );
    c["hold"] = json!(false);
    let sold = shop.ok("/api/v1/pos/checks", c).await;
    assert_eq!(sold["lines"][0]["discount_kind"], "birthday");
    let q = shop.ok(quote, ask(true, Some(customer))).await;
    assert_eq!(
        (&q["birthday"]["unused"], &q["birthday"]["applied"]),
        (&json!(false), &json!(false))
    );
    shop.t.drop().await;
}

#[tokio::test]
async fn prices_for_labels_goods_and_rights() {
    let shop = Shop::new().await;
    let ask = json!({ "products": [shop.boots.product, shop.bag.product] });
    let prices = "/api/v1/sales/promo-prices";
    assert_eq!(shop.ok(prices, ask.clone()).await, json!([]));
    let on_boots = json!({ "percent_bp": 1000, "all_products": false, "products": [shop.boots.product] });
    let p = shop.promo("Осень", "percent", on_boots).await;
    // У скидки от суммы чека цены за единицу нет.
    let from = json!({ "percent_bp": 5000, "check_from": 100 });
    shop.promo("Чек", "check_sum", from).await;
    assert_eq!(
        shop.ok(prices, ask.clone()).await,
        json!([{ "product_id": shop.boots.product, "promo_id": p, "promo_name": "Осень", "price": 2_160_000 }])
    );
    let v = shop.get(&format!("/api/v1/sales/promos/{p}")).await;
    assert_eq!(v["goods"].as_array().unwrap().len(), 1);
    assert_eq!(
        (
            &v["goods"][0]["price"],
            &v["goods"][0]["promo_price"],
            &v["goods"][0]["qty"]
        ),
        (&json!(2_400_000), &json!(2_160_000), &json!(10))
    );

    // До запуска: маржа (21 600 − 12 000) / 21 600 = 44,44 %; по новой цене 11 000 — дешевле закупочной.
    let preview = "/api/v1/sales/promos/preview";
    let ten = json!({ "percent_bp": 1000, "all_products": false, "products": [shop.boots.product] });
    assert_eq!(
        shop.ok(preview, promo_body("Проба", "percent", ten)).await,
        json!({ "margin_bp": 4444, "below_cost": 0 })
    );
    let low = json!({ "money": 1_100_000, "all_products": false, "products": [shop.boots.product] });
    assert_eq!(
        shop.ok(preview, promo_body("Проба", "fixed_price", low)).await["below_cost"],
        1
    );

    // Продавец акциями не управляет, а цену по акции видит — для этикетки.
    let sel = shop.s.users.iter().find(|u| u.role == RoleCode::Seller).unwrap();
    let (_, seller) = sign_in(&shop.app, EMAIL, PASSWORD, sel.user_id, &sel.temporary_pin, SELLER_PIN).await;
    let h = [("authorization", seller.as_str())];
    for path in ["/api/v1/sales/promos", "/api/v1/pos/promos"] {
        let r = call(&shop.app, "GET", path, &h, None).await;
        assert_eq!(r.status, StatusCode::FORBIDDEN, "{path}");
    }
    let r = call(&shop.app, "POST", prices, &h, Some(ask)).await;
    assert_eq!(r.status, StatusCode::OK);
    shop.t.drop().await;
}

/// О новой акции узнаёт владелец; о своей ему не пишут (ADR-0081, вопрос 233).
#[tokio::test]
async fn owner_is_told_about_a_promo_made_by_someone_else() {
    let shop = Shop::new().await;
    let boss = shop.s.users.iter().find(|u| u.role == RoleCode::Manager).unwrap();
    let (_, auth) = sign_in(&shop.app, EMAIL, PASSWORD, boss.user_id, &boss.temporary_pin, "5937").await;
    shop.promo("Моя", "percent", json!({ "percent_bp": 1000, "all_products": true }))
        .await;
    let body = promo_body("Осень", "percent", json!({ "percent_bp": 1250, "all_products": true }));
    let made = call(
        &shop.app,
        "POST",
        "/api/v1/sales/promos",
        &[("authorization", &auth)],
        Some(body),
    )
    .await;
    assert_eq!(made.status, StatusCode::OK, "{:?}", made.body);
    module_core::outbox::run_once(&shop.t.db, &retail_server::outbox_handlers(), 100)
        .await
        .unwrap();
    let got: Vec<(Uuid, String, String, String, Option<Uuid>)> = sqlx::query_as(
        "SELECT user_id, title, sub, object_kind, object_id FROM notifications WHERE event = 'promos.new'",
    )
    .fetch_all(&shop.t.owner)
    .await
    .unwrap();
    assert_eq!(got.len(), 1, "{got:?}");
    let owner = shop.s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    assert_eq!(
        (got[0].0, got[0].1.as_str(), got[0].3.as_str(), got[0].4),
        (
            owner.user_id,
            "Новая акция: Осень",
            "promo",
            Some(id(&made.body["promo"]["id"]))
        )
    );
    assert!(
        got[0].2.starts_with("Скидка 12,5\u{a0}% · создал сотрудник: "),
        "{}",
        got[0].2
    );
    shop.t.drop().await;
}

/// Акция и день рождения — не ручная скидка: о них владельцу не пишем (замечание 561).
#[tokio::test]
async fn promo_is_not_reported_as_a_manual_discount() {
    let shop = Shop::new().await;
    shop.promo("Осень", "percent", json!({ "percent_bp": 5000, "all_products": true }))
        .await;
    shop.sell(json!([item(&shop.boots, 1)]), 1_200_000).await;
    let events = async || -> Vec<(String, String)> {
        module_core::outbox::run_once(&shop.t.db, &retail_server::outbox_handlers(), 100)
            .await
            .unwrap();
        sqlx::query_as("SELECT DISTINCT event, title FROM notifications WHERE event = 'pos.manual_discount'")
            .fetch_all(&shop.t.owner)
            .await
            .unwrap()
    };
    assert_eq!(events().await, []);
    // В том же чеке скидка по акции и ручная — в уведомлении только ручная.
    let lines = json!([item(&shop.boots, 1), { "sku_id": shop.bag.sku, "qty": 1, "discount": 600_000 }]);
    let mut c = check(lines, 1_600_000);
    c["discount_confirmation"] = pin(PIN);
    shop.ok("/api/v1/pos/checks", c).await;
    let got = events().await;
    assert_eq!(got.len(), 1, "{got:?}");
    assert!(got[0].1.starts_with("Ручная скидка 6\u{a0}000\u{a0}₸"), "{got:?}");
    shop.t.drop().await;
}
