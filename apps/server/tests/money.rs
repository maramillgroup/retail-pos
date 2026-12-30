//! «Финансы» (ТЗ §7.4, §9.5, §12.4; ADR-0067): эталонный набор до прибыли, доставка в себестоимость, расход из кассы,
//! исправление и удаление, повторяющиеся расходы, статьи, закрытие и открытие месяца, права.
//! Ожидаемые суммы посчитаны вручную по ТЗ §12.4.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use chrono::{Datelike, Days, Months, NaiveDate};
use common::{Resp, TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@money.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";
const MANAGER_PIN: &str = "5937";
const SELLER_PIN: &str = "6048";

struct Shop {
    t: TestDb,
    app: Router,
    s: Seeded,
    owner: String,
    refs: Value,
    today: NaiveDate,
}

impl Shop {
    async fn new() -> Shop {
        let t = TestDb::new().await;
        let app = t.app();
        let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
        let owner = login(&app, &s, RoleCode::Owner, PIN).await;
        let refs = call(
            &app,
            "GET",
            "/api/v1/catalog/references",
            &[("authorization", &owner)],
            None,
        )
        .await
        .body;
        let today = sqlx::query_scalar("SELECT (now() AT TIME ZONE timezone)::date FROM tenants WHERE id = $1")
            .bind(s.tenant_id)
            .fetch_one(&t.owner)
            .await
            .unwrap();
        Shop {
            t,
            app,
            s,
            owner,
            refs,
            today,
        }
    }

    async fn get(&self, path: &str) -> Resp {
        get(&self.app, &self.owner, path).await
    }

    async fn post(&self, path: &str, body: Value) -> Resp {
        post(&self.app, &self.owner, path, body).await
    }

    async fn ok(&self, path: &str, body: Value) -> Value {
        let r = self.post(path, body).await;
        assert!(r.status.is_success(), "{path}: {:?}", r.body);
        r.body
    }

    async fn refused(&self, path: &str, body: Value) -> String {
        let r = self.post(path, body).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{path}: {:?}", r.body);
        r.body["message"].as_str().unwrap().to_owned()
    }

    async fn categories(&self) -> Vec<Value> {
        self.get("/api/v1/money/expenses").await.body["categories"]
            .as_array()
            .unwrap()
            .clone()
    }

    async fn category(&self, name: &str) -> Uuid {
        let all = self.categories().await;
        id(&all
            .iter()
            .find(|c| c["name"] == name)
            .unwrap_or_else(|| panic!("{name}: {all:?}"))["id"])
    }

    fn size(&self, label: &str) -> Uuid {
        let scale = find(&self.refs["size_scales"], "name", "Обувь RU");
        id(&find(&scale["values"], "label", label)["id"])
    }

    fn reason(&self, operation: &str) -> Uuid {
        let all = self.refs["reasons"].as_array().unwrap();
        id(&all
            .iter()
            .find(|x| x["operation"] == operation && x["name"] != "другое")
            .unwrap()["id"])
    }

    /// Приёмка нового товара: 37 × 2 и 38 × 2 по 12 000 ₸, цена 24 000 ₸ (ТЗ §12.4, шаг 1).
    async fn receipt(&self, date: NaiveDate) -> (Uuid, Uuid, Uuid) {
        let d = self
            .ok("/api/v1/stock/receipts", json!({ "doc_date": date, "lines": [] }))
            .await;
        let doc = id(&d["id"]);
        let p = self
            .ok(
                &format!("/api/v1/stock/receipts/{doc}/products"),
                json!({
                    "version": d["version"], "name": "Ботильоны эталон", "article": "A-124",
                    "category_id": id(&find(&self.refs["categories"], "name", "Обувь")["id"]),
                    "type_name": "Ботильоны", "gender": "female", "season": "demi",
                    "unit_cost": 1_200_000, "sale_price": 2_400_000,
                    "sizes": [{ "size_value_id": self.size("37"), "qty": 2 }, { "size_value_id": self.size("38"), "qty": 2 }]
                }),
            )
            .await;
        self.ok(&format!("/api/v1/stock/receipts/{doc}/post"), confirmed())
            .await;
        (doc, id(&p["lines"][0]["sku_id"]), id(&p["lines"][1]["sku_id"]))
    }

    async fn writeoff(&self, date: NaiveDate, sku: Uuid) -> Uuid {
        let w = self
            .ok(
                "/api/v1/stock/writeoffs",
                json!({ "doc_date": date, "lines": [{ "sku_id": sku, "qty": 1, "reason_id": self.reason("writeoff") }] }),
            )
            .await;
        let doc = id(&w["id"]);
        self.ok(&format!("/api/v1/stock/writeoffs/{doc}/post"), confirmed())
            .await;
        doc
    }

    async fn open_shift(&self) {
        self.ok("/api/v1/pos/shifts/open", json!({ "cash_start": 5_000_000 }))
            .await;
    }

    /// Продажа картой; `discount` — тиыны на строку. Возвращает чек.
    async fn sell(&self, sku: Uuid, qty: i64, discount: i64) -> Value {
        self.ok(
            "/api/v1/pos/checks",
            json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": qty, "discount": discount }],
                "payments": [{ "method": "card", "amount": 2_400_000 * qty - discount, "cash_given": null }],
                "discount_confirmation": pin(PIN) }),
        )
        .await
    }

    /// Продажа, когда столько на складе нет: владелец подтверждает PIN-кодом.
    async fn oversell(&self, sku: Uuid, qty: i64) -> Value {
        self.ok(
            "/api/v1/pos/checks",
            json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": qty, "discount": 0 }],
                "payments": [{ "method": "card", "amount": 2_400_000 * qty, "cash_given": null }],
                "no_stock_confirmation": pin(PIN) }),
        )
        .await
    }

    /// Ещё одна приёмка размера и фоновый пересчёт сервера; ответ — сколько строк чеков пересчитано.
    async fn arrives(&self, sku: Uuid, qty: i64, unit_cost: i64) -> (Uuid, usize) {
        let d = self
            .ok(
                "/api/v1/stock/receipts",
                json!({ "doc_date": self.today, "lines": [{ "sku_id": sku, "qty": qty, "unit_cost": unit_cost, "sale_price": 2_400_000 }] }),
            )
            .await;
        let doc = id(&d["id"]);
        self.ok(&format!("/api/v1/stock/receipts/{doc}/post"), confirmed())
            .await;
        (doc, module_pos::services::oversold::settle(&self.t.db).await.unwrap())
    }

    async fn give_back(&self, check: &Value) -> Value {
        self.ok(
            "/api/v1/pos/returns",
            json!({ "id": Uuid::now_v7(), "original_check_id": check["id"],
                "lines": [{ "line_id": check["lines"][0]["id"], "qty": 1 }],
                "reason_id": self.reason("return"), "reason_text": null, "confirmation": pin(PIN) }),
        )
        .await
    }

    fn expense(&self, category: Uuid, amount: i64, method: &str) -> Value {
        json!({ "id": Uuid::now_v7(), "category_id": category, "amount": amount, "date": self.today, "method": method,
            "confirmation": if method == "cash" { pin(PIN) } else { Value::Null } })
    }

    async fn stock(&self, sku: Uuid) -> (i32, i64) {
        sqlx::query_as("SELECT qty, cost_amount FROM stock_balances WHERE sku_id = $1")
            .bind(sku)
            .fetch_one(&self.t.owner)
            .await
            .unwrap()
    }

    async fn profit(&self, period: &str) -> Value {
        let r = self
            .get(&format!("/api/v1/money/profit?period={period}&compare=none"))
            .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body
    }

    /// Сквозные правила учёта (docs/acceptance/b1-reconcile.sql): везде 0.
    async fn reconcile(&self) {
        let sql = include_str!("../../../docs/acceptance/b1-reconcile.sql");
        for b in sql.split("-- @check ").skip(1) {
            let (title, rest) = b.split_once('\n').unwrap();
            let q = rest.split_once(';').unwrap().0;
            let (n,): (i64,) = sqlx::query_as(q).fetch_one(&self.t.owner).await.unwrap();
            assert_eq!(n, 0, "{title}");
        }
    }
}

async fn login(app: &Router, s: &Seeded, role: RoleCode, pin: &str) -> String {
    let u = s.users.iter().find(|u| u.role == role).unwrap();
    sign_in(app, EMAIL, PASSWORD, u.user_id, &u.temporary_pin, pin).await.1
}

async fn get(app: &Router, auth: &str, path: &str) -> Resp {
    call(app, "GET", path, &[("authorization", auth)], None).await
}

async fn post(app: &Router, auth: &str, path: &str, body: Value) -> Resp {
    call(app, "POST", path, &[("authorization", auth)], Some(body)).await
}

fn id(v: &Value) -> Uuid {
    Uuid::parse_str(v.as_str().unwrap()).unwrap()
}

fn find(list: &Value, key: &str, val: &str) -> Value {
    list.as_array().unwrap().iter().find(|x| x[key] == val).unwrap().clone()
}

fn pin(p: &str) -> Value {
    json!({ "by": "pin", "pin": p })
}

fn confirmed() -> Value {
    json!({ "confirmation": pin(PIN) })
}

fn closing(counted: i64) -> Value {
    json!({ "cash_counted": counted, "cash_next": 500_000, "diff_reason_id": null, "diff_comment": null,
        "z_sum": 0, "z_number": "Z-1", "drop_held": true })
}

fn month(d: NaiveDate) -> String {
    d.format("%Y-%m").to_string()
}

fn sum(v: &Value, field: &str) -> i64 {
    v[field].as_i64().unwrap_or_else(|| panic!("{field}: {v:?}"))
}

/// ТЗ §12.4 целиком: доставка 4 000 ₸ — в себестоимость, а не в расходы; выручка 43 200, себестоимость 26 000, валовая
/// 17 200, списания 26 000, чистая −8 800 ₸.
#[tokio::test]
async fn reference_set_12_4_profit() {
    let x = Shop::new().await;
    let (receipt, sku37, sku38) = x.receipt(x.today).await;
    let delivery = x.category("Доставка").await;
    let before = sum(&x.get("/api/v1/money/expenses").await.body, "month_expenses");

    // Шаг 2. Доставка к приёмке: +1 000 ₸ на пару, остаток склада 52 000 ₸.
    let mut e = x.expense(delivery, 400_000, "bank");
    e["receipt_id"] = json!(receipt);
    let saved = x.ok("/api/v1/money/expenses", e.clone()).await;
    assert_eq!(id(&saved["row"]["receipt"]["id"]), receipt);
    assert_eq!(
        (x.stock(sku37).await, x.stock(sku38).await),
        ((2, 2_600_000), (2, 2_600_000))
    );
    let list = x.get("/api/v1/money/expenses").await.body;
    assert_eq!(sum(&list, "month_expenses"), before);
    assert_eq!((sum(&list, "total"), sum(&list, "to_cost")), (0, 400_000));
    // Повторная отправка — тот же расход.
    x.ok("/api/v1/money/expenses", e).await;
    assert_eq!(x.stock(sku37).await, (2, 2_600_000));

    // Шаг 3. Вторая приёмка: 37 × 1 по 14 000 ₸.
    let d = x
        .ok(
            "/api/v1/stock/receipts",
            json!({ "doc_date": x.today, "lines": [{ "sku_id": sku37, "qty": 1, "unit_cost": 1_400_000, "sale_price": 2_400_000 }] }),
        )
        .await;
    x.ok(
        &format!("/api/v1/stock/receipts/{}/post", d["id"].as_str().unwrap()),
        confirmed(),
    )
    .await;

    // Шаги 4–5. Продажа 3 × 37 со скидкой 10 % и возврат одной пары (сначала последняя партия).
    x.open_shift().await;
    let check = x.sell(sku37, 3, 720_000).await;
    let p = x.profit("").await["total"].clone();
    assert_eq!((sum(&p, "revenue"), sum(&p, "cogs")), (6_480_000, 4_000_000));
    x.give_back(&check).await;

    // Шаг 6 и 7. Два списания пары 38 (брак и недостача) по 13 000 ₸ каждое.
    x.writeoff(x.today, sku38).await;
    x.writeoff(x.today, sku38).await;

    // Шаг 8. Приёмку с привязанной доставкой не отменить.
    let unpost = x
        .post(
            &format!("/api/v1/stock/documents/{receipt}/unpost"),
            json!({ "confirmation": pin(PIN), "reason": "проверка" }),
        )
        .await;
    assert_eq!(unpost.status, StatusCode::UNPROCESSABLE_ENTITY);

    let r = x.profit("").await;
    let p = &r["total"];
    let got = [
        "sales",
        "returns",
        "revenue",
        "cogs",
        "gross",
        "expenses_total",
        "writeoffs",
        "net",
    ]
    .map(|f| sum(p, f));
    assert_eq!(
        got,
        [
            6_480_000, 2_160_000, 4_320_000, 2_600_000, 1_720_000, 0, 2_600_000, -880_000
        ]
    );
    assert_eq!(sum(p, "gross_margin_bp"), 3_981);
    // Один чек продажи со скидкой 7 200 ₸; средний чек — выручка на чек (ТЗ §7.4).
    assert_eq!(
        ["checks", "discounts", "avg_check"].map(|f| sum(p, f)),
        [1, 720_000, 4_320_000]
    );
    x.reconcile().await;
    // Товар уже двигался — доставку не исправить.
    let v = x
        .get(&format!(
            "/api/v1/money/expenses/{}",
            saved["row"]["id"].as_str().unwrap()
        ))
        .await
        .body;
    assert!(
        v["locked"].as_str().unwrap().starts_with("Товар из этой приёмки"),
        "{v:?}"
    );
    x.t.drop().await;
}

/// Доставка после продажи: доля проданной пары — в себестоимость, неделимый остаток — в расход «Доставка»; возврат этой
/// пары возвращает и её долю; учёт сходится. Нетронутую доставку можно исправить и удалить.
#[tokio::test]
async fn delivery_after_sale_return_edit_and_delete() {
    let x = Shop::new().await;
    let (receipt, sku37, sku38) = x.receipt(x.today).await;
    let delivery = x.category("Доставка").await;
    let rent = x.category("Аренда").await;

    let mut wrong = x.expense(rent, 100_000, "bank");
    wrong["receipt_id"] = json!(receipt);
    assert_eq!(
        x.refused("/api/v1/money/expenses", wrong).await,
        "К приёмке привязывают только статью «Доставка»"
    );

    // Исправить: 4 000 → 8 000 ₸, затем отвязать и удалить — себестоимость следует за расходом.
    let mut e = x.expense(delivery, 400_000, "bank");
    e["receipt_id"] = json!(receipt);
    let a = x.ok("/api/v1/money/expenses", e.clone()).await;
    let path = format!("/api/v1/money/expenses/{}", a["row"]["id"].as_str().unwrap());
    e["amount"] = json!(800_000);
    e["version"] = a["version"].clone();
    let b = x.ok(&path, e.clone()).await;
    assert_eq!(x.stock(sku37).await, (2, 2_800_000));
    x.reconcile().await;
    let stale = x.post(&path, e.clone()).await;
    assert_eq!(stale.status, StatusCode::CONFLICT, "{:?}", stale.body);
    e["receipt_id"] = Value::Null;
    e["version"] = b["version"].clone();
    x.ok(&path, e).await;
    assert_eq!(x.stock(sku37).await, (2, 2_400_000));
    assert_eq!(sum(&x.profit("").await["total"], "expenses_total"), 800_000);
    x.ok(&format!("{path}/delete"), json!({ "confirmation": null })).await;
    assert_eq!(x.get(&path).await.status, StatusCode::NOT_FOUND);
    assert_eq!(sum(&x.profit("").await["total"], "expenses_total"), 0);

    // Продали одну 37, затем доставка 4 001,00 ₸ на 4 пары: на строку 200 050 тиын, на пару 100 025.
    x.open_shift().await;
    let check = x.sell(sku37, 1, 0).await;
    let mut e = x.expense(delivery, 400_103, "bank");
    e["receipt_id"] = json!(receipt);
    let bound = x.ok("/api/v1/money/expenses", e).await;
    let p = x.profit("").await["total"].clone();
    // Вся доставка разошлась: проданное + остаток склада + расход «Доставка».
    let extra = x.stock(sku37).await.1 + x.stock(sku38).await.1 - 3_600_000;
    assert_eq!(
        sum(&p, "cogs") - 1_200_000 + extra + sum(&p, "expenses_total"),
        400_103,
        "{p:?}"
    );
    assert!(sum(&p, "expenses_total").abs() < 4, "{p:?}");
    x.reconcile().await;
    x.give_back(&check).await;
    x.reconcile().await;
    let p = x.profit("").await["total"].clone();
    assert!(sum(&p, "cogs").abs() < 4, "возврат снимает и долю доставки: {p:?}");
    let locked = x
        .refused(
            &format!("/api/v1/money/expenses/{}/delete", bound["row"]["id"].as_str().unwrap()),
            json!({ "confirmation": null }),
        )
        .await;
    assert!(locked.starts_with("Товар из этой приёмки"), "{locked}");
    x.t.drop().await;
}

/// Товар без закупочной цены: выручка есть, прибыли нет — отдельной строкой (ADR-0028 п. 4); возврат её снимает.
#[tokio::test]
async fn goods_without_cost_are_not_profit() {
    let x = Shop::new().await;
    let (_, sku37, sku38) = x.receipt(x.today).await;
    let d = x
        .ok(
            "/api/v1/stock/receipts",
            json!({ "doc_date": x.today, "lines": [{ "sku_id": sku37, "qty": 1, "unit_cost": null, "sale_price": 2_400_000 }] }),
        )
        .await;
    x.ok(
        &format!("/api/v1/stock/receipts/{}/post", d["id"].as_str().unwrap()),
        confirmed(),
    )
    .await;
    x.open_shift().await;
    // Три пары 37: две по 12 000 ₸ и одна без закупки; одна пара 38.
    let check = x.sell(sku37, 3, 0).await;
    x.sell(sku38, 1, 0).await;
    let p = x.profit("").await["total"].clone();
    let got = ["revenue", "cogs", "without_cost", "gross"].map(|f| sum(&p, f));
    assert_eq!(got, [9_600_000, 3_600_000, 2_400_000, 3_600_000]);
    // Возвращается последняя партия — та, что без закупки.
    x.give_back(&check).await;
    let p = x.profit("").await["total"].clone();
    let got = ["revenue", "cogs", "without_cost", "gross"].map(|f| sum(&p, f));
    assert_eq!(got, [7_200_000, 3_600_000, 0, 3_600_000]);
    x.t.drop().await;
}

/// Замечания 701, 702 и 711: средний чек — с вычетом возвратов, товар без закупочной цены в прибыль смены не входит,
/// у отрицательных продаж маржи нет.
#[tokio::test]
async fn shift_sums_agree_with_the_profit_report() {
    let x = Shop::new().await;
    let (_, sku37, sku38) = x.receipt(x.today).await;
    sqlx::query("UPDATE batches SET cost_known = false, unit_cost = 0 WHERE sku_id = $1")
        .bind(sku38)
        .execute(&x.t.owner)
        .await
        .unwrap();
    x.open_shift().await;
    let first = x.sell(sku37, 1, 0).await;
    x.sell(sku37, 1, 0).await;
    let unknown = x.sell(sku38, 1, 0).await;
    x.give_back(&first).await;
    let shift = x.get("/api/v1/pos/shifts").await.body["rows"][0].clone();
    // Продано на 72 000 ₸, вернули 24 000 ₸, чеков 3: 16 000 ₸. Прибыль — одна пара 37: 24 000 − 12 000.
    assert_eq!(
        (sum(&shift, "avg_check"), sum(&shift, "profit")),
        (1_600_000, 1_200_000)
    );
    let p = x.profit("").await["total"].clone();
    assert_eq!((sum(&p, "avg_check"), sum(&p, "gross")), (1_600_000, 1_200_000));

    // Продажи — в прошлом месяце, в этом один возврат.
    x.give_back(&unknown).await;
    sqlx::query("UPDATE pos_checks SET at = at - interval '40 days' WHERE kind = 'sale'")
        .execute(&x.t.owner)
        .await
        .unwrap();
    let p = x.profit("").await["total"].clone();
    assert!(sum(&p, "revenue") < 0);
    assert_eq!(
        (&p["gross_margin_bp"], &p["net_margin_bp"]),
        (&Value::Null, &Value::Null)
    );
    x.t.drop().await;
}

/// Замечание 703, ТЗ §7.3: проданное без остатка пересчитывается на партию приёмки, которая пришла позже. 37: две пары по
/// 12 000 ₸, продано три — третья сначала по 12 000, после приёмки по 15 000 ₸.
#[tokio::test]
async fn oversold_takes_the_cost_of_the_later_receipt() {
    let x = Shop::new().await;
    let (_, sku37, sku38) = x.receipt(x.today).await;
    x.open_shift().await;
    let check = x.oversell(sku37, 3).await;
    assert_eq!(x.stock(sku37).await, (-1, -1_200_000));
    assert_eq!(sum(&x.profit("").await["total"], "cogs"), 3_600_000);

    let (doc, n) = x.arrives(sku37, 2, 1_500_000).await;
    assert_eq!(n, 1);
    assert_eq!(x.stock(sku37).await, (1, 1_500_000));
    assert_eq!(sum(&x.profit("").await["total"], "cogs"), 3_900_000);
    let cost: i64 = sqlx::query_scalar("SELECT cost_total FROM pos_checks WHERE id = $1")
        .bind(id(&check["id"]))
        .fetch_one(&x.t.owner)
        .await
        .unwrap();
    assert_eq!(cost, 3_900_000);
    // «Аналитика › Склад»: остаток сходится с суммой по срокам, «Продано без остатка» больше нет.
    let a = x.get("/api/v1/analytics/stock").await.body;
    assert_eq!(a["cost"]["sold_without_stock"], json!(0), "{a:?}");
    x.reconcile().await;
    // Второй раз пересчитывать нечего.
    assert_eq!(module_pos::services::oversold::settle(&x.t.db).await.unwrap(), 0);
    // Из этой приёмки продано — отменить её нельзя.
    let why = x
        .refused(
            &format!("/api/v1/stock/documents/{doc}/unpost"),
            json!({ "confirmation": pin(PIN), "reason": "ошибка" }),
        )
        .await;
    assert!(why.contains("уже"), "{why}");
    // Возврат — в последнюю партию, по 15 000 ₸.
    x.give_back(&check).await;
    assert_eq!(x.stock(sku37).await, (2, 3_000_000));
    assert_eq!(sum(&x.profit("").await["total"], "cogs"), 2_400_000);
    x.reconcile().await;

    // 38: продано пять при двух, одна вернулась; приёмки по одной и по пяти парам.
    let check = x.oversell(sku38, 5).await;
    x.give_back(&check).await;
    assert_eq!(x.stock(sku38).await, (-2, -2_400_000));
    assert_eq!(x.arrives(sku38, 1, 1_300_000).await.1, 1);
    assert_eq!(x.stock(sku38).await, (-1, -1_200_000));
    x.reconcile().await;
    assert_eq!(x.arrives(sku38, 5, 1_400_000).await.1, 1);
    assert_eq!(x.stock(sku38).await, (4, 5_600_000));
    // 2 × 12 000 + 13 000 + 14 000 ₸ — и 24 000 ₸ за две пары 37.
    assert_eq!(sum(&x.profit("").await["total"], "cogs"), 2_400_000 + 5_100_000);
    x.reconcile().await;
    x.t.drop().await;
}

/// Месяц продажи уже закрыт: его прибыль прежняя, разница себестоимости — в месяце приёмки (ADR-0091).
#[tokio::test]
async fn oversold_in_a_closed_month_is_settled_in_the_month_of_the_receipt() {
    let x = Shop::new().await;
    let last = x.today.with_day(1).unwrap() - Months::new(1);
    let (_, sku37, _) = x.receipt(last).await;
    x.open_shift().await;
    let check = x.oversell(sku37, 3).await;
    // Месяц назад — по часам магазина: по UTC ночью 31-го выходило 1-е число того же месяца.
    for table in ["pos_checks WHERE id", "stock_moves WHERE source_id"] {
        let (table, key) = table.split_once(" WHERE ").unwrap();
        sqlx::query(&format!(
            // Месяц назад — по часам магазина: 31-го ночью по UTC чек оставался бы в этом месяце.
            "UPDATE {table} SET at = (at AT TIME ZONE 'Asia/Almaty' - interval '1 month') AT TIME ZONE 'Asia/Almaty' WHERE {key} = $1"
        ))
        .bind(id(&check["id"]))
        .execute(&x.t.owner)
        .await
        .unwrap();
    }
    x.ok(&format!("/api/v1/money/months/{}/close", month(last)), confirmed())
        .await;
    assert_eq!(x.arrives(sku37, 2, 1_500_000).await.1, 0);
    assert_eq!(x.stock(sku37).await, (1, 1_500_000));
    assert_eq!(sum(&x.profit(&month(last)).await["total"], "cogs"), 3_600_000);
    assert_eq!(sum(&x.profit("").await["total"], "cogs"), 300_000);
    x.t.drop().await;
}

/// Списание до привязки доставки не отменяется, пока доставка привязана.
#[tokio::test]
async fn writeoff_before_delivery_is_not_unposted() {
    let x = Shop::new().await;
    let (receipt, sku37, _) = x.receipt(x.today).await;
    let w = x.writeoff(x.today, sku37).await;
    let mut e = x.expense(x.category("Доставка").await, 400_000, "own");
    e["receipt_id"] = json!(receipt);
    let e = x.ok("/api/v1/money/expenses", e).await;
    let unpost = format!("/api/v1/stock/documents/{w}/unpost");
    let body = json!({ "confirmation": pin(PIN), "reason": "ошибка" });
    let why = x.refused(&unpost, body.clone()).await;
    assert!(why.starts_with("После этого списания"), "{why}");
    x.ok(
        &format!("/api/v1/money/expenses/{}/delete", e["row"]["id"].as_str().unwrap()),
        json!({ "confirmation": null }),
    )
    .await;
    x.ok(&unpost, body).await;
    x.reconcile().await;
    x.t.drop().await;
}

/// «Из кассы»: открытая смена, PIN-код, наличные уменьшаются сразу; исправить можно до закрытия смены.
#[tokio::test]
async fn expense_from_the_till() {
    let x = Shop::new().await;
    let ads = x.category("Реклама").await;
    let cash = |amount: i64| x.expense(ads, amount, "cash");
    x.post("/api/v1/money/expenses", cash(100_000)).await;
    let list = x.get("/api/v1/money/expenses").await.body;
    assert_eq!(
        (list["rows"].as_array().map(Vec::len), &list["cash_now"]),
        (Some(0), &Value::Null)
    );

    // Отказ — до PIN-кода: смена закрыта, денег не хватает (замечание 539).
    let without_pin = |amount: i64| {
        let mut e = cash(amount);
        e["confirmation"] = Value::Null;
        e
    };
    let why = x.refused("/api/v1/money/expenses", without_pin(100_000)).await;
    assert!(why.starts_with("Смена не открыта"), "{why}");
    // Программа ставит ошибку у «Источника оплаты» по коду, а не по тексту (замечание 557).
    let r = x.post("/api/v1/money/expenses", without_pin(100_000)).await;
    assert_eq!(r.body["code"], "no_shift");

    x.open_shift().await;
    let why = x.refused("/api/v1/money/expenses", without_pin(5_000_100)).await;
    assert!(why.starts_with("Изъять можно не больше"), "{why}");
    let no_pin = without_pin(100_000);
    let r = x.post("/api/v1/money/expenses", no_pin).await;
    assert_eq!(r.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", r.body);
    x.refused("/api/v1/money/expenses", cash(5_000_100)).await;
    let mut past = cash(100_000);
    past["date"] = json!(x.today.pred_opt().unwrap());
    assert!(
        x.refused("/api/v1/money/expenses", past)
            .await
            .starts_with("Из кассы можно оплатить только сегодня")
    );

    let mut e = cash(1_000_000);
    e["comment"] = json!("баннер");
    let a = x.ok("/api/v1/money/expenses", e.clone()).await;
    let now = |v: &Value| v["cash_now"].as_i64();
    assert_eq!(now(&x.get("/api/v1/money/expenses").await.body), Some(4_000_000));
    // Расход не задвоен изъятием.
    assert_eq!(sum(&x.profit("").await["total"], "expenses_total"), 1_000_000);

    // Комментарий меняется без PIN-кода, сумма — с ним.
    let path = format!("/api/v1/money/expenses/{}", a["row"]["id"].as_str().unwrap());
    e["comment"] = json!("баннер у входа");
    e["version"] = a["version"].clone();
    e["confirmation"] = Value::Null;
    let b = x.ok(&path, e.clone()).await;
    e["amount"] = json!(1_500_000);
    e["version"] = b["version"].clone();
    assert_eq!(x.post(&path, e.clone()).await.status, StatusCode::PRECONDITION_REQUIRED);
    // В кассе 40 000 и 10 000 этого расхода: больше 50 000 не взять — тоже до PIN-кода.
    let mut much = e.clone();
    much["amount"] = json!(5_000_100);
    x.refused(&path, much).await;
    e["confirmation"] = pin(PIN);
    let c = x.ok(&path, e.clone()).await;
    assert_eq!(now(&x.get("/api/v1/money/expenses").await.body), Some(3_500_000));
    let history = c["history"].as_array().unwrap();
    assert_eq!(history.len(), 3);
    assert_eq!(
        history[0]["changes"],
        json!([{ "field": "amount", "old": "1000000", "new": "1500000" }])
    );

    // Удалённый расход возвращает деньги в кассу.
    let other = x.ok("/api/v1/money/expenses", cash(200_000)).await;
    x.ok(
        &format!("/api/v1/money/expenses/{}/delete", other["row"]["id"].as_str().unwrap()),
        confirmed(),
    )
    .await;
    assert_eq!(now(&x.get("/api/v1/money/expenses").await.body), Some(3_500_000));

    // Изъятие кассы под статью расхода видно в списке и в прибыли, но правится в кассе.
    let reason: Option<(Uuid, String)> = sqlx::query_as(
        "SELECT r.id, c.name FROM reasons r JOIN expense_categories c ON c.id = r.expense_category_id WHERE r.operation = 'cash_out' AND c.pnl_group <> 'payroll' LIMIT 1",
    )
    .fetch_optional(&x.t.owner)
    .await
    .unwrap();
    let (reason, category) = reason.expect("в наборе по умолчанию есть причина изъятия со статьёй");
    x.ok(
        "/api/v1/pos/cash-ops",
        json!({ "id": Uuid::now_v7(), "kind": "out", "amount": 300_000, "reason_id": reason, "comment": null, "confirmation": pin(PIN) }),
    )
    .await;
    let list = x.get("/api/v1/money/expenses").await.body;
    let out = find(&list["rows"], "source", "cash_out");
    assert_eq!(
        (out["category"].as_str(), sum(&out, "amount")),
        (Some(category.as_str()), 300_000)
    );
    assert_eq!(sum(&list, "month_expenses"), 1_800_000);

    // Смена закрыта (вопрос 163): управляющий расход из неё не исправит, владелец — только с PIN-кодом.
    let shift = x.get("/api/v1/pos/state").await.body["shift"]["id"].clone();
    x.ok("/api/v1/pos/shifts/current/close", closing(3_200_000)).await;
    e["version"] = c["version"].clone();
    e["amount"] = json!(1_200_000);
    let manager = login(&x.app, &x.s, RoleCode::Manager, MANAGER_PIN).await;
    let seen = get(&x.app, &manager, &path).await.body;
    assert!(seen["locked"].as_str().unwrap().contains("может владелец"), "{seen:?}");
    let mut by_manager = e.clone();
    by_manager["confirmation"] = pin(MANAGER_PIN);
    let r = post(&x.app, &manager, &path, by_manager).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    let seen = x.get(&path).await.body;
    assert_eq!((&seen["locked"], &seen["after_shift"]), (&Value::Null, &json!(true)));
    let mut no_pin = e.clone();
    no_pin["confirmation"] = Value::Null;
    no_pin["comment"] = json!("даже комментарий");
    assert_eq!(x.post(&path, no_pin).await.status, StatusCode::PRECONDITION_REQUIRED);

    // Поправка: расход новый, итоги смены прежние, в смене — отдельная строка.
    let view = async || {
        x.get(&format!("/api/v1/pos/shifts/{}", shift.as_str().unwrap()))
            .await
            .body
    };
    let was = view().await;
    let d = x.ok(&path, e.clone()).await;
    assert_eq!(d["history"][0]["after_shift"], true);
    let month = async || sum(&x.get("/api/v1/money/expenses").await.body, "month_expenses");
    assert_eq!(month().await, 1_500_000);
    let shown = view().await;
    assert_eq!(shown["report"], was["report"]);
    let rows = |v: &Value| v["cash"].as_array().unwrap().clone();
    assert_eq!(rows(&shown).len(), rows(&was).len() + 1);
    let last = rows(&shown).pop().unwrap();
    assert_eq!(
        (last["what"].as_str(), sum(&last, "amount")),
        (Some("Расход исправлен после закрытия"), -1_200_000)
    );
    // Замечание 502: изъятие названо расходом со своей статьёй, служебного «другое» нет.
    let taken = find(&shown["cash"], "what", "Расход: Реклама");
    assert_eq!(sum(&taken, "amount"), -1_500_000, "{taken:?}");
    assert!(!taken["reason"].as_str().unwrap().contains("другое"), "{taken:?}");
    assert!(last["reason"].as_str().unwrap().contains("15\u{a0}000"), "{last:?}");

    // Новая смена: её наличные поправка не трогает — ни «не из кассы», ни обратно, ни удаление.
    x.ok("/api/v1/pos/shifts/open", json!({ "cash_start": 500_000 })).await;
    let till = async || now(&x.get("/api/v1/money/expenses").await.body);
    e["version"] = d["version"].clone();
    e["method"] = json!("bank");
    let d = x.ok(&path, e.clone()).await;
    assert_eq!(
        (till().await, sum(&rows(&view().await).pop().unwrap(), "amount")),
        (Some(500_000), 0)
    );
    e["version"] = d["version"].clone();
    e["method"] = json!("cash");
    e["amount"] = json!(1_500_000);
    x.ok(&path, e).await;
    assert_eq!((till().await, month().await), (Some(500_000), 1_800_000));
    // Вернулась прежняя сумма — поправки в смене нет.
    assert_eq!(rows(&view().await), rows(&was));
    let gone = format!("{path}/delete");
    let r = x.post(&gone, json!({ "confirmation": null })).await;
    assert_eq!(r.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", r.body);
    x.ok(&gone, confirmed()).await;
    assert_eq!((till().await, month().await), (Some(500_000), 300_000));
    let left = view().await;
    assert_eq!(left["report"], was["report"]);
    assert_eq!(sum(&rows(&left).pop().unwrap(), "amount"), 0);
    x.t.drop().await;
}

/// Повторяющийся расход: напоминание со следующего месяца, «Внести» и «Пропустить» — один раз; «За месяц» — отдельно от даты.
#[tokio::test]
async fn repeating_expense_and_month_of_expense() {
    let x = Shop::new().await;
    let rent = x.category("Аренда").await;
    let paid = x.today - Months::new(2);
    let mut e = x.expense(rent, 30_000_000, "bank");
    e["date"] = json!(paid);
    e["repeat"] = json!(true);
    x.ok("/api/v1/money/expenses", e).await;
    let due = |v: &Value| v["due"].as_array().unwrap().clone();
    let d = due(&x.get("/api/v1/money/expenses").await.body);
    // Прошлый месяц наступил точно; этот — тоже: день тот же или раньше.
    assert_eq!(d.len(), 2, "{d:?}");
    assert_eq!(sum(&d[0], "amount"), 30_000_000);

    let mut pay = x.expense(rent, 31_000_000, "bank");
    pay["month"] = d[0]["month"].clone();
    pay["plan"] = json!({ "plan_id": d[0]["plan_id"], "month": d[0]["month"] });
    let paid = x.ok("/api/v1/money/expenses", pay.clone()).await;
    assert_eq!(paid["row"]["month"], d[0]["month"]);
    pay["id"] = json!(Uuid::now_v7());
    x.refused("/api/v1/money/expenses", pay).await;
    let last = x.profit(d[0]["month"].as_str().unwrap()).await;
    assert_eq!(sum(&last["total"], "expenses_total"), 31_000_000);
    assert_eq!(sum(&x.profit("").await["total"], "expenses_total"), 0);

    let skip = json!({ "plan_id": d[1]["plan_id"], "month": d[1]["month"] });
    x.ok("/api/v1/money/expense-plans/skip", skip).await;
    assert!(due(&x.get("/api/v1/money/expenses").await.body).is_empty());
    // Удалили внесённый — напоминание вернулось; «Отключить напоминание» убирает совсем.
    x.ok(
        &format!("/api/v1/money/expenses/{}/delete", paid["row"]["id"].as_str().unwrap()),
        json!({ "confirmation": null }),
    )
    .await;
    assert_eq!(due(&x.get("/api/v1/money/expenses").await.body).len(), 1);
    let plan = d[0]["plan_id"].as_str().unwrap();
    x.ok(&format!("/api/v1/money/expense-plans/{plan}/stop"), json!({}))
        .await;
    assert!(due(&x.get("/api/v1/money/expenses").await.body).is_empty());
    x.t.drop().await;
}

#[tokio::test]
async fn categories_checks_and_search() {
    let x = Shop::new().await;
    let all = x
        .ok("/api/v1/money/expense-categories", json!({ "name": " Интернет " }))
        .await;
    let net = id(&find(&all, "name", "Интернет")["id"]);
    // Такая же статья не задваивается.
    let same = x
        .ok("/api/v1/money/expense-categories", json!({ "name": "интернет" }))
        .await;
    assert_eq!(same.as_array().map(Vec::len), all.as_array().map(Vec::len));
    let mut e = x.expense(net, 1_500_000, "own");
    e["comment"] = json!("за декабрь, 100%");
    x.ok("/api/v1/money/expenses", e).await;
    x.ok(
        &format!("/api/v1/money/expense-categories/{net}"),
        json!({ "hidden": true }),
    )
    .await;
    x.refused("/api/v1/money/expenses", x.expense(net, 100, "own")).await;
    let found = x.get("/api/v1/money/expenses?q=100%25").await.body;
    assert_eq!(
        (found["rows"].as_array().map(Vec::len), sum(&found, "total")),
        (Some(1), 1_500_000)
    );
    // «ДЕКАБРЬ интернет» — комментарий и статья, регистр не важен (замечание 522 к b1.17).
    let words = x
        .get("/api/v1/money/expenses?q=%D0%94%D0%95%D0%9A%D0%90%D0%91%D0%A0%D0%AC%20%D0%B8%D0%BD%D1%82%D0%B5%D1%80%D0%BD%D0%B5%D1%82")
        .await
        .body;
    assert_eq!(words["rows"].as_array().map(Vec::len), Some(1), "{words}");
    let none = x.get("/api/v1/money/expenses?method=bank").await.body;
    assert_eq!(none["rows"].as_array().map(Vec::len), Some(0));
    // Несколько значений сразу (ADR-0102).
    let own = x.get("/api/v1/money/expenses?method=own").await.body;
    let two = x.get("/api/v1/money/expenses?method=own%3Bbank").await.body;
    assert!(own["rows"].as_array().is_some_and(|r| !r.is_empty()), "{own}");
    assert_eq!(two["rows"], own["rows"]);

    let rent = x.category("Аренда").await;
    let either = x
        .get(&format!("/api/v1/money/expenses?category={net}%3B{rent}"))
        .await
        .body;
    let only = x.get(&format!("/api/v1/money/expenses?category={net}")).await.body;
    assert!(only["rows"].as_array().is_some_and(|r| !r.is_empty()), "{only}");
    assert_eq!(either["rows"], only["rows"]);
    x.refused("/api/v1/money/expenses", x.expense(rent, 0, "bank")).await;
    x.refused("/api/v1/money/expenses", x.expense(rent, 100, "card")).await;
    let mut future = x.expense(rent, 100, "bank");
    future["date"] = json!(x.today.succ_opt().unwrap());
    x.refused("/api/v1/money/expenses", future).await;
    let system = x
        .categories()
        .await
        .into_iter()
        .find(|c| c["is_system"] == true)
        .unwrap();
    x.refused("/api/v1/money/expenses", x.expense(id(&system["id"]), 100, "bank"))
        .await;
    x.t.drop().await;
}

/// Закрытие месяца: по порядку, только закончившийся; документы и расходы его не меняются; открывает владелец с причиной.
#[tokio::test]
async fn month_is_closed_and_reopened() {
    let x = Shop::new().await;
    let first = x.today.with_day(1).unwrap();
    let (m1, m2) = (first - Months::new(2), first - Months::new(1));
    let rent = x.category("Аренда").await;
    let on = |date: NaiveDate, amount: i64| {
        let mut e = x.expense(rent, amount, "bank");
        e["date"] = json!(date);
        e
    };
    let (receipt, sku37, _) = x.receipt(m1).await;
    let a = x.ok("/api/v1/money/expenses", on(m1, 500_000)).await;
    x.ok("/api/v1/money/expenses", on(m2, 700_000)).await;

    let close = |m: NaiveDate| format!("/api/v1/money/months/{}/close", month(m));
    let reopen = |m: NaiveDate| format!("/api/v1/money/months/{}/reopen", month(m));
    assert_eq!(x.profit("").await["can_close"], json!(month(m1)));
    let r = x.post(&close(m1), json!({ "confirmation": null })).await;
    assert_eq!(r.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", r.body);
    assert!(x.refused(&close(m2), confirmed()).await.starts_with("Сначала закройте"));
    assert_eq!(x.refused(&close(first), confirmed()).await, "Месяц ещё не закончился");
    let closed = x.ok(&close(m1), confirmed()).await;
    assert!(closed["total"]["net"].as_i64() == Some(-500_000), "{closed:?}");
    assert_eq!(closed["can_close"], json!(month(m2)));
    assert_eq!(x.refused(&close(m1), confirmed()).await, "Этот месяц уже закрыт");

    // Расходы и документы закрытого месяца.
    let path = format!("/api/v1/money/expenses/{}", a["row"]["id"].as_str().unwrap());
    let of = format!("Месяц {} закрыт", m1.format("%m.%Y"));
    assert!(x.refused("/api/v1/money/expenses", on(m1, 100)).await.starts_with(&of));
    assert!(
        x.refused(&format!("{path}/delete"), json!({ "confirmation": null }))
            .await
            .starts_with(&of)
    );
    let mut moved = on(m2, 100);
    moved["month"] = json!(month(m1));
    assert!(x.refused("/api/v1/money/expenses", moved).await.starts_with(&of));
    let w = x
        .ok(
            "/api/v1/stock/writeoffs",
            json!({ "doc_date": m1, "lines": [{ "sku_id": sku37, "qty": 1, "reason_id": x.reason("writeoff") }] }),
        )
        .await;
    let post_w = format!("/api/v1/stock/writeoffs/{}/post", w["id"].as_str().unwrap());
    assert!(x.refused(&post_w, confirmed()).await.starts_with(&of));
    let unpost = json!({ "confirmation": pin(PIN), "reason": "ошибка" });
    let unpost_path = format!("/api/v1/stock/documents/{receipt}/unpost");
    assert!(x.refused(&unpost_path, unpost.clone()).await.starts_with(&of));
    // Доставка к приёмке закрытого месяца: неделимый остаток — в месяц расхода.
    let mut d = x.expense(x.category("Доставка").await, 400_003, "bank");
    d["receipt_id"] = json!(receipt);
    x.ok("/api/v1/money/expenses", d).await;
    assert_eq!(sum(&x.profit(&month(m1)).await["total"], "net"), -500_000);
    assert!(sum(&x.profit("").await["total"], "expenses_total").abs() < 4);

    // Открыть можно только последний закрытый и с причиной.
    x.ok(&close(m2), confirmed()).await;
    let because = json!({ "reason": "забыли аренду", "confirmation": pin(PIN) });
    assert_eq!(
        x.refused(&reopen(m1), because.clone()).await,
        "Открыть можно только последний закрытый месяц"
    );
    x.refused(&reopen(m2), json!({ "reason": " ", "confirmation": pin(PIN) }))
        .await;
    x.ok(&reopen(m2), because).await;
    x.ok("/api/v1/money/expenses", on(m2, 100_000)).await;
    assert_eq!(sum(&x.profit(&month(m2)).await["total"], "expenses_total"), 800_000);
    let logged: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_log WHERE entity = 'month_closings'")
        .fetch_one(&x.t.owner)
        .await
        .unwrap();
    assert_eq!(logged, 3);

    let year = x.profit("year").await;
    assert_eq!(year["months"].as_array().map(Vec::len), Some(x.today.month() as usize));
    x.t.drop().await;
}

/// ADR-0133, замечание 1419: свои даты — до валовой прибыли и списания, без расходов; целые месяцы — как обычно.
#[tokio::test]
async fn profit_for_any_dates() {
    let x = Shop::new().await;
    let first = x.today.with_day(1).unwrap();
    let last = first + Months::new(1) - Days::new(1);
    let yesterday = x.today - Days::new(1);
    let (_, sku37, sku38) = x.receipt(first - Months::new(1)).await;
    let rent = x.category("Аренда").await;
    x.ok("/api/v1/money/expenses", x.expense(rent, 500_000, "bank")).await;
    x.open_shift().await;
    x.sell(sku37, 1, 0).await;
    x.writeoff(yesterday, sku38).await;
    x.writeoff(x.today, sku38).await;
    let own = |a: NaiveDate, b: NaiveDate| format!("{a}..{b}");
    let sums =
        |r: &Value| ["revenue", "cogs", "gross", "writeoffs", "expenses_total", "net"].map(|f| sum(&r["total"], f));

    let day = x.profit(&own(x.today, x.today)).await;
    assert_eq!(sums(&day), [2_400_000, 1_200_000, 1_200_000, 1_200_000, 0, 0]);
    assert_eq!(
        (&day["partial"], &day["total"]["net_margin_bp"]),
        (&json!(true), &Value::Null)
    );
    assert_eq!(
        (sum(&day["total"], "checks"), day["months"].as_array().unwrap().len()),
        (1, 1)
    );
    // Конец входит целиком, порядок дней не важен.
    let two = x.profit(&own(x.today, yesterday)).await;
    assert_eq!(sums(&two), [2_400_000, 1_200_000, 1_200_000, 2_400_000, 0, 0]);
    let before = x.profit(&own(yesterday, yesterday)).await;
    assert_eq!(sums(&before), [0, 0, 0, 1_200_000, 0, 0]);

    // Месяц целиком — тот же отчёт, что и «этот месяц»: с расходами и чистой прибылью.
    let whole = x.profit(&own(first, last)).await;
    assert_eq!(whole, x.profit("").await);
    assert_eq!(
        (&whole["partial"], sum(&whole["total"], "expenses_total")),
        (&json!(false), 500_000)
    );
    // Несколько целых месяцев — столбцами, начиная с первого месяца магазина.
    let many = x.profit(&own(first - Months::new(14), last)).await;
    assert_eq!(
        (&many["partial"], many["months"].as_array().unwrap().len()),
        (&json!(false), 2)
    );
    assert_eq!(sum(&many["total"], "expenses_total"), 500_000);

    // Один целый месяц своими датами сравнивается так же, как выбранный из списка.
    let compared = x
        .get(&format!("/api/v1/money/profit?period={}", own(first, last)))
        .await
        .body;
    assert_eq!(compared["months"].as_array().unwrap().len(), 3);

    let bad = x.get("/api/v1/money/profit?period=2026-13-01..2026-12-01").await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY);
    x.t.drop().await;
}

/// Права (ТЗ §5.2): прибыль и закрытие — владелец; расходы — владелец и управляющий; продавцу раздел закрыт.
#[tokio::test]
async fn permissions_by_role() {
    let x = Shop::new().await;
    let manager = login(&x.app, &x.s, RoleCode::Manager, MANAGER_PIN).await;
    let seller = login(&x.app, &x.s, RoleCode::Seller, SELLER_PIN).await;
    let (_, sku37, _) = x.receipt(x.today).await;
    x.writeoff(x.today, sku37).await;
    let rent = x.category("Аренда").await;

    let list = get(&x.app, &manager, "/api/v1/money/expenses").await;
    assert_eq!(
        (list.status, &list.body["month_profit"]),
        (StatusCode::OK, &Value::Null)
    );
    let r = post(
        &x.app,
        &manager,
        "/api/v1/money/expenses",
        x.expense(rent, 100_000, "bank"),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let close = format!("/api/v1/money/months/{}/close", month(x.today));
    assert_eq!(
        get(&x.app, &manager, "/api/v1/money/profit").await.status,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        post(&x.app, &manager, &close, confirmed()).await.status,
        StatusCode::FORBIDDEN
    );
    for path in [
        "/api/v1/money/expenses",
        "/api/v1/money/expenses/receipts",
        "/api/v1/money/profit",
    ] {
        assert_eq!(get(&x.app, &seller, path).await.status, StatusCode::FORBIDDEN, "{path}");
    }
    let r = post(&x.app, &seller, "/api/v1/money/expenses", x.expense(rent, 100, "bank")).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);

    // Закупочные цены управляющему не видны (решение 112) — списаний в списке и в сумме нет.
    assert_eq!(sum(&x.get("/api/v1/money/expenses").await.body, "writeoffs"), 1_200_000);
    sqlx::query("DELETE FROM role_permissions WHERE permission = 'stock.products.view_cost' AND role_id = (SELECT role_id FROM users WHERE id = $1)")
        .bind(x.s.users.iter().find(|u| u.role == RoleCode::Manager).unwrap().user_id)
        .execute(&x.t.owner)
        .await
        .unwrap();
    let list = get(&x.app, &manager, "/api/v1/money/expenses").await.body;
    assert_eq!(sum(&list, "writeoffs"), 0);
    assert!(
        list["rows"]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["source"] != "writeoff")
    );
    x.t.drop().await;
}
