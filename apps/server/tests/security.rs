//! «Конфиденциальность и безопасность» (ADR-0109): отвязка другого устройства, пароль владельца, «Обзор».
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{Resp, TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed;
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@example.test";
const PASSWORD: &str = "owner-password-123";

async fn post(app: &Router, auth: &str, path: &str, body: Value) -> Resp {
    let path = format!("/api/v1/auth{path}");
    call(app, "POST", &path, &[("authorization", auth)], Some(body)).await
}

async fn get(app: &Router, auth: &str, path: &str) -> Resp {
    let path = format!("/api/v1/auth{path}");
    call(app, "GET", &path, &[("authorization", auth)], None).await
}

fn id_of(token: &str) -> &str {
    token.split_once('.').unwrap().0
}

fn by(user: Uuid, pin: &str) -> Value {
    json!({ "confirmation": { "by": "pin", "pin": pin, "user_id": user } })
}

#[tokio::test]
async fn lost_device_is_unlinked_from_another_one() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let user = |role| s.users.iter().find(|u| u.role == role).unwrap();
    let (owner, manager) = (user(RoleCode::Owner), user(RoleCode::Manager));
    let (till, boss) = sign_in(&app, EMAIL, PASSWORD, owner.user_id, &owner.temporary_pin, "4821").await;
    let (lost, theirs) = sign_in(&app, EMAIL, PASSWORD, manager.user_id, &manager.temporary_pin, "7395").await;

    // Нет права «Устройства» — ни списка, ни отвязки; подтверждает тоже только тот, у кого оно есть.
    assert_eq!(get(&app, &theirs, "/devices").await.status, StatusCode::FORBIDDEN);
    let path = format!("/devices/{}/unlink", id_of(&lost));
    let r = post(&app, &theirs, &path, by(manager.user_id, "7395")).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    let r = post(&app, &boss, &path, by(manager.user_id, "7395")).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    let r = post(&app, &boss, &path, json!({ "confirmation": null })).await;
    assert!(r.status.is_client_error(), "{:?}", r.body);
    assert_eq!(get(&app, &theirs, "/me").await.status, StatusCode::OK);

    // Своё устройство отвязывают не отсюда.
    let own = format!("/devices/{}/unlink", id_of(&till));
    let r = post(&app, &boss, &own, by(owner.user_id, "4821")).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY);

    let r = post(&app, &boss, &path, by(owner.user_id, "4821")).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    // Вошедший на нём больше ничего не делает, и войти снова нельзя.
    assert_eq!(get(&app, &theirs, "/me").await.status, StatusCode::UNAUTHORIZED);
    let r = call(
        &app,
        "GET",
        "/api/v1/auth/lock-screen/users",
        &[("x-device-token", &lost)],
        None,
    )
    .await;
    assert_eq!(r.body["code"], "device_unknown");
    assert_eq!(get(&app, &boss, "/devices").await.body.as_array().unwrap().len(), 1);
    let r = post(&app, &boss, &path, by(owner.user_id, "4821")).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND, "второй раз отвязывать нечего");
    let logged: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_log WHERE entity = 'devices' AND entity_id = $1::uuid AND confirmed_by = 'pin'",
    )
    .bind(id_of(&lost))
    .fetch_one(&t.owner)
    .await
    .unwrap();
    assert_eq!(logged, 1);
    t.drop().await;
}

/// Право «Устройства» выдали управляющему: телефон владельца он не отвязывает.
#[tokio::test]
async fn owners_own_device_is_unlinked_only_by_the_owner() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let user = |role| s.users.iter().find(|u| u.role == role).unwrap();
    let (owner, manager) = (user(RoleCode::Owner), user(RoleCode::Manager));
    let (_, theirs) = sign_in(&app, EMAIL, PASSWORD, manager.user_id, &manager.temporary_pin, "7395").await;
    let (phone, boss) = sign_in(&app, EMAIL, PASSWORD, owner.user_id, &owner.temporary_pin, "4821").await;
    sqlx::query("UPDATE devices SET owner_user_id = $1 WHERE id = $2::uuid")
        .bind(owner.user_id)
        .bind(id_of(&phone))
        .execute(&t.owner)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
         SELECT tenant_id, id, 'settings.devices', 'all', true FROM roles WHERE code = 'manager'",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    let path = format!("/devices/{}/unlink", id_of(&phone));
    let r = post(&app, &theirs, &path, by(manager.user_id, "7395")).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    assert_eq!(get(&app, &boss, "/me").await.status, StatusCode::OK);
    let r = post(&app, &theirs, &path, by(owner.user_id, "4821")).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    t.drop().await;
}

#[tokio::test]
async fn owner_changes_the_password_and_overview_names_temporary_pins() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let user = |role| s.users.iter().find(|u| u.role == role).unwrap();
    let (owner, manager) = (user(RoleCode::Owner), user(RoleCode::Manager));
    let (_, boss) = sign_in(&app, EMAIL, PASSWORD, owner.user_id, &owner.temporary_pin, "4821").await;

    let o = get(&app, &boss, "/security/overview").await.body;
    assert_eq!(
        o["temporary_pins"].as_array().unwrap().len(),
        s.users.len() - 1,
        "{o:?}"
    );
    let (_, theirs) = sign_in(&app, EMAIL, PASSWORD, manager.user_id, &manager.temporary_pin, "7395").await;
    let o = get(&app, &boss, "/security/overview").await.body;
    assert_eq!(
        o["temporary_pins"].as_array().unwrap().len(),
        s.users.len() - 2,
        "{o:?}"
    );
    assert_eq!((&o["devices"], &o["devices_personal"]), (&json!(2), &json!(0)));
    assert_eq!(
        get(&app, &theirs, "/security/overview").await.status,
        StatusCode::FORBIDDEN
    );

    let change = async |auth: &str, was: &str, new: &str| {
        let body = json!({ "current_password": was, "new_password": new });
        post(&app, auth, "/password/change", body).await
    };
    assert_eq!(
        change(&theirs, PASSWORD, "another-password-1").await.status,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        change(&boss, PASSWORD, "short").await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        change(&boss, PASSWORD, PASSWORD).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let r = change(&boss, PASSWORD, "another-password-1").await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    // Прежний больше не подходит; пять неверных подряд — пауза.
    for _ in 0..5 {
        let r = change(&boss, PASSWORD, "third-password-1").await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    }
    let r = change(&boss, "another-password-1", "third-password-1").await;
    assert_eq!(r.status, StatusCode::TOO_MANY_REQUESTS, "{:?}", r.body);
    t.drop().await;
}

/// Замечание 1145: после закрытия смены программа не блокируется. Сохранённое вместе с другими правками «включено»
/// выключается, выбранное владельцем остаётся.
#[tokio::test]
async fn staying_after_the_shift_is_the_default() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (_, boss) = sign_in(&app, EMAIL, PASSWORD, owner.user_id, &owner.temporary_pin, "4821").await;
    let locks = async || get(&app, &boss, "/security").await.body["lock_after_shift"].clone();
    let migrate = async || {
        sqlx::raw_sql(include_str!(
            "../../../crates/modules/auth/migrations/110015_stay_after_shift.up.sql"
        ))
        .execute(&t.owner)
        .await
        .unwrap();
    };
    assert_eq!(locks().await, json!(false));

    // Прежняя программа сохранила «включено» заодно с другой настройкой.
    sqlx::query(
        "INSERT INTO settings (tenant_id, key, value)
         SELECT id, 'security', '{\"autolock_min\": 15, \"lock_after_shift\": true, \"pin_attempts\": 5, \"pin_pause_min\": 5, \"confirm\": []}'
         FROM tenants",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    assert_eq!(locks().await, json!(true));
    migrate().await;
    assert_eq!(locks().await, json!(false));
    assert_eq!(get(&app, &boss, "/security").await.body["autolock_min"], json!(15));

    let r = post(&app, &boss, "/security", json!({ "lock_after_shift": true })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    migrate().await;
    assert_eq!(locks().await, json!(true));
    t.drop().await;
}
