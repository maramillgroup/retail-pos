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
        pin_free: false,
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
            .any(|p| p["code"] == "stock.writeoff.post" && p["section"] == "Склад" && p["require_pin"] == true)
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
    // ADR-0116: лишние пробелы не делают название другим, «Владелец» — только у роли владельца.
    for (name, why) in [("  КАССИР ", "уже есть"), ("владелец", "название роли владельца")]
    {
        let made = post("/api/v1/auth/roles".into(), json!({ "name": name, "copy_from": null })).await;
        assert_eq!(made.status, StatusCode::UNPROCESSABLE_ENTITY, "{name}: {:?}", made.body);
        assert!(made.body.to_string().contains(why), "{name}: {:?}", made.body);
        let named = post(
            format!("/api/v1/auth/roles/{seller_role}/name"),
            json!({ "name": name }),
        )
        .await;
        assert_eq!(
            named.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{name}: {:?}",
            named.body
        );
        assert!(named.body.to_string().contains(why), "{name}: {:?}", named.body);
    }
    let spaced = post(
        "/api/v1/auth/roles".into(),
        json!({ "name": " Старший   кассир ", "copy_from": null }),
    )
    .await;
    assert_eq!(spaced.body["name"], "Старший кассир", "{:?}", spaced.body);
    let twin = post(
        "/api/v1/auth/roles".into(),
        json!({ "name": "старший кассир", "copy_from": null }),
    )
    .await;
    assert_eq!(twin.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", twin.body);
    let two = json!({ "name": "Пекарь", "copy_from": null });
    let (a, b) = tokio::join!(
        post("/api/v1/auth/roles".into(), two.clone()),
        post(
            "/api/v1/auth/roles".into(),
            json!({ "name": "ПЕКАРЬ", "copy_from": null })
        )
    );
    assert_eq!(
        [a.status, b.status].iter().filter(|s| **s == StatusCode::OK).count(),
        1,
        "одновременно: {:?} {:?}",
        a.body,
        b.body
    );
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

/// «PIN и защита» (ТЗ 9.9; ADR-0068): магазин сам решает, что подтверждать, сколько неверных PIN-кодов до паузы и через
/// сколько минут блокировать.
#[tokio::test]
async fn role_chooses_what_to_confirm_and_shop_the_pause() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let (olga, tatiana) = (user(&s, RoleCode::Owner), user(&s, RoleCode::Seller));
    let (device, owner) = sign_in(&app, EMAIL, PASSWORD, olga.user_id, &olga.temporary_pin, "4826").await;
    let (_, seller) = sign_in(&app, EMAIL, PASSWORD, tatiana.user_id, &tatiana.temporary_pin, "6048").await;
    let post = async |auth: &str, path: &str, body: serde_json::Value| {
        let headers = [("authorization", auth), ("x-device-token", device.as_str())];
        call(&app, "POST", &format!("/api/v1/{path}"), &headers, Some(body)).await
    };
    let get = async |auth: &str, path: &str| {
        call(
            &app,
            "GET",
            &format!("/api/v1/{path}"),
            &[("authorization", auth)],
            None,
        )
        .await
    };

    // Пока не меняли — как было: смена без подтверждения, внесение денег с ним.
    let mut set = get(&owner, "auth/security").await.body;
    assert_eq!((&set["autolock_min"], &set["pin_attempts"]), (&json!(30), &json!(5)));
    // Телефон блокируется сразу, как только программу свернули (ADR-0139).
    assert_eq!(set["phone_lock_min"], json!(0));
    assert_eq!(get(&seller, "auth/security").await.status, StatusCode::FORBIDDEN);
    let open = post(&owner, "pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    // У продавца свой компьютер и своя смена.
    let open = post(&seller, "pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    let reason: uuid::Uuid =
        sqlx::query_scalar("SELECT id FROM reasons WHERE operation = 'cash_in' AND name <> 'другое' LIMIT 1")
            .fetch_one(&t.owner)
            .await
            .unwrap();
    let cash = |c: serde_json::Value| json!({ "id": uuid::Uuid::now_v7(), "kind": "in", "amount": 100, "reason_id": reason, "comment": null, "confirmation": c });
    let no_pin = json!({ "by": "pin", "pin": "", "user_id": null });
    let r = post(&owner, "pos/cash-ops", cash(no_pin.clone())).await;
    assert_eq!(r.body["code"], "confirm_required", "{:?}", r.body);

    // Три неверных — пауза.
    set["pin_attempts"] = json!(3);
    set["autolock_min"] = json!(5);
    let saved = post(&owner, "auth/security", json!({ "pin_attempts": 3, "autolock_min": 5 })).await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    assert_eq!(get(&seller, "auth/me").await.body["security"]["pin_attempts"], 3);
    // Срок на телефоне — отдельно, остальные правила входа не меняются.
    let saved = post(&owner, "auth/security", json!({ "phone_lock_min": 5 })).await;
    assert_eq!(
        (
            &saved.body["phone_lock_min"],
            &saved.body["autolock_min"],
            &saved.body["pin_attempts"]
        ),
        (&json!(5), &json!(5), &json!(3)),
        "{:?}",
        saved.body
    );
    assert_eq!(get(&seller, "auth/me").await.body["security"]["phone_lock_min"], 5);
    for bad in [
        json!({ "autolock_min": 7 }),
        json!({ "phone_lock_min": 2 }),
        json!({ "pin_attempts": 4 }),
        // Подтверждения — у роли: прежняя программа получает объяснение (ADR-0119).
        json!({ "confirm": ["shift"] }),
        json!({ "switch": { "price": true } }),
    ] {
        assert_eq!(
            post(&owner, "auth/security", bad).await.status,
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    // У роли владельца внесение — без кода, закрытие смены — с ним.
    let role: uuid::Uuid = sqlx::query_scalar("SELECT id FROM roles WHERE code = 'owner'")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    let detail = get(&owner, &format!("auth/roles/{role}")).await.body;
    let codes = |key: &str| -> Vec<String> {
        detail["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|p| p[key] == true)
            .map(|p| p["code"].as_str().unwrap().to_owned())
            .collect()
    };
    let mut pins = codes("require_pin");
    assert!(pins.iter().any(|c| c == "pos.cash_in_out"));
    pins.retain(|c| c != "pos.cash_in_out");
    pins.push("pos.shift.open_close".into());
    let saved = post(
        &owner,
        &format!("auth/roles/{role}"),
        json!({ "name": detail["name"], "permissions": codes("granted"), "own": [], "home_blocks": detail["home_blocks"],
            "pins": pins, "confirmation": { "by": "pin", "pin": "4826" } }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{:?}", saved.body);
    let loose = get(&owner, "auth/security/overview").await.body;
    assert_eq!(loose["loose_roles"], json!([detail["name"]]));
    // Продавец вносит деньги с PIN-кодом того, у кого есть право; без него и своим — нет (замечание 567).
    let id = |pin: &str, who: uuid::Uuid| json!({ "by": "pin", "pin": pin, "user_id": who });
    let r = post(&seller, "pos/cash-ops", cash(json!(null))).await;
    assert_eq!(r.body["code"], "confirm_required", "{:?}", r.body);
    let r = post(&seller, "pos/cash-ops", cash(id("6048", tatiana.user_id))).await;
    assert!(!r.status.is_success(), "{:?}", r.body);
    let r = post(&seller, "pos/cash-ops", cash(id("4826", olga.user_id))).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    sqlx::query("DELETE FROM cash_operations")
        .execute(&t.owner)
        .await
        .unwrap();
    let r = post(&owner, "pos/cash-ops", cash(no_pin.clone())).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let by: String = sqlx::query_scalar("SELECT confirmed_by FROM cash_operations")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(by, "none");
    let close = json!({ "cash_counted": 100, "cash_next": 0, "diff_reason_id": null, "diff_comment": null, "z_sum": null, "z_number": null });
    let r = post(&owner, "pos/shifts/current/close", close.clone()).await;
    assert_eq!(r.body["code"], "confirm_required", "{:?}", r.body);
    let mut close = close;
    close["confirmation"] = json!({ "by": "pin", "pin": "4826" });
    assert_eq!(
        post(&owner, "pos/shifts/current/close", close).await.status,
        StatusCode::OK
    );

    // Продажа без остатка у владельца — с кодом, и пустой PIN её не проводит.
    let owner_ctx = ctx_of(&s, RoleCode::Owner);
    let empty = Confirmation::Pin {
        pin: String::new(),
        user_id: None,
    };
    let r = confirm_by_any(&t.db, &owner_ctx, Permission::PosSellNoStock, Some(&empty), Utc::now()).await;
    assert!(matches!(r, Err(AppError::ConfirmRequired)));
    // Без права — нужен PIN того, у кого оно есть, даже если подтверждение выключено.
    let r = confirm_by_any(
        &t.db,
        &ctx_of(&s, RoleCode::Seller),
        Permission::PosCashInOut,
        None,
        Utc::now(),
    )
    .await;
    assert!(matches!(r, Err(AppError::ConfirmRequired)));

    // Удаление товара из чека — запись, кто подтвердил.
    let line = |pin: &str| json!({ "check_id": uuid::Uuid::now_v7(), "sku_id": uuid::Uuid::now_v7(), "qty": 1, "confirmation": { "by": "pin", "pin": pin } });
    assert_eq!(
        post(&seller, "pos/removed-lines", line("6048")).await.status,
        StatusCode::NO_CONTENT
    );

    let try_pin = async || {
        post(
            "",
            "auth/login/pin",
            json!({ "user_id": tatiana.user_id, "pin": "1111" }),
        )
        .await
    };
    for _ in 0..2 {
        assert_eq!(try_pin().await.body["code"], "wrong_pin");
    }
    assert_eq!(try_pin().await.body["code"], "locked");
    t.drop().await;
}

/// Связанные права (ADR-0081): право, которым негде воспользоваться, не сохраняется; «Закрывать доступ» — только у
/// владельца; раздел без экрана в меню не показывается.
#[tokio::test]
async fn role_keeps_only_rights_that_work() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = user(&s, RoleCode::Owner);
    let (_, auth) = sign_in(&app, EMAIL, PASSWORD, owner.user_id, &owner.temporary_pin, "4821").await;
    let created = call(
        &app,
        "POST",
        "/api/v1/auth/roles",
        &[("authorization", &auth)],
        Some(json!({ "name": "Бухгалтер", "copy_from": null })),
    )
    .await;
    let path = format!("/api/v1/auth/roles/{}", created.body["role_id"].as_str().unwrap());
    let save = |permissions: Vec<&'static str>, own: Vec<&'static str>| {
        let (app, auth, path) = (app.clone(), auth.clone(), path.clone());
        async move {
            let body = json!({ "name": "Бухгалтер", "permissions": permissions, "own": own, "home_blocks": ["profit", "attention"],
                "confirmation": { "by": "pin", "pin": "4821" } });
            call(&app, "POST", &path, &[("authorization", &auth)], Some(body)).await
        }
    };
    let alone = save(vec!["money.month.close"], vec![]).await;
    assert_eq!(alone.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        alone.body["message"],
        "Право «закрыть и открыть месяц» действует только вместе с правом «прибыль и убытки». Отметьте оба"
    );
    let own = save(
        vec!["staff.payroll.pay", "staff.timesheet.view"],
        vec!["staff.timesheet.view"],
    )
    .await;
    assert_eq!(own.status, StatusCode::UNPROCESSABLE_ENTITY);

    let ok = save(
        vec![
            "money.month.close",
            "money.profit.view",
            "pos.return",
            "staff.view",
            "staff.access.close",
        ],
        vec![],
    )
    .await;
    assert_eq!(ok.status, StatusCode::OK, "{:?}", ok.body);
    let rights = ok.body["permissions"].as_array().unwrap();
    assert!(rights.iter().all(|p| p["code"] != "staff.access.close"));
    assert!(
        rights
            .iter()
            .any(|p| p["code"] == "money.month.close" && p["requires"] == "money.profit.view")
    );
    // Блок «Прибыль и маржа» без права видеть прибыль не сохраняется.
    assert_eq!(ok.body["home_blocks"], json!(["attention"]));

    // Сотрудник с этой ролью: «Кассы» в меню нет — возврат он только подтверждает.
    let tatiana = user(&s, RoleCode::Seller);
    sqlx::query("UPDATE users SET role_id = $1 WHERE id = $2")
        .bind(uuid::Uuid::parse_str(created.body["role_id"].as_str().unwrap()).unwrap())
        .bind(tatiana.user_id)
        .execute(&t.owner)
        .await
        .unwrap();
    let (_, a) = sign_in(&app, EMAIL, PASSWORD, tatiana.user_id, &tatiana.temporary_pin, "6048").await;
    let me = call(&app, "GET", "/api/v1/auth/me", &[("authorization", &a)], None).await;
    let menu: Vec<&str> = me.body["menu"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["section"].as_str().unwrap())
        .collect();
    assert_eq!(menu, ["money", "staff"]);
    t.drop().await;
}

/// Управляющий, которому владелец дал «Роли и права» и сотрудников, выдаёт не больше своего (ADR-0081, вопрос 230).
#[tokio::test]
async fn appointed_manager_gives_no_more_than_own_rights() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let boss = user(&s, RoleCode::Manager);
    sqlx::query(
        "INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
         SELECT tenant_id, id, p, 'all', false FROM roles, unnest(ARRAY['settings.roles', 'staff.edit']) p
         WHERE code = 'manager' ON CONFLICT DO NOTHING",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    sqlx::query(
        "UPDATE role_permissions SET scope = 'own' WHERE permission = 'staff.timesheet.view'
         AND role_id IN (SELECT id FROM roles WHERE code = 'manager')",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    let (_, auth) = sign_in(&app, EMAIL, PASSWORD, boss.user_id, &boss.temporary_pin, "5937").await;
    let post = |path: String, body: serde_json::Value| {
        let (app, auth) = (app.clone(), auth.clone());
        async move { call(&app, "POST", &path, &[("authorization", &auth)], Some(body)).await }
    };
    let role = |code: &'static str| {
        let pool = t.owner.clone();
        async move {
            sqlx::query_scalar::<_, uuid::Uuid>("SELECT id FROM roles WHERE code = $1")
                .bind(code)
                .fetch_one(&pool)
                .await
                .unwrap()
        }
    };
    let (owner_role, seller_role) = (role("owner").await, role("seller").await);

    // Название «Владелец» меняет только владелец (замечание 566), остальные — и управляющий.
    let named =
        |role: uuid::Uuid, name: &'static str| post(format!("/api/v1/auth/roles/{role}/name"), json!({ "name": name }));
    let refused = named(owner_role, "Хозяин").await;
    assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", refused.body);
    assert!(named(seller_role, "Консультант").await.status.is_success());
    assert!(named(seller_role, "Продавец").await.status.is_success());

    // Права владельца не скопировать, права продавца — можно.
    let copy = post(
        "/api/v1/auth/roles".into(),
        json!({ "name": "Как владелец", "copy_from": owner_role }),
    )
    .await;
    assert_eq!(copy.status, StatusCode::UNPROCESSABLE_ENTITY);
    let made = post(
        "/api/v1/auth/roles".into(),
        json!({ "name": "Старший продавец", "copy_from": seller_role }),
    )
    .await;
    assert_eq!(made.status, StatusCode::OK, "{:?}", made.body);
    let yours = |code: &str| {
        let list = made.body["permissions"].as_array().unwrap();
        list.iter().find(|p| p["code"] == code).unwrap()["yours"].clone()
    };
    assert_eq!(yours("pos.sell"), "all");
    assert_eq!(yours("staff.timesheet.view"), "own");
    assert_eq!(yours("settings.security"), "none");

    let senior = made.body["role_id"].as_str().unwrap().to_owned();
    let save = |rights: Vec<&'static str>, own: Vec<&'static str>| {
        post(
            format!("/api/v1/auth/roles/{senior}"),
            json!({ "name": "Старший продавец", "permissions": rights, "own": own, "home_blocks": [],
                    "confirmation": { "by": "pin", "pin": "5937" } }),
        )
    };
    let alien = save(vec!["pos.sell", "settings.security"], vec![]).await;
    assert_eq!(alien.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(
        alien.body["message"].as_str().unwrap().ends_with("у вас его нет"),
        "{:?}",
        alien.body
    );
    let wide = save(vec!["staff.timesheet.view"], vec![]).await;
    assert_eq!(wide.status, StatusCode::UNPROCESSABLE_ENTITY);
    let fine = save(
        vec!["pos.sell", "stock.products.view", "staff.timesheet.view"],
        vec!["staff.timesheet.view"],
    )
    .await;
    assert_eq!(fine.status, StatusCode::OK, "{:?}", fine.body);

    // Право, которое роли дал владелец, при правке остаётся, но такую роль управляющий никому не назначит.
    sqlx::query(
        "INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
         SELECT tenant_id, id, 'settings.security', 'all', false FROM roles WHERE id = $1::uuid",
    )
    .bind(&senior)
    .execute(&t.owner)
    .await
    .unwrap();
    let kept = save(vec!["pos.sell", "settings.security"], vec![]).await;
    assert_eq!(kept.status, StatusCode::OK, "{:?}", kept.body);
    let hire = |role_id: String| {
        post(
            "/api/v1/staff/employees".into(),
            json!({ "first_name": "Алия", "role_id": role_id }),
        )
    };
    let refused = hire(senior.clone()).await;
    assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", refused.body);
    assert!(
        refused.body["message"]
            .as_str()
            .unwrap()
            .starts_with("Роль «Старший продавец» шире вашей"),
        "{:?}",
        refused.body
    );
    let hired = hire(seller_role.to_string()).await;
    assert_eq!(hired.status, StatusCode::OK, "{:?}", hired.body);
    t.drop().await;
}

/// Кто может подтвердить (замечание 617): действующие сотрудники и их права; роль, которую держит сотрудник с закрытым
/// доступом, не удаляется — и окно называет его (замечание 637).
#[tokio::test]
async fn confirmers_have_rights_and_a_held_role_names_who_holds_it() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let (olga, tatiana) = (user(&s, RoleCode::Owner), user(&s, RoleCode::Seller));
    let (_, owner) = sign_in(&app, EMAIL, PASSWORD, olga.user_id, &olga.temporary_pin, "4826").await;
    let (_, seller) = sign_in(&app, EMAIL, PASSWORD, tatiana.user_id, &tatiana.temporary_pin, "6048").await;
    let list = async || {
        call(
            &app,
            "GET",
            "/api/v1/auth/confirmers",
            &[("authorization", &seller)],
            None,
        )
        .await
        .body
    };
    let people = list().await;
    let of = |id: uuid::Uuid| {
        people
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["user_id"] == json!(id))
            .unwrap()
            .clone()
    };
    let can = |p: &serde_json::Value, r: &str| p["rights"].as_array().unwrap().contains(&json!(r));
    let (o, sel) = (of(olga.user_id), of(tatiana.user_id));
    assert_eq!((&o["is_owner"], &sel["is_owner"]), (&json!(true), &json!(false)));
    assert!(can(&o, "pos.discount.manual") && !can(&sel, "pos.discount.manual") && can(&sel, "pos.sell"));
    assert!(!can(&o, "settings.roles"), "лишние права не показываются: {o}");

    let made = call(
        &app,
        "POST",
        "/api/v1/auth/roles",
        &[("authorization", &owner)],
        Some(json!({ "name": "Стажёр", "copy_from": null })),
    )
    .await;
    assert_eq!(made.status, StatusCode::OK, "{:?}", made.body);
    let role = made.body["role_id"].as_str().unwrap().to_owned();
    sqlx::query("UPDATE users SET role_id = $1::uuid, access_closed_at = now(), first_name = 'Динара', last_name = 'Каримова' WHERE id = $2")
        .bind(&role)
        .bind(user(&s, RoleCode::Manager).user_id)
        .execute(&t.owner)
        .await
        .unwrap();
    assert_eq!(list().await.as_array().unwrap().len(), 2);
    let gone = call(
        &app,
        "POST",
        &format!("/api/v1/auth/roles/{role}/delete"),
        &[("authorization", &owner)],
        Some(json!({ "confirmation": { "by": "pin", "pin": "4826", "user_id": null } })),
    )
    .await;
    assert_eq!(gone.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(
        gone.body.to_string().contains("Динара К. (доступ закрыт)"),
        "{:?}",
        gone.body
    );
    t.drop().await;
}

/// Повторы названий, которые уже есть (ADR-0116): роли не объединяются, у второй — номер, запись в журнале.
#[tokio::test]
async fn existing_role_name_twins_get_a_number() {
    let t = TestDb::new().await;
    let s = seed::demo(&t.db, "Демо", "twins@example.kz", "owner-password-123")
        .await
        .unwrap();
    for name in [
        "кассир",
        "Кассир",
        " Кассир  ",
        "Кассир 2",
        "Старший  продавец",
        "владелец",
    ] {
        sqlx::query("INSERT INTO roles (id, tenant_id, code, name, created_at) VALUES (gen_random_uuid(), $1, 'custom', $2, clock_timestamp())")
            .bind(s.tenant_id)
            .bind(name)
            .execute(&t.owner)
            .await
            .unwrap();
    }
    let run = async || {
        let sql = include_str!("../../../crates/modules/auth/migrations/110016_role_names.up.sql");
        sqlx::raw_sql(sql).execute(&t.owner).await.unwrap();
        sqlx::query_scalar::<_, String>("SELECT name FROM roles ORDER BY code = 'custom', created_at, name")
            .fetch_all(&t.owner)
            .await
            .unwrap()
    };
    let names = run().await;
    assert_eq!(
        names[3..],
        [
            "кассир",
            "Кассир 3",
            "Кассир 4",
            "Кассир 2",
            "Старший продавец",
            "владелец 2"
        ]
    );
    assert!(names[..3].contains(&"Владелец".to_owned()));
    assert_eq!(run().await, names, "повторный запуск ничего не меняет");
    let logged: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_log WHERE comment LIKE '%ADR-0116%'")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(logged, 4);
    t.drop().await;
}
