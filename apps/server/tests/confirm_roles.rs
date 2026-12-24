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
    assert!(
        matches!(temp, Err(AppError::Validation(m)) if m == "PIN-код временный. Войдите под своим именем и задайте новый")
    );
    // Чужие цифры вместо временного PIN-кода — просто неверный: про временный узнаёт только тот, кто его знает.
    let guess = confirm_by_any(
        &t.db,
        &seller,
        p,
        Some(&Confirmation::Pin {
            pin: "1357".into(),
            user_id: Some(owner.user_id),
        }),
        now,
    )
    .await;
    assert!(matches!(guess, Err(AppError::ConfirmWrongPin)));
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
    // По старшинству: Владелец, Управляющий, Продавец.
    assert_eq!(names, ["Владелец", "Управляющий", "Продавец"]);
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

/// Настройки › Роли и права (п. 12 замечаний к b1.1): новая роль из «Продавца», сохранение прав с PIN; снятое
/// право действует сразу — сервер отказывает сотруднику этой роли; у «Владельца» все права; у своей роли нельзя
/// снять «Роли и права».
#[tokio::test]
async fn role_permissions_are_saved_with_pin_and_checked_on_server() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let (owner, tatiana) = (user(&s, RoleCode::Owner), user(&s, RoleCode::Seller));
    let (_, auth) = sign_in(&app, EMAIL, PASSWORD, owner.user_id, &owner.temporary_pin, "4821").await;
    let (_, tauth) = sign_in(&app, EMAIL, PASSWORD, tatiana.user_id, &tatiana.temporary_pin, "6048").await;
    let get = |path: String, a: String| {
        let app = app.clone();
        async move { call(&app, "GET", &path, &[("authorization", &a)], None).await }
    };
    let post = |path: String, body: serde_json::Value| {
        let app = app.clone();
        let a = auth.clone();
        async move { call(&app, "POST", &path, &[("authorization", &a)], Some(body)).await }
    };
    let roles = get("/api/v1/auth/roles".into(), auth.clone()).await;
    let role_id = |code: &str| {
        roles
            .body
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["code"] == code)
            .unwrap()["role_id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let (seller_role, owner_role) = (role_id("seller"), role_id("owner"));
    let granted = |d: &serde_json::Value| -> Vec<String> {
        d["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|p| p["granted"] == true)
            .map(|p| p["code"].as_str().unwrap().to_owned())
            .collect()
    };
    let pin = json!({ "by": "pin", "pin": "4821", "user_id": null });

    // Новая роль из «Продавца»: те же права и блоки Главной.
    let created = post(
        "/api/v1/auth/roles".into(),
        json!({ "name": "Кассир", "copy_from": seller_role }),
    )
    .await;
    assert_eq!(created.status, StatusCode::OK, "{:?}", created.body);
    let seller = get(format!("/api/v1/auth/roles/{seller_role}"), auth.clone()).await;
    assert_eq!(granted(&created.body), granted(&seller.body));
    assert_eq!(created.body["home_blocks"], seller.body["home_blocks"]);
    assert_eq!(created.body["editable"], true);
    // Область «свои / все» (замечание 31 к b1.6): у продавца чеки — «свои».
    let receipts = seller.body["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["code"] == "sales.receipts.view")
        .unwrap()
        .clone();
    assert_eq!(
        (receipts["scoped"].as_bool(), receipts["scope"].as_str()),
        (Some(true), Some("own"))
    );

    // Татьяна (продавец) печатает этикетки; сняли галочку у «Продавца» — сервер ей отказывает сразу.
    assert_eq!(
        get("/api/v1/stock/labels?skus=".into(), tauth.clone()).await.status,
        StatusCode::OK
    );
    let without: Vec<String> = granted(&seller.body)
        .into_iter()
        .filter(|c| c != "stock.labels.print")
        .collect();
    let body = json!({ "name": "Продавец", "permissions": without, "home_blocks": seller.body["home_blocks"], "confirmation": null });
    let unconfirmed = post(format!("/api/v1/auth/roles/{seller_role}"), body.clone()).await;
    assert_ne!(unconfirmed.status, StatusCode::OK, "сохранение роли без PIN");
    let mut confirmed = body.clone();
    confirmed["confirmation"] = pin.clone();
    let saved = post(format!("/api/v1/auth/roles/{seller_role}"), confirmed).await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    assert!(!granted(&saved.body).contains(&"stock.labels.print".to_owned()));
    assert_eq!(
        get("/api/v1/stock/labels?skus=".into(), tauth.clone()).await.status,
        StatusCode::FORBIDDEN
    );
    let me = get("/api/v1/auth/me".into(), tauth.clone()).await;
    assert!(
        !me.body["permissions"]
            .as_array()
            .unwrap()
            .contains(&json!("stock.labels.print"))
    );

    // «Владелец»: права не снимаются; у своей роли — не снять «Роли и права».
    let owner_detail = get(format!("/api/v1/auth/roles/{owner_role}"), auth.clone()).await;
    assert_eq!(owner_detail.body["editable"], false);
    let fewer: Vec<String> = granted(&owner_detail.body)
        .into_iter()
        .filter(|c| c != "settings.roles")
        .collect();
    let refused = post(
        format!("/api/v1/auth/roles/{owner_role}"),
        json!({ "name": "Владелец", "permissions": fewer, "home_blocks": owner_detail.body["home_blocks"], "confirmation": pin }),
    )
    .await;
    assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", refused.body);

    // Замечание 47 к b1.2: дубли названий без учёта регистра запрещены; своя роль без сотрудников удаляется.
    let dup = post(
        "/api/v1/auth/roles".into(),
        json!({ "name": "кассир", "copy_from": null }),
    )
    .await;
    assert_eq!(dup.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", dup.body);
    assert!(dup.body.to_string().contains("уже есть"), "{:?}", dup.body);
    let cashier = created.body["role_id"].as_str().unwrap().to_owned();
    let renamed = post(
        format!("/api/v1/auth/roles/{cashier}"),
        json!({ "name": "ПРОДАВЕЦ", "permissions": granted(&created.body), "home_blocks": created.body["home_blocks"], "confirmation": pin }),
    )
    .await;
    assert_eq!(renamed.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", renamed.body);
    let builtin = post(
        format!("/api/v1/auth/roles/{seller_role}/delete"),
        json!({ "confirmation": pin }),
    )
    .await;
    assert_eq!(builtin.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", builtin.body);
    let no_pin = post(
        format!("/api/v1/auth/roles/{cashier}/delete"),
        json!({ "confirmation": null }),
    )
    .await;
    assert_ne!(no_pin.status, StatusCode::NO_CONTENT, "удаление роли без PIN");
    let deleted = post(
        format!("/api/v1/auth/roles/{cashier}/delete"),
        json!({ "confirmation": pin }),
    )
    .await;
    assert_eq!(deleted.status, StatusCode::NO_CONTENT, "{:?}", deleted.body);
    let left = get("/api/v1/auth/roles".into(), auth.clone()).await;
    assert!(!left.body.to_string().contains("Кассир"), "{:?}", left.body);
    t.drop().await;
}
