//! Табель и зарплата (ТЗ §6.8, §9.7; ADR-0070): начисления по схеме, исправление дня, выплаты и расход «Зарплата»,
//! аванс изъятием из кассы, долг на следующий месяц, закрытие и открытие месяца, права.
//! Ожидаемые суммы посчитаны вручную.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use chrono::{Datelike, Months, NaiveDate};
use common::{Resp, TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@payroll.test";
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

    fn user(&self, role: RoleCode) -> Uuid {
        self.s.users.iter().find(|u| u.role == role).unwrap().user_id
    }

    /// Первый день прошлого месяца — он уже закончился при любой дате запуска.
    fn last_month(&self) -> NaiveDate {
        self.today.with_day(1).unwrap() - Months::new(1)
    }

    async fn sql(&self, sql: &str) {
        sqlx::raw_sql(sql).execute(&self.t.owner).await.unwrap();
    }

    /// Приёмка пар 37 размера по 12 000 ₸, цена 24 000 ₸.
    async fn goods(&self, qty: i64) -> Uuid {
        let scale = find(&self.refs["size_scales"], "name", "Обувь RU");
        let d = self
            .ok("/api/v1/stock/receipts", json!({ "doc_date": self.today, "lines": [] }))
            .await;
        let doc = d["id"].as_str().unwrap();
        let p = self
            .ok(
                &format!("/api/v1/stock/receipts/{doc}/products"),
                json!({
                    "version": d["version"], "name": "Ботильоны", "article": "A-124",
                    "category_id": self.shoes(), "type_name": "Ботильоны", "gender": "female", "season": "demi",
                    "unit_cost": 1_200_000, "sale_price": 2_400_000,
                    "sizes": [{ "size_value_id": find(&scale["values"], "label", "37")["id"], "qty": qty }]
                }),
            )
            .await;
        self.ok(&format!("/api/v1/stock/receipts/{doc}/post"), confirmed())
            .await;
        id(&p["lines"][0]["sku_id"])
    }

    fn shoes(&self) -> Uuid {
        id(&find(&self.refs["categories"], "name", "Обувь")["id"])
    }

    /// Продажа и возврат на смене, дату которой сценарий перенёс в прошлое: касса продаёт только на сегодняшней (ADR-0129).
    async fn on_todays_shift(&self, path: &str, body: Value) -> Value {
        let was: Vec<(Uuid, chrono::DateTime<chrono::Utc>)> =
            sqlx::query_as("SELECT id, opened_at FROM shifts WHERE status = 'open'")
                .fetch_all(&self.t.owner)
                .await
                .unwrap();
        self.sql("UPDATE shifts SET opened_at = now() WHERE status = 'open'")
            .await;
        let done = self.ok(path, body).await;
        for (id, at) in was {
            sqlx::query("UPDATE shifts SET opened_at = $2 WHERE id = $1")
                .bind(id)
                .bind(at)
                .execute(&self.t.owner)
                .await
                .unwrap();
        }
        done
    }

    async fn sell(&self, sku: Uuid, qty: i64) -> Value {
        self.on_todays_shift(
            "/api/v1/pos/checks",
            json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": qty, "discount": 0 }],
                "payments": [{ "method": "card", "amount": 2_400_000 * qty, "cash_given": null }] }),
        )
        .await
    }

    /// Прошлый месяц: продавец продал на 72 000 ₸, вернули 24 000 ₸, две смены — 3-го 10 ч и 4-го 9 ч 30 мин.
    async fn seller_month(&self) {
        let sku = self.goods(5).await;
        self.ok("/api/v1/pos/shifts/open", json!({ "cash_start": 5_000_000 }))
            .await;
        self.sell(sku, 2).await;
        let check = self.sell(sku, 1).await;
        let reason = self.refs["reasons"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["operation"] == "return" && x["name"] != "другое")
            .unwrap()["id"]
            .clone();
        self.ok(
            "/api/v1/pos/returns",
            json!({ "id": Uuid::now_v7(), "original_check_id": check["id"],
                "lines": [{ "line_id": check["lines"][0]["id"], "qty": 1 }], "reason_id": reason, "confirmation": pin(PIN) }),
        )
        .await;
        let (m, seller) = (month(self.last_month()), self.user(RoleCode::Seller));
        self.sql(&format!(
            "UPDATE pos_checks SET seller_id = '{seller}', at = '{m}-10 12:00+05';
             INSERT INTO shift_staff (id, tenant_id, shift_id, user_id, started_at, ended_at, confirmed_by)
             SELECT gen_random_uuid(), s.tenant_id, s.id, '{seller}', d.a::timestamp AT TIME ZONE t.timezone,
                    d.b::timestamp AT TIME ZONE t.timezone, 'pin'
             FROM shifts s JOIN tenants t ON t.id = s.tenant_id,
                  (VALUES ('{m}-03 10:00', '{m}-03 20:00'), ('{m}-04 10:00', '{m}-04 19:30'),
                          -- Вторая касса без связи в те же часы: время считается один раз (ADR-0063).
                          ('{m}-03 12:00', '{m}-03 18:00')) d(a, b)"
        ))
        .await;
    }

    fn scheme(&self, from: NaiveDate) -> Value {
        json!({ "id": Uuid::now_v7(), "valid_from": from, "shift_rate": 500_000, "percent_bp": 300, "percent_base": "own",
            "plan_amount": 4_000_000, "plan_bonus": 1_000_000, "goods_categories": [] })
    }

    fn entry(&self, m: NaiveDate, kind: &str, amount: i64) -> Value {
        json!({ "id": Uuid::now_v7(), "user_id": self.user(RoleCode::Seller), "month": month(m), "kind": kind,
            "amount": amount, "method": if kind == "pay" { json!("bank") } else { Value::Null },
            "comment": if kind == "pay" { Value::Null } else { json!("за инвентаризацию") }, "confirmation": pin(PIN) })
    }

    async fn sheet(&self, m: NaiveDate) -> Value {
        let r = self.get(&format!("/api/v1/staff/timesheet?month={}", month(m))).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body
    }

    async fn row(&self, m: NaiveDate) -> Value {
        find(
            &self.sheet(m).await["rows"],
            "user_id",
            &self.user(RoleCode::Seller).to_string(),
        )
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
    list.as_array()
        .unwrap()
        .iter()
        .find(|x| x[key] == val)
        .unwrap_or_else(|| panic!("{key} = {val}: {list:?}"))
        .clone()
}

fn pin(p: &str) -> Value {
    json!({ "by": "pin", "pin": p })
}

fn confirmed() -> Value {
    json!({ "confirmation": pin(PIN) })
}

fn month(d: NaiveDate) -> String {
    d.format("%Y-%m").to_string()
}

/// Начислено, выплачено, к выплате.
fn totals(row: &Value) -> [i64; 3] {
    ["accrued", "paid", "due"].map(|f| row[f].as_i64().unwrap())
}

const ENTRIES: &str = "/api/v1/staff/payroll/entries";

/// Замечание 497: забытая смена — 70,5 часа в одном дне. Программа просит проверить, часы сама не меняет; исправили
/// время — вопрос снят. Обычные дни не отмечены.
#[tokio::test]
async fn forgotten_shift_asks_to_check_hours() {
    let x = Shop::new().await;
    x.seller_month().await;
    let (m, seller) = (x.last_month(), x.user(RoleCode::Seller));
    x.ok(
        &format!("/api/v1/staff/employees/{seller}/schemes"),
        json!({ "id": Uuid::now_v7(), "valid_from": m, "hour_rate": 100_000, "percent_base": "own", "goods_categories": [] }),
    )
    .await;
    assert_eq!(x.sheet(m).await["can_close_check"], 0);
    let t = month(m);
    x.sql(&format!(
        "UPDATE shift_staff SET ended_at = started_at + interval '70 hours 30 minutes'
         WHERE user_id = '{seller}' AND started_at::date = '{t}-04'"
    ))
    .await;
    let day = m.with_day(4).unwrap();
    let sheet = x.sheet(m).await;
    assert_eq!(sheet["can_close_check"], 1);
    let row = x.row(m).await;
    let at = |row: &Value, n: u32| find(&row["days"], "date", &m.with_day(n).unwrap().to_string());
    assert_eq!(
        (&at(&row, 4)["check"], &at(&row, 4)["minutes"]),
        (&json!(true), &json!(4_230))
    );
    assert_eq!(at(&row, 3)["check"], false);
    let path = format!("/api/v1/staff/timesheet/{seller}/{day}");
    let to = x.get(&path).await.body["marks"][0]["to"].clone();
    assert_eq!(to, json!(m.with_day(7).unwrap().format("%d.%m.%Y 08:30").to_string()));
    let fix = json!({ "fix": { "kind": "work", "from": "10:00", "to": "19:30", "reason": "смену не закрыли" }, "confirmation": pin(PIN) });
    x.ok(&path, fix).await;
    let row = x.row(m).await;
    assert_eq!(
        (&at(&row, 4)["check"], &at(&row, 4)["minutes"]),
        (&json!(false), &json!(570))
    );
    assert_eq!(x.sheet(m).await["can_close_check"], 0);
    x.t.drop().await;
}

/// Схема → табель → премия и удержание → выплата расходом → долг на следующий месяц → закрытие и открытие.
/// 2 смены × 5 000 + 3 % с 48 000 (72 000 минус возврат 24 000) + 10 000 за план 40 000 = 21 440 ₸.
#[tokio::test]
async fn month_from_marks_to_closing() {
    let x = Shop::new().await;
    x.seller_month().await;
    let (m, seller) = (x.last_month(), x.user(RoleCode::Seller));
    assert_eq!(totals(&x.row(m).await), [0, 0, 0]);
    let schemes = format!("/api/v1/staff/employees/{seller}/schemes");
    let scheme = x.scheme(m);
    x.ok(&schemes, scheme.clone()).await;
    x.ok(&schemes, scheme).await; // повторная отправка
    let row = x.row(m).await;
    assert_eq!((&row["shifts"], &row["minutes"]), (&json!(2), &json!(1_170)));
    assert_eq!(totals(&row), [2_144_000, 0, 2_144_000]);
    let line = |row: &Value, kind: &str| find(&row["lines"], "kind", kind)["amount"].as_i64().unwrap();
    assert_eq!(
        ["shifts", "sales_percent", "plan_bonus"].map(|k| line(&row, k)),
        [1_000_000, 144_000, 1_000_000]
    );

    // Исправление дня: причина обязательна, отметки остаются, возврат к отметкам отменяет исправление.
    let day = |n: u32| format!("/api/v1/staff/timesheet/{seller}/{}", m.with_day(n).unwrap());
    let fix = |kind: &str, from: Option<&str>, to: Option<&str>, reason: &str| json!({ "fix": { "kind": kind, "from": from, "to": to, "reason": reason }, "confirmation": pin(PIN) });
    let bad = [
        (fix("sick", None, None, " "), "Укажите причину"),
        (
            fix("work", Some("20:00"), Some("10:00"), "ошибка"),
            "Окончание должно быть",
        ),
        (fix("work", Some("10:00"), None, "ошибка"), "Укажите начало и окончание"),
    ];
    for (body, text) in bad {
        let got = x.refused(&day(4), body).await;
        assert!(got.starts_with(text), "{got}");
    }
    x.ok(
        &day(4),
        fix("work", Some("10:00"), Some("21:00"), "задержка на приёмке"),
    )
    .await;
    x.ok(&day(5), fix("sick", None, None, "справка")).await;
    let row = x.row(m).await;
    assert_eq!((&row["shifts"], &row["minutes"]), (&json!(2), &json!(1_260)));
    assert_eq!(
        find(&row["days"], "date", &m.with_day(5).unwrap().to_string())["kind"],
        "sick"
    );
    let v = x.get(&day(4)).await.body;
    assert_eq!(
        (&v["marks"][0]["to"], &v["fix"]["to"]),
        (&json!("19:30"), &json!("21:00"))
    );
    x.ok(&day(4), fix("off", None, None, "отгул")).await;
    assert_eq!(x.row(m).await["shifts"], 1);
    x.ok(&day(4), fix("marks", None, None, "ошиблись днём")).await;
    assert_eq!(x.row(m).await["minutes"], 1_170);
    let tomorrow = format!("/api/v1/staff/timesheet/{seller}/{}", x.today.succ_opt().unwrap());
    assert_eq!(
        x.refused(&tomorrow, fix("off", None, None, "отпуск")).await,
        "Этот день ещё не наступил"
    );

    // Премия, удержание и выплата: +5 000 −1 000, выплачено 20 000 ₸ — расход «Зарплата» за тот месяц.
    x.ok(ENTRIES, x.entry(m, "bonus", 500_000)).await;
    x.ok(ENTRIES, x.entry(m, "deduction", 100_000)).await;
    let mut silent = x.entry(m, "deduction", 100_000);
    silent["comment"] = json!("");
    assert_eq!(x.refused(ENTRIES, silent).await, "Укажите причину");
    let pay = x.entry(m, "pay", 2_000_000);
    x.ok(ENTRIES, pay.clone()).await;
    x.ok(ENTRIES, pay.clone()).await; // повторная отправка — та же выплата
    let row = x.row(m).await;
    assert_eq!(totals(&row), [2_544_000, 2_000_000, 544_000]);
    assert_eq!(
        find(&row["entries"], "id", pay["id"].as_str().unwrap())["kind"],
        "payout"
    );
    let profit = x
        .get(&format!("/api/v1/money/profit?period={}&compare=none", month(m)))
        .await
        .body;
    assert_eq!(profit["total"]["expenses_total"], 2_000_000);
    let expense = format!("/api/v1/money/expenses/{}/delete", pay["id"].as_str().unwrap());
    assert!(!x.post(&expense, confirmed()).await.status.is_success());

    // Долг переходит на следующий месяц, карточка и список показывают то же.
    let row = x.row(x.today).await;
    assert_eq!(
        (row["carry"].as_i64(), row["due"].as_i64()),
        (Some(544_000), Some(544_000))
    );
    let list = x.get("/api/v1/staff/employees").await.body;
    let me = find(&list["rows"], "user_id", &seller.to_string());
    assert_eq!(
        (&me["due"], &me["scheme"]["shift_rate"]),
        (&json!(544_000), &json!(500_000))
    );
    let card = x.get(&format!("/api/v1/staff/employees/{seller}")).await.body;
    assert_eq!(card["pay"]["due"], 544_000);
    assert_eq!(card["pay"]["entries"].as_array().unwrap().len(), 3);

    // Замечание 710: «Закрыть месяц» предупреждает, что зарплата не закрыта, а потом — что не выплачена.
    let left = || async {
        x.get(&format!("/api/v1/money/profit?period={}&compare=none", month(m)))
            .await
            .body["close_payroll"]
            .clone()
    };
    assert_eq!(left().await, "open");

    // Закрытие: начисления записаны и не меняются; табель, премии и схемы за месяц закрыты, выплата возможна.
    let path = |what: &str, m: NaiveDate| format!("/api/v1/staff/payroll/months/{}/{what}", month(m));
    assert_eq!(
        x.refused(&path("close", x.today), confirmed()).await,
        "Месяц ещё не закончился"
    );
    let r = x.post(&path("close", m), json!({ "confirmation": null })).await;
    assert_eq!(r.status, StatusCode::PRECONDITION_REQUIRED);
    x.ok(&path("close", m), confirmed()).await;
    x.sql("UPDATE pos_checks SET seller_id = NULL").await;
    let row = x.row(m).await;
    assert_eq!(totals(&row), [2_544_000, 2_000_000, 544_000]);
    assert_eq!(find(&row["lines"], "kind", "sales_percent")["base"], 4_800_000);
    let of = format!("Месяц {} закрыт", m.format("%m.%Y"));
    for (path, body) in [
        (day(4), fix("off", None, None, "отгул")),
        (ENTRIES.to_owned(), x.entry(m, "bonus", 100)),
        (schemes.clone(), x.scheme(m)),
    ] {
        let got = x.refused(&path, body).await;
        assert!(got.starts_with(&of), "{got}");
    }
    assert_eq!(left().await, "unpaid");
    x.ok(ENTRIES, x.entry(m, "pay", 600_000)).await;
    assert_eq!(left().await, Value::Null);
    assert_eq!(x.row(x.today).await["carry"], -56_000); // выплатили больше — вычтется

    // Открытие: с причиной; начисления снова считаются — продаж у продавца уже нет.
    x.refused(&path("reopen", m), json!({ "reason": "", "confirmation": pin(PIN) }))
        .await;
    x.ok(
        &path("reopen", m),
        json!({ "reason": "забыли смену", "confirmation": pin(PIN) }),
    )
    .await;
    assert_eq!(totals(&x.row(m).await), [1_400_000, 2_600_000, -1_200_000]);

    // Отмена выплаты убирает и расход.
    let cancel = format!("{ENTRIES}/{}/cancel", pay["id"].as_str().unwrap());
    x.ok(&cancel, confirmed()).await;
    assert_eq!(totals(&x.row(m).await), [1_400_000, 600_000, 800_000]);
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM expenses")
        .fetch_one(&x.t.owner)
        .await
        .unwrap();
    assert_eq!(left, 1);
    x.t.drop().await;
}

/// Наличные из кассы: выплата — всегда с PIN и уменьшает деньги в кассе; изъятие «аванс или зарплата» — с сотрудником.
#[tokio::test]
async fn cash_payments_from_the_till() {
    let x = Shop::new().await;
    let seller = x.user(RoleCode::Seller);
    let mut cash = x.entry(x.today, "pay", 1_000_000);
    cash["method"] = json!("cash");
    cash["confirmation"] = Value::Null;
    // Смена закрыта — отказ сразу, без PIN-кода (замечание 539).
    let why = x.refused(ENTRIES, cash.clone()).await;
    assert!(why.starts_with("Смена не открыта"), "{why}");
    x.ok("/api/v1/pos/shifts/open", json!({ "cash_start": 5_000_000 }))
        .await;
    assert_eq!(
        x.post(ENTRIES, cash.clone()).await.status,
        StatusCode::PRECONDITION_REQUIRED
    );
    cash["confirmation"] = pin(PIN);
    x.ok(ENTRIES, cash.clone()).await;
    let mut much = x.entry(x.today, "pay", 9_000_000);
    much["method"] = json!("cash");
    x.refused(ENTRIES, much).await;
    let till = async || x.get("/api/v1/money/expenses").await.body["cash_now"].as_i64();
    assert_eq!(till().await, Some(4_000_000));

    let payees = x.get("/api/v1/pos/cash-ops/payees").await.body;
    let mut out = json!({ "id": Uuid::now_v7(), "kind": "out", "amount": 300_000, "reason_id": payees["reasons"][0],
        "comment": null, "confirmation": pin(PIN) });
    assert!(
        x.refused("/api/v1/pos/cash-ops", out.clone())
            .await
            .starts_with("Выберите сотрудника")
    );
    out["staff_id"] = json!(seller);
    x.ok("/api/v1/pos/cash-ops", out.clone()).await;
    assert_eq!(till().await, Some(3_700_000));

    let row = x.row(x.today).await;
    assert_eq!(totals(&row), [0, 1_300_000, -1_300_000]);
    let advance = find(&row["entries"], "id", out["id"].as_str().unwrap());
    assert_eq!((&advance["kind"], &advance["till"]), (&json!("advance"), &json!(true)));
    let cancel = |v: &Value| format!("{ENTRIES}/{}/cancel", v["id"].as_str().unwrap());
    assert!(
        x.refused(&cancel(&out), confirmed())
            .await
            .starts_with("Деньги выданы изъятием")
    );
    x.ok(&cancel(&cash), confirmed()).await;
    assert_eq!(totals(&x.row(x.today).await), [0, 300_000, -300_000]);
    assert_eq!(till().await, Some(4_700_000));
    x.t.drop().await;
}

/// Права (ТЗ §5.2): продавец видит только себя и ничего не меняет; свою схему меняет только владелец; чужой магазин закрыт.
#[tokio::test]
async fn permissions_and_schemes() {
    let x = Shop::new().await;
    let manager = login(&x.app, &x.s, RoleCode::Manager, MANAGER_PIN).await;
    let seller = login(&x.app, &x.s, RoleCode::Seller, SELLER_PIN).await;
    let (me, boss) = (x.user(RoleCode::Seller), x.user(RoleCode::Manager));
    let schemes = |u: Uuid| format!("/api/v1/staff/employees/{u}/schemes");
    let own = get(&x.app, &seller, "/api/v1/staff/timesheet").await;
    assert_eq!(own.status, StatusCode::OK, "{:?}", own.body);
    let rows = own.body["rows"].as_array().unwrap();
    assert_eq!((rows.len(), &rows[0]["user_id"]), (1, &json!(me)));
    let day = |u: Uuid| format!("/api/v1/staff/timesheet/{u}/{}", x.today);
    assert_eq!(get(&x.app, &seller, &day(me)).await.status, StatusCode::OK);
    assert_eq!(get(&x.app, &seller, &day(boss)).await.status, StatusCode::FORBIDDEN);
    for (path, body) in [
        (schemes(me), x.scheme(x.today)),
        (ENTRIES.to_owned(), x.entry(x.today, "bonus", 100)),
        (
            format!("/api/v1/staff/payroll/months/{}/close", month(x.last_month())),
            confirmed(),
        ),
        (
            day(me),
            json!({ "fix": { "kind": "off", "reason": "x" }, "confirmation": null }),
        ),
    ] {
        let r = post(&x.app, &seller, &path, body).await;
        assert_eq!(r.status, StatusCode::FORBIDDEN, "{path}");
    }

    let role: Uuid = sqlx::query_scalar("SELECT role_id FROM users WHERE id = $1")
        .bind(boss)
        .fetch_one(&x.t.owner)
        .await
        .unwrap();
    x.sql(&format!(
        "INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
         SELECT tenant_id, id, 'staff.edit', 'all', false FROM roles WHERE id = '{role}' ON CONFLICT DO NOTHING"
    ))
    .await;
    let r = post(&x.app, &manager, &schemes(boss), x.scheme(x.today)).await;
    assert_eq!(r.body["message"], "Свою схему оплаты меняет только владелец");
    assert!(
        post(&x.app, &manager, &schemes(me), x.scheme(x.today))
            .await
            .status
            .is_success()
    );

    // Что в схеме нельзя.
    let with = |changes: Value| {
        let mut s = x.scheme(x.today);
        for (k, v) in changes.as_object().unwrap() {
            s[k] = v.clone();
        }
        s
    };
    for (body, text) in [
        (with(json!({ "shift_rate": 0 })), "Сумма"),
        (with(json!({ "percent_bp": 10_001 })), "Процент"),
        (with(json!({ "plan_amount": null })), "Для оплаты за выполнение плана"),
        (with(json!({ "plan_percent_bp": 300 })), "Процент сверх плана"),
        (with(json!({ "goods_percent_bp": 500 })), "Для бонуса"),
        (
            with(json!({ "goods_percent_bp": 500, "goods_categories": [Uuid::now_v7()] })),
            "Для бонуса",
        ),
        (
            json!({ "id": Uuid::now_v7(), "valid_from": x.today, "percent_base": "own", "goods_categories": [] }),
            "Заполните",
        ),
    ] {
        let got = x.refused(&schemes(me), body).await;
        assert!(got.starts_with(text), "{got}");
    }

    // С той же датой — вместо прежней; удалённая схема возвращает предыдущую.
    let goods = with(json!({ "goods_percent_bp": 500, "goods_categories": [x.shoes()] }));
    x.ok(&schemes(me), goods.clone()).await;
    let first = x.scheme(x.last_month());
    x.ok(&schemes(me), first.clone()).await;
    let card = x.get(&format!("/api/v1/staff/employees/{me}")).await.body;
    let ids: Vec<&Value> = card["pay"]["schemes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| &s["id"])
        .collect();
    assert_eq!(ids, [&goods["id"], &first["id"]]);
    x.ok(
        &format!("{}/{}/delete", schemes(me), goods["id"].as_str().unwrap()),
        json!({}),
    )
    .await;
    let card = x.get(&format!("/api/v1/staff/employees/{me}")).await.body;
    assert_eq!(card["employee"]["scheme"]["id"], first["id"]);

    // Чужой магазин.
    let other = seed::demo(&x.t.db, "Другой", "other@payroll.test", PASSWORD)
        .await
        .unwrap();
    let u = other.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let foreign = sign_in(&x.app, "other@payroll.test", PASSWORD, u.user_id, &u.temporary_pin, PIN)
        .await
        .1;
    let r = post(&x.app, &foreign, &schemes(me), x.scheme(x.today)).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    x.t.drop().await;
}

/// ADR-0129: вчерашняя смена не закрыта — утром ни продажи, ни возврата, пока её не закроют с пересчётом наличных. Забывшие
/// «Закончить» заканчивают вместе с ней, пришедшие утром сразу попадают в сегодняшнюю.
#[tokio::test]
async fn yesterdays_shift_is_closed_before_selling() {
    let x = Shop::new().await;
    let [owner, manager, seller] = [RoleCode::Owner, RoleCode::Manager, RoleCode::Seller].map(|r| x.user(r));
    login(&x.app, &x.s, RoleCode::Manager, MANAGER_PIN).await;
    login(&x.app, &x.s, RoleCode::Seller, SELLER_PIN).await;
    let sku = x.goods(5).await;
    let mark = |user: Uuid, p: &str| json!({ "confirmation": { "by": "pin", "pin": p, "user_id": user } });
    // Время магазина сейчас — `hour` часов: тест не зависит от времени запуска. «Etc/GMT-5» — это UTC+5.
    let clock = async |hour: i32| {
        x.sql(&format!(
            "UPDATE tenants SET timezone = (SELECT 'Etc/GMT' || CASE WHEN off > 0 THEN '-' || off ELSE '+' || -off END
             FROM (SELECT ({hour} - extract(hour FROM now() AT TIME ZONE 'UTC')::int + 35) % 24 - 11 AS off) t)"
        ))
        .await;
    };
    let check = |hold: bool| {
        json!({ "id": Uuid::now_v7(), "hold": hold, "lines": [{ "sku_id": sku, "qty": 1, "discount": 0 }],
            "payments": if hold { json!([]) } else { json!([{ "method": "card", "amount": 2_400_000, "cash_given": null }]) } })
    };
    let state = async || x.get("/api/v1/pos/state").await.body;
    let on_duty = async || -> Vec<(Uuid, bool)> {
        let body = x.get("/api/v1/pos/duty").await.body;
        let people = body["people"].as_array().unwrap();
        people
            .iter()
            .map(|p| (id(&p["user_id"]), p["in_till"].as_bool().unwrap()))
            .collect()
    };
    x.ok("/api/v1/core/settings/sales", json!({ "share_by": "day" })).await;
    clock(12).await;
    x.ok("/api/v1/pos/shifts/open", json!({})).await;
    x.ok("/api/v1/pos/staff", mark(manager, MANAGER_PIN)).await;
    assert_eq!(on_duty().await, [(owner, true), (manager, true)]);
    let sold = x.sell(sku, 1).await;
    assert_eq!(state().await["shift"]["overdue"], false);

    // Торговля после полуночи идёт: смена открыта вчера, но ещё нет шести утра.
    x.sql("UPDATE shifts SET opened_at = now() - interval '13 hours'; UPDATE shift_staff SET started_at = now() - interval '13 hours'")
        .await;
    clock(5).await;
    assert_eq!(state().await["shift"]["overdue"], false);
    x.ok("/api/v1/pos/checks", check(false)).await;

    // Утро: касса просит закрыть вчерашнюю смену. Отложить набранное можно, продать и вернуть — нет.
    clock(6).await;
    assert_eq!(state().await["shift"]["overdue"], true);
    let text = x.refused("/api/v1/pos/checks", check(false)).await;
    assert!(
        text.starts_with("Смена № 1 от ") && text.contains("не закрыта. Посчитайте наличные и закройте её"),
        "{text}"
    );
    let reason = find(&x.refs["reasons"], "operation", "return")["id"].clone();
    let back = json!({ "id": Uuid::now_v7(), "original_check_id": sold["id"], "reason_id": reason,
        "lines": [{ "line_id": sold["lines"][0]["id"], "qty": 1 }], "confirmation": pin(PIN) });
    assert_eq!(x.refused("/api/v1/pos/returns", back).await, text);
    assert_eq!(x.refused("/api/v1/pos/staff", mark(seller, SELLER_PIN)).await, text);
    x.ok("/api/v1/pos/checks", check(true)).await;

    // Продавец пришёл: он на смене, но не во вчерашней кассе; забывший числится в ней, второй раз не добавляется.
    x.ok("/api/v1/pos/duty", mark(seller, SELLER_PIN)).await;
    assert_eq!(on_duty().await, [(owner, true), (manager, true), (seller, false)]);
    assert_eq!(
        x.refused("/api/v1/pos/duty", mark(manager, MANAGER_PIN)).await,
        "Сотрудник уже на смене"
    );

    // Закрыли с пересчётом — забывшие закончили вместе с ней; сегодняшняя смена продаёт.
    let close = json!({ "cash_counted": 0, "cash_next": 0, "diff_reason_id": null, "diff_comment": null, "z_sum": null,
        "z_number": null, "drop_held": true });
    x.ok("/api/v1/pos/shifts/current/close", close).await;
    assert_eq!(on_duty().await, [(seller, false)]);
    x.ok("/api/v1/pos/shifts/open", json!({})).await;
    assert_eq!(on_duty().await, [(seller, true), (owner, true)]);
    assert_eq!(state().await["shift"]["overdue"], false);
    x.sell(sku, 1).await;
    x.t.drop().await;
}

/// Общие продажи (ADR-0080): день делят работавшие в этот день, месяц — работавшие в месяце, владелец не участвует, один
/// продавец получает всё, возврат вычитается у тех же, способ в настройках прошлых чеков не меняет.
#[tokio::test]
async fn shared_sales_split_equally() {
    let x = Shop::new().await;
    let [owner, manager, seller] = [RoleCode::Owner, RoleCode::Manager, RoleCode::Seller].map(|r| x.user(r));
    let (m, sku) = (x.last_month(), x.goods(9).await);
    let t = month(m);
    for user in [manager, seller] {
        x.ok(
            &format!("/api/v1/staff/employees/{user}/schemes"),
            json!({ "id": Uuid::now_v7(), "valid_from": m, "percent_bp": 300, "percent_base": "own", "goods_categories": [] }),
        )
        .await;
    }
    let share = |by: Value| x.ok("/api/v1/core/settings/sales", json!({ "share_by": by }));
    x.refused("/api/v1/core/settings/sales", json!({ "share_by": "year" }))
        .await;
    share(json!("day")).await;
    let state = x
        .ok("/api/v1/pos/shifts/open", json!({ "cash_start": 5_000_000 }))
        .await;
    assert_eq!(state["shared_sales"], true);

    // Отметки: 3-го все трое, 4-го один продавец, 5-го управляющий.
    x.sql(&format!(
        "UPDATE shifts SET opened_at = '{t}-03 09:00+05';
         INSERT INTO shift_staff (id, tenant_id, shift_id, user_id, started_at, ended_at, confirmed_by)
         SELECT gen_random_uuid(), s.tenant_id, s.id, d.u::uuid, (d.day || ' 10:00+05')::timestamptz,
                (d.day || ' 20:00+05')::timestamptz, 'pin'
         FROM shifts s, (VALUES ('{t}-03', '{owner}'), ('{t}-03', '{manager}'), ('{t}-03', '{seller}'),
                                ('{t}-04', '{seller}'), ('{t}-05', '{manager}')) d(day, u)"
    ))
    .await;
    let on = |check: &Value, day: u32| {
        let sql = format!(
            "UPDATE pos_checks SET at = '{t}-{day:02} 12:00+05' WHERE id = '{}'",
            check["id"].as_str().unwrap()
        );
        let x = &x;
        async move { x.sql(&sql).await }
    };
    let percent = |user: Uuid| {
        let x = &x;
        async move {
            let row = find(&x.sheet(m).await["rows"], "user_id", &user.to_string());
            row["lines"]
                .as_array()
                .unwrap()
                .iter()
                .map(|l| l["amount"].as_i64().unwrap())
                .sum::<i64>()
        }
    };

    // 3-е: 48 000, 4-е: 48 000. Продавцу 24 000 + 48 000 = 72 000, управляющему 24 000; 3 %.
    let a = x.sell(sku, 2).await;
    assert_eq!(
        (&a["shared"], &a["seller"], &a["seller_id"]),
        (&json!(true), &json!("Общая продажа"), &Value::Null)
    );
    on(&a, 3).await;
    on(&x.sell(sku, 2).await, 4).await;
    assert_eq!((percent(seller).await, percent(manager).await), (216_000, 72_000));
    let card = x
        .get(&format!("/api/v1/pos/receipts/{}", a["id"].as_str().unwrap()))
        .await
        .body;
    assert_eq!(card["shared_with"].as_array().unwrap().len(), 2);

    // Возврат пары с 3-го числа оформлен 4-го: по 12 000 у обоих, хотя 4-го управляющий не работал.
    let reason = find(&x.refs["reasons"], "operation", "return")["id"].clone();
    let back = x
        .on_todays_shift(
            "/api/v1/pos/returns",
            json!({ "id": Uuid::now_v7(), "original_check_id": a["id"], "reason_text": "не подошли",
                "lines": [{ "line_id": a["lines"][0]["id"], "qty": 1 }], "reason_id": reason, "confirmation": pin(PIN) }),
        )
        .await;
    on(&back, 4).await;
    assert_eq!((percent(seller).await, percent(manager).await), (180_000, 36_000));

    // «За месяц»: 24 000 четвёртого, когда работал один, — пополам. Прежние чеки остаются «за день».
    share(json!("month")).await;
    on(&x.sell(sku, 1).await, 4).await;
    assert_eq!((percent(seller).await, percent(manager).await), (216_000, 72_000));

    // Отчёт и список чеков: доли складываются в выручку 96 000; у управляющего 3 чека из 4 — продажи 3-го и «за месяц», возврат.
    let r = x
        .get(&format!(
            "/api/v1/analytics/sellers?period=custom&from={t}-01&to={t}-20&compare=none"
        ))
        .await
        .body;
    let of = |user: Uuid| find(&r["rows"], "user_id", &user.to_string());
    assert_eq!(
        [of(seller), of(manager)].map(|s| (s["revenue"]["value"].as_i64().unwrap(), s["checks"].as_i64().unwrap())),
        [(7_200_000, 3), (2_400_000, 2)]
    );
    assert_eq!(of(owner)["revenue"]["value"], 0);
    let mine = x.get(&format!("/api/v1/pos/receipts?seller={manager}")).await.body;
    assert_eq!(mine["rows"].as_array().unwrap().len(), 3);

    // Исправили табель: 3-го управляющий болел — день продавца. Чек «за месяц» всё ещё пополам: 5-го он работал.
    let sick =
        json!({ "fix": { "kind": "sick", "from": null, "to": null, "reason": "справка" }, "confirmation": pin(PIN) });
    x.ok(&format!("/api/v1/staff/timesheet/{manager}/{t}-03"), sick).await;
    assert_eq!((percent(seller).await, percent(manager).await), (252_000, 36_000));

    // Личные продажи: прошлые чеки не изменились, новому нужен продавец.
    share(Value::Null).await;
    assert_eq!((percent(seller).await, percent(manager).await), (252_000, 36_000));
    x.sql(&format!(
        "UPDATE shift_staff SET ended_at = NULL WHERE user_id = '{seller}' AND started_at::date = '{t}-04';
         UPDATE shifts SET opened_at = now()"
    ))
    .await;
    let text = x
        .refused(
            "/api/v1/pos/checks",
            json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": 1, "discount": 0 }],
                "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] }),
        )
        .await;
    assert!(text.starts_with("Выберите продавца"), "{text}");
    x.sql(&format!("UPDATE shifts SET opened_at = '{t}-03 09:00+05'")).await;

    // Неделимый остаток не теряется.
    let parts: Vec<i64> = sqlx::query_scalar("SELECT share_of(100, k, 3) FROM generate_series(0, 2) k")
        .fetch_all(&x.t.owner)
        .await
        .unwrap();
    assert_eq!(parts, [34, 33, 33]);

    // Месяц закрыт: новая отметка задним числом (второй компьютер) начислений не меняет.
    x.sql(
        "UPDATE shift_staff SET ended_at = started_at + interval '1 hour' WHERE ended_at IS NULL;
           UPDATE shifts SET status = 'closed', closed_at = opened_at + interval '10 hours'",
    )
    .await;
    x.ok(&format!("/api/v1/staff/payroll/months/{t}/close"), confirmed())
        .await;
    x.sql(&format!(
        "INSERT INTO shift_staff (id, tenant_id, shift_id, user_id, started_at, ended_at, confirmed_by)
         SELECT gen_random_uuid(), tenant_id, id, '{manager}', '{t}-04 10:00+05', '{t}-04 20:00+05', 'pin' FROM shifts"
    ))
    .await;
    assert_eq!((percent(seller).await, percent(manager).await), (252_000, 36_000));
    x.t.drop().await;
}

/// Замечание 704: кладовщик работал, но продавать не вправе — доли не получает. Прежние чеки делятся как делились,
/// смена роли прошлых долей не меняет.
#[tokio::test]
async fn shared_sales_only_between_those_who_may_sell() {
    let x = Shop::new().await;
    let [owner, manager, seller] = [RoleCode::Owner, RoleCode::Manager, RoleCode::Seller].map(|r| x.user(r));
    let (m, sku, keeper, role) = (x.last_month(), x.goods(9).await, Uuid::now_v7(), Uuid::now_v7());
    let t = month(m);
    x.sql(&format!(
        "INSERT INTO roles (id, tenant_id, code, name) SELECT '{role}', tenant_id, 'custom', 'Кладовщик' FROM users WHERE id = '{owner}';
         INSERT INTO role_permissions (tenant_id, role_id, permission, require_pin)
         SELECT tenant_id, '{role}', 'stock.products.view', false FROM users WHERE id = '{owner}';
         INSERT INTO users (id, tenant_id, first_name, role_id, pin_hash)
         SELECT '{keeper}', tenant_id, 'Сауле', '{role}', pin_hash FROM users WHERE id = '{owner}'"
    ))
    .await;
    for user in [manager, seller, keeper] {
        x.ok(
            &format!("/api/v1/staff/employees/{user}/schemes"),
            json!({ "id": Uuid::now_v7(), "valid_from": m, "percent_bp": 300, "percent_base": "own", "goods_categories": [] }),
        )
        .await;
    }
    x.ok("/api/v1/core/settings/sales", json!({ "share_by": "day" })).await;

    // Смену открывает тот, кто не продаёт, — отметки на смене у него нет.
    let sells = |on: bool| {
        let sql = if on {
            format!(
                "INSERT INTO role_permissions (tenant_id, role_id, permission, require_pin)
                 SELECT tenant_id, role_id, 'pos.sell', false FROM users WHERE id = '{owner}'"
            )
        } else {
            format!(
                "DELETE FROM role_permissions
                 WHERE permission = 'pos.sell' AND role_id = (SELECT role_id FROM users WHERE id = '{owner}')"
            )
        };
        let x = &x;
        async move { x.sql(&sql).await }
    };
    sells(false).await;
    let state = x.ok("/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(state["staff"], json!([]));
    sells(true).await;

    // 3-го на кассе управляющий и продавец, пробивает чеки владелец; кладовщик вписан в табель 3-го и 6-го.
    x.sql(&format!(
        "UPDATE shifts SET opened_at = '{t}-03 09:00+05';
         INSERT INTO shift_staff (id, tenant_id, shift_id, user_id, started_at, ended_at, confirmed_by)
         SELECT gen_random_uuid(), s.tenant_id, s.id, u::uuid, '{t}-03 10:00+05', '{t}-03 20:00+05', 'pin'
         FROM shifts s, unnest(ARRAY['{manager}', '{seller}']) u;
         INSERT INTO shift_staff (id, tenant_id, shift_id, user_id, started_at, confirmed_by)
         SELECT gen_random_uuid(), tenant_id, id, '{owner}', '{t}-03 09:00+05', 'pin' FROM shifts"
    ))
    .await;
    for day in ["03", "06"] {
        let work = json!({ "fix": { "kind": "work", "from": "10:00", "to": "19:00", "reason": "склад" }, "confirmation": pin(PIN) });
        x.ok(&format!("/api/v1/staff/timesheet/{keeper}/{t}-{day}"), work).await;
    }
    let sold = |qty: i64, day: &'static str, old: bool| {
        let (x, t) = (&x, &t);
        async move {
            let check = x.sell(sku, qty).await["id"].as_str().unwrap().to_owned();
            let rule = if old { ", share_by = 'day'" } else { "" };
            x.sql(&format!(
                "UPDATE pos_checks SET at = '{t}-{day} 12:00+05'{rule} WHERE id = '{check}'"
            ))
            .await;
        }
    };
    let earned = || {
        let x = &x;
        async move {
            let sheet = x.sheet(m).await;
            [manager, seller, keeper].map(|u| {
                let row = find(&sheet["rows"], "user_id", &u.to_string());
                let lines = row["lines"].as_array().unwrap();
                lines.iter().map(|l| l["amount"].as_i64().unwrap()).sum::<i64>()
            })
        }
    };

    // Чек, пробитый до этого правила: 48 000 на троих, по 16 000; 3 % — 480 ₸.
    sold(2, "03", true).await;
    assert_eq!(earned().await, [48_000, 48_000, 48_000]);
    // Новый чек в тот же день: 48 000 на двоих, по 24 000; 3 % — 720 ₸.
    sold(2, "03", false).await;
    assert_eq!(earned().await, [120_000, 120_000, 48_000]);
    // 6-го в табеле один кладовщик: 24 000 делят те, кто отмечен на смене, по 12 000.
    sold(1, "06", false).await;
    assert_eq!(earned().await, [156_000, 156_000, 48_000]);
    // «За месяц»: 24 000 на двоих.
    x.ok("/api/v1/core/settings/sales", json!({ "share_by": "month" }))
        .await;
    sold(1, "06", false).await;
    assert_eq!(earned().await, [192_000, 192_000, 48_000]);

    // Управляющего перевели на склад: то, что он продал, остаётся у него.
    x.sql(&format!("UPDATE users SET role_id = '{role}' WHERE id = '{manager}'"))
        .await;
    assert_eq!(earned().await, [192_000, 192_000, 48_000]);
    x.t.drop().await;
}
