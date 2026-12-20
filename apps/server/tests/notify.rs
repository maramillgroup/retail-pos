//! Уведомления (ТЗ §8.1 «Решение владельца 20.12.2026 (уведомления)»; ADR-0046), задача 1: событие «Смена закрыта с
//! расхождением» насквозь — запись по событию шины, получатели по ролям (владелец и управляющий — да, продавец — нет),
//! счётчик непрочитанных, отметка прочитанным, без дублей при повторной обработке, изоляция компаний.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const PASSWORD: &str = "owner-password-123";

async fn get(app: &Router, auth: &str, path: &str) -> common::Resp {
    call(app, "GET", path, &[("authorization", auth)], None).await
}

async fn post(app: &Router, auth: &str, path: &str, body: Value) -> common::Resp {
    call(app, "POST", path, &[("authorization", auth)], Some(body)).await
}

async fn login(app: &Router, s: &Seeded, email: &str, role: RoleCode, pin: &str) -> String {
    let u = s.users.iter().find(|u| u.role == role).unwrap();
    sign_in(app, email, PASSWORD, u.user_id, &u.temporary_pin, pin).await.1
}

/// Смена: открыта с 10 000 ₸, закрыта с 9 900 ₸ — недостача 100 ₸, причина из справочника.
async fn close_short(app: &Router, owner: &str) -> Uuid {
    let refs = get(app, owner, "/api/v1/catalog/references").await.body;
    let reason = refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "cash_diff" && x["name"] != "другое")
        .unwrap()["id"]
        .clone();
    let opened = post(
        app,
        owner,
        "/api/v1/pos/shifts/open",
        json!({ "cash_start": 1_000_000 }),
    )
    .await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    let closed = post(
        app,
        owner,
        "/api/v1/pos/shifts/current/close",
        json!({ "cash_counted": 990_000, "cash_next": 0, "diff_reason_id": reason, "diff_comment": null,
                "z_sum": null, "z_number": null, "drop_held": true }),
    )
    .await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    Uuid::parse_str(closed.body["shift"]["id"].as_str().unwrap()).unwrap()
}

async fn unread(app: &Router, auth: &str) -> (i64, Vec<Value>) {
    let r = get(app, auth, "/api/v1/notify/notifications?unread=true").await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    (
        r.body["unread"].as_i64().unwrap(),
        r.body["items"].as_array().unwrap().clone(),
    )
}

#[tokio::test]
async fn shift_closed_with_difference_notifies_owner_and_manager_once() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", "owner@notify.test", PASSWORD).await.unwrap();
    let owner = login(&app, &s, "owner@notify.test", RoleCode::Owner, "4821").await;
    let manager = login(&app, &s, "owner@notify.test", RoleCode::Manager, "5937").await;
    let seller = login(&app, &s, "owner@notify.test", RoleCode::Seller, "6048").await;

    let shift = close_short(&app, &owner).await;
    // Уведомление создаёт подписчик шины событий; повторная обработка — без второго уведомления.
    for _ in 0..2 {
        module_core::outbox::run_once(&t.db, &retail_server::outbox_handlers(), 100)
            .await
            .unwrap();
    }
    sqlx::query("UPDATE outbox SET processed_at = NULL")
        .execute(&t.owner)
        .await
        .unwrap();
    module_core::outbox::run_once(&t.db, &retail_server::outbox_handlers(), 100)
        .await
        .unwrap();

    let (n, items) = unread(&app, &owner).await;
    assert_eq!(n, 1, "{items:?}");
    let it = &items[0];
    assert_eq!(it["title"], "Смена № 1 закрыта с недостачей 100\u{a0}₸");
    assert_eq!(
        (it["section"].as_str(), it["level"].as_str()),
        (Some("pos"), Some("error"))
    );
    assert_eq!(
        (it["object_kind"].as_str(), it["object_id"].as_str()),
        (Some("shift"), Some(shift.to_string().as_str()))
    );
    assert!(it["sub"].as_str().unwrap().contains("причина"), "{it:?}");
    assert_eq!(unread(&app, &manager).await.0, 1);
    // Продавец не получает — проверено на сервере.
    assert_eq!(unread(&app, &seller).await.0, 0);

    // Смена, на которую ведёт уведомление, открывается владельцу; продавцу — нет права «касса, смены».
    let opened = get(&app, &owner, &format!("/api/v1/pos/shifts/{shift}")).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    assert_eq!(opened.body["report"]["cash_diff"].as_i64(), Some(-10_000));
    assert_eq!(
        get(&app, &seller, &format!("/api/v1/pos/shifts/{shift}")).await.status,
        StatusCode::FORBIDDEN
    );
    // Нажатие открывает смену и отмечает прочитанным: непрочитанных 0, во «Все» — осталось.
    let id = it["id"].as_str().unwrap();
    let r = post(
        &app,
        &owner,
        &format!("/api/v1/notify/notifications/{id}/read"),
        json!({}),
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    assert_eq!(unread(&app, &owner).await.0, 0);
    let all = get(&app, &owner, "/api/v1/notify/notifications").await.body;
    assert_eq!(all["items"].as_array().unwrap().len(), 1);
    assert_eq!(all["items"][0]["read"], true);
    // Чужое уведомление прочитать нельзя.
    let foreign = post(
        &app,
        &seller,
        &format!("/api/v1/notify/notifications/{id}/read"),
        json!({}),
    )
    .await;
    assert_eq!(foreign.status, StatusCode::NOT_FOUND);
    // У управляющего своё — по-прежнему непрочитанное.
    assert_eq!(unread(&app, &manager).await.0, 1);
    let r = post(&app, &manager, "/api/v1/notify/read-all", json!({})).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert_eq!(unread(&app, &manager).await.0, 0);

    // Задача 4: журнал — статус «Прочитано»; хранение 90 дней — старое удаляет фоновая задача (роль сервера).
    let read = get(&app, &owner, "/api/v1/notify/notifications?status=read&days=90").await.body;
    assert_eq!(read["items"].as_array().unwrap().len(), 1);
    let none = get(&app, &owner, "/api/v1/notify/notifications?status=unread&days=90").await.body;
    assert!(none["items"].as_array().unwrap().is_empty());
    sqlx::query("UPDATE notifications SET at = now() - interval '91 days'").execute(&t.owner).await.unwrap();
    let mut tx = t.db.system_tx().await.unwrap();
    let removed: i32 = sqlx::query_scalar("SELECT notify_cleanup(90)").fetch_one(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(removed, 2);
    t.drop().await;
}

#[tokio::test]
async fn shift_closed_without_difference_creates_nothing_and_companies_are_isolated() {
    let t = TestDb::new().await;
    let app = t.app();
    let a = seed::demo(&t.db, "Магазин А", "a@notify.test", PASSWORD).await.unwrap();
    let b = seed::demo(&t.db, "Магазин Б", "b@notify.test", PASSWORD).await.unwrap();
    let owner_a = login(&app, &a, "a@notify.test", RoleCode::Owner, "4821").await;
    let owner_b = login(&app, &b, "b@notify.test", RoleCode::Owner, "4821").await;

    // Без расхождения — уведомления нет.
    post(&app, &owner_b, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    let ok = post(
        &app,
        &owner_b,
        "/api/v1/pos/shifts/current/close",
        json!({ "cash_counted": 0, "cash_next": 0, "diff_reason_id": null, "diff_comment": null, "z_sum": null,
                "z_number": null, "drop_held": true }),
    )
    .await;
    assert_eq!(ok.status, StatusCode::OK, "{:?}", ok.body);
    close_short(&app, &owner_a).await;
    module_core::outbox::run_once(&t.db, &retail_server::outbox_handlers(), 100)
        .await
        .unwrap();
    assert_eq!(unread(&app, &owner_a).await.0, 1);
    // Компания Б не видит уведомлений компании А (RLS).
    assert_eq!(unread(&app, &owner_b).await.0, 0);
    let all_b = get(&app, &owner_b, "/api/v1/notify/notifications").await.body;
    assert!(all_b["items"].as_array().unwrap().is_empty(), "{all_b:?}");
    t.drop().await;
}
