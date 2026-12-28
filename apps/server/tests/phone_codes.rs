//! Личный телефон сотрудника подключают одноразовым кодом из его карточки (ADR-0117).
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{Resp, TestDb, bearer, call, sign_in};
use contracts::RoleCode;
use module_sync::net::Net;
use platform::session::SessionKeys;
use retail_server::seed::{self, SeededUser};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@codes.test";
const PASSWORD: &str = "owner-password-123";

async fn post(app: &Router, path: &str, headers: &[(&str, &str)], body: Value) -> Resp {
    call(app, "POST", &format!("/api/v1{path}"), headers, Some(body)).await
}

async fn issue(app: &Router, auth: &str, to: Uuid, by: (Uuid, &str)) -> Resp {
    let body = json!({"user_id": to, "confirmation": {"by": "pin", "pin": by.1, "user_id": by.0}});
    post(app, "/auth/devices/codes", &[("authorization", auth)], body).await
}

fn code_of(r: &Resp) -> String {
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    r.body["code"].as_str().unwrap().to_owned()
}

/// Код, которого у магазина точно нет.
fn other_than(code: &str) -> String {
    format!("{:06}", (code.parse::<u32>().unwrap() + 1) % 1_000_000)
}

async fn check(app: &Router, shop: &str, code: &str) -> Resp {
    post(app, "/phone/check", &[], json!({"shop": shop, "code": code})).await
}

async fn connect(app: &Router, shop: &str, code: &str, pin: Option<&str>) -> Resp {
    let body = json!({"shop": shop, "code": code, "platform": "ios", "app_version": "1", "pin": pin});
    post(app, "/phone/connect", &[], body).await
}

fn refused(r: &Resp, text: &str) {
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    assert!(r.body["message"].as_str().unwrap().contains(text), "{:?}", r.body);
}

struct Shop {
    t: TestDb,
    app: Router,
    /// Код магазина в адресе страницы телефона.
    code: String,
    device: String,
    boss: String,
    owner: SeededUser,
    manager: SeededUser,
    seller: SeededUser,
}

async fn shop() -> Shop {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let mut users = s.users;
    let mut user = |role| {
        let i = users.iter().position(|u| u.role == role).unwrap();
        users.swap_remove(i)
    };
    let (owner, manager, seller) = (user(RoleCode::Owner), user(RoleCode::Manager), user(RoleCode::Seller));
    let (device, boss) = sign_in(&app, EMAIL, PASSWORD, owner.user_id, &owner.temporary_pin, "4821").await;
    let link = call(
        &app,
        "GET",
        "/api/v1/sales/phone-page",
        &[("x-device-token", &device)],
        None,
    )
    .await;
    let code = link.body["code"].as_str().unwrap().to_owned();
    Shop {
        t,
        app,
        code,
        device,
        boss,
        owner,
        manager,
        seller,
    }
}

#[tokio::test]
async fn employee_connects_own_phone_with_a_code() {
    let s = shop().await;
    let (app, by) = (&s.app, (s.owner.user_id, "4821"));
    let wrong = issue(app, &s.boss, s.seller.user_id, (s.owner.user_id, "1111")).await;
    assert_eq!(wrong.body["code"], "wrong_pin");
    let old = code_of(&issue(app, &s.boss, s.seller.user_id, by).await);
    let code = code_of(&issue(app, &s.boss, s.seller.user_id, by).await);
    assert_eq!(code.len(), 6);

    // Новый код заменил прежний; чужой магазин и чужой код — одинаковый ответ.
    if old != code {
        refused(&check(app, &s.code, &old).await, "Код неверный");
    }
    refused(&check(app, "нет-такого", &code).await, "Код неверный");
    let who = check(app, &s.code, &code).await;
    assert_eq!(who.status, StatusCode::OK, "{:?}", who.body);
    assert_eq!(who.body["store_name"], "Демо");
    assert_eq!(who.body["new_pin"], true);

    // PIN-код временный: без своего телефон не подключается, и код от этого не пропадает.
    let none = connect(app, &s.code, &code, None).await;
    assert_eq!(none.status, StatusCode::UNPROCESSABLE_ENTITY);
    let ok = connect(app, &s.code, &code, Some("5937")).await;
    assert_eq!(ok.status, StatusCode::OK, "{:?}", ok.body);
    assert_eq!(ok.body["user_id"], json!(s.seller.user_id));
    let phone = ok.body["device_token"].as_str().unwrap().to_owned();
    refused(&connect(app, &s.code, &code, Some("6048")).await, "устарел");

    // Телефон сразу личный, вход — новым PIN-кодом.
    let head = [("x-device-token", phone.as_str())];
    let body = json!({"user_id": s.seller.user_id, "pin": "5937"});
    let own = post(app, "/auth/login/pin", &head, body).await;
    assert_eq!(own.status, StatusCode::OK, "{:?}", own.body);
    let sale = bearer(own.body["session_token"].as_str().unwrap());
    let body = json!({"user_id": s.owner.user_id, "pin": "4821"});
    let foreign = post(app, "/auth/login/pin", &head, body).await;
    assert_eq!(foreign.status, StatusCode::UNPROCESSABLE_ENTITY);
    let rows = call(app, "GET", "/api/v1/auth/devices", &[("authorization", &s.boss)], None).await;
    let row = rows
        .body
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["this"] == false)
        .unwrap();
    assert_eq!(row["owner_user_id"], json!(s.seller.user_id));
    assert!(row["name"].as_str().unwrap().starts_with("iPhone · "));

    // Второй телефон: свой PIN-код уже есть и этим путём не меняется.
    let code = code_of(&issue(app, &s.boss, s.seller.user_id, by).await);
    assert_eq!(check(app, &s.code, &code).await.body["new_pin"], false);
    let ok = connect(app, &s.code, &code, Some("7159")).await;
    assert_eq!(ok.status, StatusCode::OK, "{:?}", ok.body);
    let second = ok.body["device_token"].as_str().unwrap().to_owned();
    let head = [("x-device-token", second.as_str())];
    let body = json!({"user_id": s.seller.user_id, "pin": "7159"});
    assert_eq!(
        post(app, "/auth/login/pin", &head, body).await.body["code"],
        "wrong_pin"
    );

    // У продавца права «Устройства» нет — ни выдать, ни отменить.
    let own_code = issue(app, &sale, s.seller.user_id, (s.seller.user_id, "5937")).await;
    assert_eq!(own_code.status, StatusCode::FORBIDDEN);
    let path = format!("/auth/devices/codes/{}/cancel", s.seller.user_id);
    let r = post(app, &path, &[("authorization", &sale)], json!({})).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    s.t.drop().await;
}

#[tokio::test]
async fn code_expires_is_cancelled_and_does_not_survive_guessing() {
    let s = shop().await;
    let (app, by) = (&s.app, (s.owner.user_id, "4821"));
    let new_code = async || code_of(&issue(app, &s.boss, s.seller.user_id, by).await);

    let code = new_code().await;
    let path = format!("/auth/devices/codes/{}/cancel", s.seller.user_id);
    let r = post(app, &path, &[("authorization", &s.boss)], json!({})).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    refused(&check(app, &s.code, &code).await, "устарел");

    let code = new_code().await;
    sqlx::query("UPDATE phone_codes SET expires_at = expires_at - interval '10 minutes'")
        .execute(&s.t.owner)
        .await
        .unwrap();
    refused(&connect(app, &s.code, &code, Some("5937")).await, "устарел");

    let code = new_code().await;
    for _ in 0..5 {
        refused(&check(app, &s.code, &other_than(&code)).await, "Код неверный");
    }
    refused(&check(app, &s.code, &code).await, "устарел");
    let code = new_code().await;
    assert_eq!(check(app, &s.code, &code).await.status, StatusCode::OK);

    // Доступ закрыли — код больше не подключает.
    sqlx::query("UPDATE users SET access_closed_at = now() WHERE id = $1")
        .bind(s.seller.user_id)
        .execute(&s.t.owner)
        .await
        .unwrap();
    let closed = connect(app, &s.code, &code, Some("5937")).await;
    assert_eq!(closed.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", closed.body);
    s.t.drop().await;
}

/// Право «Устройства» у управляющего не даёт подключить телефон тому, у кого прав больше.
#[tokio::test]
async fn code_is_issued_only_within_own_rights() {
    let s = shop().await;
    let (app, m) = (&s.app, &s.manager);
    sqlx::query(
        "INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
         SELECT tenant_id, id, 'settings.devices', 'all', true FROM roles WHERE code = 'manager'
         ON CONFLICT DO NOTHING",
    )
    .execute(&s.t.owner)
    .await
    .unwrap();
    let (_, auth) = sign_in(app, EMAIL, PASSWORD, m.user_id, &m.temporary_pin, "6048").await;
    let by = (m.user_id, "6048");
    refused(
        &issue(app, &auth, s.owner.user_id, by).await,
        "выдаёт владелец магазина",
    );
    code_of(&issue(app, &auth, s.seller.user_id, by).await);
    code_of(&issue(app, &auth, m.user_id, by).await);
    // С подтверждением владельца можно и ему.
    code_of(&issue(app, &auth, s.owner.user_id, (s.owner.user_id, "4821")).await);
    s.t.drop().await;
}

/// С компьютера код просят у сервера учёта: телефон подключается к нему же.
#[tokio::test]
async fn code_is_issued_from_a_computer() {
    let s = shop().await;
    let pc = TestDb::new().await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream = format!("http://{}", listener.local_addr().unwrap());
    let served = s.app.clone();
    tokio::spawn(async move { axum::serve(listener, served).await.unwrap() });
    let file = std::env::temp_dir().join(format!("net-{}.json", Uuid::now_v7()));
    let keys = SessionKeys::new(b"local-secret-local-secret-local-secret".to_vec(), 12);
    let state = retail_server::state(pc.db.clone(), keys);
    let lapp = retail_server::local_app(state, &[], pc.owner.clone(), Net::open(&file));
    let link = json!({ "upstream": upstream, "device_token": s.device });
    let r = post(&lapp, "/sync/local/bootstrap", &[], link).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let body = json!({"user_id": s.owner.user_id, "pin": "4821"});
    let r = post(&lapp, "/auth/login/pin", &[("x-device-token", &s.device)], body).await;
    let auth = bearer(r.body["session_token"].as_str().unwrap());

    let code = code_of(&issue(&lapp, &auth, s.seller.user_id, (s.owner.user_id, "4821")).await);
    let who = check(&s.app, &s.code, &code).await;
    assert_eq!(who.status, StatusCode::OK, "{:?}", who.body);
    std::fs::remove_file(&file).ok();
    s.t.drop().await;
    pc.drop().await;
}
