//! Подтверждение действия другим сотрудником (к кассе В2) и переименование встроенной роли.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::http::StatusCode;
use chrono::Utc;
use common::{TestDb, call, sign_in};
use contracts::api::Confirmation;
use contracts::{Permission, RoleCode};
use module_auth::confirm_by_any;
use module_core::audit::Confirmed;
use platform::{AppError, Ctx, Granted};
use retail_server::seed::{self, Seeded};
use serde_json::json;

const EMAIL: &str = "owner@confirm.test";
const PASSWORD: &str = "owner-password-123";

fn user(s: &Seeded, role: RoleCode) -> &seed::SeededUser {
    s.users.iter().find(|u| u.role == role).unwrap()
}

fn ctx_of(s: &Seeded, role: RoleCode) -> Ctx {
    Ctx {
        tenant_id: s.tenant_id,
        store_id: Some(s.store_id),
        device_id: None,
        user_id: Some(user(s, role).user_id),
        granted: Granted::default(),
    }
}

#[tokio::test]
async fn another_employee_confirms_with_own_pin_or_badge_when_they_have_the_right() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let (marina, tatiana) = (user(&s, RoleCode::Manager), user(&s, RoleCode::Seller));
    sign_in(&app, EMAIL, PASSWORD, marina.user_id, &marina.temporary_pin, "5937").await;
    sign_in(&app, EMAIL, PASSWORD, tatiana.user_id, &tatiana.temporary_pin, "6048").await;
    let seller = ctx_of(&s, RoleCode::Seller);
    let now = Utc::now();
    let p = Permission::StockWriteoffPost;

    // Без подтверждения — нельзя.
    let none = confirm_by_any(&t.db, &seller, p, None, now).await;
    assert!(matches!(none, Err(AppError::ConfirmRequired)));
    // Продавец подтверждает PIN старшего продавца — подтверждено ею.
    let ok = confirm_by_any(
        &t.db,
        &seller,
        p,
        Some(&Confirmation::Pin {
            pin: "5937".into(),
            user_id: Some(marina.user_id),
        }),
        now,
    )
    .await
    .unwrap();
    assert_eq!((ok.by, ok.user_id), (Confirmed::Pin, marina.user_id));
    // Неверный PIN старшего продавца.
    let wrong = confirm_by_any(
        &t.db,
        &seller,
        p,
        Some(&Confirmation::Pin {
            pin: "1357".into(),
            user_id: Some(marina.user_id),
        }),
        now,
    )
    .await;
    assert!(matches!(wrong, Err(AppError::ConfirmWrongPin)));
    // Бейдж старшего продавца подтверждает сразу.
    let badge = confirm_by_any(
        &t.db,
        &seller,
        p,
        Some(&Confirmation::Badge {
            code: marina.badge.clone(),
        }),
        now,
    )
    .await
    .unwrap();
    assert_eq!((badge.by, badge.user_id), (Confirmed::Badge, marina.user_id));
    // Свой PIN продавца не подходит: у неё нет права проводить списание.
    let own = confirm_by_any(
        &t.db,
        &seller,
        p,
        Some(&Confirmation::Pin {
            pin: "6048".into(),
            user_id: None,
        }),
        now,
    )
    .await;
    assert!(matches!(own, Err(AppError::Validation(m)) if m == "У этого сотрудника нет права подтвердить действие"));
    // Сотрудник с временным PIN подтверждать не может.
    let owner = user(&s, RoleCode::Owner);
    let temp = confirm_by_any(
        &t.db,
        &seller,
        p,
        Some(&Confirmation::Pin {
            pin: owner.temporary_pin.clone(),
            user_id: Some(owner.user_id),
        }),
        now,
    )
    .await;
    assert!(matches!(temp, Err(AppError::Validation(_))));
    // Для складских документов чужой PIN не принимается (ADR-0012, п. 1).
    let stock = module_auth::confirm(
        &t.db,
        &ctx_of(&s, RoleCode::Manager),
        p,
        Some(&Confirmation::Pin {
            pin: "6048".into(),
            user_id: Some(tatiana.user_id),
        }),
        now,
    )
    .await;
    assert!(matches!(stock, Err(AppError::Validation(m)) if m == "Подтвердите своим PIN-кодом"));
    t.drop().await;
}

#[tokio::test]
async fn builtin_role_can_be_renamed_without_changing_permissions() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = user(&s, RoleCode::Owner);
    let (device, auth) = sign_in(&app, EMAIL, PASSWORD, owner.user_id, &owner.temporary_pin, "4821").await;
    let roles = call(&app, "GET", "/api/v1/auth/roles", &[("authorization", &auth)], None).await;
    let list = roles.body.as_array().unwrap();
    let names: Vec<&str> = list.iter().map(|r| r["name"].as_str().unwrap()).collect();
    // По старшинству: Владелец, Старший продавец, Продавец.
    assert_eq!(names, ["Владелец", "Старший продавец", "Продавец"]);
    let senior = list.iter().find(|r| r["code"] == "manager").unwrap();
    let id = senior["role_id"].as_str().unwrap();
    let perms = senior["permissions"].as_i64();

    // Карточка роли: права по разделам матрицы, включено столько же, сколько в списке.
    let detail = call(
        &app,
        "GET",
        &format!("/api/v1/auth/roles/{id}"),
        &[("authorization", &auth)],
        None,
    )
    .await;
    let granted = detail.body["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|p| p["granted"] == true)
        .count();
    assert_eq!(Some(granted as i64), perms);
    assert!(
        detail.body["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["code"] == "stock.receipt.post" && p["section"] == "Склад" && p["require_pin"] == true)
    );
    assert!(!detail.body["home_blocks"].as_array().unwrap().is_empty());

    let path = format!("/api/v1/auth/roles/{id}/name");
    let empty = call(
        &app,
        "POST",
        &path,
        &[("authorization", &auth)],
        Some(json!({ "name": "  " })),
    )
    .await;
    assert_eq!(empty.status, StatusCode::UNPROCESSABLE_ENTITY);
    let taken = call(
        &app,
        "POST",
        &path,
        &[("authorization", &auth)],
        Some(json!({ "name": "Продавец" })),
    )
    .await;
    assert_eq!(taken.body["message"], "Роль «Продавец» уже есть");
    let ok = call(
        &app,
        "POST",
        &path,
        &[("authorization", &auth)],
        Some(json!({ "name": "Управляющая" })),
    )
    .await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);

    let roles = call(&app, "GET", "/api/v1/auth/roles", &[("authorization", &auth)], None).await;
    let renamed = roles
        .body
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["code"] == "manager")
        .unwrap()
        .clone();
    assert_eq!(
        (renamed["name"].as_str(), renamed["permissions"].as_i64()),
        (Some("Управляющая"), perms)
    );
    let users = call(
        &app,
        "GET",
        "/api/v1/auth/lock-screen/users",
        &[("x-device-token", &device)],
        None,
    )
    .await;
    assert!(
        users
            .body
            .as_array()
            .unwrap()
            .iter()
            .any(|u| u["display_name"] == "Марина" && u["role_name"] == "Управляющая")
    );

    // Продавцу переименование недоступно.
    let tatiana = user(&s, RoleCode::Seller);
    let (_, seller) = sign_in(&app, EMAIL, PASSWORD, tatiana.user_id, &tatiana.temporary_pin, "6048").await;
    let denied = call(
        &app,
        "POST",
        &path,
        &[("authorization", &seller)],
        Some(json!({ "name": "Х" })),
    )
    .await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN);
    t.drop().await;
}
