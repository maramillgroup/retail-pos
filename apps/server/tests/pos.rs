//! Касса (В2, ADR-0038): смена → продажа (наличные со сдачей, повторная отправка того же чека) → ручная скидка с PIN →
//! продажа без остатка с PIN сотрудника с правом → возврат по чеку → внесение и изъятие → отложенный чек →
//! закрытие смены с разменом на завтра. Остатки и деньги — сверка с ожидаемым.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@pos.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";
const SELLER_PIN: &str = "6048";

fn user(s: &Seeded, role: RoleCode) -> &seed::SeededUser {
    s.users.iter().find(|u| u.role == role).unwrap()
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

fn pin(p: &str) -> Value {
    json!({ "by": "pin", "pin": p })
}

async fn balance(t: &TestDb, s: &Seeded, sku: Uuid) -> i32 {
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    let r: Option<(i32,)> = sqlx::query_as("SELECT qty FROM stock_balances WHERE sku_id = $1")
        .bind(sku)
        .fetch_optional(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    r.map_or(0, |v| v.0)
}

/// Приёмка: «Ботильоны» 37 × 2, 38 × 3 по 12 000 ₸, продажа 24 000 ₸ — проведён. Возвращает размеры 37 и 38.
async fn receipt(app: &Router, auth: &str) -> (Uuid, Uuid, Value) {
    let refs = get(app, auth, "/api/v1/catalog/references").await.body;
    let find = |list: &str, key: &str, val: &str| {
        id(&refs[list].as_array().unwrap().iter().find(|x| x[key] == val).unwrap()["id"])
    };
    let scale = refs["size_scales"]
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
    let doc = post(
        app,
        auth,
        "/api/v1/stock/receipts",
        json!({ "doc_date": "2026-12-02", "lines": [] }),
    )
    .await;
    let doc_id = id(&doc.body["id"]);
    let p = post(
        app,
        auth,
        &format!("/api/v1/stock/receipts/{doc_id}/products"),
        json!({
            "version": doc.body["version"], "name": "Ботильоны замша", "article": "BT-001", "category_id": find("categories", "name", "Обувь"),
            "type_name": "Ботильоны", "gender": "female", "season": "demi", "unit_cost": 1_200_000, "sale_price": 2_400_000,
            "sizes": [{ "size_value_id": size("37"), "qty": 2 }, { "size_value_id": size("38"), "qty": 3 }]
        }),
    )
    .await;
    assert_eq!(p.status, StatusCode::OK, "{:?}", p.body);
    let posted = post(
        app,
        auth,
        &format!("/api/v1/stock/receipts/{doc_id}/post"),
        json!({ "confirmation": pin(PIN) }),
    )
    .await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    let lines = posted.body["lines"].as_array().unwrap();
    let sku = |l: &str| id(&lines.iter().find(|x| x["size_label"] == l).unwrap()["sku_id"]);
    (sku("37"), sku("38"), refs)
}

#[tokio::test]
async fn shift_sale_return_cash_and_close() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (sku37, sku38, refs) = receipt(&app, &owner).await;
    let reason = |op: &str| {
        id(&refs["reasons"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["operation"] == op && x["name"] != "другое")
            .unwrap()["id"])
    };

    // Смены нет — продажа не проходит; открытие — с наличными на начало, вошедший на смене.
    let st = get(&app, &owner, "/api/v1/pos/state").await;
    assert_eq!(st.status, StatusCode::OK, "{:?}", st.body);
    assert_eq!(st.body["shift"], Value::Null);
    let no_shift = post(&app, &owner, "/api/v1/pos/checks", json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku37, "qty": 1 }], "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] })).await;
    assert_eq!(no_shift.status, StatusCode::UNPROCESSABLE_ENTITY);
    let opened = post(
        &app,
        &owner,
        "/api/v1/pos/shifts/open",
        json!({ "cash_start": 1_000_000 }),
    )
    .await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    assert_eq!(opened.body["shift"]["number"].as_i64(), Some(1));
    assert_eq!(opened.body["staff"].as_array().map(Vec::len), Some(1));
    let again = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(again.status, StatusCode::UNPROCESSABLE_ENTITY);

    // Корзина — расчёт сервера, с остатком.
    let q = post(
        &app,
        &owner,
        "/api/v1/pos/quote",
        json!({ "lines": [{ "sku_id": sku37, "qty": 1 }] }),
    )
    .await;
    assert_eq!(q.status, StatusCode::OK, "{:?}", q.body);
    assert_eq!(
        (q.body["total"].as_i64(), q.body["lines"][0]["stock"].as_i64()),
        (Some(2_400_000), Some(2))
    );

    // Продажа наличными со сдачей; повторная отправка того же чека — тот же чек, остаток не меняется.
    let a = Uuid::now_v7();
    let sale = json!({ "id": a, "lines": [{ "sku_id": sku37, "qty": 1 }], "payments": [{ "method": "cash", "amount": 2_400_000, "cash_given": 3_000_000 }] });
    let c1 = post(&app, &owner, "/api/v1/pos/checks", sale.clone()).await;
    assert_eq!(c1.status, StatusCode::OK, "{:?}", c1.body);
    assert_eq!(
        (c1.body["number"].as_i64(), c1.body["change"].as_i64()),
        (Some(1), Some(600_000))
    );
    let c1b = post(&app, &owner, "/api/v1/pos/checks", sale).await;
    assert_eq!(c1b.body["number"].as_i64(), Some(1));
    assert_eq!(balance(&t, &s, sku37).await, 1);

    // Ручная скидка — только с PIN сотрудника с правом; у продавца права нет.
    let disc = |conf: Value| {
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku38, "qty": 1, "discount": 400_000 }],
            "payments": [{ "method": "card", "amount": 2_000_000, "cash_given": null }], "discount_confirmation": conf })
    };
    let no_pin = post(&app, &owner, "/api/v1/pos/checks", disc(Value::Null)).await;
    assert_eq!(no_pin.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", no_pin.body);
    let sel = user(&s, RoleCode::Seller);
    let by_seller = post(
        &app,
        &owner,
        "/api/v1/pos/checks",
        disc(json!({ "by": "pin", "pin": SELLER_PIN, "user_id": sel.user_id })),
    )
    .await;
    assert_ne!(by_seller.status, StatusCode::OK, "{:?}", by_seller.body);
    let with_pin = post(&app, &owner, "/api/v1/pos/checks", disc(pin(PIN))).await;
    assert_eq!(with_pin.status, StatusCode::OK, "{:?}", with_pin.body);
    assert_eq!(
        (
            with_pin.body["discount_total"].as_i64(),
            with_pin.body["total"].as_i64()
        ),
        (Some(400_000), Some(2_000_000))
    );

    // Продажа без остатка: 37 × 2 при остатке 1 — вопрос, затем PIN владельца; остаток уходит в минус.
    let short = |conf: Value| {
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku37, "qty": 2 }],
            "payments": [{ "method": "card", "amount": 4_800_000, "cash_given": null }], "no_stock_confirmation": conf })
    };
    let ask = post(&app, &owner, "/api/v1/pos/checks", short(Value::Null)).await;
    assert_eq!(ask.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", ask.body);
    assert!(
        ask.body["message"]
            .as_str()
            .unwrap()
            .starts_with("Нет на складе: Ботильоны замша, размер 37"),
        "{:?}",
        ask.body
    );
    let sold = post(&app, &owner, "/api/v1/pos/checks", short(pin(PIN))).await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
    assert_eq!(balance(&t, &s, sku37).await, -1);
    let approved: i64 =
        sqlx::query_scalar("SELECT count(*) FROM pos_check_lines WHERE no_stock_approved_by IS NOT NULL")
            .fetch_one(&t.owner)
            .await
            .unwrap();
    assert_eq!(approved, 1);

    // Возврат по чеку № 1: PIN, причина; деньги — наличными, как продажа; второй раз ту же пару — нельзя.
    // Строка чека знает товар: с неё открывается его карточка (замечание 548).
    let product: Uuid = sqlx::query_scalar("SELECT product_id FROM skus WHERE id = $1")
        .bind(sku37)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(id(&c1.body["lines"][0]["product_id"]), product);
    let line = id(&c1.body["lines"][0]["id"]);
    let ret = |qty: i32| {
        json!({ "id": Uuid::now_v7(), "original_check_id": a, "lines": [{ "line_id": line, "qty": qty }],
            "reason_id": reason("return"), "reason_text": null, "confirmation": pin(PIN) })
    };
    let r1 = post(&app, &owner, "/api/v1/pos/returns", ret(1)).await;
    assert_eq!(r1.status, StatusCode::OK, "{:?}", r1.body);
    assert_eq!(
        (r1.body["kind"].as_str(), r1.body["total"].as_i64()),
        (Some("return"), Some(2_400_000))
    );
    assert_eq!(r1.body["payments"][0]["method"], "cash");
    assert_eq!(balance(&t, &s, sku37).await, 0);
    let r2 = post(&app, &owner, "/api/v1/pos/returns", ret(1)).await;
    assert_eq!(r2.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r2.body);

    // Наличные: 10 000 + 24 000 − 24 000 = 10 000 ₸. Изъять больше — нельзя; внести 5 000, изъять 3 000.
    let op = |kind: &str, amount: i64| {
        json!({ "id": Uuid::now_v7(), "kind": kind, "amount": amount, "reason_id": reason(if kind == "in" { "cash_in" } else { "cash_out" }),
            "staff_id": s.users[0].user_id, "comment": null, "confirmation": pin(PIN) })
    };
    let too_much = post(&app, &owner, "/api/v1/pos/cash-ops", op("out", 2_000_000)).await;
    assert_eq!(too_much.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", too_much.body);
    assert_eq!(
        post(&app, &owner, "/api/v1/pos/cash-ops", op("in", 500_000))
            .await
            .status,
        StatusCode::OK
    );
    let after = post(&app, &owner, "/api/v1/pos/cash-ops", op("out", 300_000)).await;
    assert_eq!(after.status, StatusCode::OK, "{:?}", after.body);
    assert_eq!(after.body["shift"]["cash_now"].as_i64(), Some(1_200_000));

    // 1147: посчитали 11 500 ₸ вместо 12 000 ₸ — недостача 500 ₸, во внесения и изъятия не входит; вернули — излишек.
    let fix = |counted: i64, expected: i64| {
        json!({ "id": Uuid::now_v7(), "counted": counted, "expected": expected, "reason_id": reason("cash_diff"),
            "comment": null, "confirmation": pin(PIN) })
    };
    for wrong in [fix(1_200_000, 1_200_000), fix(1_150_000, 1_000_000), fix(-1, 1_200_000)] {
        let r = post(&app, &owner, "/api/v1/pos/cash-fix", wrong).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    }
    let short = fix(1_150_000, 1_200_000);
    for _ in 0..2 {
        // Ответ потерялся, прислали снова — остаток исправлен один раз.
        let r = post(&app, &owner, "/api/v1/pos/cash-fix", short.clone()).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        assert_eq!(r.body["shift"]["cash_now"].as_i64(), Some(1_150_000));
    }
    let rep = get(&app, &owner, "/api/v1/pos/shifts/current/report").await;
    assert_eq!(
        ["cash_in", "cash_out", "cash_adjusted", "cash_expected"].map(|k| rep.body[k].as_i64()),
        [Some(500_000), Some(300_000), Some(-50_000), Some(1_150_000)]
    );
    let back = post(&app, &owner, "/api/v1/pos/cash-fix", fix(1_200_000, 1_150_000)).await;
    assert_eq!(
        back.body["shift"]["cash_now"].as_i64(),
        Some(1_200_000),
        "{:?}",
        back.body
    );

    // Отложенный чек: без оплаты и без списания; закрыть смену с ним — вопрос.
    let held = post(
        &app,
        &owner,
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku38, "qty": 1 }], "hold": true }),
    )
    .await;
    assert_eq!(
        (held.status, held.body["status"].as_str()),
        (StatusCode::OK, Some("held"))
    );
    assert_eq!(
        get(&app, &owner, "/api/v1/pos/state").await.body["held"]
            .as_array()
            .map(Vec::len),
        Some(1)
    );
    let rep = get(&app, &owner, "/api/v1/pos/shifts/current/report").await;
    assert_eq!(rep.status, StatusCode::OK, "{:?}", rep.body);
    assert_eq!(rep.body["cash_expected"].as_i64(), Some(1_200_000));
    let close = |counted: i64, drop: bool| {
        json!({ "cash_counted": counted, "cash_next": 500_000, "diff_reason_id": null, "diff_comment": null,
            "z_sum": 9_200_000, "z_number": "Z-17", "drop_held": drop })
    };
    let with_held = post(
        &app,
        &owner,
        "/api/v1/pos/shifts/current/close",
        close(1_200_000, false),
    )
    .await;
    assert_eq!(
        with_held.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{:?}",
        with_held.body
    );
    // Расхождение без причины — нельзя.
    let diff = post(&app, &owner, "/api/v1/pos/shifts/current/close", close(1_100_000, true)).await;
    assert_eq!(diff.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", diff.body);
    let closed = post(&app, &owner, "/api/v1/pos/shifts/current/close", close(1_200_000, true)).await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    assert_eq!(
        (
            closed.body["cash_diff"].as_i64(),
            closed.body["shift"]["status"].as_str()
        ),
        (Some(0), Some("closed"))
    );
    // Выручка программы: 24 000 + 20 000 + 48 000 − 24 000 = 68 000; Z-отчёт 92 000 — расхождение показано.
    assert_eq!(
        (closed.body["revenue"].as_i64(), closed.body["z_diff"].as_i64()),
        (Some(6_800_000), Some(2_400_000))
    );
    let st = get(&app, &owner, "/api/v1/pos/state").await;
    assert_eq!(
        (st.body["shift"].clone(), st.body["cash_suggested"].as_i64()),
        (Value::Null, Some(500_000))
    );

    // 355: «Наличные за смену» — продажи наличными со временем чека, возврат — своим чеком, затем «Должно быть в
    // кассе» и «Посчитано при закрытии».
    let shift_id = closed.body["shift"]["id"].as_str().unwrap().to_owned();
    let detail = get(&app, &owner, &format!("/api/v1/pos/shifts/{shift_id}")).await;
    assert_eq!(detail.status, StatusCode::OK, "{:?}", detail.body);
    let cash = detail.body["cash"].as_array().unwrap();
    let what: Vec<String> = cash.iter().map(|m| m["what"].as_str().unwrap().to_owned()).collect();
    let ret_no = r1.body["number"].as_i64().unwrap();
    assert_eq!(
        what,
        vec![
            "Начало смены".to_owned(),
            "Продажи наличными · 1 чек".into(),
            format!("Возврат наличными · чек № {ret_no}\u{2011}В"),
            "Внесение".into(),
            "Изъятие".into(),
            "Исправление остатка".into(),
            "Исправление остатка".into(),
            "Должно быть в кассе".into(),
            "Посчитано при закрытии".into(),
        ]
    );
    assert_eq!(cash[1]["at"], c1.body["at"], "{cash:?}");
    assert_eq!(cash[2]["amount"].as_i64(), Some(-2_400_000));
    assert_eq!(cash[2]["at"], r1.body["at"]);
    let last = &cash[8];
    assert_eq!(
        (
            last["amount"].as_i64(),
            last["reason"].as_str(),
            last["balance"].as_bool()
        ),
        (Some(1_200_000), Some("сходится"), Some(true))
    );

    // «Продано за 30 дней» в списке товаров: 1 + 1 + 2 − возврат 1.
    let goods = get(&app, &owner, "/api/v1/stock/catalog").await;
    assert_eq!(goods.body["rows"][0]["sold_30"].as_i64(), Some(3), "{:?}", goods.body);

    // 274 / 324: «Продажи › Чеки» — продажи и возвраты за сегодня, отбор по типу, номеру и товару; «Финансы › Касса» —
    // смена с выручкой и наличными за вычетом возвратов.
    let list = get(&app, &owner, "/api/v1/pos/receipts").await;
    assert_eq!(list.status, StatusCode::OK, "{:?}", list.body);
    let rows = list.body["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 4, "{rows:?}");
    assert_eq!(
        (list.body["sales_total"].as_i64(), list.body["returns_total"].as_i64()),
        (Some(9_200_000), Some(2_400_000))
    );
    assert_eq!(rows[0]["kind"], "return");
    assert_eq!(rows[0]["items"][0], "Ботильоны замша · 37");
    // Столбцы задачи 4: количество, скидка, смена; прибыль — владельцу, у возврата со знаком минус.
    assert_eq!((rows[0]["qty"].as_i64(), rows[0]["shift"].as_i64()), (Some(1), Some(1)));
    assert!(rows[0]["profit"].as_i64().is_some_and(|p| p < 0), "{:?}", rows[0]);
    let of_sales: i64 = rows
        .iter()
        .filter(|r| r["kind"] == "sale")
        .filter_map(|r| r["discount"].as_i64())
        .sum();
    let profit: i64 = rows.iter().filter_map(|r| r["profit"].as_i64()).sum();
    let only_returns = get(&app, &owner, "/api/v1/pos/receipts?kind=return").await;
    assert_eq!(only_returns.body["rows"].as_array().unwrap().len(), 1);
    // Несколько видов сразу — как без фильтра (ADR-0102).
    let both = get(&app, &owner, "/api/v1/pos/receipts?kind=sale%3Breturn").await;
    assert_eq!(both.body["count"].as_i64(), Some(4));
    // Период — дни чеков по часам магазина, обе границы входят.
    let day: chrono::NaiveDate = sqlx::query_scalar(
        "SELECT (max(c.at) AT TIME ZONE t.timezone)::date FROM pos_checks c JOIN tenants t ON t.id = c.tenant_id GROUP BY t.id",
    )
    .fetch_one(&t.owner)
    .await
    .unwrap();
    let before = day.pred_opt().unwrap();
    let after = day.succ_opt().unwrap();
    for (query, n) in [
        (format!("from={day}"), 4),
        (format!("from={after}"), 0),
        (format!("to={before}"), 0),
        (format!("to={after}"), 4),
    ] {
        let found = get(&app, &owner, &format!("/api/v1/pos/receipts?{query}")).await;
        assert_eq!(found.body["count"].as_i64(), Some(n), "чеки: {query}");
    }
    let bad = get(&app, &owner, "/api/v1/pos/receipts?from=01.12.2026").await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY);
    for (query, n) in [(format!("from={after}"), 0), (format!("to={after}"), 1)] {
        let found = get(&app, &owner, &format!("/api/v1/pos/shifts?{query}")).await;
        assert_eq!(
            (
                found.body["period_count"].as_i64(),
                found.body["rows"].as_array().map(Vec::len)
            ),
            (Some(i64::try_from(n).unwrap()), Some(n)),
            "смены: {query}"
        );
    }
    let by_no = get(&app, &owner, "/api/v1/pos/receipts?q=1&kind=sale").await;
    assert_eq!(by_no.body["rows"].as_array().unwrap().len(), 1, "{:?}", by_no.body);
    let by_name = get(&app, &owner, "/api/v1/pos/receipts?q=%D0%B7%D0%B0%D0%BC%D1%88%D0%B0").await;
    assert_eq!(by_name.body["rows"].as_array().unwrap().len(), 4, "{:?}", by_name.body);
    // «ЗАМША» — те же чеки (замечание 522 к b1.17).
    let upper = get(&app, &owner, "/api/v1/pos/receipts?q=%D0%97%D0%90%D0%9C%D0%A8%D0%90").await;
    assert_eq!(upper.body["rows"].as_array().unwrap().len(), 4, "{:?}", upper.body);
    let one = get(
        &app,
        &owner,
        &format!("/api/v1/pos/receipts/{}", rows[0]["id"].as_str().unwrap()),
    )
    .await;
    assert_eq!(one.status, StatusCode::OK, "{:?}", one.body);
    let shifts = get(&app, &owner, "/api/v1/pos/shifts").await;
    assert_eq!(shifts.status, StatusCode::OK, "{:?}", shifts.body);
    let sh = &shifts.body["rows"][0];
    assert_eq!(
        (
            sh["revenue"].as_i64(),
            sh["cash"].as_i64(),
            sh["cash_diff"].as_i64(),
            sh["status"].as_str()
        ),
        (Some(6_800_000), Some(0), Some(0), Some("closed"))
    );
    assert_eq!(
        (
            sh["checks"].as_i64(),
            sh["avg_check"].as_i64(),
            sh["card"].as_i64(),
            sh["returns"].as_i64()
        ),
        // Средний чек — выручка за вычетом возвратов на три чека (замечание 701).
        (Some(3), Some(2_266_667), Some(6_800_000), Some(2_400_000))
    );
    assert_eq!(
        (sh["discounts"].as_i64(), sh["profit"].as_i64()),
        (Some(of_sales), Some(profit))
    );
    assert_eq!(shifts.body["current"], Value::Null);
    assert_eq!(shifts.body["period_count"].as_i64(), Some(1));
    let events: i64 = sqlx::query_scalar("SELECT count(*) FROM outbox WHERE event = 'pos.check.created'")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(events, 4);
    t.drop().await;
}

/// Замечания к кассе b1.9: 273 — продажа и возврат в истории товара, «Продано за 30 дней» за вычетом возвратов;
/// 275 — чек для возврата по номеру, дате и скану штрихкода; 276 — своя серия номеров у возврата; 272 — смена без
/// Z-отчёта закрывается, Z дописывает владелец (ADR-0040).
/// 1101: ответ на оплату потерялся, а чек изменили и прислали снова — сервер не выдаёт прежний чек за новый. Повтор
/// без изменений — по-прежнему тот же чек.
#[tokio::test]
async fn changed_check_is_not_taken_for_the_posted_one() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (sku37, sku38, refs) = receipt(&app, &owner).await;
    let reason = |op: &str| {
        let list = refs["reasons"].as_array().unwrap();
        id(&list
            .iter()
            .find(|x| x["operation"] == op && x["name"] != "другое")
            .unwrap()["id"])
    };
    let open = json!({ "cash_start": 1_000_000 });
    assert_eq!(
        post(&app, &owner, "/api/v1/pos/shifts/open", open).await.status,
        StatusCode::OK
    );
    let refused = |r: &common::Resp| {
        assert_eq!(
            (r.status, r.body["code"].as_str()),
            (StatusCode::CONFLICT, Some("already_posted")),
            "{:?}",
            r.body
        );
    };

    let a = Uuid::now_v7();
    let one = json!([{ "sku_id": sku37, "qty": 1 }]);
    let two = json!([{ "sku_id": sku37, "qty": 1 }, { "sku_id": sku38, "qty": 1 }]);
    let sale = |lines: &Value, method: &str, amount: i64| json!({ "id": a, "lines": lines, "payments": [{ "method": method, "amount": amount, "cash_given": null }] });
    let first = post(&app, &owner, "/api/v1/pos/checks", sale(&one, "cash", 2_400_000)).await;
    assert_eq!(first.status, StatusCode::OK, "{:?}", first.body);

    let more = post(&app, &owner, "/api/v1/pos/checks", sale(&two, "cash", 4_800_000)).await;
    refused(&more);
    assert_eq!(
        more.body["message"].as_str().unwrap().replace('\u{a0}', " "),
        "Чек № 1 на 24 000 ₸ уже проведён: связь прервалась, но оплата прошла. Изменённое после оплаты в него не вошло"
    );
    // Другой способ оплаты — тоже другой чек; отложить его под тем же номером нельзя.
    refused(&post(&app, &owner, "/api/v1/pos/checks", sale(&one, "card", 2_400_000)).await);
    let hold = |lines: &Value| json!({ "id": a, "lines": lines, "hold": true });
    refused(&post(&app, &owner, "/api/v1/pos/checks", hold(&two)).await);
    let same = post(&app, &owner, "/api/v1/pos/checks", hold(&one)).await;
    assert_eq!(
        (same.status, same.body["status"].as_str()),
        (StatusCode::OK, Some("paid"))
    );
    assert_eq!((balance(&t, &s, sku37).await, balance(&t, &s, sku38).await), (1, 3));

    // Возврат: повтор — тот же, с другим количеством — отказ.
    let b = Uuid::now_v7();
    let pair = json!({ "id": b, "lines": [{ "sku_id": sku38, "qty": 2 }], "payments": [{ "method": "cash", "amount": 4_800_000, "cash_given": null }] });
    let sold = post(&app, &owner, "/api/v1/pos/checks", pair).await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
    let r = Uuid::now_v7();
    let ret = |qty: i32| {
        json!({ "id": r, "original_check_id": b, "lines": [{ "line_id": sold.body["lines"][0]["id"], "qty": qty }],
            "reason_id": reason("return"), "reason_text": null, "confirmation": pin(PIN) })
    };
    let back = post(&app, &owner, "/api/v1/pos/returns", ret(1)).await;
    assert_eq!(back.status, StatusCode::OK, "{:?}", back.body);
    let again = post(&app, &owner, "/api/v1/pos/returns", ret(1)).await;
    assert_eq!(again.body["number"], back.body["number"]);
    refused(&post(&app, &owner, "/api/v1/pos/returns", ret(2)).await);
    assert_eq!(balance(&t, &s, sku38).await, 2);

    // Изъятие: повтор проходит, хотя наличных осталось меньше суммы; другая сумма — отказ.
    let c = Uuid::now_v7();
    let out = |amount: i64| {
        json!({ "id": c, "kind": "out", "amount": amount, "reason_id": reason("cash_out"), "staff_id": s.users[0].user_id,
            "comment": null, "confirmation": pin(PIN) })
    };
    // 10 000 + 24 000 + 48 000 − 24 000 = 58 000 ₸.
    let took = post(&app, &owner, "/api/v1/pos/cash-ops", out(4_000_000)).await;
    assert_eq!(took.status, StatusCode::OK, "{:?}", took.body);
    let retry = post(&app, &owner, "/api/v1/pos/cash-ops", out(4_000_000)).await;
    assert_eq!(retry.status, StatusCode::OK, "{:?}", retry.body);
    assert_eq!(retry.body["shift"]["cash_now"].as_i64(), Some(1_800_000));
    refused(&post(&app, &owner, "/api/v1/pos/cash-ops", out(1_000_000)).await);
}

#[tokio::test]
async fn history_search_return_series_and_late_z() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (sku37, _, refs) = receipt(&app, &owner).await;
    let reason = id(&refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "return" && x["name"] != "другое")
        .unwrap()["id"]);
    post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    let a = Uuid::now_v7();
    let sale = post(&app, &owner, "/api/v1/pos/checks", json!({ "id": a, "lines": [{ "sku_id": sku37, "qty": 1 }], "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] })).await;
    assert_eq!(sale.status, StatusCode::OK, "{:?}", sale.body);
    let number = sale.body["number"].as_i64().unwrap();

    // 275: по номеру, по дате, по штрихкоду чека.
    let by_no = get(&app, &owner, &format!("/api/v1/pos/checks/search?number={number}")).await;
    assert_eq!(by_no.body.as_array().map(Vec::len), Some(1), "{:?}", by_no.body);
    // Замечание 842: «5» находит и чек 5‑1 (компьютер 5), и чек 2‑5; «5‑» — только чеки компьютера 5; пусто — последние чеки.
    for (typed, n, found) in [
        (5, 5_000_001, true),
        (5, 2_000_005, true),
        (5, 2_000_051, true),
        (5, 2_000_001, false),
        (5_000_000, 5_000_001, true),
        (5_000_000, 2_000_005, false),
        (5_000_001, 5_000_012, true),
    ] {
        let starts: bool = sqlx::query_scalar("SELECT number_starts($1, $2)")
            .bind(n)
            .bind(typed)
            .fetch_one(&t.owner)
            .await
            .unwrap();
        assert_eq!(starts, found, "набрано {typed}, номер {n}");
    }
    let recent = get(&app, &owner, "/api/v1/pos/checks/search").await;
    assert_eq!(recent.body.as_array().map(Vec::len), Some(1), "{:?}", recent.body);
    // Касса телефона (ADR-0145): в строке чека — первый товар с размером, в товарах — артикулы; возврат предлагается, пока есть что вернуть.
    let first = recent.body[0]["first"].as_str().unwrap().to_owned();
    let line0 = &sale.body["lines"][0];
    assert!(!line0["article"].as_str().unwrap().is_empty(), "{line0:?}");
    assert!(line0.get("factory_article").is_some(), "{line0:?}");
    assert_eq!(
        first,
        format!(
            "{} · {}",
            line0["name"].as_str().unwrap(),
            line0["size_label"].as_str().unwrap()
        )
    );
    assert_eq!(recent.body[0]["returnable"], json!(true));
    // Дата чека — по времени магазина (Алматы), а не UTC: вечером по UTC там уже завтра.
    let today: chrono::NaiveDate =
        sqlx::query_scalar("SELECT (now() AT TIME ZONE timezone)::date FROM tenants WHERE id = $1")
            .bind(s.tenant_id)
            .fetch_one(&t.owner)
            .await
            .unwrap();
    let by_date = get(&app, &owner, &format!("/api/v1/pos/checks/search?date={today}")).await;
    assert!(!by_date.body.as_array().unwrap().is_empty(), "{:?}", by_date.body);
    let code = format!("99{number:010}");
    let scanned = get(&app, &owner, &format!("/api/v1/pos/checks/by-code/{code}")).await;
    assert_eq!(scanned.body["id"], json!(a), "{:?}", scanned.body);

    // 276: возврат — своя серия, № 1.
    let line = id(&sale.body["lines"][0]["id"]);
    let ret = post(&app, &owner, "/api/v1/pos/returns", json!({ "id": Uuid::now_v7(), "original_check_id": a, "lines": [{ "line_id": line, "qty": 1 }], "reason_id": reason, "reason_text": null, "confirmation": pin(PIN) })).await;
    assert_eq!(ret.status, StatusCode::OK, "{:?}", ret.body);
    assert_eq!(ret.body["number"].as_i64(), Some(1));
    let after = get(&app, &owner, "/api/v1/pos/checks/search").await;
    let sold = after
        .body
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == json!(a))
        .unwrap()
        .clone();
    assert_eq!(sold["returnable"], json!(false), "{sold:?}");

    // 273: история товара — продажа и возврат; «Продано за 30 дней» = 0.
    let card_id: Uuid = sqlx::query_scalar("SELECT product_id FROM skus WHERE id = $1")
        .bind(sku37)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    let h = get(&app, &owner, &format!("/api/v1/stock/products/{card_id}/history")).await;
    let titles: Vec<&str> = h
        .body
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|e| e["title"].as_str())
        .collect();
    assert!(titles.contains(&"Продажа") && titles.contains(&"Возврат"), "{titles:?}");
    let card = get(&app, &owner, &format!("/api/v1/stock/products/{card_id}/card")).await;
    let size = card.body["sizes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|z| z["sku_id"] == json!(sku37))
        .unwrap()
        .clone();
    assert_eq!(size["sold_30"].as_i64(), Some(0), "{size:?}");

    // 272: закрытие без Z — можно; Z дописывает владелец, расхождение с выручкой пересчитано.
    let closed = post(&app, &owner, "/api/v1/pos/shifts/current/close", json!({ "cash_counted": 0, "cash_next": 0, "diff_reason_id": null, "diff_comment": null, "z_sum": null, "z_number": null, "drop_held": false })).await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    assert_eq!(closed.body["z_sum"], Value::Null);
    let shift = id(&closed.body["shift"]["id"]);
    let z = post(
        &app,
        &owner,
        &format!("/api/v1/pos/shifts/{shift}/z"),
        json!({ "z_sum": 100, "z_number": "Z-1" }),
    )
    .await;
    assert_eq!(z.status, StatusCode::OK, "{:?}", z.body);
    assert_eq!(
        (z.body["z_sum"].as_i64(), z.body["z_diff"].as_i64()),
        (Some(100), Some(100))
    );
    t.drop().await;
}

/// Касса по макету (ADR-0041): бейдж → сотрудник без изменений, сотрудники бейджем при открытии смены; «Оплата» в
/// истории (284); возвраты в чеке продажи (287); ручная скидка процентом — сумму считает сервер (278); «Другое» в
/// причинах возврата, расхождения и кассовых операций — со своим текстом (286).
#[tokio::test]
async fn mockup_staff_pay_column_linked_returns_percent_and_other() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let sel = user(&s, RoleCode::Seller);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (sku37, sku38, refs) = receipt(&app, &owner).await;
    let other = |op: &str| {
        id(&refs["reasons"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["operation"] == op && x["name"] == "другое")
            .unwrap_or_else(|| panic!("нет «другое» для {op}"))["id"])
    };

    // Бейдж → имя, ничего не меняется; чужой код — ошибка.
    let badge = json!({ "by": "badge", "code": sel.badge });
    let who = post(
        &app,
        &owner,
        "/api/v1/pos/staff/identify",
        json!({ "confirmation": badge }),
    )
    .await;
    assert_eq!(who.status, StatusCode::OK, "{:?}", who.body);
    assert_eq!(who.body["user_id"], json!(sel.user_id));
    let bad = post(
        &app,
        &owner,
        "/api/v1/pos/staff/identify",
        json!({ "confirmation": { "by": "badge", "code": "B00000000000" } }),
    )
    .await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", bad.body);

    // Открытие смены с продавцом по бейджу — оба на смене.
    let opened = post(
        &app,
        &owner,
        "/api/v1/pos/shifts/open",
        json!({ "cash_start": 0, "staff": [badge] }),
    )
    .await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    assert_eq!(opened.body["staff"].as_array().map(Vec::len), Some(2));

    // 278: 10 % от 24 000 ₸ — 2 400 ₸, считает сервер; больше 100 % — нельзя.
    let q = post(
        &app,
        &owner,
        "/api/v1/pos/quote",
        json!({ "lines": [{ "sku_id": sku37, "qty": 1, "discount_bp": 1000 }] }),
    )
    .await;
    assert_eq!(q.status, StatusCode::OK, "{:?}", q.body);
    assert_eq!(q.body["lines"][0]["discount"].as_i64(), Some(240_000));
    let over = post(
        &app,
        &owner,
        "/api/v1/pos/quote",
        json!({ "lines": [{ "sku_id": sku37, "qty": 1, "discount_bp": 10_001 }] }),
    )
    .await;
    assert_eq!(over.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", over.body);

    // 317: двое на смене — без продавца продажа не проходит; отложить чек — можно.
    let a = Uuid::now_v7();
    let no_seller = post(
        &app,
        &owner,
        "/api/v1/pos/checks",
        json!({ "id": a, "lines": [{ "sku_id": sku37, "qty": 1 }],
        "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] }),
    )
    .await;
    assert_eq!(
        no_seller.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{:?}",
        no_seller.body
    );
    assert_eq!(
        no_seller.body["message"],
        "Выберите продавца: на смене несколько сотрудников"
    );
    let held = post(&app, &owner, "/api/v1/pos/checks", json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku37, "qty": 2 }, { "sku_id": sku38, "qty": 1 }], "hold": true })).await;
    assert_eq!(held.status, StatusCode::OK, "{:?}", held.body);
    // 323: «позиции» — строки чека, как «Позиций» в чеке: 2, а не 3 пары.
    let st = get(&app, &owner, "/api/v1/pos/state").await;
    assert_eq!(st.body["held"][0]["items"].as_i64(), Some(2), "{:?}", st.body);

    // Смешанная оплата — «mixed» в истории (284); продавец — из тех, кто на смене.
    let sale = post(&app, &owner, "/api/v1/pos/checks", json!({ "id": a, "seller_id": sel.user_id, "lines": [{ "sku_id": sku37, "qty": 1 }, { "sku_id": sku38, "qty": 1 }],
        "payments": [{ "method": "cash", "amount": 1_000_000, "cash_given": null }, { "method": "card", "amount": 3_800_000, "cash_given": null }] })).await;
    assert_eq!(sale.status, StatusCode::OK, "{:?}", sale.body);
    let list = get(&app, &owner, "/api/v1/pos/checks").await;
    assert_eq!(list.body[0]["pay"], "mixed", "{:?}", list.body);

    // Прибыль чеков и смен — только с правом «прибыль»: продавцу сервер её не отдаёт.
    let (_, seller) = sign_in(&app, EMAIL, PASSWORD, sel.user_id, &sel.temporary_pin, SELLER_PIN).await;
    let mine = get(&app, &seller, "/api/v1/pos/receipts").await;
    if mine.status == StatusCode::OK {
        for r in mine.body["rows"].as_array().unwrap() {
            assert_eq!(r["profit"], Value::Null, "{r:?}");
        }
    }
    let full = get(&app, &owner, "/api/v1/pos/receipts").await;
    assert_eq!(
        full.body["rows"][0]["profit"].as_i64(),
        Some(4_800_000 - 2 * 1_200_000),
        "{:?}",
        full.body
    );

    // 286: «Другое» без текста — нельзя; с текстом — возврат; 287: возврат виден в чеке продажи.
    let line = id(&sale.body["lines"][0]["id"]);
    let ret = |text: Value| {
        json!({ "id": Uuid::now_v7(), "original_check_id": a, "lines": [{ "line_id": line, "qty": 1 }],
            "reason_id": other("return"), "reason_text": text, "confirmation": pin(PIN) })
    };
    let no_text = post(&app, &owner, "/api/v1/pos/returns", ret(Value::Null)).await;
    assert_eq!(no_text.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", no_text.body);
    let r = post(&app, &owner, "/api/v1/pos/returns", ret(json!("не подошёл подъём"))).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let view = get(&app, &owner, &format!("/api/v1/pos/checks/{a}")).await;
    assert_eq!(view.body["returns"][0]["id"], r.body["id"], "{:?}", view.body);

    // 286: внесение с «Другое» — только с примечанием.
    let op = |comment: Value| json!({ "id": Uuid::now_v7(), "kind": "in", "amount": 100_000, "reason_id": other("cash_in"), "comment": comment, "confirmation": pin(PIN) });
    assert_eq!(
        post(&app, &owner, "/api/v1/pos/cash-ops", op(Value::Null)).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        post(&app, &owner, "/api/v1/pos/cash-ops", op(json!("размен из сейфа")))
            .await
            .status,
        StatusCode::OK
    );

    // 286: расхождение с «Другое» — только со своим текстом.
    let close = |comment: Value| {
        json!({ "cash_counted": 0, "cash_next": 0, "diff_reason_id": other("cash_diff"), "diff_comment": comment,
            "z_sum": null, "z_number": null, "drop_held": true })
    };
    let c1 = post(&app, &owner, "/api/v1/pos/shifts/current/close", close(Value::Null)).await;
    assert_eq!(c1.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", c1.body);
    let c2 = post(
        &app,
        &owner,
        "/api/v1/pos/shifts/current/close",
        close(json!("пересчёт утром")),
    )
    .await;
    assert_eq!(c2.status, StatusCode::OK, "{:?}", c2.body);
    t.drop().await;
}

/// ADR-0040 п. 3 (замечание 229): миграция убирает пустой размер без движений (с журналом), размеры с движениями
/// остаются.
#[tokio::test]
async fn unused_sizes_are_removed_by_migration() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (sku37, _, _) = receipt(&app, &owner).await;
    let product: Uuid = sqlx::query_scalar("SELECT product_id FROM skus WHERE id = $1")
        .bind(sku37)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    // Пустой размер 40 — как от старого удалённого черновика.
    let empty = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO skus (id, tenant_id, product_id, size_value_id) SELECT $1, tenant_id, product_id, NULL FROM skus WHERE id = $2",
    )
    .bind(empty)
    .bind(sku37)
    .execute(&t.owner)
    .await
    .unwrap();
    sqlx::raw_sql(include_str!(
        "../../../crates/modules/pos/migrations/140003_drop_unused_sizes.up.sql"
    ))
    .execute(&t.owner)
    .await
    .unwrap();
    let left: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM skus WHERE product_id = $1")
        .bind(product)
        .fetch_all(&t.owner)
        .await
        .unwrap();
    assert!(!left.contains(&empty) && left.contains(&sku37), "{left:?}");
    let logged: i64 =
        sqlx::query_scalar("SELECT count(*) FROM audit_log WHERE entity_id = $1 AND diff->>'removed_sku_id' = $2")
            .bind(product)
            .bind(empty.to_string())
            .fetch_one(&t.owner)
            .await
            .unwrap();
    assert_eq!(logged, 1);
    // 320: в истории товара — «Система» и почему размер пропал.
    let h = get(&app, &owner, &format!("/api/v1/stock/products/{product}/history")).await;
    let ev = h
        .body
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["author"] == "Система")
        .cloned();
    assert!(
        // 403: словами для сотрудника, без служебного текста журнала.
        ev.as_ref()
            .is_some_and(|e| e["comment"] == "убран пустой размер: по нему не было приёмок и продаж"),
        "{:?}",
        h.body
    );
    t.drop().await;
}

/// Замечания 424, 434 (ADR-0054): скидка и продажа без остатка подтверждаются заранее — неверный PIN-код и сотрудник без
/// права ничего не применяют, верный пропускает чек без PIN-кода. 435: отложенный чек хранит скидку и продавца.
/// 429: кто не на смене, чек не проведёт.
#[tokio::test]
async fn approvals_held_check_and_cashier_on_shift() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let sel = user(&s, RoleCode::Seller);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (sku37, sku38, _) = receipt(&app, &owner).await;
    let badge = json!({ "by": "badge", "code": sel.badge });
    let opened = post(
        &app,
        &owner,
        "/api/v1/pos/shifts/open",
        json!({ "cash_start": 0, "staff": [badge] }),
    )
    .await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    let approve = |check: Uuid, kind: &str, sku: Uuid, qty: i32, discount: i64, conf: Value| json!({ "check_id": check, "kind": kind, "lines": [{ "sku_id": sku, "qty": qty, "discount": discount }], "confirmation": conf });
    let path = "/api/v1/pos/approvals";

    // Неверный PIN-код и бейдж сотрудника без права — отказ, чек со скидкой не проходит.
    let a = Uuid::now_v7();
    let wrong = post(
        &app,
        &owner,
        path,
        approve(a, "discount", sku38, 1, 400_000, pin("0000")),
    )
    .await;
    assert_eq!(
        (wrong.status, wrong.body["code"].as_str()),
        (StatusCode::UNPROCESSABLE_ENTITY, Some("wrong_pin")),
        "{:?}",
        wrong.body
    );
    let no_right = post(
        &app,
        &owner,
        path,
        approve(a, "discount", sku38, 1, 400_000, badge.clone()),
    )
    .await;
    assert_eq!(no_right.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", no_right.body);
    let check = |id: Uuid, sku: Uuid, qty: i32, discount: i64, hold: bool| {
        let pays = if hold {
            json!([])
        } else {
            json!([{ "method": "card", "amount": 2_400_000 * i64::from(qty) - discount, "cash_given": null }])
        };
        json!({ "id": id, "seller_id": sel.user_id, "lines": [{ "sku_id": sku, "qty": qty, "discount": discount }],
            "payments": pays, "hold": hold })
    };
    let refused = post(&app, &owner, "/api/v1/pos/checks", check(a, sku38, 1, 400_000, false)).await;
    assert_eq!(refused.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", refused.body);

    // Верный PIN-код; чек отложен и продолжен: скидка и продавец те же, кассир — кто набрал.
    let ok = post(&app, &owner, path, approve(a, "discount", sku38, 1, 400_000, pin(PIN))).await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    let held = post(&app, &owner, "/api/v1/pos/checks", check(a, sku38, 1, 400_000, true)).await;
    assert_eq!(held.status, StatusCode::OK, "{:?}", held.body);
    let st = get(&app, &owner, "/api/v1/pos/state").await;
    assert_eq!(
        st.body["held"][0]["cashier"], opened.body["shift"]["opened_by"],
        "{:?}",
        st.body
    );
    let view = get(&app, &owner, &format!("/api/v1/pos/checks/{a}")).await;
    assert_eq!(
        (
            view.body["lines"][0]["discount"].as_i64(),
            view.body["seller_id"].clone()
        ),
        (Some(400_000), json!(sel.user_id)),
        "{:?}",
        view.body
    );
    // Скидка больше подтверждённой — снова подтверждение; отложенный чек при отказе не пропадает.
    let more = post(&app, &owner, "/api/v1/pos/checks", check(a, sku38, 1, 500_000, false)).await;
    assert_eq!(more.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", more.body);
    let st = get(&app, &owner, "/api/v1/pos/state").await;
    assert_eq!(st.body["held"].as_array().map(Vec::len), Some(1));
    let paid = post(&app, &owner, "/api/v1/pos/checks", check(a, sku38, 1, 400_000, false)).await;
    assert_eq!(paid.status, StatusCode::OK, "{:?}", paid.body);
    let st = get(&app, &owner, "/api/v1/pos/state").await;
    assert_eq!(st.body["held"].as_array().map(Vec::len), Some(0));

    // Без остатка: 37 × 3 при остатке 2 — подтверждение действует только на показанное количество.
    let b = Uuid::now_v7();
    let ok = post(&app, &owner, path, approve(b, "no_stock", sku37, 3, 0, pin(PIN))).await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    let changed = post(&app, &owner, "/api/v1/pos/checks", check(b, sku37, 4, 0, false)).await;
    assert_eq!(changed.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", changed.body);
    // Чужой чек этим подтверждением не проходит.
    let other = post(
        &app,
        &owner,
        "/api/v1/pos/checks",
        check(Uuid::now_v7(), sku37, 3, 0, false),
    )
    .await;
    assert_eq!(other.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", other.body);
    let sold = post(&app, &owner, "/api/v1/pos/checks", check(b, sku37, 3, 0, false)).await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
    assert_eq!(balance(&t, &s, sku37).await, -1);

    // 429: владелец закончил работу — чек не проводит, но набранное отложить может; отметился — продаёт.
    let end = post(
        &app,
        &owner,
        &format!("/api/v1/pos/staff/{}/end", o.user_id),
        json!({ "confirmation": pin(PIN) }),
    )
    .await;
    assert_eq!(end.status, StatusCode::OK, "{:?}", end.body);
    let c = Uuid::now_v7();
    let off = post(&app, &owner, "/api/v1/pos/checks", check(c, sku38, 1, 0, false)).await;
    assert_eq!(off.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", off.body);
    assert!(
        off.body["message"].as_str().unwrap().starts_with("Отметьтесь на смене"),
        "{:?}",
        off.body
    );
    let hold = post(&app, &owner, "/api/v1/pos/checks", check(c, sku38, 1, 0, true)).await;
    assert_eq!(hold.status, StatusCode::OK, "{:?}", hold.body);
    // 118 (ADR-0061): программу закрыли с набранным чеком — откладывает вошедший следующим, а имя и время — набравшего.
    // Неизвестный сотрудник и время из будущего — вошедший и сейчас.
    let mut late = check(c, sku38, 1, 0, true);
    late["typed_by"] = json!(sel.user_id);
    late["typed_at"] = json!("2026-01-05T06:07:08Z");
    let held_by = async |body: Value| {
        let r = post(&app, &owner, "/api/v1/pos/checks", body).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let st = get(&app, &owner, "/api/v1/pos/state").await;
        let list = st.body["held"].as_array().unwrap().clone();
        list.into_iter().find(|h| h["id"] == json!(c)).unwrap()
    };
    let typed = held_by(late.clone()).await;
    assert_ne!(typed["cashier"], opened.body["shift"]["opened_by"], "{typed:?}");
    assert!(
        typed["at"].as_str().unwrap().starts_with("2026-01-05T06:07:08"),
        "{typed:?}"
    );
    late["typed_by"] = json!(Uuid::now_v7());
    late["typed_at"] = json!("2999-01-01T00:00:00Z");
    let typed = held_by(late).await;
    assert_eq!(typed["cashier"], opened.body["shift"]["opened_by"], "{typed:?}");
    assert!(!typed["at"].as_str().unwrap().starts_with("2999"), "{typed:?}");
    let on = post(&app, &owner, "/api/v1/pos/staff", json!({ "confirmation": pin(PIN) })).await;
    assert_eq!(on.status, StatusCode::OK, "{:?}", on.body);
    let sold = post(&app, &owner, "/api/v1/pos/checks", check(c, sku38, 1, 0, false)).await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);

    // 435: продавец закончил работу — чек откладывается, продавца выберут заново.
    let end = post(
        &app,
        &owner,
        &format!("/api/v1/pos/staff/{}/end", sel.user_id),
        json!({ "confirmation": pin(PIN) }),
    )
    .await;
    assert_eq!(end.status, StatusCode::OK, "{:?}", end.body);
    let gone = post(
        &app,
        &owner,
        "/api/v1/pos/checks",
        check(Uuid::now_v7(), sku38, 1, 0, true),
    )
    .await;
    assert_eq!(
        (gone.status, gone.body["seller_id"].clone()),
        (StatusCode::OK, Value::Null),
        "{:?}",
        gone.body
    );
    t.drop().await;
}

/// 417: возврат чека со смешанной оплатой — суммы по способам заранее, на карту не больше оплаченного картой; 428:
/// продавец возврата — из исходного чека; 420: «История» чека; 427: «Оставлено на размен» и «Изъято при закрытии».
#[tokio::test]
async fn mixed_return_seller_history_and_cash_left() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let sel = user(&s, RoleCode::Seller);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (sku37, _, refs) = receipt(&app, &owner).await;
    let reason = id(&refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "return" && x["name"] != "другое")
        .unwrap()["id"]);
    let badge = json!({ "by": "badge", "code": sel.badge });
    let opened = post(
        &app,
        &owner,
        "/api/v1/pos/shifts/open",
        json!({ "cash_start": 0, "staff": [badge] }),
    )
    .await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    // 2 × 24 000 ₸: наличными 18 000, картой 30 000.
    let a = Uuid::now_v7();
    let sale = post(&app, &owner, "/api/v1/pos/checks", json!({ "id": a, "seller_id": sel.user_id, "lines": [{ "sku_id": sku37, "qty": 2 }],
        "payments": [{ "method": "cash", "amount": 1_800_000, "cash_given": null }, { "method": "card", "amount": 3_000_000, "cash_given": null }] })).await;
    assert_eq!(sale.status, StatusCode::OK, "{:?}", sale.body);
    let line = id(&sale.body["lines"][0]["id"]);
    let lines = json!([{ "line_id": line, "qty": 1 }]);
    // Первая пара — 24 000 ₸ на карту; вторая — 6 000 ₸ на карту (больше картой не платили) и 18 000 ₸ наличными.
    for (cash, card) in [(0, 2_400_000), (1_800_000, 600_000)] {
        let q = post(
            &app,
            &owner,
            "/api/v1/pos/returns/quote",
            json!({ "original_check_id": a, "lines": lines }),
        )
        .await;
        assert_eq!(
            (q.body["cash"].as_i64(), q.body["card"].as_i64()),
            (Some(cash), Some(card)),
            "{:?}",
            q.body
        );
        let r = post(
            &app,
            &owner,
            "/api/v1/pos/returns",
            json!({ "id": Uuid::now_v7(), "original_check_id": a, "lines": lines,
            "reason_id": reason, "reason_text": null, "confirmation": pin(PIN) }),
        )
        .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let paid = |m: &str| {
            r.body["payments"]
                .as_array()
                .unwrap()
                .iter()
                .find(|p| p["method"] == m)
                .and_then(|p| p["amount"].as_i64())
                .unwrap_or(0)
        };
        assert_eq!((paid("cash"), paid("card")), (cash, card), "{:?}", r.body);
        assert_eq!(r.body["seller_id"], json!(sel.user_id), "{:?}", r.body);
    }

    // «История»: продажа, № фискального чека, печать копии из кассы и из карточки.
    let copy = post(&app, &owner, &format!("/api/v1/pos/checks/{a}/printed"), json!({})).await;
    assert_eq!(copy.status, StatusCode::NO_CONTENT, "{:?}", copy.body);
    let fiscal = post(
        &app,
        &owner,
        &format!("/api/v1/pos/checks/{a}/fiscal"),
        json!({ "fiscal_number": "184527" }),
    )
    .await;
    assert_eq!(fiscal.status, StatusCode::OK, "{:?}", fiscal.body);
    let copy = post(&app, &owner, &format!("/api/v1/pos/receipts/{a}/printed"), json!({})).await;
    assert_eq!(copy.status, StatusCode::NO_CONTENT, "{:?}", copy.body);
    let view = get(&app, &owner, &format!("/api/v1/pos/receipts/{a}")).await;
    let history: Vec<(&str, Option<&str>)> = view.body["history"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| (e["action"].as_str().unwrap(), e["comment"].as_str()))
        .collect();
    assert_eq!(
        history,
        vec![
            ("sale", None),
            ("copy", None),
            ("fiscal", Some("№ 184527")),
            ("copy", None)
        ]
    );

    // Закрытие: посчитано 5 000 ₸ (излишек), на размен 2 000 — изъято 3 000.
    let diff = id(&refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "cash_diff" && x["name"] != "другое")
        .unwrap()["id"]);
    let closed = post(
        &app,
        &owner,
        "/api/v1/pos/shifts/current/close",
        json!({ "cash_counted": 500_000, "cash_next": 200_000, "diff_reason_id": diff,
        "diff_comment": null, "z_sum": null, "z_number": null, "drop_held": false }),
    )
    .await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    let shift = closed.body["shift"]["id"].as_str().unwrap().to_owned();
    let d = get(&app, &owner, &format!("/api/v1/pos/shifts/{shift}")).await;
    assert_eq!(
        (d.body["cash_next"].as_i64(), d.body["cash_taken"].as_i64()),
        (Some(200_000), Some(300_000)),
        "{:?}",
        d.body
    );

    // Прежние возвраты без продавца — миграция 140005 берёт его из исходного чека, с журналом.
    sqlx::query("UPDATE pos_checks SET seller_id = NULL WHERE kind = 'return'")
        .execute(&t.owner)
        .await
        .unwrap();
    let mut tx = t.owner.begin().await.unwrap();
    sqlx::raw_sql(include_str!(
        "../../../crates/modules/pos/migrations/140005_return_seller.up.sql"
    ))
    .execute(&mut *tx)
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let fixed: i64 = sqlx::query_scalar("SELECT count(*) FROM pos_checks WHERE kind = 'return' AND seller_id = $1")
        .bind(sel.user_id)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(fixed, 2);
    t.drop().await;
}

/// Вопросы 111, 115, 116 (ADR-0055): предел скидки — у того, кто подтверждает. Управляющий — до 10 %, продавец — после
/// разрешения в его карточке; проверяет сервер и заранее, и вместе с чеком.
#[tokio::test]
async fn discount_limit_of_the_employee_who_confirms() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let (man, sel) = (user(&s, RoleCode::Manager), user(&s, RoleCode::Seller));
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (_, sku38, _) = receipt(&app, &owner).await;
    let opened = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    let badge = |code: &str| json!({ "by": "badge", "code": code });
    let approve = async |check: Uuid, qty: i32, discount: i64, by: Value| {
        let body = json!({ "check_id": check, "kind": "discount", "confirmation": by,
            "lines": [{ "sku_id": sku38, "qty": qty, "discount": discount }] });
        post(&app, &owner, "/api/v1/pos/approvals", body).await
    };
    let sell = async |check: Uuid, qty: i32, discount: i64, by: Value| {
        let sum = 2_400_000 * i64::from(qty) - discount;
        let body = json!({ "id": check, "lines": [{ "sku_id": sku38, "qty": qty, "discount": discount }],
            "payments": [{ "method": "card", "amount": sum, "cash_given": null }], "discount_confirmation": by });
        post(&app, &owner, "/api/v1/pos/checks", body).await
    };

    // Управляющий: ровно 10 % — можно, больше — отказ с его пределом, и заранее, и вместе с чеком.
    let a = Uuid::now_v7();
    let over = approve(a, 1, 240_100, badge(&man.badge)).await;
    assert_eq!(over.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", over.body);
    assert!(
        over.body["message"].as_str().unwrap().contains("до 10 %"),
        "{:?}",
        over.body
    );
    let over = sell(a, 1, 240_100, badge(&man.badge)).await;
    assert_eq!(over.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", over.body);
    // Две пары — 480 000; убрали одну, та же сумма стала 20 % — согласие больше не действует.
    let ok = approve(a, 2, 480_000, badge(&man.badge)).await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    let fewer = sell(a, 1, 480_000, Value::Null).await;
    assert_eq!(fewer.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", fewer.body);
    assert!(
        fewer.body["message"]
            .as_str()
            .unwrap()
            .contains("Подтвердите скидку ещё раз"),
        "{:?}",
        fewer.body
    );
    let ok = approve(a, 1, 240_000, badge(&man.badge)).await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    let paid = sell(a, 1, 240_000, Value::Null).await;
    assert_eq!(paid.status, StatusCode::OK, "{:?}", paid.body);

    // Касса узнаёт до подтверждения, какой предел нужен скидке и какой он у каждого.
    let body = json!({ "lines": [{ "sku_id": sku38, "qty": 1, "discount": 240_000 }] });
    let q = post(&app, &owner, "/api/v1/pos/quote", body).await;
    assert_eq!(q.body["lines"][0]["manual_bp"], 1000, "{:?}", q.body);
    let people = get(&app, &owner, "/api/v1/auth/confirmers").await.body;
    let max = |id: Uuid| {
        let all = people.as_array().unwrap();
        all.iter().find(|p| p["user_id"] == json!(id)).unwrap()["discount_max_bp"].clone()
    };
    assert_eq!(max(sel.user_id), Value::Null);
    assert_eq!(max(o.user_id), json!(10_000));

    // Продавец: скидка выключена; владелец разрешил ему 5 % — действует сразу.
    let b = Uuid::now_v7();
    let off = approve(b, 1, 100_000, badge(&sel.badge)).await;
    assert_eq!(off.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", off.body);
    let card = get(&app, &owner, &format!("/api/v1/staff/employees/{}", sel.user_id)).await;
    let body = json!({ "first_name": "Татьяна", "role_id": card.body["employee"]["role_id"], "discount_max_bp": 500 });
    let saved = post(&app, &owner, &format!("/api/v1/staff/employees/{}", sel.user_id), body).await;
    assert_eq!(saved.status, StatusCode::NO_CONTENT, "{:?}", saved.body);
    let over = approve(b, 1, 130_000, badge(&sel.badge)).await;
    assert_eq!(over.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", over.body);
    let paid = sell(b, 1, 120_000, badge(&sel.badge)).await;
    assert_eq!(paid.status, StatusCode::OK, "{:?}", paid.body);

    // Владелец — как раньше, без предела.
    let paid = sell(Uuid::now_v7(), 1, 1_200_000, pin(PIN)).await;
    assert_eq!(paid.status, StatusCode::OK, "{:?}", paid.body);
    t.drop().await;
}

/// Код «Удаления товара из чека» не обойти через отложенный чек и закрытие смены (замечание 618); наличных на возврат
/// не хватает — видно до подтверждения и с суммами (замечание 619).
#[tokio::test]
async fn removal_code_covers_held_checks_and_return_knows_the_till() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (_, sku38, refs) = receipt(&app, &owner).await;
    let open = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    let hold = async |id: Uuid, qty: i32| {
        let body = json!({ "id": id, "lines": [{ "sku_id": sku38, "qty": qty }], "payments": [], "hold": true });
        let r = post(&app, &owner, "/api/v1/pos/checks", body).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    };
    let delete = async |id: Uuid, c: Value| {
        let path = format!("/api/v1/pos/checks/{id}/delete-held");
        post(&app, &owner, &path, json!({ "confirmation": c })).await.status
    };
    let remove = async |id: Uuid, qty: i32| {
        let body = json!({ "check_id": id, "sku_id": sku38, "qty": qty, "confirmation": pin(PIN) });
        let r = post(&app, &owner, "/api/v1/pos/removed-lines", body).await;
        assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    };

    // У роли владельца PIN-код для этого выключен — удаляется сразу.
    let code_needed = async |on: bool| {
        sqlx::query("UPDATE role_permissions SET require_pin = $1 WHERE permission = 'pos.line.remove'")
            .bind(on)
            .execute(&t.owner)
            .await
            .unwrap();
    };
    code_needed(false).await;
    let a = Uuid::now_v7();
    hold(a, 1).await;
    assert_eq!(delete(a, Value::Null).await, StatusCode::NO_CONTENT);

    code_needed(true).await;
    hold(a, 2).await;
    assert_eq!(delete(a, Value::Null).await, StatusCode::PRECONDITION_REQUIRED);
    assert_eq!(delete(a, pin("0000")).await, StatusCode::UNPROCESSABLE_ENTITY);
    // Убрали с кодом одну пару из двух — чек всё ещё не пуст; отложили снова — прежнее подтверждение не в счёт.
    remove(a, 1).await;
    assert_eq!(delete(a, Value::Null).await, StatusCode::PRECONDITION_REQUIRED);
    hold(a, 1).await;
    assert_eq!(delete(a, Value::Null).await, StatusCode::PRECONDITION_REQUIRED);
    // Убрали с кодом всё — пустой отложенный чек удаляется сам.
    remove(a, 1).await;
    assert_eq!(delete(a, Value::Null).await, StatusCode::NO_CONTENT);
    hold(a, 1).await;
    assert_eq!(delete(a, pin(PIN)).await, StatusCode::NO_CONTENT);
    let by: Option<String> = sqlx::query_scalar(
        "SELECT diff ->> 'approved_by' FROM audit_log WHERE entity_id = $1 AND diff ? 'held_deleted' ORDER BY at DESC LIMIT 1",
    )
    .bind(a)
    .fetch_one(&t.owner)
    .await
    .unwrap();
    assert_eq!(by, Some(o.user_id.to_string()));

    // Возврат наличными, когда деньги из кассы изъяли.
    let sold = post(
        &app,
        &owner,
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku38, "qty": 1 }],
                "payments": [{ "method": "cash", "amount": 2_400_000, "cash_given": 2_400_000 }] }),
    )
    .await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
    let reason = |op: &str| {
        refs["reasons"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["operation"] == op && x["name"] != "другое" && x["name"] != "аванс или зарплата")
            .unwrap()["id"]
            .clone()
    };
    let lines = json!([{ "line_id": sold.body["lines"][0]["id"], "qty": 1 }]);
    let quote = async || {
        let body = json!({ "original_check_id": sold.body["id"], "lines": lines });
        post(&app, &owner, "/api/v1/pos/returns/quote", body).await.body
    };
    assert_eq!(quote().await["in_till"], 2_400_000);
    let out = post(
        &app,
        &owner,
        "/api/v1/pos/cash-ops",
        json!({ "id": Uuid::now_v7(), "kind": "out", "amount": 2_000_000, "reason_id": reason("cash_out"),
                "comment": null, "confirmation": pin(PIN) }),
    )
    .await;
    assert_eq!(out.status, StatusCode::OK, "{:?}", out.body);
    let q = quote().await;
    assert_eq!((&q["in_till"], &q["cash"]), (&json!(400_000), &json!(2_400_000)), "{q}");
    let refused = post(
        &app,
        &owner,
        "/api/v1/pos/returns",
        json!({ "id": Uuid::now_v7(), "original_check_id": sold.body["id"], "lines": lines, "reason_id": reason("return"),
                "reason_text": null, "confirmation": pin(PIN) }),
    )
    .await;
    assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY);
    let text = refused.body.to_string();
    assert!(text.contains("4\u{a0}000") && text.contains("24\u{a0}000"), "{text}");

    // Смена удаляет отложенные чеки — тоже с кодом.
    hold(Uuid::now_v7(), 1).await;
    let close = |c: Value| {
        json!({ "cash_counted": 400_000, "cash_next": 0, "diff_reason_id": null, "diff_comment": null, "z_sum": null,
                "z_number": null, "drop_held": true, "confirmation": c })
    };
    let path = "/api/v1/pos/shifts/current/close";
    assert_eq!(
        post(&app, &owner, path, close(Value::Null)).await.status,
        StatusCode::PRECONDITION_REQUIRED
    );
    let closed = post(&app, &owner, path, close(pin(PIN))).await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    t.drop().await;
}

/// 1012: чеков и приёмок больше одной порции — суммы и число по всем, строки догружаются без пропусков и повторов.
#[tokio::test]
async fn long_lists_come_in_portions_with_full_totals() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (sku37, _, _) = receipt(&app, &owner).await;
    let opened = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    let sale = json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku37, "qty": 1 }],
        "payments": [{ "method": "cash", "amount": 2_400_000, "cash_given": null }] });
    let sold = post(&app, &owner, "/api/v1/pos/checks", sale).await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);

    // Ещё 600 чеков раньше: каждый третий — картой; и 520 приёмок в черновиках.
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    sqlx::query(
        "WITH n AS (SELECT c.*, i, gen_random_uuid() AS new_id FROM pos_checks c, generate_series(1, 600) i),
              c AS (INSERT INTO pos_checks (id, tenant_id, store_id, shift_id, device_id, kind, number, at, status, cashier_id,
                                            seller_id, subtotal, discount_total, total, currency)
                    SELECT new_id, tenant_id, store_id, shift_id, device_id, kind, number + i, at - i * interval '1 minute',
                           status, cashier_id, seller_id, 100000, 1000, 99000, currency FROM n)
         INSERT INTO pos_check_payments (id, tenant_id, check_id, method, amount)
         SELECT gen_random_uuid(), tenant_id, new_id, CASE WHEN i % 3 = 0 THEN 'card' ELSE 'cash' END, 99000 FROM n",
    )
    .execute(&mut *tx)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO documents (id, tenant_id, store_id, doc_type, number, doc_date, status, currency, created_by)
         SELECT gen_random_uuid(), tenant_id, store_id, doc_type, number + i, doc_date - i, 'draft', currency, created_by
         FROM documents, generate_series(1, 520) i WHERE doc_type = 'receipt'",
    )
    .execute(&mut *tx)
    .await
    .unwrap();
    tx.commit().await.unwrap();

    let int = |v: &Value, key: &str| v[key].as_i64().unwrap();
    let path = "/api/v1/pos/receipts";
    let first = get(&app, &owner, path).await.body;
    assert_eq!(
        ["count", "sales_count", "returns_count", "sales_total", "discount_total"].map(|k| int(&first, k)),
        [601, 601, 0, 2_400_000 + 600 * 99_000, 600 * 1_000]
    );
    let rest = get(&app, &owner, &format!("{path}?offset=500")).await.body;
    let ids = |v: &Value| -> Vec<Uuid> { v["rows"].as_array().unwrap().iter().map(|r| id(&r["id"])).collect() };
    assert_eq!((ids(&first).len(), ids(&rest).len()), (500, 101));
    let all: std::collections::HashSet<Uuid> = ids(&first).into_iter().chain(ids(&rest)).collect();
    assert_eq!(all.len(), 601);
    // Способ оплаты отбирается по всем чекам, а не среди последних.
    let card = get(&app, &owner, &format!("{path}?pay=card")).await.body;
    assert_eq!(
        (int(&card, "count"), int(&card, "sales_total"), ids(&card).len()),
        (200, 200 * 99_000, 200)
    );

    let path = "/api/v1/stock/receipts";
    let first = get(&app, &owner, path).await.body;
    let rest = get(&app, &owner, &format!("{path}?offset=500")).await.body;
    assert_eq!((int(&first, "count"), int(&rest, "count")), (521, 521));
    assert_eq!((ids(&first).len(), ids(&rest).len()), (500, 21));
    assert!(ids(&rest).iter().all(|x| !ids(&first).contains(x)));
    t.drop().await;
}

/// ADR-0119: возврат выше своего предела разрешает другой сотрудник; запрещённое действие не проходит и с чужим кодом.
#[tokio::test]
async fn return_limit_and_denied_action() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let (o, sel) = (user(&s, RoleCode::Owner), user(&s, RoleCode::Seller));
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (_, sku38, refs) = receipt(&app, &owner).await;
    let (_, seller) = sign_in(&app, EMAIL, PASSWORD, sel.user_id, &sel.temporary_pin, SELLER_PIN).await;
    let open = post(&app, &seller, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    let sold = post(
        &app,
        &seller,
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku38, "qty": 1 }],
                "payments": [{ "method": "cash", "amount": 2_400_000, "cash_given": 2_400_000 }] }),
    )
    .await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
    let reason = |op: &str| {
        let list = refs["reasons"].as_array().unwrap();
        let fits = |x: &&Value| x["operation"] == op && x["name"] != "другое" && x["name"] != "аванс или зарплата";
        list.iter().find(fits).unwrap()["id"].clone()
    };
    let give = async |right: &str, mode: &str, max: Value| {
        let body = json!({ "code": right, "mode": mode, "max": max });
        let path = format!("/api/v1/staff/employees/{}/rights", sel.user_id);
        let r = post(&app, &owner, &path, body).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    };
    let by = |who: Uuid, code: &str| json!({ "by": "pin", "pin": code, "user_id": who });

    // Изъятие запрещено продавцу — код владельца не помогает.
    give("pos.cash_out", "deny", Value::Null).await;
    let body = json!({ "id": Uuid::now_v7(), "kind": "out", "amount": 100, "reason_id": reason("cash_out"),
        "comment": null, "confirmation": by(o.user_id, PIN) });
    let out = post(&app, &seller, "/api/v1/pos/cash-ops", body.clone()).await;
    assert_eq!(out.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", out.body);
    give("pos.cash_out", "ask", Value::Null).await;
    let out = post(&app, &seller, "/api/v1/pos/cash-ops", body).await;
    assert_eq!(out.status, StatusCode::OK, "{:?}", out.body);
    sqlx::query("DELETE FROM cash_operations")
        .execute(&t.owner)
        .await
        .unwrap();

    // Предел возврата 10 000 ₸, возвращают 24 000 ₸.
    give("pos.return", "allow", json!(1_000_000)).await;
    let back = async |c: Value| {
        let body = json!({ "id": Uuid::now_v7(), "original_check_id": sold.body["id"],
            "lines": [{ "line_id": sold.body["lines"][0]["id"], "qty": 1 }], "reason_id": reason("return"),
            "reason_text": null, "confirmation": c });
        post(&app, &seller, "/api/v1/pos/returns", body).await
    };
    let own = back(by(sel.user_id, SELLER_PIN)).await;
    assert_eq!(own.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", own.body);
    assert!(own.body.to_string().contains("10\u{a0}000"), "{:?}", own.body);
    let ok = back(by(o.user_id, PIN)).await;
    assert_eq!(ok.status, StatusCode::OK, "{:?}", ok.body);
    t.drop().await;
}

/// 1002, 1029: подтверждение ручной скидки выключено — скидка записывается и чек проходит.
#[tokio::test]
async fn discount_without_confirmation_when_it_is_off() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (sku37, _, _) = receipt(&app, &owner).await;
    let opened = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    sqlx::query("UPDATE roles SET discount_pin = false")
        .execute(&t.owner)
        .await
        .unwrap();

    let check = Uuid::now_v7();
    let ok = post(
        &app,
        &owner,
        "/api/v1/pos/approvals",
        json!({ "check_id": check, "kind": "discount", "lines": [{ "sku_id": sku37, "qty": 1, "discount": 400_000 }], "confirmation": pin("") }),
    )
    .await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    let paid = post(
        &app,
        &owner,
        "/api/v1/pos/checks",
        json!({ "id": check, "lines": [{ "sku_id": sku37, "qty": 1, "discount": 400_000 }],
            "payments": [{ "method": "card", "amount": 2_000_000, "cash_given": null }] }),
    )
    .await;
    assert_eq!(paid.status, StatusCode::OK, "{:?}", paid.body);
    // 1029: кода не спрашивали — история чека его и не показывает.
    let view = get(&app, &owner, &format!("/api/v1/pos/checks/{check}")).await.body;
    assert_eq!(view["history"][0]["confirmed_by"], "none", "{:?}", view["history"]);
    t.drop().await;
}

/// ADR-0142: до размера, заданного роли, скидка проходит без кода; больше — с кодом. Товара в чеке стало меньше, и доля
/// скидки выросла — код нужен снова.
#[tokio::test]
async fn small_discount_goes_without_the_code() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let sel = user(&s, RoleCode::Seller);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (_, seller) = sign_in(&app, EMAIL, PASSWORD, sel.user_id, &sel.temporary_pin, "5937").await;
    let (sku, _, _) = receipt(&app, &owner).await;
    let opened = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    // Продавец — на своём устройстве, с отдельной кассой и своей сменой (ADR-0141).
    sqlx::query("UPDATE devices SET own_till = true")
        .execute(&t.owner)
        .await
        .unwrap();
    let opened = post(&app, &seller, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    sqlx::query("UPDATE roles SET discount_free_bp = 1000")
        .execute(&t.owner)
        .await
        .unwrap();
    let me = get(&app, &owner, "/api/v1/auth/me").await.body;
    assert_eq!(me["discount_free_bp"], 1000, "{me}");

    // Пара — 24 000 ₸: 2 400 ₸ — ровно 10 %.
    let approve = async |who: &str, check: Uuid, qty: i32, discount: i64, by: Value| {
        let body = json!({ "check_id": check, "kind": "discount", "confirmation": by,
            "lines": [{ "sku_id": sku, "qty": qty, "discount": discount }] });
        post(&app, who, "/api/v1/pos/approvals", body).await
    };
    let check = Uuid::now_v7();
    let more = approve(&owner, check, 1, 250_000, pin("")).await;
    assert_eq!(more.body["code"], "confirm_required", "{:?}", more.body);
    let ok = approve(&owner, check, 1, 240_000, pin("")).await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    // У продавца права нет: размер роли его не заменяет.
    let foreign = approve(&seller, check, 1, 100_000, pin("")).await;
    assert_eq!(foreign.body["code"], "confirm_required", "{:?}", foreign.body);

    let two = Uuid::now_v7();
    let ok = approve(&owner, two, 2, 480_000, pin("")).await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    let sell = async |check: Uuid, discount: i64| {
        let body = json!({ "id": check, "lines": [{ "sku_id": sku, "qty": 1, "discount": discount }],
            "payments": [{ "method": "card", "amount": 2_400_000 - discount, "cash_given": null }] });
        post(&app, &owner, "/api/v1/pos/checks", body).await
    };
    let refused = sell(two, 480_000).await;
    assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", refused.body);
    let paid = sell(check, 240_000).await;
    assert_eq!(paid.status, StatusCode::OK, "{:?}", paid.body);
    t.drop().await;
}

/// ADR-0142: скидки ставятся сразу, код — один на все скидки чека, перед оплатой; без него сервер чек не проводит.
#[tokio::test]
async fn one_code_confirms_all_discounts_of_the_check() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (one, two, _) = receipt(&app, &owner).await;
    let opened = post(&app, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);

    let check = Uuid::now_v7();
    let cart = |a: i64, b: i64| json!([{ "sku_id": one, "qty": 1, "discount": a }, { "sku_id": two, "qty": 1, "discount": b }]);
    let waits = async |lines: Value| {
        let q = post(
            &app,
            &owner,
            "/api/v1/pos/quote",
            json!({ "check_id": check, "lines": lines }),
        )
        .await;
        assert_eq!(q.status, StatusCode::OK, "{:?}", q.body);
        [0, 1].map(|i| q.body["lines"][i]["confirm"].as_bool().unwrap())
    };
    let sell = async |lines: Value, off: i64| {
        let body = json!({ "id": check, "lines": lines,
            "payments": [{ "method": "card", "amount": 4_800_000 - off, "cash_given": null }] });
        post(&app, &owner, "/api/v1/pos/checks", body).await
    };
    assert_eq!(waits(cart(0, 0)).await, [false, false]);
    assert_eq!(waits(cart(240_000, 480_000)).await, [true, true]);
    let refused = sell(cart(240_000, 480_000), 720_000).await;
    assert_eq!(refused.body["code"], "confirm_required", "{:?}", refused.body);

    let ok = post(
        &app,
        &owner,
        "/api/v1/pos/approvals",
        json!({ "check_id": check, "kind": "discount", "lines": cart(240_000, 480_000), "confirmation": pin(PIN) }),
    )
    .await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    assert_eq!(waits(cart(240_000, 480_000)).await, [false, false]);
    // Одну скидку увеличили после подтверждения — ждёт только она; уменьшили — подтверждение прежнее.
    assert_eq!(waits(cart(250_000, 480_000)).await, [true, false]);
    assert_eq!(waits(cart(100_000, 480_000)).await, [false, false]);
    let refused = sell(cart(250_000, 480_000), 730_000).await;
    assert_eq!(refused.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", refused.body);

    // До размера, заданного роли, код не нужен и подтверждать заранее нечего.
    sqlx::query("UPDATE roles SET discount_free_bp = 1000")
        .execute(&t.owner)
        .await
        .unwrap();
    let small = Uuid::now_v7();
    let body = json!({ "id": small, "lines": [{ "sku_id": one, "qty": 1, "discount": 240_000 }],
        "payments": [{ "method": "card", "amount": 2_160_000, "cash_given": null }] });
    let paid = post(&app, &owner, "/api/v1/pos/checks", body).await;
    assert_eq!(paid.status, StatusCode::OK, "{:?}", paid.body);
    let paid = sell(cart(240_000, 480_000), 720_000).await;
    assert_eq!(paid.status, StatusCode::OK, "{:?}", paid.body);
    t.drop().await;
}

/// 1144: наличные на начало не вводят — остаток прошлой смены этой кассы, у первой смены 0; вошедший, которого нет на
/// смене, отмечается без PIN-кода, другой сотрудник — только со своим подтверждением (ADR-0113).
#[tokio::test]
async fn shift_starts_with_the_cash_left_and_marks_who_is_logged_in() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let (device, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let me = get(&app, &owner, "/api/v1/auth/me").await.body;
    assert_eq!(me["own_device"], json!(false));

    let first = post(&app, &owner, "/api/v1/pos/shifts/open", json!({})).await;
    assert_eq!(first.status, StatusCode::OK, "{:?}", first.body);
    assert_eq!(first.body["shift"]["cash_start"], json!(0));
    let reason: Uuid =
        sqlx::query_scalar("SELECT id FROM reasons WHERE operation = 'cash_in' AND name <> 'другое' LIMIT 1")
            .fetch_one(&t.owner)
            .await
            .unwrap();
    let put = json!({ "id": Uuid::now_v7(), "kind": "in", "amount": 1_500_000, "reason_id": reason, "comment": null,
        "confirmation": { "by": "pin", "pin": PIN } });
    let put = post(&app, &owner, "/api/v1/pos/cash-ops", put).await;
    assert_eq!(put.status, StatusCode::OK, "{:?}", put.body);
    let close = json!({ "cash_counted": 1_500_000, "cash_next": 1_000_000, "diff_reason_id": null, "diff_comment": null,
        "z_sum": null, "z_number": null });
    let closed = post(&app, &owner, "/api/v1/pos/shifts/current/close", close).await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);

    // Смену открывает продавец: владельца на ней нет.
    let sel = user(&s, RoleCode::Seller);
    let entered = call(
        &app,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", &device)],
        Some(json!({ "user_id": sel.user_id, "pin": sel.temporary_pin })),
    )
    .await;
    let seller = format!("Bearer {}", entered.body["session_token"].as_str().unwrap());
    let own = json!({ "current_pin": sel.temporary_pin, "new_pin": SELLER_PIN });
    post(&app, &seller, "/api/v1/auth/pin/change", own).await;
    let second = post(&app, &seller, "/api/v1/pos/shifts/open", json!({})).await;
    assert_eq!(second.status, StatusCode::OK, "{:?}", second.body);
    assert_eq!(second.body["shift"]["cash_start"], json!(1_000_000));
    assert_eq!(second.body["staff"].as_array().map(Vec::len), Some(1));
    let marked = post(&app, &owner, "/api/v1/pos/staff", json!({})).await;
    assert_eq!(marked.status, StatusCode::OK, "{:?}", marked.body);
    assert_eq!(marked.body["staff"].as_array().map(Vec::len), Some(2));
    let by: String =
        sqlx::query_scalar("SELECT confirmed_by FROM audit_log WHERE entity = 'shift_staff' ORDER BY at DESC LIMIT 1")
            .fetch_one(&t.owner)
            .await
            .unwrap();
    assert_eq!(by, "none");
    let again = post(&app, &owner, "/api/v1/pos/staff", json!({})).await;
    assert_eq!(again.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", again.body);
    // Со смены — только с подтверждением (ADR-0098), и узнать сотрудника без него нельзя.
    for path in [
        format!("/api/v1/pos/staff/{}/end", o.user_id),
        "/api/v1/pos/staff/identify".to_owned(),
    ] {
        let r = post(&app, &owner, &path, json!({})).await;
        assert_eq!(r.body["code"], "confirm_required", "{path}: {:?}", r.body);
    }
    t.drop().await;
}

/// 1008: открыты смены двух компьютеров — «В кассе наличными» показывает кассу этого, как в «Расходах».
#[tokio::test]
async fn cash_in_till_is_of_this_computer() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = user(&s, RoleCode::Owner);
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let opened = post(
        &app,
        &owner,
        "/api/v1/pos/shifts/open",
        json!({ "cash_start": 700_000 }),
    )
    .await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    // Второй компьютер, с отдельной кассой, открыл смену позже.
    let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
    sqlx::query(
        "WITH d AS (INSERT INTO devices SELECT (jsonb_populate_record(d, jsonb_build_object(
                        'id', gen_random_uuid(), 'receipt_series', 'ZZ', 'number', 77, 'own_till', true))).* FROM devices d LIMIT 1 RETURNING id)
         INSERT INTO shifts (id, tenant_id, store_id, device_id, number, opened_at, opened_by, cash_start, status, own_till)
         SELECT gen_random_uuid(), tenant_id, store_id, d.id, number + 1, opened_at + interval '1 minute', opened_by, 100, 'open', true
         FROM shifts, d",
    )
    .execute(&mut *tx)
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let list = get(&app, &owner, "/api/v1/pos/shifts").await.body;
    assert_eq!(list["rows"].as_array().map(Vec::len), Some(2));
    assert_eq!(
        (list["cash_now"].as_i64(), list["current"]["id"].clone()),
        (Some(700_000), opened.body["shift"]["id"].clone())
    );
    // «Расходы»: своя касса — без номера смены; своя закрыта — касса открытой на другом компьютере и её номер
    // (замечание 1027); закрыты обе — пусто.
    let till = async || {
        let v = get(&app, &owner, "/api/v1/money/expenses").await.body;
        (v["cash_now"].as_i64(), v["cash_shift"].as_i64())
    };
    let own = opened.body["shift"]["number"].as_i64().unwrap();
    let close = async |number: i64| {
        let mut tx = t.db.tenant_tx(s.tenant_id).await.unwrap();
        sqlx::query("UPDATE shifts SET status = 'closed', closed_at = now() WHERE number = $1")
            .bind(i32::try_from(number).unwrap())
            .execute(&mut *tx)
            .await
            .unwrap();
        tx.commit().await.unwrap();
    };
    assert_eq!(till().await, (Some(700_000), None));
    close(own).await;
    assert_eq!(till().await, (Some(100), Some(own + 1)));
    close(own + 1).await;
    assert_eq!(till().await, (None, None));
    t.drop().await;
}

/// 900 (ADR-0098): со смены каждый уходит сам, своим PIN-кодом или бейджем, кто бы ни вошёл; другого снимает только
/// сотрудник с правом и своим кодом. Без кода — никогда.
#[tokio::test]
async fn everyone_leaves_the_shift_with_own_code() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let (o, sel) = (user(&s, RoleCode::Owner), user(&s, RoleCode::Seller));
    sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let (_, seller) = sign_in(&app, EMAIL, PASSWORD, sel.user_id, &sel.temporary_pin, SELLER_PIN).await;
    let by = |user: Uuid, code: &str| json!({ "confirmation": { "by": "pin", "user_id": user, "pin": code } });
    let badge = |code: &str| json!({ "confirmation": { "by": "badge", "code": code } });
    let end = async |who: Uuid, body: Value| post(&app, &seller, &format!("/api/v1/pos/staff/{who}/end"), body).await;

    // Касса продавца: на смене оба, вошёл продавец.
    let open = post(&app, &seller, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    let join = async |body: Value| {
        let r = post(&app, &seller, "/api/v1/pos/staff", body).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    };
    join(by(o.user_id, PIN)).await;

    // Владельца продавец не снимет: без кода, своим кодом, своим бейджем, чужим кодом наугад.
    assert_eq!(
        end(o.user_id, by(o.user_id, "")).await.status,
        StatusCode::PRECONDITION_REQUIRED
    );
    for body in [by(sel.user_id, SELLER_PIN), badge(&sel.badge)] {
        let r = end(o.user_id, body).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
        assert!(
            r.body["message"]
                .as_str()
                .unwrap()
                .starts_with("Со смены сотрудник уходит сам"),
            "{:?}",
            r.body
        );
    }
    assert_eq!(
        end(o.user_id, by(o.user_id, "0000")).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let st = get(&app, &seller, "/api/v1/pos/state").await;
    assert_eq!(st.body["staff"].as_array().map(Vec::len), Some(2));

    // Сам — своим кодом, хотя вошёл другой; продавца снимает владелец своим кодом.
    let own = end(o.user_id, by(o.user_id, PIN)).await;
    assert_eq!(own.status, StatusCode::OK, "{:?}", own.body);
    // 903: последний уходит только вместе с закрытием смены — и сам, и когда его снимает другой.
    let last = async |who: Uuid, body: Value| {
        let r = end(who, body).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
        let text = r.body["message"].as_str().unwrap().to_owned();
        assert!(text.starts_with("На смене больше никого нет"), "{text}");
    };
    last(sel.user_id, by(sel.user_id, SELLER_PIN)).await;
    last(sel.user_id, by(o.user_id, PIN)).await;
    join(by(o.user_id, PIN)).await;
    let other = end(sel.user_id, by(o.user_id, PIN)).await;
    assert_eq!(other.status, StatusCode::OK, "{:?}", other.body);
    assert_eq!(other.body["staff"].as_array().map(Vec::len), Some(1));
    // Продавец — сам, бейджем.
    join(by(sel.user_id, SELLER_PIN)).await;
    let own = end(sel.user_id, badge(&sel.badge)).await;
    assert_eq!(own.status, StatusCode::OK, "{:?}", own.body);

    // В журнале — кто снял и чем подтвердил.
    let log: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT diff ->> 'user_id', diff ->> 'ended_by', confirmed_by::text FROM audit_log
         WHERE entity = 'shift_staff' AND diff ? 'ended' ORDER BY at",
    )
    .fetch_all(&t.owner)
    .await
    .unwrap();
    let (o, sel) = (o.user_id.to_string(), sel.user_id.to_string());
    let id = |s: &str| s.parse::<Uuid>().unwrap();
    let line = |a: &str, b: &str, c: &str| (a.to_owned(), b.to_owned(), c.to_owned());
    assert_eq!(
        log,
        [line(&o, &o, "pin"), line(&sel, &o, "pin"), line(&sel, &sel, "badge")]
    );
    // Уходят двое разом: один ушёл, второй остался последним. Закрытие смены заканчивает его работу.
    join(by(id(&sel), SELLER_PIN)).await;
    let (a, b) = tokio::join!(end(id(&o), by(id(&o), PIN)), end(id(&sel), by(id(&sel), SELLER_PIN)));
    let mut got = [a.status, b.status];
    got.sort();
    assert_eq!(got, [StatusCode::OK, StatusCode::UNPROCESSABLE_ENTITY]);
    let body = json!({ "cash_counted": 0, "cash_next": 0, "diff_reason_id": null, "diff_comment": null, "z_sum": null,
        "z_number": null, "drop_held": false, "confirmation": pin(SELLER_PIN) });
    let closed = post(&app, &seller, "/api/v1/pos/shifts/current/close", body).await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    let on: i64 = sqlx::query_scalar("SELECT count(*) FROM shift_staff WHERE ended_at IS NULL")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(on, 0);
    t.drop().await;
}

/// ADR-0128: «На смене» — одна отметка для всех. Есть право продавать — сотрудник сразу и в открытой кассе; нет — просто на
/// смене. Последний в кассе закрывает её, кладовщик остаётся.
#[tokio::test]
async fn one_mark_for_everyone_and_the_till_only_for_sellers() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let (o, m, sel) = (
        user(&s, RoleCode::Owner),
        user(&s, RoleCode::Manager),
        user(&s, RoleCode::Seller),
    );
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    sign_in(&app, EMAIL, PASSWORD, sel.user_id, &sel.temporary_pin, SELLER_PIN).await;
    // Марина — кладовщик: продавать нельзя.
    sqlx::query("DELETE FROM role_permissions p USING users u WHERE p.role_id = u.role_id AND u.id = $1 AND p.permission = 'pos.sell'")
        .bind(m.user_id)
        .execute(&t.owner)
        .await
        .unwrap();
    let by = |user: Uuid, code: &str| json!({ "confirmation": { "by": "pin", "user_id": user, "pin": code } });
    let badge = |code: &str| json!({ "confirmation": { "by": "badge", "code": code } });
    let add = async |body: Value| post(&app, &owner, "/api/v1/pos/duty", body).await;
    let end = async |who: Uuid, body: Value| post(&app, &owner, &format!("/api/v1/pos/duty/{who}/end"), body).await;
    let names = |r: &common::Resp| -> Vec<Uuid> {
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body["people"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| id(&p["user_id"]))
            .collect()
    };
    let till = async || -> Vec<Uuid> {
        sqlx::query_scalar("SELECT user_id FROM shift_staff WHERE ended_at IS NULL ORDER BY started_at")
            .fetch_all(&t.owner)
            .await
            .unwrap()
    };

    // Касса закрыта: на смене могут быть и продавец, и кладовщик; второй раз — отказ.
    assert_eq!(names(&add(badge(&sel.badge)).await), [sel.user_id]);
    assert_eq!(names(&add(badge(&m.badge)).await), [sel.user_id, m.user_id]);
    let twice = add(by(sel.user_id, SELLER_PIN)).await;
    assert_eq!(twice.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", twice.body);
    assert!(till().await.is_empty());
    let came: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT started_at FROM duty_marks WHERE user_id = $1")
            .bind(sel.user_id)
            .fetch_one(&t.owner)
            .await
            .unwrap();

    // Кассу открыли: продавец в ней сам, кладовщик — нет; время продавца — с прихода, одной отметкой.
    let open = post(&app, &owner, "/api/v1/pos/shifts/open", json!({})).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    let mut on = till().await;
    on.sort();
    let mut want = [o.user_id, sel.user_id];
    want.sort();
    assert_eq!(on, want);
    let st = get(&app, &owner, "/api/v1/pos/duty").await;
    assert_eq!(names(&st), [sel.user_id, m.user_id, o.user_id]);
    let marks: Vec<(chrono::DateTime<chrono::Utc>, bool)> =
        sqlx::query_as("SELECT started_at, ended_at IS NULL FROM work_marks WHERE user_id = $1")
            .bind(sel.user_id)
            .fetch_all(&t.owner)
            .await
            .unwrap();
    assert_eq!(marks, [(came, true)]);

    // Закончил — отметка закрыта; пришёл снова при открытой кассе — сразу в кассе.
    assert_eq!(
        end(sel.user_id, json!({})).await.status,
        StatusCode::PRECONDITION_REQUIRED
    );
    assert_eq!(
        names(&end(sel.user_id, by(sel.user_id, SELLER_PIN)).await),
        [m.user_id, o.user_id]
    );
    add(badge(&sel.badge)).await;
    assert_eq!(till().await.len(), 2);
    end(sel.user_id, badge(&sel.badge)).await;

    // Последний в кассе — только с её закрытием, хотя на смене ещё кладовщик.
    let st = get(&app, &owner, "/api/v1/pos/duty").await;
    let last = |r: &common::Resp, who: Uuid| {
        r.body["people"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| id(&p["user_id"]) == who)
            .unwrap()["closes_till"]
            .clone()
    };
    assert_eq!(last(&st, o.user_id), json!(true));
    assert_eq!(last(&st, m.user_id), json!(false));
    let r = end(o.user_id, by(o.user_id, PIN)).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    let body = json!({ "cash_counted": 0, "cash_next": 0, "diff_reason_id": null, "diff_comment": null, "z_sum": null,
        "z_number": null, "drop_held": false, "confirmation": pin(PIN) });
    let closed = post(&app, &owner, "/api/v1/pos/shifts/current/close", body).await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    let st = get(&app, &owner, "/api/v1/pos/duty").await;
    assert_eq!(names(&st), [m.user_id]);

    // «Сотрудники» и «Главная» видят кладовщика на смене; чужую отметку снимает только сотрудник с правом.
    let home = get(&app, &owner, "/api/v1/home").await;
    assert_eq!(home.status, StatusCode::OK, "{:?}", home.body);
    assert!(
        home.body.to_string().contains(&m.user_id.to_string()),
        "{:?}",
        home.body
    );
    let r = end(m.user_id, by(sel.user_id, SELLER_PIN)).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    assert!(names(&end(m.user_id, by(o.user_id, PIN)).await).is_empty());

    // Забыли закончить: вне кассы отметка заканчивается в полночь, назавтра отмечаются заново.
    add(badge(&m.badge)).await;
    sqlx::raw_sql(
        "DELETE FROM duty_marks WHERE ended_at IS NOT NULL; UPDATE duty_marks SET started_at = now() - interval '1 day'",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    assert!(names(&get(&app, &owner, "/api/v1/pos/duty").await).is_empty());
    assert_eq!(names(&add(badge(&m.badge)).await), [m.user_id]);
    let midnight: bool = sqlx::query_scalar(
        "SELECT (d.ended_at AT TIME ZONE t.timezone)::time = '00:00' FROM duty_marks d JOIN tenants t ON t.id = d.tenant_id
         WHERE d.ended_at IS NOT NULL",
    )
    .fetch_one(&t.owner)
    .await
    .unwrap();
    assert!(midnight);
    t.drop().await;
}
