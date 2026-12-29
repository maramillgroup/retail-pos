//! Запрос разрешения на телефон (ADR-0121).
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

const EMAIL: &str = "owner@asks.test";
const PASSWORD: &str = "owner-password-123";

async fn post(app: &Router, auth: &str, path: &str, body: Value) -> Resp {
    call(
        app,
        "POST",
        &format!("/api/v1{path}"),
        &[("authorization", auth)],
        Some(body),
    )
    .await
}

async fn get(app: &Router, auth: &str, path: &str) -> Resp {
    call(app, "GET", &format!("/api/v1{path}"), &[("authorization", auth)], None).await
}

fn refused(r: &Resp, text: &str) {
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    assert!(r.body["message"].as_str().unwrap().contains(text), "{:?}", r.body);
}

fn ok(r: Resp) -> Value {
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    r.body
}

struct Shop {
    t: TestDb,
    app: Router,
    device: String,
    boss: String,
    manager: String,
    sale: String,
    seller: SeededUser,
    owner: SeededUser,
}

impl Shop {
    /// Внесение: у продавца по умолчанию — с разрешением.
    async fn ask(&self, id: Uuid, amount: i64) -> Resp {
        let body = json!({ "id": id, "permission": "pos.cash_in_out", "title": "Внесение",
            "lines": [{ "label": "Причина", "value": "Размен" }], "amount": amount, "percent_bp": null });
        post(&self.app, &self.sale, "/auth/asks", body).await
    }

    async fn answer(&self, auth: &str, id: Uuid, allow: bool, pin: Option<&str>) -> Resp {
        let by = pin.map(|p| json!({ "by": "pin", "pin": p, "user_id": null }));
        let body = json!({ "allow": allow, "confirmation": by });
        post(&self.app, auth, &format!("/auth/asks/{id}/answer"), body).await
    }

    async fn unread(&self, auth: &str) -> Vec<Value> {
        module_core::outbox::run_once(&self.t.db, &retail_server::outbox_handlers(), 100)
            .await
            .unwrap();
        let list = ok(get(&self.app, auth, "/notify/notifications?unread=true").await);
        let mut all = list["items"].as_array().unwrap().clone();
        all.retain(|n| n["event"] == "auth.ask");
        all
    }
}

/// Внесение на кассе `app` с ответом на запрос.
async fn cash_in(app: &Router, auth: &str, ask: Uuid, amount: i64) -> Resp {
    let refs = ok(get(app, auth, "/catalog/references").await);
    let reason = refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["operation"] == "cash_in")
        .unwrap()["id"]
        .clone();
    let body = json!({ "id": Uuid::now_v7(), "kind": "in", "amount": amount, "reason_id": reason, "comment": "размен",
        "confirmation": { "by": "asked", "ask": ask } });
    post(app, auth, "/pos/cash-ops", body).await
}

async fn open_shift(app: &Router, auth: &str) {
    ok(post(app, auth, "/pos/shifts/open", json!({ "cash_start": 0 })).await);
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
    let (_, m) = sign_in(&app, EMAIL, PASSWORD, manager.user_id, &manager.temporary_pin, "6048").await;
    let (_, sale) = sign_in(&app, EMAIL, PASSWORD, seller.user_id, &seller.temporary_pin, "5937").await;
    Shop {
        t,
        app,
        device,
        boss,
        manager: m,
        sale,
        seller,
        owner,
    }
}

#[tokio::test]
async fn first_answer_counts_and_works_once() {
    let s = shop().await;
    let id = Uuid::now_v7();
    let v = ok(s.ask(id, 500_000).await);
    assert_eq!(v["status"], "waiting");
    assert_eq!(v["to"].as_array().unwrap().len(), 2, "{v}");
    // Повторная отправка второго запроса не создаёт.
    ok(s.ask(id, 500_000).await);
    let (a, b, own) = (
        s.unread(&s.boss).await,
        s.unread(&s.manager).await,
        s.unread(&s.sale).await,
    );
    assert_eq!((a.len(), b.len(), own.len()), (1, 1, 0));
    assert_eq!(a[0]["object_kind"], "ask");
    assert_eq!(a[0]["object_id"], json!(id));

    // Пока не ответили — действовать нельзя; за другого не ответить; без своего кода не разрешить.
    open_shift(&s.app, &s.sale).await;
    refused(&cash_in(&s.app, &s.sale, id, 500_000).await, "Время запроса вышло");
    refused(&s.answer(&s.sale, id, true, Some("5937")).await, "нет права");
    let none = s.answer(&s.manager, id, true, None).await;
    assert_eq!(none.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", none.body);
    let wrong = s.answer(&s.manager, id, true, Some("1111")).await;
    assert_eq!(wrong.body["code"], "wrong_pin");
    let done = ok(s.answer(&s.manager, id, true, Some("6048")).await);
    assert_eq!(done["status"], "allowed");
    refused(&s.answer(&s.boss, id, false, None).await, "уже ответили");
    assert!(s.unread(&s.boss).await.is_empty());

    // Больше разрешённого — нет, столько же — да, второй раз — нет.
    refused(&cash_in(&s.app, &s.sale, id, 500_100).await, "Разрешено меньше");
    ok(cash_in(&s.app, &s.sale, id, 500_000).await);
    refused(&cash_in(&s.app, &s.sale, id, 500_000).await, "Время запроса вышло");
    let by: Uuid = sqlx::query_scalar("SELECT user_id FROM cash_operations WHERE kind = 'in'")
        .fetch_one(&s.t.owner)
        .await
        .unwrap();
    assert_ne!(by, s.seller.user_id);
    s.t.drop().await;
}

#[tokio::test]
async fn refused_cancelled_and_late() {
    let s = shop().await;
    open_shift(&s.app, &s.sale).await;
    let no = Uuid::now_v7();
    ok(s.ask(no, 100).await);
    let r = ok(s.answer(&s.boss, no, false, None).await);
    assert_eq!(r["status"], "refused");
    let seen = ok(get(&s.app, &s.sale, &format!("/auth/asks/{no}")).await);
    assert!(seen["decided_by"].as_str().unwrap().starts_with("Дарья"), "{seen}");
    refused(&cash_in(&s.app, &s.sale, no, 100).await, "Время запроса вышло");

    let off = Uuid::now_v7();
    ok(s.ask(off, 100).await);
    let r = post(&s.app, &s.sale, &format!("/auth/asks/{off}/cancel"), json!({})).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    refused(&s.answer(&s.boss, off, true, Some("4821")).await, "отменён");

    let late = Uuid::now_v7();
    ok(s.ask(late, 100).await);
    sqlx::query("UPDATE permission_asks SET asked_at = asked_at - interval '5 minutes' WHERE id = $1")
        .bind(late)
        .execute(&s.t.owner)
        .await
        .unwrap();
    assert_eq!(
        ok(get(&s.app, &s.sale, &format!("/auth/asks/{late}")).await)["status"],
        "expired"
    );
    refused(
        &s.answer(&s.boss, late, true, Some("4821")).await,
        "Время запроса вышло",
    );

    // Запрещённое не спрашивают, а чужое право и склад — не касса.
    sqlx::query("UPDATE users SET rights = '{\"pos.cash_in_out\": \"deny\"}' WHERE id = $1")
        .bind(s.seller.user_id)
        .execute(&s.t.owner)
        .await
        .unwrap();
    assert_eq!(
        s.ask(Uuid::now_v7(), 100).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let body = json!({ "id": Uuid::now_v7(), "permission": "settings.roles", "title": "Роли", "lines": [],
        "amount": null, "percent_bp": null });
    refused(&post(&s.app, &s.sale, "/auth/asks", body).await, "только в кассе");
    s.t.drop().await;
}

/// Предел возврата у управляющего меньше — спрашивают только владельца.
#[tokio::test]
async fn asks_only_those_whose_limit_is_enough() {
    let s = shop().await;
    sqlx::query("UPDATE users SET return_max = 1000000 WHERE role_id = (SELECT id FROM roles WHERE code = 'manager')")
        .execute(&s.t.owner)
        .await
        .unwrap();
    let ask = async |amount: i64| {
        let body = json!({ "id": Uuid::now_v7(), "permission": "pos.return", "title": "Возврат", "lines": [],
            "amount": amount, "percent_bp": null });
        ok(post(&s.app, &s.sale, "/auth/asks", body).await)["to"]
            .as_array()
            .unwrap()
            .len()
    };
    assert_eq!(ask(1_000_000).await, 2);
    assert_eq!(ask(1_000_001).await, 1);
    s.t.drop().await;
}

/// Касса на компьютере: спрашивает через сервер учёта, действие проводит сама.
#[tokio::test]
async fn computer_asks_through_the_server() {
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
    let r = call(&lapp, "POST", "/api/v1/sync/local/bootstrap", &[], Some(link)).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let body = json!({ "user_id": s.seller.user_id, "pin": "5937" });
    let r = call(
        &lapp,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", &s.device)],
        Some(body),
    )
    .await;
    let sale = bearer(r.body["session_token"].as_str().unwrap());
    open_shift(&lapp, &sale).await;

    let id = Uuid::now_v7();
    let body = json!({ "id": id, "permission": "pos.cash_in_out", "title": "Внесение", "lines": [], "amount": 700,
        "percent_bp": null });
    assert_eq!(
        ok(post(&lapp, &sale, "/auth/asks", body.clone()).await)["status"],
        "waiting"
    );
    ok(s.answer(&s.boss, id, true, Some("4821")).await);
    let v = ok(get(&lapp, &sale, &format!("/auth/asks/{id}")).await);
    assert_eq!(
        (&v["status"], &v["decided_by_id"]),
        (&json!("allowed"), &json!(s.owner.user_id))
    );
    ok(cash_in(&lapp, &sale, id, 700).await);
    refused(&cash_in(&lapp, &sale, id, 700).await, "Время запроса вышло");

    std::fs::remove_file(&file).ok();
    s.t.drop().await;
    pc.drop().await;
}

/// Компьютер спрашивает за сотрудника, который на нём работает; телефону и за уволенного — нельзя, ответить так — тоже.
#[tokio::test]
async fn only_a_computer_asks_for_its_employee() {
    let s = shop().await;
    let ask = async |token: &str, user: Uuid, id: Uuid| {
        let body = json!({ "id": id, "permission": "pos.cash_in_out", "title": "Внесение", "lines": [], "amount": 700,
            "percent_bp": null });
        let path = format!("/api/v1/auth/computer/{user}/asks");
        call(&s.app, "POST", &path, &[("x-device-token", token)], Some(body)).await
    };
    let id = Uuid::now_v7();
    assert_eq!(ok(ask(&s.device, s.seller.user_id, id).await)["status"], "waiting");
    let path = format!("/api/v1/auth/computer/{}/asks/{id}/answer", s.owner.user_id);
    let body = json!({ "allow": true, "confirmation": { "by": "pin", "pin": "4821", "user_id": null } });
    let r = call(&s.app, "POST", &path, &[("x-device-token", &s.device)], Some(body)).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND, "{:?}", r.body);

    let body = json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Телефон", "platform": "ios", "app_version": "1" });
    let phone = ok(call(&s.app, "POST", "/api/v1/auth/devices/register", &[], Some(body)).await);
    let r = ask(
        phone["device_token"].as_str().unwrap(),
        s.seller.user_id,
        Uuid::now_v7(),
    )
    .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND, "{:?}", r.body);
    let r = ask("other", s.seller.user_id, Uuid::now_v7()).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED, "{:?}", r.body);

    sqlx::query("UPDATE users SET access_closed_at = now() WHERE id = $1")
        .bind(s.seller.user_id)
        .execute(&s.t.owner)
        .await
        .unwrap();
    let r = ask(&s.device, s.seller.user_id, Uuid::now_v7()).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    s.t.drop().await;
}
