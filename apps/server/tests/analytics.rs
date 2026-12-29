//! «Главная» и «Аналитика» (ТЗ §7.4, §9.2, §9.6; ADR-0071): показатели сходятся с «Деньгами» и «Складом», сравнение с
//! прошлым периодом, товар без закупочной цены, видимость по ролям. Ожидаемые суммы посчитаны вручную.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{Resp, TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@analytics.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";

struct Shop {
    t: TestDb,
    app: Router,
    s: Seeded,
    owner: String,
    refs: Value,
    today: String,
    skus: Vec<Uuid>,
    receipt: Uuid,
}

impl Shop {
    /// Приёмка «Ботильоны эталон»: 37 × 2 и 38 × 2 по 12 000 ₸, цена 24 000 ₸; смена открыта, в кассе 50 000 ₸.
    async fn new() -> Shop {
        let t = TestDb::new().await;
        let app = t.app();
        let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
        let owner = login(&app, &s, RoleCode::Owner, PIN).await;
        let refs = get(&app, &owner, "/api/v1/catalog/references").await.body;
        let today: String =
            sqlx::query_scalar("SELECT (now() AT TIME ZONE timezone)::date::text FROM tenants WHERE id = $1")
                .bind(s.tenant_id)
                .fetch_one(&t.owner)
                .await
                .unwrap();
        let mut x = Shop {
            t,
            app,
            s,
            owner,
            refs,
            today,
            skus: Vec::new(),
            receipt: Uuid::nil(),
        };
        let d = x
            .ok("/api/v1/stock/receipts", json!({ "doc_date": x.today, "lines": [] }))
            .await;
        let doc = id(&d["id"]);
        let scale = find(&x.refs["size_scales"], "name", "Обувь RU");
        let size = |l| id(&find(&scale["values"], "label", l)["id"]);
        let p = x
            .ok(
                &format!("/api/v1/stock/receipts/{doc}/products"),
                json!({
                    "version": d["version"], "name": "Ботильоны эталон", "article": "A-124",
                    "category_id": id(&find(&x.refs["categories"], "name", "Обувь")["id"]),
                    "type_name": "Ботильоны", "gender": "female", "season": "all",
                    "unit_cost": 1_200_000, "sale_price": 2_400_000,
                    "sizes": [{ "size_value_id": size("37"), "qty": 2 }, { "size_value_id": size("38"), "qty": 2 }]
                }),
            )
            .await;
        x.ok(&format!("/api/v1/stock/receipts/{doc}/post"), confirmed()).await;
        x.skus = vec![id(&p["lines"][0]["sku_id"]), id(&p["lines"][1]["sku_id"])];
        x.receipt = doc;
        x.ok("/api/v1/pos/shifts/open", json!({ "cash_start": 5_000_000 }))
            .await;
        x
    }

    async fn get(&self, path: &str) -> Value {
        let r = get(&self.app, &self.owner, path).await;
        assert_eq!(r.status, StatusCode::OK, "{path}: {:?}", r.body);
        r.body
    }

    async fn ok(&self, path: &str, body: Value) -> Value {
        let r = call(&self.app, "POST", path, &[("authorization", &self.owner)], Some(body)).await;
        assert!(r.status.is_success(), "{path}: {:?}", r.body);
        r.body
    }

    async fn sell(&self, sku: Uuid, qty: i64, discount: i64, method: &str) -> Value {
        let sum = 2_400_000 * qty - discount;
        self.ok(
            "/api/v1/pos/checks",
            json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": qty, "discount": discount }],
                "payments": [{ "method": method, "amount": sum, "cash_given": if method == "cash" { json!(sum) } else { Value::Null } }],
                "discount_confirmation": pin() }),
        )
        .await
    }

    async fn give_back(&self, check: &Value) {
        let reasons = self.refs["reasons"].as_array().unwrap();
        let reason = reasons
            .iter()
            .find(|x| x["operation"] == "return" && x["name"] != "другое")
            .unwrap();
        self.ok(
            "/api/v1/pos/returns",
            json!({ "id": Uuid::now_v7(), "original_check_id": check["id"],
                "lines": [{ "line_id": check["lines"][0]["id"], "qty": 1 }],
                "reason_id": reason["id"], "reason_text": null, "confirmation": pin() }),
        )
        .await;
    }

    /// Доставка к приёмке — в себестоимость пар.
    async fn delivery(&self, amount: i64) {
        let all = self.get("/api/v1/money/expenses").await["categories"].clone();
        let category = find(&all, "name", "Доставка")["id"].clone();
        self.ok(
            "/api/v1/money/expenses",
            json!({ "id": Uuid::now_v7(), "category_id": category, "amount": amount, "date": self.today,
                "method": "bank", "receipt_id": self.receipt, "confirmation": null }),
        )
        .await;
    }

    async fn days_ago(&self, check: &Value, days: i32) {
        sqlx::query("UPDATE pos_checks SET at = at - make_interval(days => $2) WHERE id = $1")
            .bind(id(&check["id"]))
            .bind(days)
            .execute(&self.t.owner)
            .await
            .unwrap();
    }
}

async fn login(app: &Router, s: &Seeded, role: RoleCode, pin: &str) -> String {
    let u = s.users.iter().find(|u| u.role == role).unwrap();
    sign_in(app, EMAIL, PASSWORD, u.user_id, &u.temporary_pin, pin).await.1
}

async fn get(app: &Router, auth: &str, path: &str) -> Resp {
    call(app, "GET", path, &[("authorization", auth)], None).await
}

fn id(v: &Value) -> Uuid {
    Uuid::parse_str(v.as_str().unwrap()).unwrap()
}

fn find(list: &Value, key: &str, val: &str) -> Value {
    list.as_array().unwrap().iter().find(|x| x[key] == val).unwrap().clone()
}

fn pin() -> Value {
    json!({ "by": "pin", "pin": PIN })
}

fn confirmed() -> Value {
    json!({ "confirmation": pin() })
}

fn n(v: &Value, path: &str) -> i64 {
    v.pointer(path)
        .and_then(Value::as_i64)
        .unwrap_or_else(|| panic!("{path}: {v:?}"))
}

fn len(v: &Value) -> usize {
    v.as_array().unwrap_or_else(|| panic!("{v:?}")).len()
}

/// Доставка 4 000 ₸ (+1 000 ₸ на пару); проданы две 37 (48 000) и одна 38 со скидкой 2 400 (21 600), одна 37 вернулась.
/// Выручка 45 600, себестоимость 2 × 13 000, валовая прибыль 19 600 ₸ — и так во всех разделах.
#[tokio::test]
async fn every_report_agrees_with_its_section() {
    let x = Shop::new().await;
    x.delivery(400_000).await;
    let first = x.sell(x.skus[0], 2, 0, "cash").await;
    x.sell(x.skus[1], 1, 240_000, "card").await;
    x.give_back(&first).await;

    let profit = x.get("/api/v1/money/profit?compare=none").await["total"].clone();
    assert_eq!((n(&profit, "/revenue"), n(&profit, "/gross")), (4_560_000, 1_960_000));

    // Обзор.
    let o = x.get("/api/v1/analytics/overview").await;
    assert_eq!(n(&o, "/kpi/revenue/value"), 4_560_000);
    assert_eq!(n(&o, "/kpi/checks/value"), 2);
    assert_eq!(n(&o, "/kpi/average/value"), 2_280_000);
    assert_eq!(n(&o, "/kpi/sold/value"), 2);
    assert_eq!(o["kpi"]["sold_units"], json!([{ "unit_code": "pair", "qty": 2 }]));
    assert_eq!(n(&o, "/profit/gross/value"), n(&profit, "/gross"));
    assert_eq!(n(&o, "/profit/margin/value"), n(&profit, "/gross_margin_bp"));
    assert_eq!(n(&o, "/returns/value"), 3_333, "вернули 1 из 3");
    let total = |v: &Value, f: &str| {
        v.as_array()
            .unwrap()
            .iter()
            .map(|r| r[f].as_i64().unwrap())
            .sum::<i64>()
    };
    assert_eq!(total(&o["chart"]["points"], "value"), 4_560_000);
    assert_eq!(o["categories"][0]["key"], "Ботильоны");
    for part in ["categories", "payments", "channels"] {
        assert_eq!(total(&o[part], "amount"), 4_560_000, "{part}");
        assert_eq!(total(&o[part], "share_bp"), 10_000, "{part}");
    }
    let heat: i64 = o["heat"]["days"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|d| d["checks"].as_array().unwrap())
        .map(|v| v.as_i64().unwrap())
        .sum();
    assert_eq!(heat, 2);

    // Товары: прибыль по товарам складывается в валовую; распродано 2 из 4.
    let g = x.get("/api/v1/analytics/goods").await;
    assert_eq!(total(&g["rows"], "profit"), 1_960_000);
    let row = &g["rows"][0];
    assert_eq!(
        (row["group"].as_str(), n(row, "/sold"), n(row, "/left")),
        (Some("A"), 2, 2)
    );
    assert_eq!(n(row, "/sell_through_bp"), 5_000);
    assert_eq!(len(&g["idle"]), 0);

    // Склад: как итоги «Склад › Товары»; остаток двух пар по 13 000 ₸.
    let s = x.get("/api/v1/analytics/stock").await;
    let list = x.get("/api/v1/stock/catalog?stock=in").await;
    assert_eq!(s["qty_units"], list["qty"]);
    assert_eq!((n(&s, "/sale_amount"), n(&s, "/qty")), (n(&list, "/amount"), 2));
    assert_eq!(n(&s, "/cost/amount"), 2_600_000);
    assert_eq!(total(&s["cost"]["ages"], "amount"), 2_600_000);
    assert_eq!((n(&s, "/cost/sold_without_stock"), n(&s, "/cost/writeoffs")), (0, 0));
    // Продаётся две пары за прошедшие дни месяца — двух оставшихся хватит на столько же.
    let day: i64 = x.today[8..].parse().unwrap();
    assert_eq!(n(&s, "/days_left"), day);

    // Размеры: продано и осталось по одной паре — закуп 12 пар поровну.
    let z = x.get("/api/v1/analytics/sizes").await;
    let sizes: Vec<_> = z["scales"][0]["sizes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| {
            (
                c["label"].as_str().unwrap(),
                n(c, "/sold"),
                n(c, "/left"),
                n(c, "/pack"),
            )
        })
        .collect();
    assert_eq!(sizes, [("37", 1, 1, 6), ("38", 1, 1, 6)]);
    assert_eq!(z["scales"][0]["types"][0]["name"], "Ботильоны");
    assert_eq!(len(&z["running_out"]), 2);

    // Продавцы: вместе — вся выручка.
    let p = x.get("/api/v1/analytics/sellers").await;
    let revenue: i64 = p["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| n(r, "/revenue/value"))
        .sum();
    assert_eq!(revenue, 4_560_000);
    assert_eq!(total(&p["rows"], "checks"), 2);
    assert_eq!(total(&p["rows"], "returns"), 1);

    // Главная за сегодня — те же суммы; наличные: 50 000 + 48 000 − 24 000 возврата.
    let h = x.get("/api/v1/home").await;
    assert_eq!(n(&h, "/kpi/revenue/value"), 4_560_000);
    assert_eq!(n(&h, "/profit/gross/value"), 1_960_000);
    assert_eq!(total(&h["chart"]["points"], "value"), 4_560_000);
    assert_eq!(n(&h, "/now/shifts/0/cash"), 7_400_000);
    assert_eq!((n(&h, "/top/0/sold"), n(&h, "/top/0/left")), (2, 2));
    assert_eq!(h["mine"], Value::Null);
    assert_eq!(h["notifications"], true);
    let kinds: Vec<_> = h["events"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["kind"].as_str().unwrap())
        .collect();
    assert_eq!(kinds, ["return", "sale", "sale", "shift_open", "receipt"]);
    assert_eq!(n(&h, "/events/0/amount"), -2_400_000);

    // Заказ онлайн в работе виден на Главной; канал в отчёте — тот, что у заказа.
    assert_eq!(h["now"]["orders"], 0);
    let o = x
        .ok(
            "/api/v1/sales/orders",
            json!({ "id": Uuid::now_v7(), "channel": "kaspi", "contact_name": "Тест", "contact_phone": "+77000000009",
                "delivery": "pickup", "address": null, "comment": null, "paid": false,
                "lines": [{ "sku_id": x.skus[0], "qty": 1 }], "version": null }),
        )
        .await;
    assert_eq!(x.get("/api/v1/home").await["now"]["orders"], 1);
    x.ok(
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "order_id": o["order"]["id"], "lines": [{ "sku_id": x.skus[0], "qty": 1 }],
            "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] }),
    )
    .await;
    let kaspi = x.get("/api/v1/analytics/overview?channel=kaspi").await;
    assert_eq!(n(&kaspi, "/kpi/revenue/value"), 2_400_000);

    // Канал: в Instagram не продавали.
    let site = x.get("/api/v1/analytics/overview?channel=instagram").await;
    assert_eq!((n(&site, "/kpi/revenue/value"), &site["returns"]), (0, &Value::Null));
    x.t.drop().await;
}

/// Сегодня одна пара (24 000), в тот же день прошлой недели — две (48 000): −50 %, −24 000 ₸.
#[tokio::test]
async fn compares_with_the_same_weekday() {
    let x = Shop::new().await;
    let old = x.sell(x.skus[0], 2, 0, "card").await;
    x.days_ago(&old, 7).await;
    x.sell(x.skus[1], 1, 0, "card").await;
    let h = x.get("/api/v1/home?period=day").await;
    assert_eq!(n(&h, "/kpi/revenue/value"), 2_400_000);
    assert_eq!(n(&h, "/kpi/revenue/delta"), -2_400_000);
    assert_eq!(n(&h, "/kpi/revenue/change_bp"), -5_000);
    assert_eq!(n(&h, "/kpi/sold/delta"), -1);
    assert_eq!(n(&h, "/profit/margin/delta"), 0);
    let before: i64 = h["chart"]["points"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| n(p, "/before"))
        .sum();
    assert_eq!(before, 4_800_000);
    // Свой период из одного прошлого дня, без сравнения.
    let day = h["span"]["before_from"].as_str().unwrap();
    let o = x
        .get(&format!(
            "/api/v1/analytics/overview?period=custom&from={day}&to={day}&compare=none"
        ))
        .await;
    assert_eq!(n(&o, "/kpi/revenue/value"), 4_800_000);
    assert_eq!(
        (&o["kpi"]["revenue"]["delta"], &o["span"]["before_from"]),
        (&Value::Null, &Value::Null)
    );
    for bad in [
        "period=2026-13",
        "period=custom&from=2026-02-02&to=2026-02-01",
        "compare=x",
        "channel=x",
    ] {
        let r = get(&x.app, &x.owner, &format!("/api/v1/analytics/overview?{bad}")).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{bad}");
    }
    x.t.drop().await;
}

/// Товар без закупочной цены: выручка есть, прибыль и группа — «не известно», а итог равен «Деньгам» (ADR-0028 п. 4).
#[tokio::test]
async fn goods_without_cost_and_idle() {
    let x = Shop::new().await;
    let sold = x.sell(x.skus[0], 2, 0, "card").await;
    x.days_ago(&sold, 1).await;
    sqlx::query("UPDATE batches SET cost_known = false, unit_cost = 0 WHERE sku_id = $1")
        .bind(x.skus[0])
        .execute(&x.t.owner)
        .await
        .unwrap();
    for sql in [
        "UPDATE pos_checks SET cost_total = 0",
        "UPDATE pos_check_lines SET cost_amount = 0",
        // Последняя продажа — 70 дней назад.
        "UPDATE pos_checks SET at = at - interval '69 days'",
        "UPDATE stock_moves SET at = at - interval '70 days'",
        "UPDATE documents SET doc_date = doc_date - 80",
    ] {
        sqlx::query(sql).execute(&x.t.owner).await.unwrap();
    }
    let g = x
        .get("/api/v1/analytics/goods?period=custom&from=2020-01-01&to=2020-01-02")
        .await;
    assert_eq!(len(&g["rows"]), 0);
    let idle = &g["idle"][0];
    // Две пары 38 по 12 000 ₸; сезон — всегда, размеров два: −20 % от 24 000 = 19 200 ₸.
    assert_eq!((n(idle, "/left"), n(idle, "/frozen")), (2, 2_400_000), "{idle:?}");
    assert_eq!(
        (idle["advice"].as_str(), n(idle, "/new_price")),
        (Some("in_season"), 1_920_000)
    );
    assert_eq!(idle["below_cost"], false);
    let g = x.get("/api/v1/analytics/goods?period=year").await;
    let y = x.get("/api/v1/money/profit?period=year").await["total"].clone();
    if n(&y, "/revenue") > 0 {
        assert_eq!(n(&g, "/rows/0/revenue"), 4_800_000);
        assert_eq!(
            (&g["rows"][0]["profit"], &g["rows"][0]["group"]),
            (&Value::Null, &Value::Null)
        );
        let o = x.get("/api/v1/analytics/overview?period=year").await;
        assert_eq!(n(&o, "/profit/gross/value"), n(&y, "/gross"));
        assert_eq!(n(&o, "/profit/without_cost"), n(&y, "/without_cost"));
    }
    x.t.drop().await;
}

/// ТЗ §5.2, §5.3, решение 112: управляющий — без прибыли и себестоимости, продавец — свои продажи, без «Аналитики».
#[tokio::test]
async fn blocks_and_sums_follow_the_role() {
    let x = Shop::new().await;
    x.sell(x.skus[0], 1, 0, "card").await;
    let manager = login(&x.app, &x.s, RoleCode::Manager, "5937").await;
    let h = get(&x.app, &manager, "/api/v1/home").await.body;
    assert_eq!(n(&h, "/kpi/revenue/value"), 2_400_000);
    assert_eq!((&h["profit"], &h["mine"]), (&Value::Null, &Value::Null));
    assert!(h["now"]["shifts"][0]["cash"].is_i64());
    for (path, hidden) in [
        ("overview", "/profit"),
        ("goods", "/rows/0/profit"),
        ("goods", "/rows/0/margin_bp"),
        ("stock", "/cost"),
    ] {
        let r = get(&x.app, &manager, &format!("/api/v1/analytics/{path}")).await;
        assert_eq!(r.status, StatusCode::OK);
        assert_eq!(r.body.pointer(hidden), Some(&Value::Null), "{path}{hidden}");
    }
    let g = get(&x.app, &manager, "/api/v1/analytics/goods").await.body;
    assert_eq!(
        (&g["by_profit"], g["rows"][0]["group"].as_str()),
        (&json!(false), Some("A"))
    );

    let seller = login(&x.app, &x.s, RoleCode::Seller, "6048").await;
    let h = get(&x.app, &seller, "/api/v1/home").await.body;
    for hidden in ["kpi", "profit", "chart", "top", "events"] {
        assert_eq!(h[hidden], Value::Null, "{hidden}");
    }
    assert_eq!(n(&h, "/mine/revenue/value"), 0, "продавал не он");
    assert_eq!(h["now"]["shifts"][0]["cash"], Value::Null);
    for p in h["now"]["staff"].as_array().unwrap() {
        assert_eq!(p["revenue"], Value::Null, "чужие продажи продавцу не видны");
    }
    for path in ["overview", "goods", "stock", "sizes", "sellers"] {
        let r = get(&x.app, &seller, &format!("/api/v1/analytics/{path}")).await;
        assert_eq!(r.status, StatusCode::FORBIDDEN, "{path}");
    }
    // Единицы нужны и тому, у кого склада нет: иначе «7 pair» вместо «7 пар» (замечание 574).
    sqlx::query("DELETE FROM role_permissions WHERE permission LIKE 'stock.%'")
        .execute(&x.t.owner)
        .await
        .unwrap();
    let r = get(&x.app, &seller, "/api/v1/catalog/references").await;
    assert_eq!(r.status, StatusCode::OK);
    assert!(r.body["units"].as_array().unwrap().iter().any(|u| u["code"] == "pair"));
    x.t.drop().await;
}

/// ТЗ 2.13, ADR-0132: блоки «Главной» каждый выбирает себе — состав и порядок, не шире роли и прав.
#[tokio::test]
async fn everyone_arranges_own_home() {
    let x = Shop::new().await;
    let choose = async |auth: &str, value: Value| {
        let body = json!({ "key": "home.blocks", "value": value });
        let r = call(
            &x.app,
            "POST",
            "/api/v1/core/prefs",
            &[("authorization", auth)],
            Some(body),
        )
        .await;
        assert!(r.status.is_success(), "{:?}", r.body);
    };
    let codes = |v: &Value| -> Vec<String> {
        let of = |b: &Value| b["code"].as_str().unwrap_or_default().to_owned();
        v.as_array().unwrap().iter().map(of).collect()
    };
    let all = [
        "store_kpi",
        "profit",
        "revenue_chart",
        "now_in_store",
        "attention",
        "top_products",
        "recent_events",
    ];
    assert_eq!(codes(&x.get("/api/v1/home/blocks").await), all);
    assert_eq!(x.get("/api/v1/home").await["blocks"], json!(all));

    let order = json!({ "order": ["recent_events", "revenue_chart"], "hidden": ["store_kpi", "profit"] });
    choose(&x.owner, order).await;
    let h = x.get("/api/v1/home").await;
    assert_eq!(
        h["blocks"],
        json!([
            "recent_events",
            "revenue_chart",
            "now_in_store",
            "attention",
            "top_products"
        ])
    );
    assert_eq!((&h["kpi"], &h["profit"]), (&Value::Null, &Value::Null));
    let list = x.get("/api/v1/home/blocks").await;
    assert_eq!(
        codes(&list).len(),
        all.len(),
        "скрытые остаются в списке — их можно вернуть"
    );
    assert_eq!(find(&list, "code", "profit")["on"], json!(false));

    // Продавец назвал чужие блоки — получил только свои; выбор владельца его не касается.
    let seller = login(&x.app, &x.s, RoleCode::Seller, "6048").await;
    choose(
        &seller,
        json!({ "order": ["attention", "store_kpi", "profit"], "hidden": [] }),
    )
    .await;
    let h = get(&x.app, &seller, "/api/v1/home").await.body;
    assert_eq!(h["blocks"], json!(["attention", "my_sales", "now_in_store"]));
    assert_eq!((&h["kpi"], &h["profit"]), (&Value::Null, &Value::Null));

    // «Как было»; снятое в роли владельца его не ограничивает.
    sqlx::query("UPDATE roles SET home_blocks = '{attention}'")
        .execute(&x.t.owner)
        .await
        .unwrap();
    choose(&x.owner, Value::Null).await;
    assert_eq!(x.get("/api/v1/home").await["blocks"], json!(all));
    let h = get(&x.app, &seller, "/api/v1/home").await.body;
    assert_eq!(h["blocks"], json!(["attention"]));
    x.t.drop().await;
}

/// 1006: товар продан без остатка — «Аналитика › Склад» вычитает минус, как «Склад › Товары».
#[tokio::test]
async fn stock_report_counts_goods_sold_without_stock() {
    let x = Shop::new().await;
    let mut tx = x.t.db.tenant_tx(x.s.tenant_id).await.unwrap();
    sqlx::query(
        "UPDATE stock_balances SET qty = -3 WHERE sku_id = (SELECT min(sku_id::text)::uuid FROM stock_balances)",
    )
    .execute(&mut *tx)
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let s = x.get("/api/v1/analytics/stock").await;
    let list = x.get("/api/v1/stock/catalog").await;
    assert_eq!(s["qty_units"], list["qty"]);
    assert_eq!(n(&s, "/sale_amount"), n(&list, "/amount"));
}
