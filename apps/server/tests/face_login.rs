//! Вход и подтверждение операций на телефоне по Face ID (ADR-0096): телефон изображает ключ P-256, который подписывает ответы.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use common::{Resp, TestDb, bearer, call};
use contracts::api::Confirmation;
use contracts::{Permission, RoleCode};
use module_auth::confirm_by_any;
use module_core::audit::Confirmed;
use platform::{AppError, Ctx, Granted};
use retail_server::seed;
use ring::digest::{SHA256, digest};
use ring::rand::SystemRandom;
use ring::signature::{ECDSA_P256_SHA256_ASN1_SIGNING, EcdsaKeyPair, KeyPair};
use serde_json::{Value, json};

const EMAIL: &str = "owner@example.test";
const PASSWORD: &str = "owner-password-123";
const HOST: &str = "shop.example.test";
const SPKI: &str = "3059301306072a8648ce3d020106082a8648ce3d030107034200";

async fn post(app: &Router, path: &str, headers: &[(&str, &str)], body: Value) -> Resp {
    call(app, "POST", &format!("/api/v1/auth{path}"), headers, Some(body)).await
}

async fn register(app: &Router, name: &str) -> String {
    let body =
        json!({"email": EMAIL, "password": PASSWORD, "device_name": name, "platform": "ios", "app_version": "0.1.0"});
    let r = post(app, "/devices/register", &[], body).await;
    r.body["device_token"].as_str().unwrap().to_owned()
}

async fn pin_login(app: &Router, device: &str, user: uuid::Uuid, pin: &str) -> String {
    let r = post(
        app,
        "/login/pin",
        &[("x-device-token", device)],
        json!({"user_id": user, "pin": pin}),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    bearer(r.body["session_token"].as_str().unwrap())
}

/// Face ID действует только на личном устройстве (ADR-0107): чьё оно.
async fn give(t: &TestDb, device: &str, user: uuid::Uuid) {
    let id = uuid::Uuid::parse_str(device.split_once('.').unwrap().0).unwrap();
    sqlx::query("UPDATE devices SET owner_user_id = $2 WHERE id = $1")
        .bind(id)
        .bind(user)
        .execute(&t.owner)
        .await
        .unwrap();
}

struct Phone {
    key: EcdsaKeyPair,
}

impl Phone {
    fn new() -> Self {
        let rng = SystemRandom::new();
        let doc = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng).unwrap();
        let key = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, doc.as_ref(), &rng).unwrap();
        Self { key }
    }

    fn client(kind: &str, challenge: &str, origin: &str) -> String {
        json!({"type": kind, "challenge": challenge, "origin": origin, "crossOrigin": false}).to_string()
    }

    async fn enable(&self, app: &Router, session: &str, pin: &str, origin: &str) -> Resp {
        let auth = [("authorization", session), ("host", HOST)];
        let start = post(app, "/face/start", &auth, json!({ "pin": pin })).await;
        if start.status != StatusCode::OK {
            return start;
        }
        let mut spki: Vec<u8> = (0..SPKI.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&SPKI[i..i + 2], 16).unwrap())
            .collect();
        spki.extend_from_slice(self.key.public_key().as_ref());
        let client = Self::client("webauthn.create", start.body["challenge"].as_str().unwrap(), origin);
        let body = json!({"credential_id": B64.encode("ключ-1"), "public_key": B64.encode(spki), "client_data": B64.encode(client)});
        post(app, "/face", &auth, body).await
    }

    /// Ответ телефона: `site` — на каком сайте, `flags` — узнан ли человек.
    fn answer(&self, challenge: &str, site: &str, flags: u8) -> Value {
        let mut data = digest(&SHA256, site.as_bytes()).as_ref().to_vec();
        data.extend_from_slice(&[flags, 0, 0, 0, 0]);
        let client = Self::client("webauthn.get", challenge, &format!("https://{site}"));
        let mut signed = data.clone();
        signed.extend_from_slice(digest(&SHA256, client.as_bytes()).as_ref());
        let signature = self.key.sign(&SystemRandom::new(), &signed).unwrap();
        json!({"authenticator_data": B64.encode(data), "client_data": B64.encode(client), "signature": B64.encode(signature)})
    }

    async fn login(&self, app: &Router, device: &str) -> Resp {
        let c = challenge(app, device).await;
        post(
            app,
            "/login/face",
            &[("x-device-token", device)],
            self.answer(&c, HOST, 5),
        )
        .await
    }
}

/// Подтверждение операции: задание вошедшему и ответ телефона.
async fn confirm(app: &Router, session: &str, phone: &Phone) -> Resp {
    let auth = [("authorization", session)];
    let start = post(app, "/confirm/face/start", &auth, json!({})).await;
    assert_eq!(start.status, StatusCode::OK, "{:?}", start.body);
    let answer = phone.answer(start.body["challenge"].as_str().unwrap(), HOST, 5);
    post(app, "/confirm/face", &auth, answer).await
}

async fn challenge(app: &Router, device: &str) -> String {
    let r = post(app, "/login/face/start", &[("x-device-token", device)], json!({})).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    r.body["challenge"].as_str().unwrap().to_owned()
}

/// Постоянный PIN-код вместо временного.
async fn own_pin(app: &Router, device: &str, user: &seed::SeededUser, pin: &str) -> String {
    let auth = pin_login(app, device, user.user_id, &user.temporary_pin).await;
    let body = json!({"current_pin": user.temporary_pin, "new_pin": pin});
    let r = post(app, "/pin/change", &[("authorization", &auth)], body).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    auth
}

#[tokio::test]
async fn employee_enables_face_id_with_pin_and_logs_in() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let device = register(&app, "Телефон").await;
    let seller = s.users.iter().find(|u| u.role == RoleCode::Seller).unwrap();
    let auth = own_pin(&app, &device, seller, "5937").await;
    give(&t, &device, seller.user_id).await;
    let https = format!("https://{HOST}");
    let phone = Phone::new();

    // Не включён: ключа нет, войти нечем.
    let start = post(&app, "/login/face/start", &[("x-device-token", &device)], json!({})).await;
    assert_eq!(start.body["credential_id"], Value::Null);
    assert_eq!(
        phone.login(&app, &device).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    // Чужой PIN-код и чужой сайт включить не дают.
    let wrong = phone.enable(&app, &auth, "1048", &https).await;
    assert_eq!(wrong.body["code"], "wrong_pin", "{:?}", wrong.body);
    assert_eq!(wrong.status, StatusCode::UNPROCESSABLE_ENTITY);
    let foreign = phone.enable(&app, &auth, "5937", "https://evil.example.test").await;
    assert_eq!(foreign.status, StatusCode::UNPROCESSABLE_ENTITY);

    let on = phone.enable(&app, &auth, "5937", &https).await;
    assert_eq!(on.status, StatusCode::NO_CONTENT, "{:?}", on.body);
    let st = call(&app, "GET", "/api/v1/auth/face", &[("authorization", &auth)], None).await;
    assert_eq!(st.body["user_id"], json!(seller.user_id));

    // 1137: экран входа знает, чей Face ID на телефоне; на другом устройстве его нет.
    let users = |token: String| {
        let app = &app;
        async move {
            let list = call(
                app,
                "GET",
                "/api/v1/auth/lock-screen/users",
                &[("x-device-token", &token)],
                None,
            )
            .await;
            let list = list.body.as_array().unwrap().clone();
            list.iter()
                .filter(|u| u["face"] == true)
                .map(|u| u["user_id"].clone())
                .collect::<Vec<_>>()
        }
    };
    assert_eq!(users(device.clone()).await, vec![json!(seller.user_id)]);
    assert_eq!(users(register(&app, "Второй телефон").await).await, Vec::<Value>::new());
    let start = post(&app, "/login/face/start", &[("x-device-token", &device)], json!({})).await;
    assert_eq!(start.body["user_id"], json!(seller.user_id));

    let ok = phone.login(&app, &device).await;
    assert_eq!(ok.status, StatusCode::OK, "{:?}", ok.body);
    assert_eq!(ok.body["must_change_pin"], false);
    let session = bearer(ok.body["session_token"].as_str().unwrap());
    let me = call(&app, "GET", "/api/v1/auth/me", &[("authorization", &session)], None).await;
    assert_eq!(me.body["user_id"], json!(seller.user_id));

    // Выключил — ключ не действует.
    let off = post(&app, "/face/off", &[("authorization", &session)], json!({})).await;
    assert_eq!(off.status, StatusCode::NO_CONTENT);
    assert_eq!(
        phone.login(&app, &device).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    t.drop().await;
}

#[tokio::test]
async fn forged_answers_do_not_log_in() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let device = register(&app, "Телефон").await;
    let other = register(&app, "Другой телефон").await;
    let seller = s.users.iter().find(|u| u.role == RoleCode::Seller).unwrap();
    let auth = own_pin(&app, &device, seller, "5937").await;
    give(&t, &device, seller.user_id).await;
    let phone = Phone::new();
    let on = phone.enable(&app, &auth, "5937", &format!("https://{HOST}")).await;
    assert_eq!(on.status, StatusCode::NO_CONTENT, "{:?}", on.body);
    let token = [("x-device-token", device.as_str())];
    let refused = |r: Resp, what: &str| assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{what}: {:?}", r.body);

    refused(Phone::new().login(&app, &device).await, "другой ключ");
    refused(phone.login(&app, &other).await, "другой телефон");
    let c = challenge(&app, &device).await;
    refused(
        post(&app, "/login/face", &token, phone.answer(&c, HOST, 1)).await,
        "человек не узнан",
    );
    let c = challenge(&app, &device).await;
    refused(
        post(&app, "/login/face", &token, phone.answer(&c, "evil.example.test", 5)).await,
        "другой сайт",
    );
    refused(
        post(&app, "/login/face", &token, phone.answer("AAAA", HOST, 5)).await,
        "без задания",
    );
    let c = challenge(&app, &device).await;
    refused(
        post(&app, "/login/face", &token, phone.answer("AAAA", HOST, 5)).await,
        "чужое задание",
    );
    refused(
        post(&app, "/login/face", &token, phone.answer(&c, HOST, 5)).await,
        "задание уже израсходовано",
    );
    let c = challenge(&app, &device).await;
    sqlx::query("UPDATE face_challenges SET expires_at = now() - interval '1 second'")
        .execute(&t.owner)
        .await
        .unwrap();
    refused(
        post(&app, "/login/face", &token, phone.answer(&c, HOST, 5)).await,
        "задание устарело",
    );
    // Верный ответ принимается один раз.
    let c = challenge(&app, &device).await;
    let good = phone.answer(&c, HOST, 5);
    assert_eq!(
        post(&app, "/login/face", &token, good.clone()).await.status,
        StatusCode::OK
    );
    refused(post(&app, "/login/face", &token, good).await, "повтор ответа");
    t.drop().await;
}

#[tokio::test]
async fn pin_reset_and_closed_access_turn_face_id_off() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let device = register(&app, "Телефон").await;
    let seller = s.users.iter().find(|u| u.role == RoleCode::Seller).unwrap();
    let auth = own_pin(&app, &device, seller, "5937").await;
    give(&t, &device, seller.user_id).await;
    let phone = Phone::new();
    let https = format!("https://{HOST}");
    for change in [
        "UPDATE users SET pin_temporary = true, pin_hash = pin_hash || 'x' WHERE id = $1",
        "UPDATE users SET access_closed_at = now() WHERE id = $1",
    ] {
        assert_eq!(
            phone.enable(&app, &auth, "5937", &https).await.status,
            StatusCode::NO_CONTENT
        );
        let before: String = sqlx::query_scalar("SELECT pin_hash FROM users WHERE id = $1")
            .bind(seller.user_id)
            .fetch_one(&t.owner)
            .await
            .unwrap();
        sqlx::query(change)
            .bind(seller.user_id)
            .execute(&t.owner)
            .await
            .unwrap();
        sqlx::query("UPDATE users SET pin_temporary = false, pin_hash = $2, access_closed_at = NULL WHERE id = $1")
            .bind(seller.user_id)
            .bind(before)
            .execute(&t.owner)
            .await
            .unwrap();
        // Доступ снова открыт, но ключ уже удалён.
        assert_eq!(
            phone.login(&app, &device).await.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{change}"
        );
    }
    t.drop().await;
}

/// Подтверждает владелец ключа, и только со своими правами: чужой Face ID права не даёт.
#[tokio::test]
async fn face_id_confirms_with_the_rights_of_its_owner() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let device = register(&app, "Телефон").await;
    let other = register(&app, "Другой телефон").await;
    let user = |role| s.users.iter().find(|u| u.role == role).unwrap();
    let (marina, tatiana) = (user(RoleCode::Manager), user(RoleCode::Seller));
    let manager = own_pin(&app, &device, marina, "5937").await;
    let seller = own_pin(&app, &device, tatiana, "6048").await;
    give(&t, &device, tatiana.user_id).await;
    let https = format!("https://{HOST}");
    let writeoff = Permission::StockWriteoffPost;
    let ctx = |device_id, user: &seed::SeededUser| Ctx {
        tenant_id: s.tenant_id,
        store_id: Some(s.store_id),
        device_id: Some(device_id),
        user_id: Some(user.user_id),
        granted: Granted::default(),
        pin_free: false,
    };
    let ids: Vec<uuid::Uuid> =
        sqlx::query_scalar("SELECT id FROM devices WHERE name LIKE '%елефон' ORDER BY name DESC")
            .fetch_all(&t.owner)
            .await
            .unwrap();
    let [here, there] = ids[..] else {
        panic!("два телефона")
    };
    let refused = |r: Result<module_auth::Confirmer, AppError>, what: &str| {
        assert!(matches!(&r, Err(AppError::Validation(_))), "{what}: {r:?}");
    };
    let text = |r: &Resp| r.body["code"].as_str().unwrap().to_owned();

    // Телефон Татьяны: права на списание у продавца нет.
    let phone = Phone::new();
    assert_eq!(
        phone.enable(&app, &seller, "6048", &https).await.status,
        StatusCode::NO_CONTENT
    );
    let r = confirm(&app, &seller, &phone).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let by = Confirmation::Face { code: text(&r) };
    let now = chrono::Utc::now();
    refused(
        confirm_by_any(&t.db, &ctx(here, tatiana), writeoff, Some(&by), now).await,
        "Face ID продавца",
    );
    let sell = confirm_by_any(&t.db, &ctx(here, tatiana), Permission::PosSell, Some(&by), now).await;
    let sell = sell.unwrap();
    assert_eq!((sell.by, sell.user_id), (Confirmed::Face, tatiana.user_id));

    // Телефон отдали Марине: код продавца больше не действует, входит и подтверждает только она.
    give(&t, &device, marina.user_id).await;
    let phone = Phone::new();
    assert_eq!(
        phone.enable(&app, &manager, "5937", &https).await.status,
        StatusCode::NO_CONTENT
    );
    refused(
        confirm_by_any(&t.db, &ctx(here, tatiana), Permission::PosSell, Some(&by), now).await,
        "телефон чужой",
    );
    let by = Confirmation::Face {
        code: text(&confirm(&app, &manager, &phone).await),
    };
    let ok = confirm_by_any(&t.db, &ctx(here, marina), writeoff, Some(&by), now)
        .await
        .unwrap();
    assert_eq!(ok.user_id, marina.user_id);
    let later = now + chrono::Duration::minutes(6);
    for (c, at, what) in [
        (ctx(there, marina), now, "другой телефон"),
        (ctx(here, tatiana), now, "вошёл другой сотрудник"),
        (ctx(here, marina), later, "код устарел"),
    ] {
        refused(confirm_by_any(&t.db, &c, writeoff, Some(&by), at).await, what);
    }

    // Подделка, повтор ответа и ответ на задание входа.
    assert_eq!(
        confirm(&app, &manager, &Phone::new()).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let auth = [("authorization", manager.as_str())];
    let login = challenge(&app, &device).await;
    let r = post(&app, "/confirm/face", &auth, phone.answer(&login, HOST, 5)).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "задание входа");
    let start = post(&app, "/confirm/face/start", &auth, json!({})).await;
    let answer = phone.answer(start.body["challenge"].as_str().unwrap(), HOST, 5);
    let r = post(
        &app,
        "/login/face",
        &[("x-device-token", device.as_str())],
        answer.clone(),
    )
    .await;
    assert_eq!(
        r.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "вход ответом на подтверждение"
    );
    assert_eq!(
        post(&app, "/confirm/face", &auth, answer.clone()).await.status,
        StatusCode::OK
    );
    let again = post(&app, "/confirm/face", &auth, answer).await;
    assert_eq!(again.status, StatusCode::UNPROCESSABLE_ENTITY, "повтор ответа");

    // Смену открыли по Face ID: в таблице — «pin», понятный прежним версиям, в подробностях журнала — пометка.
    let body = json!({"cash_start": 0, "staff": [by], "confirmation": by});
    let r = call(&app, "POST", "/api/v1/pos/shifts/open", &auth, Some(body)).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let log: (String, Option<String>) = sqlx::query_as(
        "SELECT confirmed_by, diff->>'face' FROM audit_log WHERE entity = 'shifts' ORDER BY at DESC, id DESC LIMIT 1",
    )
    .fetch_one(&t.owner)
    .await
    .unwrap();
    assert_eq!(log, ("pin".into(), Some("true".into())));

    // Без ключа на телефоне подтвердить нечем.
    assert_eq!(
        confirm(&app, &pin_login(&app, &other, tatiana.user_id, "6048").await, &phone)
            .await
            .status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    t.drop().await;
}
