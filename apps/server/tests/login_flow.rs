//! Вход по PIN и бейджу, меню по правам, проверка прав на сервере (веха В0, ТЗ 4.3, 5.2).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{TestDb, bearer, call};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};

const OWNER_EMAIL: &str = "owner@example.test";
const OWNER_PASSWORD: &str = "owner-password-123";

async fn register(app: &Router) -> String {
    let r = call(
        app,
        "POST",
        "/api/v1/auth/devices/register",
        &[],
        Some(json!({"email": OWNER_EMAIL, "password": OWNER_PASSWORD, "device_name": "Касса 1", "platform": "windows", "app_version": "0.1.0"})),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    r.body["device_token"].as_str().unwrap().to_owned()
}

async fn pin_login(app: &Router, device: &str, user: uuid::Uuid, pin: &str) -> common::Resp {
    call(
        app,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", device)],
        Some(json!({"user_id": user, "pin": pin})),
    )
    .await
}

fn user(s: &Seeded, role: RoleCode) -> &seed::SeededUser {
    s.users.iter().find(|u| u.role == role).unwrap()
}

fn menu(me: &Value) -> Vec<String> {
    me["menu"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["title"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn health_is_public() {
    let t = TestDb::new().await;
    let r = call(&t.app(), "GET", "/api/v1/core/health", &[], None).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["status"], "ok");
    t.drop().await;
}

#[tokio::test]
async fn texts_follow_the_language_of_the_program() {
    let t = TestDb::new().await;
    let app = t.app();
    let ask = async |lang: &str| {
        let r = call(
            &app,
            "GET",
            "/api/v1/auth/lock-screen/users",
            &[("x-device-token", "none"), ("accept-language", lang)],
            None,
        )
        .await;
        assert_eq!(r.status, StatusCode::UNAUTHORIZED);
        r.body["message"].as_str().unwrap().to_owned()
    };
    assert_eq!(ask("ru").await, "устройство не зарегистрировано");
    assert_eq!(
        ask("kk").await,
        i18n::with(i18n::Lang::Kk, || i18n::tr("error-device-unknown"))
    );
    assert_ne!(ask("kk").await, ask("ru").await);
    // Незнакомый язык — русский.
    assert_eq!(ask("en-US,en;q=0.9").await, ask("ru").await);
    t.drop().await;
}

#[tokio::test]
async fn owner_registers_device_then_logs_in_by_pin_and_must_change_temporary_pin() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", OWNER_EMAIL, OWNER_PASSWORD).await.unwrap();

    let bad = call(&app, "POST", "/api/v1/auth/devices/register", &[], Some(json!({"email": OWNER_EMAIL, "password": "wrong", "device_name": "К", "platform": "windows", "app_version": "0.1.0"}))).await;
    assert_eq!(bad.status, StatusCode::UNPROCESSABLE_ENTITY);
    let device = register(&app).await;

    let users = call(
        &app,
        "GET",
        "/api/v1/auth/lock-screen/users",
        &[("x-device-token", &device)],
        None,
    )
    .await;
    assert_eq!(users.status, StatusCode::OK);
    assert_eq!(users.body.as_array().unwrap().len(), 3);
    assert!(
        users
            .body
            .as_array()
            .unwrap()
            .iter()
            .any(|u| u["display_name"] == "Дарья С." && u["role_name"] == "Владелец")
    );

    let owner = user(&s, RoleCode::Owner);
    let login = pin_login(&app, &device, owner.user_id, &owner.temporary_pin).await;
    assert_eq!(login.status, StatusCode::OK, "{:?}", login.body);
    assert_eq!(login.body["must_change_pin"], true);
    let token = login.body["session_token"].as_str().unwrap().to_owned();
    let auth = bearer(&token);

    // С временным PIN прав нет: меню пустое, чужие маршруты закрыты.
    let me = call(&app, "GET", "/api/v1/auth/me", &[("authorization", &auth)], None).await;
    assert_eq!(me.status, StatusCode::OK);
    assert_eq!(me.body["must_change_pin"], true);
    assert!(menu(&me.body).is_empty());
    let roles = call(&app, "GET", "/api/v1/auth/roles", &[("authorization", &auth)], None).await;
    assert_eq!(roles.status, StatusCode::FORBIDDEN);

    let trivial = call(
        &app,
        "POST",
        "/api/v1/auth/pin/change",
        &[("authorization", &auth)],
        Some(json!({"current_pin": owner.temporary_pin, "new_pin": "1234"})),
    )
    .await;
    assert_eq!(trivial.status, StatusCode::UNPROCESSABLE_ENTITY);
    let wrong_current = call(
        &app,
        "POST",
        "/api/v1/auth/pin/change",
        &[("authorization", &auth)],
        Some(json!({"current_pin": "0000", "new_pin": "4821"})),
    )
    .await;
    assert_eq!(wrong_current.status, StatusCode::UNAUTHORIZED);
    let changed = call(
        &app,
        "POST",
        "/api/v1/auth/pin/change",
        &[("authorization", &auth)],
        Some(json!({"current_pin": owner.temporary_pin, "new_pin": "4821"})),
    )
    .await;
    assert_eq!(changed.status, StatusCode::NO_CONTENT);

    let me = call(&app, "GET", "/api/v1/auth/me", &[("authorization", &auth)], None).await;
    assert_eq!(me.body["must_change_pin"], false);
    assert_eq!(
        menu(&me.body),
        [
            "Касса",
            "Главная",
            "Продажи",
            "Склад",
            "Контрагенты",
            "Финансы",
            "Аналитика",
            "Персонал",
            "Помощник",
            "Настройки"
        ]
    );
    assert_eq!(me.body["role_name"], "Владелец");
    assert_eq!(me.body["store_name"], "Демо");
    let roles = call(&app, "GET", "/api/v1/auth/roles", &[("authorization", &auth)], None).await;
    assert_eq!(roles.status, StatusCode::OK);
    assert_eq!(roles.body.as_array().unwrap().len(), 3);

    let relogin = pin_login(&app, &device, owner.user_id, "4821").await;
    assert_eq!(relogin.status, StatusCode::OK);
    assert_eq!(relogin.body["must_change_pin"], false);

    let audit: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_log WHERE action = 'login'")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(audit, 2);
    t.drop().await;
}

#[tokio::test]
async fn seller_logs_in_by_badge_and_sees_only_allowed_sections() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", OWNER_EMAIL, OWNER_PASSWORD).await.unwrap();
    let device = register(&app).await;
    let seller = user(&s, RoleCode::Seller);

    let unknown = call(
        &app,
        "POST",
        "/api/v1/auth/login/badge",
        &[("x-device-token", &device)],
        Some(json!({"code": "B00000000000"})),
    )
    .await;
    assert_eq!(unknown.status, StatusCode::UNAUTHORIZED);
    let login = call(
        &app,
        "POST",
        "/api/v1/auth/login/badge",
        &[("x-device-token", &device)],
        Some(json!({"code": seller.badge.to_lowercase()})),
    )
    .await;
    assert_eq!(login.status, StatusCode::OK, "{:?}", login.body);
    let auth = bearer(login.body["session_token"].as_str().unwrap());
    let changed = call(
        &app,
        "POST",
        "/api/v1/auth/pin/change",
        &[("authorization", &auth)],
        Some(json!({"current_pin": seller.temporary_pin, "new_pin": "5937"})),
    )
    .await;
    assert_eq!(changed.status, StatusCode::NO_CONTENT);

    let me = call(&app, "GET", "/api/v1/auth/me", &[("authorization", &auth)], None).await;
    assert_eq!(
        menu(&me.body),
        [
            "Касса",
            "Главная",
            "Продажи",
            "Склад",
            "Контрагенты",
            "Персонал",
            "Помощник"
        ]
    );
    let roles = call(&app, "GET", "/api/v1/auth/roles", &[("authorization", &auth)], None).await;
    assert_eq!(roles.status, StatusCode::FORBIDDEN);
    assert_eq!(roles.body["code"], "forbidden");

    let badge_audit: i64 =
        sqlx::query_scalar("SELECT count(*) FROM audit_log WHERE action = 'login' AND confirmed_by = 'badge'")
            .fetch_one(&t.owner)
            .await
            .unwrap();
    assert_eq!(badge_audit, 1);
    t.drop().await;
}

#[tokio::test]
async fn five_wrong_pins_pause_login() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", OWNER_EMAIL, OWNER_PASSWORD).await.unwrap();
    let device = register(&app).await;
    let manager = user(&s, RoleCode::Manager);
    let wrong = if manager.temporary_pin == "9081" {
        "9082"
    } else {
        "9081"
    };

    for attempt in 1..=4 {
        let r = pin_login(&app, &device, manager.user_id, wrong).await;
        assert_eq!(r.status, StatusCode::UNAUTHORIZED, "попытка {attempt}");
        assert_eq!(r.body["code"], "wrong_pin");
    }
    let fifth = pin_login(&app, &device, manager.user_id, wrong).await;
    assert_eq!(fifth.status, StatusCode::LOCKED);
    let correct_but_paused = pin_login(&app, &device, manager.user_id, &manager.temporary_pin).await;
    assert_eq!(correct_but_paused.status, StatusCode::LOCKED);
    // По этому числу программа показывает «Повторите через 4:32».
    let left = correct_but_paused.body["retry_after"].as_i64().unwrap();
    assert!((280..=300).contains(&left), "осталось {left} с");
    t.drop().await;
}

/// Прежний PIN-код при смене считается так же, как при входе: пять неверных — пауза.
#[tokio::test]
async fn wrong_current_pins_pause_the_change() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", OWNER_EMAIL, OWNER_PASSWORD).await.unwrap();
    let device = register(&app).await;
    let m = user(&s, RoleCode::Manager);
    let login = pin_login(&app, &device, m.user_id, &m.temporary_pin).await;
    let auth = bearer(login.body["session_token"].as_str().unwrap());
    let wrong = if m.temporary_pin == "9081" { "9082" } else { "9081" };
    let change = async |current: &str| {
        let body = json!({ "current_pin": current, "new_pin": "7395" });
        let head = [("authorization", auth.as_str())];
        call(&app, "POST", "/api/v1/auth/pin/change", &head, Some(body)).await
    };
    for attempt in 1..=4 {
        let r = change(wrong).await;
        assert!(
            r.status.is_client_error() && r.status != StatusCode::LOCKED,
            "попытка {attempt}"
        );
    }
    assert_eq!(change(wrong).await.status, StatusCode::LOCKED);
    assert_eq!(change(&m.temporary_pin).await.status, StatusCode::LOCKED);
    t.drop().await;
}

#[tokio::test]
async fn requests_without_valid_device_or_session_are_rejected() {
    let t = TestDb::new().await;
    let app = t.app();
    let a = seed::demo(&t.db, "Магазин А", OWNER_EMAIL, OWNER_PASSWORD)
        .await
        .unwrap();
    let b = seed::demo(&t.db, "Магазин Б", "b@example.test", "password-b-123")
        .await
        .unwrap();
    let device_a = register(&app).await;

    let no_device = call(&app, "GET", "/api/v1/auth/lock-screen/users", &[], None).await;
    assert_eq!(no_device.status, StatusCode::UNAUTHORIZED);
    let (id, _) = device_a.split_once('.').unwrap();
    let forged = format!("{id}.forged-secret");
    let bad_device = call(
        &app,
        "GET",
        "/api/v1/auth/lock-screen/users",
        &[("x-device-token", &forged)],
        None,
    )
    .await;
    assert_eq!(bad_device.status, StatusCode::UNAUTHORIZED);
    assert_eq!(bad_device.body["code"], "device_unknown");

    // Компьютер магазина А не пускает сотрудника магазина Б.
    let b_owner = user(&b, RoleCode::Owner);
    let cross = pin_login(&app, &device_a, b_owner.user_id, &b_owner.temporary_pin).await;
    assert_eq!(cross.status, StatusCode::UNAUTHORIZED);

    let no_session = call(&app, "GET", "/api/v1/auth/me", &[], None).await;
    assert_eq!(no_session.status, StatusCode::UNAUTHORIZED);
    let garbage = call(
        &app,
        "GET",
        "/api/v1/auth/me",
        &[("authorization", "Bearer abc.def")],
        None,
    )
    .await;
    assert_eq!(garbage.status, StatusCode::UNAUTHORIZED);
    assert_eq!(a.users.len(), 3);
    t.drop().await;
}

#[tokio::test]
async fn cors_allows_only_configured_app_origins() {
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;

    let t = TestDb::new().await;
    let keys = platform::session::SessionKeys::new(b"test-secret-test-secret-test-secret!".to_vec(), 12);
    let app = retail_server::app_with_cors(
        retail_server::state(t.db.clone(), keys),
        &["tauri://localhost".to_owned()],
    );
    let preflight = |origin: &'static str| {
        Request::builder()
            .method("OPTIONS")
            .uri("/api/v1/auth/login/pin")
            .header("origin", origin)
            .header("access-control-request-method", "POST")
            .header("access-control-request-headers", "x-device-token,content-type")
            .body(Body::empty())
            .unwrap()
    };
    let ok = app.clone().oneshot(preflight("tauri://localhost")).await.unwrap();
    assert_eq!(
        ok.headers()
            .get("access-control-allow-origin")
            .map(|v| v.to_str().unwrap()),
        Some("tauri://localhost")
    );
    let other = app.oneshot(preflight("https://evil.example")).await.unwrap();
    assert!(other.headers().get("access-control-allow-origin").is_none());
    t.drop().await;
}

/// Замечание 223 к b1.8: регистрация компьютера — 5 неверных попыток на e-mail, затем пауза (и для верного пароля);
/// ответ на неизвестный e-mail такой же, как на неверный пароль, и тоже считается — по нему не узнать, есть ли
/// владелец.
#[tokio::test]
async fn device_registration_is_rate_limited_and_does_not_reveal_email() {
    let t = TestDb::new().await;
    let app = t.app();
    seed::demo(&t.db, "Демо", OWNER_EMAIL, OWNER_PASSWORD).await.unwrap();
    let try_register = |email: &'static str, password: &'static str| {
        let app = app.clone();
        async move {
            call(
                &app,
                "POST",
                "/api/v1/auth/devices/register",
                &[],
                Some(json!({"email": email, "password": password, "device_name": "К", "platform": "windows", "app_version": "0.1.0"})),
            )
            .await
        }
    };
    let wrong_password = try_register(OWNER_EMAIL, "wrong").await;
    let unknown = try_register("nobody@example.test", "wrong").await;
    assert_eq!(wrong_password.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        (unknown.status, &unknown.body),
        (wrong_password.status, &wrong_password.body)
    );
    for _ in 0..4 {
        try_register(OWNER_EMAIL, "wrong").await;
    }
    // Шестая — с верным паролем, но e-mail на паузе.
    let paused = try_register(OWNER_EMAIL, OWNER_PASSWORD).await;
    assert_eq!(paused.status, StatusCode::TOO_MANY_REQUESTS, "{:?}", paused.body);
    assert!(
        paused.body["message"].as_str().unwrap_or("").contains("15 мин"),
        "{:?}",
        paused.body
    );
    // Неизвестный адрес после 5 попыток — тоже пауза: одинаково с настоящим.
    for _ in 0..4 {
        try_register("nobody@example.test", "wrong").await;
    }
    let unknown_paused = try_register("nobody@example.test", "wrong").await;
    assert_eq!(unknown_paused.status, StatusCode::TOO_MANY_REQUESTS);
    // В базе — не адрес, а его хэш.
    let stored: i64 = sqlx::query_scalar("SELECT count(*) FROM register_attempts WHERE email_key LIKE '%@%'")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(stored, 0);
    t.drop().await;
}
