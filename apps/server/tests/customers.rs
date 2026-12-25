//! Покупатели (ТЗ §4.4, §9.3; ADR-0066): регистрация на открытой странице, согласия, список и карточка, права, удаление
//! данных, срок хранения, покупатель в чеке.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use common::{Resp, TestDb, call, sign_in};
use contracts::RoleCode;
use http_body_util::BodyExt;
use retail_server::seed;
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

const EMAIL: &str = "owner@customers.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";

struct Shop {
    app: Router,
    owner: String,
    manager: String,
    seller: String,
}

fn pin() -> Value {
    json!({ "by": "pin", "pin": PIN })
}

fn id(v: &Value) -> Uuid {
    Uuid::parse_str(v.as_str().unwrap()).unwrap()
}

impl Shop {
    async fn new(t: &TestDb) -> Shop {
        let app = t.app();
        let seeded = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
        let mut auth = Vec::new();
        for role in [RoleCode::Owner, RoleCode::Manager, RoleCode::Seller] {
            let u = seeded.users.iter().find(|u| u.role == role).unwrap();
            // Подтверждение ищет сотрудника по PIN-коду вошедшего, поэтому PIN-коды разные.
            let own = match role {
                RoleCode::Owner => PIN,
                RoleCode::Manager => "7395",
                _ => "6048",
            };
            auth.push(sign_in(&app, EMAIL, PASSWORD, u.user_id, &u.temporary_pin, own).await.1);
        }
        let [owner, manager, seller] = <[String; 3]>::try_from(auth).unwrap();
        Shop {
            app,
            owner,
            manager,
            seller,
        }
    }

    async fn get(&self, auth: &str, path: &str) -> Resp {
        let path = format!("/api/v1/{path}");
        call(&self.app, "GET", &path, &[("authorization", auth)], None).await
    }

    async fn post(&self, auth: &str, path: &str, body: Value) -> Resp {
        let path = format!("/api/v1/{path}");
        call(&self.app, "POST", &path, &[("authorization", auth)], Some(body)).await
    }

    /// Владелец сохраняет настройки; `change` — что поменять.
    async fn save(&self, change: Value) -> Resp {
        let mut s = self.get(&self.owner, "sales/customers/settings").await.body["settings"].clone();
        for (k, v) in change.as_object().unwrap() {
            s[k] = v.clone();
        }
        self.post(&self.owner, "sales/customers/settings", s).await
    }

    /// Правила сохранены, регистрация открыта: адрес API страницы и версия правил.
    async fn open(&self) -> (String, String) {
        let saved = self.save(json!({})).await;
        assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
        let path = saved.body["invite"]["path"].as_str().unwrap();
        let code = path.strip_prefix("/reg/").unwrap();
        (
            format!("public/signup/{code}"),
            saved.body["settings"]["rules_version"].as_str().unwrap().to_owned(),
        )
    }

    async fn sign_up(&self, page: &str, ip: &str, body: &Value) -> Resp {
        let path = format!("/api/v1/{page}");
        call(&self.app, "POST", &path, &[("x-forwarded-for", ip)], Some(body.clone())).await
    }

    /// Открыть регистрацию и зарегистрировать одного покупателя.
    async fn with_customer(&self) -> (String, String, Uuid) {
        let (page, version) = self.open().await;
        let r = self.sign_up(&page, "10.0.0.1", &form(&version)).await;
        assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
        let list = self.get(&self.owner, "sales/customers").await.body;
        (page, version, id(&list["rows"][0]["id"]))
    }
}

fn form(version: &str) -> Value {
    json!({ "phone": "8 701 555-44-33", "first_name": " Айжан ", "last_name": "Серикова", "birth_date": "1994-05-24",
            "city": "Алматы", "email": "a@test.kz", "preferences": "не спрашивали", "agree": true, "rules_version": version, "marketing": true, "source": "qr" })
}

fn with(mut v: Value, change: Value) -> Value {
    for (k, x) in change.as_object().unwrap() {
        v[k] = x.clone();
    }
    v
}

/// Поля карточки для «Изменить».
fn input(view: &Value) -> Value {
    let c = &view["customer"];
    json!({ "first_name": c["first_name"], "last_name": c["last_name"], "phone": c["phone"],
            "birth_date": c["birth_date"], "sizes": c["sizes"], "city": view["city"], "email": view["email"],
            "preferences": view["preferences"],
            "marketing": c["marketing"], "confirmation": null })
}

/// Анкета и согласия сохраняются сразу, не открывая регистрацию: правила публикует отдельная кнопка (ADR-0086).
#[tokio::test]
async fn questionnaire_is_saved_without_publishing_rules() {
    let t = TestDb::new().await;
    let s = Shop::new(&t).await;
    let ask = json!({ "ask": true, "required": false });
    let draft = s
        .save(json!({ "city": ask, "rules_text": "Чужой текст", "keep_rules": true }))
        .await;
    assert_eq!(draft.status, StatusCode::OK, "{:?}", draft.body);
    assert_eq!(draft.body["settings"]["city"]["ask"], true);
    assert_eq!(draft.body["settings"]["rules_version"], Value::Null);
    assert_ne!(draft.body["settings"]["rules_text"], "Чужой текст");
    assert_eq!(draft.body["invite"]["open"], false);

    // Правила сохранены кнопкой — регистрация открыта; дальше анкета меняется, версия и текст прежние.
    let (_, version) = s.open().await;
    let later = s
        .save(json!({ "marketing": false, "rules_text": "Другой", "keep_rules": true }))
        .await;
    assert_eq!(later.body["settings"]["marketing"], false);
    assert_eq!(later.body["settings"]["rules_version"], version.as_str());
    assert_ne!(later.body["settings"]["rules_text"], "Другой");
    assert_eq!(later.body["settings"]["city"]["ask"], true);
}

#[tokio::test]
async fn customer_registers_on_public_page() {
    let t = TestDb::new().await;
    let s = Shop::new(&t).await;

    // Правила ещё не сохранены: страница закрыта, черновик правил посторонним не виден.
    let view = s.get(&s.owner, "sales/customers/settings").await.body;
    assert_eq!(view["invite"]["open"], false);
    let code = view["invite"]["path"].as_str().unwrap().replace("/reg/", "");
    let page = format!("public/signup/{code}");
    let closed = s.get("", &page).await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    assert_eq!(
        (&closed.body["open"], &closed.body["rules_text"]),
        (&json!(false), &json!(""))
    );
    let refused = s.sign_up(&page, "10.0.0.9", &form("2026-01-01")).await;
    assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY);

    let (page, version) = s.open().await;
    let open = s.get("", &page).await.body;
    assert_eq!(open["open"], true);
    assert!(open["rules_text"].as_str().unwrap().contains("персональные акции"));
    assert_eq!(open["texts"]["reg-submit"], "Зарегистрироваться");
    let kk = call(
        &s.app,
        "GET",
        &format!("/api/v1/{page}"),
        &[("accept-language", "kk")],
        None,
    )
    .await;
    assert_eq!(kk.body["texts"]["reg-submit"], "Тіркелу");

    // Ошибки анкеты — до сохранения.
    let today = chrono::Utc::now().date_naive();
    let child = today
        .checked_sub_months(chrono::Months::new(12 * 13))
        .unwrap()
        .to_string();
    for (n, wrong) in [
        json!({ "agree": false }),
        json!({ "rules_version": "2020-01-01" }),
        json!({ "phone": "12" }),
        json!({ "first_name": " " }),
        json!({ "last_name": "" }),
        json!({ "birth_date": null }),
        json!({ "birth_date": child }),
        json!({ "website": "http://spam" }),
    ]
    .into_iter()
    .enumerate()
    {
        let r = s.sign_up(&page, "10.0.0.2", &with(form(&version), wrong.clone())).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{n} {wrong}: {:?}", r.body);
    }
    let done = s.sign_up(&page, "10.0.0.1", &form(&version)).await;
    assert_eq!(done.status, StatusCode::NO_CONTENT, "{:?}", done.body);
    let twice = s.sign_up(&page, "10.0.0.1", &form(&version)).await;
    assert_eq!(twice.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(twice.body.to_string().contains("уже зарегистрированы"));

    // Сохранено то, что спрашивали; согласия — с версией правил и адресом.
    let list = s.get(&s.owner, "sales/customers").await.body;
    assert_eq!(list["rows"].as_array().unwrap().len(), 1);
    let c = &list["rows"][0];
    assert_eq!(
        (&c["first_name"], &c["phone"]),
        (&json!("Айжан"), &json!("+77015554433"))
    );
    assert_eq!((&c["marketing"], &c["purchases"]), (&json!(true), &json!(0)));
    let card = s
        .get(&s.owner, &format!("sales/customers/{}", c["id"].as_str().unwrap()))
        .await
        .body;
    assert_eq!((&card["source"], &card["preferences"]), (&json!("qr"), &Value::Null));
    assert_eq!(
        (&card["city"], &card["email"]),
        (&Value::Null, &Value::Null),
        "по умолчанию не спрашиваются"
    );
    assert_eq!(card["rules_version"], json!(version));
    assert_eq!(card["history"][0]["event"], "register");
    let ips: Vec<(String, String)> = sqlx::query_as("SELECT kind, host(ip) FROM customer_consents ORDER BY kind")
        .fetch_all(&t.owner)
        .await
        .unwrap();
    let from = |kind: &str| (kind.to_owned(), "10.0.0.1".to_owned());
    assert_eq!(ips, [from("marketing"), from("pd_processing")]);

    // Логотип (ADR-0089): пока его нет — «не найдено»; потом страница показывает его без входа, и только его.
    let logo = format!("{page}/logo");
    assert_eq!(open["logo"], false);
    assert_eq!(s.get("", &logo).await.status, StatusCode::NOT_FOUND);
    let file = common::call_raw(
        &s.app,
        "POST",
        "/api/v1/core/files",
        &s.owner,
        "image/png",
        b"round".to_vec(),
    )
    .await;
    let set = json!({ "logo_file_id": file.body["id"], "source_file_id": file.body["id"],
        "crop": { "scale": 10_000, "x": 0, "y": 0, "background": "#ffffff" } });
    let saved = s.post(&s.owner, "core/company/logo", set).await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    assert_eq!(s.get("", &page).await.body["logo"], true);
    let req = Request::builder()
        .uri(format!("/api/v1/{logo}"))
        .body(Body::empty())
        .unwrap();
    let image = s.app.clone().oneshot(req).await.unwrap();
    assert_eq!(image.headers()["content-type"], "image/png");
    assert_eq!(image.into_body().collect().await.unwrap().to_bytes().as_ref(), b"round");
    assert_eq!(s.get("", "public/signup/nope/logo").await.status, StatusCode::NOT_FOUND);

    // Неизвестный код — «не найдено»; страница открывается и запрещает чужие загрузки.
    assert_eq!(s.get("", "public/signup/nope").await.status, StatusCode::NOT_FOUND);
    let req = Request::builder()
        .uri(format!("/reg/{code}"))
        .body(Body::empty())
        .unwrap();
    let html = s.app.clone().oneshot(req).await.unwrap();
    assert_eq!(html.status(), StatusCode::OK);
    assert!(
        html.headers()["content-security-policy"]
            .to_str()
            .unwrap()
            .contains("img-src 'self'")
    );
    let body = html.into_body().collect().await.unwrap().to_bytes();
    assert!(String::from_utf8_lossy(&body).contains("/api/v1/public/signup/"));
    t.drop().await;
}

#[tokio::test]
async fn registrations_per_hour_from_one_address() {
    let t = TestDb::new().await;
    let s = Shop::new(&t).await;
    let (page, version) = s.open().await;
    let phone = |n: usize| with(form(&version), json!({ "phone": format!("+7 701 000 00 {n:02}") }));
    let earlier = async |ip: &str, registered: bool, n: i32| {
        sqlx::query("INSERT INTO signup_attempts (ip, registered) SELECT $1::inet, $2 FROM generate_series(1, $3)")
            .bind(ip)
            .bind(registered)
            .bind(n)
            .execute(&t.owner)
            .await
            .unwrap();
    };
    // Wi-Fi магазина: с одного адреса — больше пяти покупателей подряд.
    for n in 0..7 {
        // Левая часть заголовка — от самого посетителя, она ничего не меняет.
        let r = s.sign_up(&page, &format!("1.1.1.{n}, 10.0.0.1"), &phone(n)).await;
        assert_eq!(r.status, StatusCode::NO_CONTENT, "{n}: {:?}", r.body);
    }
    // До предела — 60 в час, другой адрес не страдает.
    earlier("10.0.0.1", true, 52).await;
    assert_eq!(
        s.sign_up(&page, "10.0.0.1", &phone(7)).await.status,
        StatusCode::NO_CONTENT
    );
    let over = s.sign_up(&page, "10.0.0.1", &phone(8)).await;
    assert_eq!(over.status, StatusCode::TOO_MANY_REQUESTS, "{:?}", over.body);
    assert_eq!(
        s.sign_up(&page, "10.0.0.2", &phone(8)).await.status,
        StatusCode::NO_CONTENT
    );
    sqlx::query("UPDATE signup_attempts SET at = at - interval '2 hours'")
        .execute(&t.owner)
        .await
        .unwrap();
    assert_eq!(
        s.sign_up(&page, "10.0.0.1", &phone(9)).await.status,
        StatusCode::NO_CONTENT
    );
    // Подбор чужих телефонов: 60 отказов в час.
    earlier("10.0.0.1", false, 59).await;
    let taken = s.sign_up(&page, "10.0.0.1", &phone(9)).await;
    assert_eq!(taken.status, StatusCode::UNPROCESSABLE_ENTITY);
    let more = s.sign_up(&page, "10.0.0.1", &phone(9)).await;
    assert_eq!(more.status, StatusCode::TOO_MANY_REQUESTS);
    t.drop().await;
}

#[tokio::test]
async fn who_sees_and_changes_what() {
    let t = TestDb::new().await;
    let s = Shop::new(&t).await;
    let (_, _, c) = s.with_customer().await;
    let card = format!("sales/customers/{c}");

    // Продавец: списка нет, на кассе — имя, размеры и конец телефона.
    for path in ["sales/customers", card.as_str(), "sales/customers/settings"] {
        assert_eq!(s.get(&s.seller, path).await.status, StatusCode::FORBIDDEN, "{path}");
    }
    let found = s.get(&s.seller, "sales/customers/find?phone=44-33").await;
    assert_eq!(found.status, StatusCode::OK, "{:?}", found.body);
    let text = found.body.to_string();
    assert_eq!(
        (&found.body[0]["phone_tail"], &found.body[0]["birthday"]),
        (&json!("4433"), &json!("05-24"))
    );
    assert!(!text.contains("7015554433") && !text.contains("1994"), "{text}");
    let short = s.get(&s.seller, "sales/customers/find?phone=433").await;
    assert_eq!(short.status, StatusCode::UNPROCESSABLE_ENTITY);

    // Управляющий меняет имя и снимает рассылку; телефон, дату рождения и удаление — нет.
    let view = s.get(&s.manager, &card).await.body;
    let named = with(input(&view), json!({ "first_name": "Айжан-Мария", "marketing": false }));
    let r = s.post(&s.manager, &card, named).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    let view = s.get(&s.manager, &card).await.body;
    assert_eq!(
        (&view["customer"]["first_name"], &view["customer"]["marketing"]),
        (&json!("Айжан-Мария"), &json!(false))
    );
    assert_eq!(view["history"][0]["fields"], json!(["first_name", "marketing"]));
    let back = s
        .post(&s.owner, &card, with(input(&view), json!({ "marketing": true })))
        .await;
    assert_eq!(back.status, StatusCode::UNPROCESSABLE_ENTITY);
    let phone = json!({ "phone": "+7 702 111 22 33", "confirmation": { "by": "pin", "pin": "7395" } });
    let r = s.post(&s.manager, &card, with(input(&view), phone)).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{:?}", r.body);

    // Владелец — с PIN-кодом.
    let changed = with(
        input(&view),
        json!({ "phone": "+7 702 111 22 33", "birth_date": "1994-05-25" }),
    );
    let r = s.post(&s.owner, &card, changed.clone()).await;
    assert_eq!(r.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", r.body);
    let r = s
        .post(&s.owner, &card, with(changed, json!({ "confirmation": pin() })))
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);

    // Право «изменить» у роли сняли — карточка видна, но не меняется.
    sqlx::query("DELETE FROM role_permissions WHERE permission = 'sales.customers.edit'")
        .execute(&t.owner)
        .await
        .unwrap();
    let view = s.get(&s.manager, &card).await.body;
    let r = s
        .post(&s.manager, &card, with(input(&view), json!({ "first_name": "Анна" })))
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{:?}", r.body);

    // В журнале нет личных данных, просмотр карточки записан.
    let log: Vec<(String, Option<Value>)> =
        sqlx::query_as("SELECT action, diff FROM audit_log WHERE entity = 'customers'")
            .fetch_all(&t.owner)
            .await
            .unwrap();
    assert!(log.iter().any(|(a, _)| a == "view_pd"), "{log:?}");
    let text = format!("{log:?}");
    assert!(
        !text.contains("Айжан") && !text.contains("7021112233") && !text.contains("1994"),
        "{text}"
    );
    t.drop().await;
}

#[tokio::test]
async fn new_rules_do_not_stop_registered_customers() {
    let t = TestDb::new().await;
    let s = Shop::new(&t).await;
    let (page, version, c) = s.with_customer().await;
    let found = async || s.get(&s.seller, &format!("sales/customers/find/{c}")).await.body;
    let before = found().await;

    // Другая настройка версию не меняет, новый текст — меняет.
    let same = s.save(json!({ "retention_months": 60 })).await.body;
    assert_eq!(same["settings"]["rules_version"], json!(version));
    let new = s.save(json!({ "rules_text": "Новые правила" })).await.body["settings"]["rules_version"].clone();
    assert_eq!(new, json!(format!("{version}.2")));
    // Касса находит покупателя как раньше; в согласии — версия, с которой он согласился (вопрос 152).
    assert_eq!(found().await, before);
    let card = s.get(&s.owner, &format!("sales/customers/{c}")).await.body;
    assert_eq!(card["rules_version"], json!(version));

    // Новый покупатель соглашается с новым текстом, старая страница не подходит.
    let form = |v: &Value| {
        with(
            form(&version),
            json!({ "phone": "+7 701 000 00 09", "rules_version": v }),
        )
    };
    let old = s.sign_up(&page, "10.0.0.2", &form(&json!(version))).await;
    assert_eq!(old.status, StatusCode::UNPROCESSABLE_ENTITY);
    let r = s.sign_up(&page, "10.0.0.2", &form(&new)).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);

    for wrong in [
        json!({ "rules_text": " " }),
        json!({ "retention_months": 1 }),
        json!({ "signup_message": "без ссылки" }),
    ] {
        assert_eq!(
            s.save(wrong.clone()).await.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{wrong}"
        );
    }
    t.drop().await;
}

/// Приёмка двух размеров по 24 000 ₸, открытая смена. Возвращает размеры и причину возврата.
async fn goods(s: &Shop) -> (Uuid, Uuid, Uuid) {
    let refs = s.get(&s.owner, "catalog/references").await.body;
    let by_name = |list: &Value, name: &str| {
        list.as_array()
            .unwrap()
            .iter()
            .find(|x| x["name"] == name)
            .unwrap()
            .clone()
    };
    let scale = by_name(&refs["size_scales"], "Обувь RU");
    let size = |l: &str| {
        let v = scale["values"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["label"] == l)
            .unwrap();
        v["id"].clone()
    };
    let doc = s
        .post(
            &s.owner,
            "stock/receipts",
            json!({ "doc_date": "2026-12-02", "lines": [] }),
        )
        .await
        .body;
    let path = format!("stock/receipts/{}", doc["id"].as_str().unwrap());
    let p = s
        .post(
            &s.owner,
            &format!("{path}/products"),
            json!({
            "version": doc["version"], "name": "Ботильоны замша", "article": "BT-001",
            "category_id": by_name(&refs["categories"], "Обувь")["id"], "type_name": "Ботильоны", "gender": "female",
            "season": "demi", "unit_cost": 1_200_000, "sale_price": 2_400_000,
            "sizes": [{ "size_value_id": size("37"), "qty": 5 }, { "size_value_id": size("38"), "qty": 5 }] }),
        )
        .await;
    assert_eq!(p.status, StatusCode::OK, "{:?}", p.body);
    let posted = s
        .post(&s.owner, &format!("{path}/post"), json!({ "confirmation": pin() }))
        .await
        .body;
    let sku = |l: &str| {
        let line = posted["lines"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["size_label"] == l)
            .unwrap();
        id(&line["sku_id"])
    };
    let open = s
        .post(&s.owner, "pos/shifts/open", json!({ "cash_start": 10_000_000 }))
        .await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    let reason = refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["operation"] == "return")
        .unwrap();
    (sku("37"), sku("38"), id(&reason["id"]))
}

#[tokio::test]
async fn purchases_returns_and_erasure() {
    let t = TestDb::new().await;
    let s = Shop::new(&t).await;
    let (page, version, c) = s.with_customer().await;
    let (a, b, reason) = goods(&s).await;
    let sell = async |lines: Value, amount: i64| {
        let r = s
            .post(
                &s.owner,
                "pos/checks",
                json!({ "id": Uuid::now_v7(), "lines": lines, "customer_id": c,
                "payments": [{ "method": "cash", "amount": amount, "cash_given": null }] }),
            )
            .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body
    };
    let two = sell(json!([{ "sku_id": a, "qty": 1 }, { "sku_id": b, "qty": 2 }]), 7_200_000).await;
    let one = sell(json!([{ "sku_id": a, "qty": 1 }]), 2_400_000).await;
    assert_eq!(two["customer"]["name"], "Айжан С.");
    // Возврат: у первого чека — одна пара из трёх, второй — целиком.
    for (check, sku) in [(&two, b), (&one, a)] {
        let line = check["lines"]
            .as_array()
            .unwrap()
            .iter()
            .find(|l| l["sku_id"] == json!(sku))
            .unwrap();
        let r = s
            .post(&s.owner, "pos/returns", json!({ "id": Uuid::now_v7(), "original_check_id": check["id"],
                "reason_id": reason, "reason_text": null, "lines": [{ "line_id": line["id"], "qty": 1 }], "confirmation": pin() }))
            .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    }

    // Куплено на 96 000, возвращено 48 000: одна покупка на 48 000.
    let list = s.get(&s.owner, "sales/customers?purchases=yes").await.body;
    let row = &list["rows"][0];
    assert_eq!(
        (&row["purchases"], &row["total"], &row["avg_check"], &row["returns"]),
        (&json!(1), &json!(4_800_000), &json!(4_800_000), &json!(2))
    );
    let count = async |q: &str| {
        let r = s.get(&s.owner, &format!("sales/customers?{q}")).await;
        r.body["rows"]
            .as_array()
            .unwrap_or_else(|| panic!("{q}: {:?}", r.body))
            .len()
    };
    let today = chrono::Utc::now().date_naive();
    let (before, after) = (today - chrono::Days::new(2), today + chrono::Days::new(2));
    for (q, n) in [
        ("purchases=no", 0),
        ("q=5544", 1),
        ("q=%D1%81%D0%B5%D1%80%D0%B8%D0%BA", 1),
        ("q=9999", 0),
        ("marketing=yes", 1),
        ("marketing=no", 0),
        ("birthday_discount=no", 1),
        ("size=37", 0),
        (&format!("from={before}&to={after}"), 1),
        (&format!("from={after}"), 0),
    ] {
        assert_eq!(count(q).await, n, "{q}");
    }
    let card = format!("sales/customers/{c}");
    assert_eq!(
        s.get(&s.owner, &card).await.body["purchases"].as_array().unwrap().len(),
        5
    );
    let receipts = s.get(&s.owner, "pos/receipts").await.body;
    assert_eq!(receipts["rows"][0]["customer"], "Айжан С.");
    let search = s.get(&s.owner, "search?q=7015554433").await.body;
    assert_eq!(search["groups"][0]["hits"][0]["id"], json!(c));
    let search = s.get(&s.seller, "search?q=7015554433").await.body;
    assert_eq!(search["groups"], json!([]));

    // Удаление: только владелец с PIN-кодом; покупки остаются без имени, телефон можно зарегистрировать снова.
    let erase = format!("{card}/erase");
    let r = s
        .post(
            &s.manager,
            &erase,
            json!({ "confirmation": { "by": "pin", "pin": "7395" } }),
        )
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    let r = s.post(&s.owner, &erase, json!({ "confirmation": null })).await;
    assert_eq!(r.status, StatusCode::PRECONDITION_REQUIRED);
    let r = s.post(&s.owner, &erase, json!({ "confirmation": pin() })).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    assert_eq!(s.get(&s.owner, &card).await.status, StatusCode::NOT_FOUND);
    assert_eq!(count("").await, 0);
    let receipts = s.get(&s.owner, "pos/receipts").await.body;
    assert_eq!(receipts["rows"][0]["customer"], "Данные удалены");
    let left: (Option<String>, Option<String>, i64, i64) = sqlx::query_as(
        "SELECT phone, first_name, (SELECT count(*) FROM pos_checks WHERE customer_id = c.id),
                (SELECT count(*) FROM customer_consents k WHERE k.customer_id = c.id AND (ip IS NOT NULL OR user_agent IS NOT NULL))
         FROM customers c WHERE id = $1",
    )
    .bind(c)
    .fetch_one(&t.owner)
    .await
    .unwrap();
    assert_eq!(left, (None, None, 4, 0));
    let again = s.sign_up(&page, "10.0.0.3", &form(&version)).await;
    assert_eq!(again.status, StatusCode::NO_CONTENT, "{:?}", again.body);
    t.drop().await;
}

#[tokio::test]
async fn data_is_erased_when_retention_ends() {
    let t = TestDb::new().await;
    let s = Shop::new(&t).await;
    let (page, version, old) = s.with_customer().await;
    let (a, _, _) = goods(&s).await;
    let mut ids = vec![old];
    for (n, ip) in [(1, "10.0.0.2"), (2, "10.0.0.3")] {
        let f = with(form(&version), json!({ "phone": format!("+7 701 000 00 0{n}") }));
        assert_eq!(s.sign_up(&page, ip, &f).await.status, StatusCode::NO_CONTENT);
        ids.push(id(&s.get(&s.owner, "sales/customers").await.body["rows"][0]["id"]));
    }
    // Первые два зарегистрированы 37 месяцев назад, второй из них покупал сегодня.
    sqlx::query("UPDATE customers SET registered_at = now() - interval '37 months' WHERE id = ANY($1)")
        .bind(&ids[..2])
        .execute(&t.owner)
        .await
        .unwrap();
    let r = s
        .post(
            &s.owner,
            "pos/checks",
            json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": a, "qty": 1 }],
            "customer_id": ids[1], "payments": [{ "method": "cash", "amount": 2_400_000, "cash_given": null }] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let left = async || {
        let list = s.get(&s.owner, "sales/customers").await.body;
        let mut v: Vec<Uuid> = list["rows"].as_array().unwrap().iter().map(|r| id(&r["id"])).collect();
        v.sort();
        v
    };
    // Отбор «давно не покупал»: по последней покупке, без покупок — от регистрации.
    for (months, expected) in [(12, vec![ids[0]]), (36, vec![ids[0]]), (60, vec![])] {
        let list = s
            .get(&s.owner, &format!("sales/customers?idle_months={months}"))
            .await
            .body;
        let found: Vec<Uuid> = list["rows"].as_array().unwrap().iter().map(|r| id(&r["id"])).collect();
        assert_eq!(found, expected, "{months}");
    }
    // Сначала срока нет: данные сами не стираются (решение владельца, вопрос 150).
    let settings = s.get(&s.owner, "sales/customers/settings").await.body["settings"].clone();
    assert_eq!(settings["retention_months"], Value::Null);
    assert!(!settings["rules_text"].as_str().unwrap().contains("3 года"));
    module_sales::customers::erase_expired(&t.db).await.unwrap();
    assert_eq!(left().await.len(), 3);
    s.save(json!({ "retention_months": 36 })).await;
    module_sales::customers::erase_expired(&t.db).await.unwrap();
    let mut expected = ids[1..].to_vec();
    expected.sort();
    assert_eq!(left().await, expected);
    t.drop().await;
}

/// Город и e-mail — необязательные поля: магазин включает их сам (решение владельца, 24.12.2026).
#[tokio::test]
async fn city_and_email_are_optional() {
    let t = TestDb::new().await;
    let s = Shop::new(&t).await;
    let ask = json!({ "ask": true, "required": false });
    let saved = s.save(json!({ "city": ask, "email": ask })).await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    let (page, version) = s.open().await;
    let shown = call(&s.app, "GET", &format!("/api/v1/{page}"), &[], None).await.body;
    assert_eq!((&shown["city"], &shown["email"]), (&ask, &ask));

    for bad in [
        "name",
        "name@mail",
        "@mail.kz",
        "na me@mail.kz",
        "a@b@mail.kz",
        "a@mail..kz",
    ] {
        let r = s
            .sign_up(&page, "10.0.0.1", &with(form(&version), json!({ "email": bad })))
            .await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{bad}: {:?}", r.body);
    }
    // Без города и e-mail анкета принимается.
    let empty = with(
        form(&version),
        json!({ "phone": "+7 701 000 00 01", "city": "", "email": null }),
    );
    assert_eq!(
        s.sign_up(&page, "10.0.0.2", &empty).await.status,
        StatusCode::NO_CONTENT
    );
    let full = with(form(&version), json!({ "city": " Алматы ", "email": " a@test.kz " }));
    assert_eq!(s.sign_up(&page, "10.0.0.3", &full).await.status, StatusCode::NO_CONTENT);

    let list = s.get(&s.owner, "sales/customers").await.body;
    let c = id(&list["rows"][0]["id"]);
    let card = format!("sales/customers/{c}");
    let view = s.get(&s.manager, &card).await.body;
    assert_eq!((&view["city"], &view["email"]), (&json!("Алматы"), &json!("a@test.kz")));

    // Управляющий меняет их без PIN-кода; в истории — названия полей.
    let changed = with(input(&view), json!({ "city": "Астана", "email": null }));
    let r = s.post(&s.manager, &card, changed).await;
    assert!(r.status.is_success(), "{:?}", r.body);
    let view = s.get(&s.owner, &card).await.body;
    assert_eq!((&view["city"], &view["email"]), (&json!("Астана"), &Value::Null));
    assert_eq!(view["history"][0]["fields"], json!(["city", "email"]));

    let r = s
        .post(&s.owner, &format!("{card}/erase"), json!({ "confirmation": pin() }))
        .await;
    assert!(r.status.is_success(), "{:?}", r.body);
    let left: (Option<String>, Option<String>) = sqlx::query_as("SELECT city, email FROM customers WHERE id = $1")
        .bind(c)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(left, (None, None));
    t.drop().await;
}
