//! Магазин создаёт сам владелец, забытый пароль восстанавливает кодом из письма (ADR-0110).
#![allow(clippy::unwrap_used, clippy::expect_used, dead_code)]

mod common;

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::http::StatusCode;
use common::{Resp, TestDb, call};
use platform::http::BoxFuture;
use platform::session::SessionKeys;
use retail_server::mail::Mailer;
use retail_server::signup::Signup;
use serde_json::{Value, json};

const EMAIL: &str = "dana@first-store.test";
const PASSWORD: &str = "long-password-1";
const PIN: &str = "4821";

/// Почта с отправленными письмами: (кому, текст).
#[derive(Default)]
struct Post {
    sent: Mutex<Vec<(String, String)>>,
    broken: bool,
}

impl Mailer for Post {
    fn send<'a>(&'a self, to: &'a str, _: &'a str, text: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            if self.broken {
                return Err("почтовый сервер не ответил".into());
            }
            self.sent.lock().unwrap().push((to.to_owned(), text.to_owned()));
            Ok(())
        })
    }
}

impl Post {
    fn count(&self) -> usize {
        self.sent.lock().unwrap().len()
    }
    /// Код из последнего письма; письмо для нового пароля уходит после ответа.
    async fn code(&self, letters: usize) -> String {
        for _ in 0..100 {
            if self.count() >= letters {
                let text = self.sent.lock().unwrap().last().unwrap().1.clone();
                return text.chars().skip_while(|c| !c.is_ascii_digit()).take(6).collect();
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        panic!("письма нет");
    }
}

fn rules(mail: Option<Arc<Post>>) -> Signup {
    Signup {
        open: true,
        per_hour: 10,
        per_day: 50,
        mails_per_day: 50,
        mail: mail.map(|m| m as Arc<dyn Mailer>),
    }
}

fn app(t: &TestDb, rules: Signup) -> Router {
    let keys = SessionKeys::new(b"test-secret-test-secret-test-secret!".to_vec(), 12);
    retail_server::app_with_signup(retail_server::state_with_files(t.db.clone(), keys, t.files()), rules)
}

fn store(change: impl FnOnce(&mut Value)) -> Value {
    let mut v = json!({ "request_id": uuid::Uuid::now_v7(), "store_name": "Обувь у дома", "city": "Астана", "owner_name": "Дана", "email": EMAIL,
        "password": PASSWORD, "pin": PIN, "device_name": "Касса 1", "platform": "windows", "app_version": "0.1.0" });
    change(&mut v);
    v
}

async fn post(app: &Router, path: &str, body: Value) -> Resp {
    call(
        app,
        "POST",
        &format!("/api/v1/owner/{path}"),
        &[("x-forwarded-for", "10.0.0.1")],
        Some(body),
    )
    .await
}

async fn stores(t: &TestDb) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM tenants")
        .fetch_one(&t.owner)
        .await
        .unwrap()
}

async fn login(app: &Router, r: &Resp, pin: &str) -> Resp {
    let device = r.body["device_token"].as_str().unwrap();
    call(
        app,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", device)],
        Some(json!({ "user_id": r.body["owner_id"], "pin": pin })),
    )
    .await
}

fn message(r: &Resp) -> &str {
    r.body["message"].as_str().unwrap_or_default()
}

#[tokio::test]
async fn owner_creates_store_and_enters_it_with_own_pin() {
    let t = TestDb::new().await;
    let app = app(&t, rules(None));
    let info = call(&app, "GET", "/api/v1/owner/signup", &[], None).await.body;
    assert_eq!(info, json!({ "open": true, "mail": false }));

    let r = post(&app, "signup", store(|_| {})).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(
        (r.body["store_name"].as_str(), r.body["result"].as_str()),
        (Some("Обувь у дома"), Some("created"))
    );
    let l = login(&app, &r, PIN).await;
    assert_eq!(l.status, StatusCode::OK, "{:?}", l.body);
    assert_eq!(l.body["must_change_pin"], false);
    let auth = common::bearer(l.body["session_token"].as_str().unwrap());
    let goods = call(
        &app,
        "GET",
        "/api/v1/catalog/references",
        &[("authorization", &auth)],
        None,
    )
    .await;
    assert_eq!(goods.status, StatusCode::OK, "{:?}", goods.body);
    let company = call(&app, "GET", "/api/v1/core/company", &[("authorization", &auth)], None).await;
    assert_eq!(company.body["name"], "Обувь у дома");
    t.drop().await;
}

/// Ответ не дошёл, владелец нажал ещё раз: второй магазин не появляется. Чужой e-mail без пароля — отказ.
#[tokio::test]
async fn repeated_request_does_not_create_second_store() {
    let t = TestDb::new().await;
    let app = app(&t, rules(None));
    let form = store(|_| {});
    let first = post(&app, "signup", form.clone()).await;
    let again = post(&app, "signup", form).await;
    assert_eq!(again.status, StatusCode::OK, "{:?}", again.body);
    assert_eq!(again.body["owner_id"], first.body["owner_id"]);
    let other = post(&app, "signup", store(|v| v["password"] = json!("another-password"))).await;
    assert_eq!(other.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(message(&other).contains("магазин уже есть"), "{:?}", other.body);
    // Одновременные нажатия — тоже один магазин, и оба ответа — с ним.
    let twice = store(|v| v["email"] = json!("twice@first-store.test"));
    let (a, b) = tokio::join!(post(&app, "signup", twice.clone()), post(&app, "signup", twice));
    assert_eq!((a.status, b.status), (StatusCode::OK, StatusCode::OK));
    assert_eq!(a.body["owner_id"], b.body["owner_id"]);
    assert_eq!(stores(&t).await, 2);
    // Две разные формы с одним новым e-mail и разными паролями: пароль у владельца один, вторая — отказ.
    let form = |password: &str| {
        store(|v| {
            v["email"] = json!("race@first-store.test");
            v["password"] = json!(password);
        })
    };
    let (a, b) = tokio::join!(
        post(&app, "signup", form("first-password")),
        post(&app, "signup", form("second-password"))
    );
    assert!((a.status == StatusCode::OK) != (b.status == StatusCode::OK));
    assert_eq!(stores(&t).await, 3);
    t.drop().await;
}

async fn auth(app: &Router, path: &str, change: impl FnOnce(&mut Value)) -> Resp {
    let mut v = json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Касса 2", "platform": "windows",
        "app_version": "0.1.0" });
    change(&mut v);
    call(
        app,
        "POST",
        &format!("/api/v1/auth/devices/register{path}"),
        &[],
        Some(v),
    )
    .await
}

/// Один e-mail и пароль — несколько магазинов: какой подключить, выбирает владелец, данные у каждого свои.
#[tokio::test]
async fn owner_has_several_stores_under_one_password() {
    let t = TestDb::new().await;
    let mail = Arc::new(Post::default());
    let app = app(&t, rules(None));
    let first = post(&app, "signup", store(|_| {})).await;
    // С одним магазином ничего не спрашивают.
    assert_eq!(auth(&app, "", |_| {}).await.status, StatusCode::OK);

    // Магазин уже есть: сам собой второй не появляется.
    let asked = post(&app, "signup", store(|v| v["store_name"] = json!("Обувь на рынке"))).await;
    assert_eq!(asked.body["result"], "has_stores", "{:?}", asked.body);
    assert_eq!(asked.body["stores"][0]["name"], "Обувь у дома");
    assert_eq!(stores(&t).await, 1);
    let second = post(
        &app,
        "signup",
        store(|v| {
            v["another"] = json!(true);
            v["store_name"] = json!("Обувь на рынке");
            v["city"] = json!("Алматы");
            v["owner_name"] = json!("");
            v["pin"] = json!("7359");
        }),
    )
    .await;
    assert_eq!(second.body["store_name"], "Обувь на рынке", "{:?}", second.body);
    assert_ne!(second.body["owner_id"], first.body["owner_id"]);
    // PIN-код в каждом магазине свой, имя владельца — из первого.
    assert_eq!(login(&app, &second, PIN).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(login(&app, &second, "7359").await.status, StatusCode::OK);
    assert_eq!(login(&app, &first, PIN).await.status, StatusCode::OK);

    let list = auth(&app, "/stores", |_| {}).await.body;
    let names: Vec<_> = list
        .as_array()
        .unwrap()
        .iter()
        .map(|s| (s["name"].as_str().unwrap(), s["city"].as_str().unwrap()))
        .collect();
    assert_eq!(names, [("Обувь у дома", "Астана"), ("Обувь на рынке", "Алматы")]);
    let wrong = auth(&app, "/stores", |v| v["password"] = json!("wrong-password")).await;
    assert_eq!(wrong.status, StatusCode::UNPROCESSABLE_ENTITY);

    // Программа прежней версии магазин не называет: наугад не подключаем.
    let blind = auth(&app, "", |_| {}).await;
    assert!(message(&blind).contains("несколько магазинов"), "{:?}", blind.body);
    let market = &list[1]["store_id"];
    let people = auth(&app, "/people", |v| v["store_id"] = market.clone()).await;
    assert_eq!(people.body.as_array().unwrap().len(), 1);
    assert_eq!(people.body[0]["user_id"], second.body["owner_id"]);
    assert_eq!(people.body[0]["display_name"], "Дана");
    let device = auth(&app, "", |v| v["store_id"] = market.clone()).await;
    assert_eq!(device.body["store_name"], "Обувь на рынке", "{:?}", device.body);
    let foreign = post(&app, "signup", store(|v| v["email"] = json!("other@first-store.test"))).await;
    assert_eq!(foreign.status, StatusCode::OK);
    let theirs = auth(&app, "/stores", |v| v["email"] = json!("other@first-store.test"))
        .await
        .body;
    let stolen = auth(&app, "", |v| v["store_id"] = theirs[0]["store_id"].clone()).await;
    assert_eq!(stolen.status, StatusCode::NOT_FOUND);

    // Новый пароль — сразу для всех магазинов, из любого.
    let session = login(&app, &second, "7359").await.body["session_token"].clone();
    let change = call(
        &app,
        "POST",
        "/api/v1/auth/password/change",
        &[("authorization", &common::bearer(session.as_str().unwrap()))],
        Some(json!({ "current_password": PASSWORD, "new_password": "second-long-password" })),
    )
    .await;
    assert_eq!(change.status, StatusCode::NO_CONTENT, "{:?}", change.body);
    let both = async |password: &str| {
        let r = auth(&app, "/stores", |v| v["password"] = json!(password)).await;
        r.body.as_array().map(Vec::len)
    };
    assert_eq!(both(PASSWORD).await, None);
    assert_eq!(both("second-long-password").await, Some(2));
    let with_mail = self::app(&t, rules(Some(mail.clone())));
    post(&with_mail, "code", json!({ "email": EMAIL, "purpose": "password" })).await;
    let code = mail.code(1).await;
    let reset = json!({ "email": EMAIL, "code": code, "new_password": "third-long-password" });
    assert_eq!(post(&with_mail, "password", reset).await.status, StatusCode::NO_CONTENT);
    assert_eq!(both("third-long-password").await, Some(2));
    let hashes: i64 =
        sqlx::query_scalar("SELECT count(DISTINCT password_hash) FROM users WHERE lower(email) = lower($1)")
            .bind(EMAIL)
            .fetch_one(&t.owner)
            .await
            .unwrap();
    assert_eq!(hashes, 1);
    // Ещё один магазин с почтой: e-mail уже подтверждён, код не нужен.
    let third = post(
        &with_mail,
        "signup",
        store(|v| {
            v["another"] = json!(true);
            v["password"] = json!("third-long-password");
        }),
    )
    .await;
    assert_eq!(third.body["result"], "created", "{:?}", third.body);
    t.drop().await;
}

#[tokio::test]
async fn personal_phone_belongs_to_owner() {
    let t = TestDb::new().await;
    let app = app(&t, rules(None));
    let r = post(
        &app,
        "signup",
        store(|v| {
            v["personal"] = json!(true);
            v["platform"] = json!("ios");
        }),
    )
    .await;
    let device = r.body["device_token"].as_str().unwrap();
    let who = call(
        &app,
        "GET",
        "/api/v1/auth/lock-screen/users",
        &[("x-device-token", device)],
        None,
    )
    .await;
    assert_eq!(who.body[0]["own_device"], true, "{:?}", who.body);
    t.drop().await;
}

#[tokio::test]
async fn bad_fields_closed_signup_and_limits() {
    let t = TestDb::new().await;
    let open = app(&t, rules(None));
    for (field, value, text) in [
        ("store_name", " ", "Название магазина"),
        ("city", "", "Город"),
        ("owner_name", "", "Имя"),
        ("email", "dana", "e-mail"),
        ("password", "short", "10 символов"),
        ("pin", "1234", "простой"),
        ("pin", "48", "4 цифры"),
    ] {
        let r = post(&open, "signup", store(|v| v[field] = json!(value))).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{field}");
        assert!(message(&r).contains(text), "{field}: {:?}", r.body);
    }
    let closed = app(
        &t,
        Signup {
            open: false,
            ..rules(None)
        },
    );
    assert!(message(&post(&closed, "signup", store(|_| {})).await).contains("закрыто"));
    assert_eq!(stores(&t).await, 0);

    // Предел с одного адреса; с другого — можно. Предел за сутки — на всех.
    let strict = app(
        &t,
        Signup {
            per_hour: 1,
            per_day: 2,
            ..rules(None)
        },
    );
    let from = async |ip: &str, email: &str| {
        let body = store(|v| v["email"] = json!(email));
        call(
            &strict,
            "POST",
            "/api/v1/owner/signup",
            &[("x-forwarded-for", ip)],
            Some(body),
        )
        .await
        .status
    };
    assert_eq!(from("10.0.0.2", "a@limits.test").await, StatusCode::OK);
    assert_eq!(from("10.0.0.2", "b@limits.test").await, StatusCode::TOO_MANY_REQUESTS);
    // Адрес, который приписал сам посетитель, в счёт не идёт.
    assert_eq!(
        from("1.1.1.1, 10.0.0.2", "b@limits.test").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(from("10.0.0.3", "b@limits.test").await, StatusCode::OK);
    assert_eq!(from("10.0.0.4", "c@limits.test").await, StatusCode::TOO_MANY_REQUESTS);
    t.drop().await;
}

#[tokio::test]
async fn with_mail_store_needs_code_from_letter() {
    let t = TestDb::new().await;
    let mail = Arc::new(Post::default());
    let app = app(&t, rules(Some(mail.clone())));
    let no_code = post(&app, "signup", store(|_| {})).await;
    assert_eq!(no_code.status, StatusCode::UNPROCESSABLE_ENTITY);

    let ask = json!({ "email": EMAIL, "purpose": "signup" });
    let r = post(&app, "code", ask.clone()).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    assert_eq!(post(&app, "code", ask).await.status, StatusCode::TOO_MANY_REQUESTS);
    let code = mail.code(1).await;
    assert_eq!(mail.sent.lock().unwrap()[0].0, EMAIL);

    let wrong = if code == "000000" { "111111" } else { "000000" };
    let r = post(&app, "signup", store(|v| v["code"] = json!(wrong))).await;
    assert!(message(&r).contains("Неверный код"), "{:?}", r.body);
    // Чужой адрес этим кодом не подтвердить.
    let r = post(
        &app,
        "signup",
        store(|v| {
            v["code"] = json!(code);
            v["email"] = json!("other@first-store.test");
        }),
    )
    .await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(stores(&t).await, 0);
    let r = post(&app, "signup", store(|v| v["code"] = json!(code))).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    t.drop().await;
}

#[tokio::test]
async fn letter_not_sent_is_told_and_can_be_repeated() {
    let t = TestDb::new().await;
    let ask = json!({ "email": EMAIL, "purpose": "signup" });
    let broken = Arc::new(Post {
        broken: true,
        ..Post::default()
    });
    let r = post(&app(&t, rules(Some(broken))), "code", ask.clone()).await;
    assert!(message(&r).contains("не отправлено"), "{:?}", r.body);
    let r = post(&app(&t, rules(Some(Arc::new(Post::default())))), "code", ask).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    t.drop().await;
}

#[tokio::test]
async fn forgotten_password_is_restored_by_code_once() {
    let t = TestDb::new().await;
    let made = post(&app(&t, rules(None)), "signup", store(|_| {})).await;
    let mail = Arc::new(Post::default());
    let app = app(&t, rules(Some(mail.clone())));
    let ask = |email: &str| json!({ "email": email, "purpose": "password" });
    // Есть такой владелец или нет, ответ один; письмо уходит только владельцу.
    let unknown = post(&app, "code", ask("nobody@first-store.test")).await;
    let known = post(&app, "code", ask(" DANA@first-store.test")).await;
    assert_eq!(
        (unknown.status, known.status),
        (StatusCode::NO_CONTENT, StatusCode::NO_CONTENT)
    );
    let code = mail.code(1).await;
    assert_eq!(mail.sent.lock().unwrap()[0].0, "DANA@first-store.test");

    let reset = |code: &str, password: &str| json!({ "email": EMAIL, "code": code, "new_password": password });
    assert_eq!(
        post(&app, "password", reset(&code, "short")).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let r = post(&app, "password", reset(&code, "new-long-password")).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    let r = post(&app, "password", reset(&code, "third-long-password")).await;
    assert!(message(&r).contains("не действует"), "{:?}", r.body);

    let connect = async |password: &str| {
        call(
            &app,
            "POST",
            "/api/v1/auth/devices/register",
            &[],
            Some(json!({ "email": EMAIL, "password": password,
            "device_name": "Касса 2", "platform": "windows", "app_version": "0.1.0" })),
        )
        .await
        .status
    };
    assert_eq!(connect(PASSWORD).await, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(connect("new-long-password").await, StatusCode::OK);
    // Подключённое раньше устройство работает дальше.
    assert_eq!(login(&app, &made, PIN).await.status, StatusCode::OK);
    assert_eq!(mail.count(), 1);
    t.drop().await;
}

#[tokio::test]
async fn code_dies_after_five_wrong_tries_and_with_time() {
    let t = TestDb::new().await;
    post(&app(&t, rules(None)), "signup", store(|_| {})).await;
    let mail = Arc::new(Post::default());
    let app = app(&t, rules(Some(mail.clone())));
    let ask = json!({ "email": EMAIL, "purpose": "password" });
    let try_code = async |code: &str| {
        let r = post(
            &app,
            "password",
            json!({ "email": EMAIL, "code": code, "new_password": "new-long-password" }),
        )
        .await;
        (r.status, message(&r).to_owned())
    };
    post(&app, "code", ask.clone()).await;
    let code = mail.code(1).await;
    let wrong = if code == "000000" { "111111" } else { "000000" };
    for _ in 0..5 {
        assert!(try_code(wrong).await.1.contains("Неверный код"));
    }
    assert!(try_code(&code).await.1.contains("не действует"));

    let age = async |minutes: i32| {
        sqlx::query("UPDATE email_codes SET sent_at = sent_at - make_interval(mins => $1)")
            .bind(minutes)
            .execute(&t.owner)
            .await
            .unwrap();
    };
    age(2).await;
    post(&app, "code", ask).await;
    let code = mail.code(2).await;
    age(16).await;
    assert!(try_code(&code).await.1.contains("не действует"));
    age(-15).await;
    assert_eq!(try_code(&code).await.0, StatusCode::NO_CONTENT);
    t.drop().await;
}

/// Без почты восстановления нет.
#[tokio::test]
async fn without_mail_password_is_not_restored() {
    let t = TestDb::new().await;
    let app = app(&t, rules(None));
    let r = post(&app, "code", json!({ "email": EMAIL, "purpose": "password" })).await;
    assert!(message(&r).contains("не отправляет письма"), "{:?}", r.body);
    let r = post(
        &app,
        "password",
        json!({ "email": EMAIL, "code": "123456", "new_password": "new-long-password" }),
    )
    .await;
    assert!(message(&r).contains("не отправляет письма"), "{:?}", r.body);
    t.drop().await;
}
