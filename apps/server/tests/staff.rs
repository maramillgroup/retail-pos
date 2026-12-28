//! Персонал (ТЗ §9.7, решения владельца 23.12.2026; ADR-0050): карточки, временный PIN-код, бейджи, доступ, личные
//! данные. Правила «кто что меняет» проверяются на сервере, а не в интерфейсе.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{Resp, TestDb, call, sign_in};
use contracts::RoleCode;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const PASSWORD: &str = "owner-password-123";
const EMAIL: &str = "staff@example.kz";
const PIN: &str = "4821";

struct Shop {
    app: Router,
    seeded: Seeded,
    owner: String,
    manager: String,
}

async fn shop(t: &TestDb) -> Shop {
    let seeded = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let app = t.app();
    let owner = login(&app, &seeded, RoleCode::Owner).await.1;
    let manager = login(&app, &seeded, RoleCode::Manager).await.1;
    Shop {
        app,
        seeded,
        owner,
        manager,
    }
}

async fn login(app: &Router, s: &Seeded, role: RoleCode) -> (String, String) {
    let u = s.users.iter().find(|u| u.role == role).unwrap();
    sign_in(app, EMAIL, PASSWORD, u.user_id, &u.temporary_pin, PIN).await
}

impl Shop {
    fn user(&self, role: RoleCode) -> Uuid {
        self.seeded.users.iter().find(|u| u.role == role).unwrap().user_id
    }

    async fn get(&self, auth: &str, path: &str) -> Resp {
        let path = format!("/api/v1/staff{path}");
        call(&self.app, "GET", &path, &[("authorization", auth)], None).await
    }

    async fn post(&self, auth: &str, path: &str, body: Value) -> Resp {
        let path = format!("/api/v1/staff{path}");
        call(&self.app, "POST", &path, &[("authorization", auth)], Some(body)).await
    }

    async fn role(&self, code: &str) -> String {
        let list = self.get(&self.owner, "/employees").await.body;
        let roles = list["roles"].as_array().unwrap();
        let role = roles.iter().find(|r| r["code"] == code).unwrap();
        role["id"].as_str().unwrap().to_owned()
    }

    async fn new_seller(&self, phone: &str) -> Resp {
        let role = self.role("seller").await;
        self.post(&self.owner, "/employees", person("Айгерим", &role, phone))
            .await
    }
}

fn person(name: &str, role: &str, phone: &str) -> Value {
    json!({ "first_name": name, "last_name": "Сапарова", "position": null, "role_id": role, "phone": phone,
            "whatsapp": null, "hired_at": "2025-03-03", "note": null, "birth_date": "1998-05-14",
            "personal_tax_id": "060240000017" })
}

fn confirm(pin: &str) -> Value {
    json!({ "confirmation": { "by": "pin", "pin": pin } })
}

fn text(r: &Resp) -> String {
    r.body.to_string()
}

#[tokio::test]
async fn new_employee_card_and_personal_data() {
    let t = TestDb::new().await;
    let s = shop(&t).await;

    let created = s.new_seller("8 701 555 44 33").await;
    assert_eq!(created.status, StatusCode::OK, "{:?}", created.body);
    let id = created.body["user_id"].as_str().unwrap().to_owned();
    let pin = created.body["temporary_pin"].as_str().unwrap().to_owned();
    assert_eq!(pin.len(), 4);
    // PIN-код показан один раз: в карточке, в списке и в журнале его нет.
    let card = s.get(&s.owner, &format!("/employees/{id}")).await;
    assert!(card.body.get("temporary_pin").is_none());
    assert_eq!(card.body["employee"]["pin_temporary"], true);
    assert_eq!(card.body["employee"]["phone"], "+77015554433");
    assert_eq!(card.body["employee"]["birth_date"], "1998-05-14");
    assert_eq!(card.body["personal_tax_id"], "060240000017");
    assert_eq!(card.body["history"][0]["event"], "create");
    assert_eq!(card.body["history"][0]["changes"][0]["field"], "role");

    // Управляющий: список и карточка открыты, личных данных нет ни в ответе, ни в списке.
    let card = s.get(&s.manager, &format!("/employees/{id}")).await;
    assert_eq!(card.status, StatusCode::OK);
    assert!(card.body["personal_tax_id"].is_null(), "{:?}", card.body);
    assert!(card.body["employee"]["birth_date"].is_null());
    let list = s.get(&s.manager, "/employees").await;
    assert!(!text(&list).contains("1998-05-14") && !text(&list).contains("060240000017"));
    // Заводить и менять карточки управляющий по умолчанию не может; продавец не видит список.
    let role = s.role("seller").await;
    let denied = s
        .post(&s.manager, "/employees", person("Асель", &role, "+77010000001"))
        .await;
    assert_eq!(denied.status, StatusCode::FORBIDDEN);
    let seller = login(&s.app, &s.seeded, RoleCode::Seller).await.1;
    assert_eq!(s.get(&seller, "/employees").await.status, StatusCode::FORBIDDEN);

    // Тот же телефон — понятный отказ, а не ошибка базы.
    let twice = s.new_seller("+77015554433").await;
    assert_eq!(twice.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(text(&twice).contains("телефон"), "{:?}", twice.body);
    // Дата рождения в будущем и ИИН с неверной контрольной цифрой не принимаются.
    let mut bad = person("Асель", &role, "+77010000002");
    bad["birth_date"] = json!("2999-01-01");
    assert_eq!(
        s.post(&s.owner, "/employees", bad).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let mut bad = person("Асель", &role, "+77010000002");
    bad["personal_tax_id"] = json!("060240000018");
    assert_eq!(
        s.post(&s.owner, "/employees", bad).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    t.drop().await;
}

#[tokio::test]
async fn edit_without_personal_right_keeps_personal_data() {
    let t = TestDb::new().await;
    let s = shop(&t).await;
    let id = s.new_seller("+77015554433").await.body["user_id"]
        .as_str()
        .unwrap()
        .to_owned();
    // Управляющему дали право изменять карточки, но не видеть личные данные.
    sqlx::query(
        "INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
         SELECT tenant_id, id, 'staff.edit', 'all', false FROM roles WHERE code = 'manager'",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    let seller = s.role("seller").await;
    let mut edit = person("Айгерим", &seller, "+77015554433");
    edit["position"] = json!("Старший продавец");
    edit["birth_date"] = json!(null);
    edit["personal_tax_id"] = json!(null);
    let saved = s.post(&s.manager, &format!("/employees/{id}"), edit.clone()).await;
    assert_eq!(saved.status, StatusCode::NO_CONTENT, "{:?}", saved.body);
    let card = s.get(&s.owner, &format!("/employees/{id}")).await.body;
    assert_eq!(card["employee"]["birth_date"], "1998-05-14");
    assert_eq!(card["personal_tax_id"], "060240000017");
    let last = &card["history"][0];
    assert_eq!(last["event"], "update");
    assert_eq!(
        last["changes"],
        json!([{ "field": "position", "old": null, "new": "Старший продавец" }])
    );

    // Владелец меняет ИИН: в истории — только сам факт, без значений.
    edit["birth_date"] = json!("1998-05-14");
    edit["personal_tax_id"] = json!("123456789013");
    s.post(&s.owner, &format!("/employees/{id}"), edit).await;
    let card = s.get(&s.owner, &format!("/employees/{id}")).await.body;
    assert_eq!(
        card["history"][0]["changes"],
        json!([{ "field": "personal", "old": null, "new": null }])
    );
    assert!(!card["history"].to_string().contains("123456789013"));

    // Управляющий с правом не меняет карточку владельца, не назначает «Владелец» и не меняет свою роль.
    let owner_role = s.role("owner").await;
    let owner_id = s.user(RoleCode::Owner);
    let manager_id = s.user(RoleCode::Manager);
    for (id, role) in [
        (owner_id.to_string(), &owner_role),
        (id.clone(), &owner_role),
        (manager_id.to_string(), &seller),
    ] {
        let r = s
            .post(
                &s.manager,
                &format!("/employees/{id}"),
                person("Имя", role, "+77019998877"),
            )
            .await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{id}: {:?}", r.body);
    }
    t.drop().await;
}

/// Владелец в магазине один (ADR-0115): роль «Владелец» другим не назначают; у второго, назначенного раньше, она остаётся,
/// но снять роль и закрыть доступ тому, кто зарегистрировал магазин, он не может.
#[tokio::test]
async fn shop_has_one_owner() {
    let t = TestDb::new().await;
    let s = shop(&t).await;
    let (owner_role, seller_role) = (s.role("owner").await, s.role("seller").await);
    let (main, seller) = (s.user(RoleCode::Owner), s.user(RoleCode::Seller));
    let refused = |r: &Resp, about: &str| {
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
        assert!(text(r).contains(about), "{:?}", r.body);
    };

    let r = s
        .post(&s.owner, "/employees", person("Партнёр", &owner_role, "+77015550001"))
        .await;
    refused(&r, "Владелец в магазине один");
    let r = s
        .post(
            &s.owner,
            &format!("/employees/{seller}"),
            person("Партнёр", &owner_role, "+77015550001"),
        )
        .await;
    refused(&r, "Владелец в магазине один");

    // Второй владелец из времени до этого правила.
    sqlx::query("UPDATE users SET role_id = (SELECT id FROM roles r WHERE r.tenant_id = users.tenant_id AND r.code = 'owner') WHERE id = $1")
        .bind(seller)
        .execute(&t.owner)
        .await
        .unwrap();
    let second = login(&s.app, &s.seeded, RoleCode::Seller).await.1;
    let list = s.get(&second, "/employees").await.body;
    let registered = |id: Uuid| {
        let all = list["rows"].as_array().unwrap();
        all.iter().find(|e| e["user_id"] == json!(id)).unwrap()["registered"].clone()
    };
    assert_eq!((registered(main), registered(seller)), (json!(true), json!(false)));
    // Его карточка сохраняется, роль при этом не пропадает.
    let same = person("Татьяна", &owner_role, "+77015550001");
    let r = s.post(&s.owner, &format!("/employees/{seller}"), same).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);

    let r = s
        .post(
            &second,
            &format!("/employees/{main}"),
            person("Дарья", &seller_role, "+77015550002"),
        )
        .await;
    refused(&r, "не меняются");
    let mut close = confirm(PIN);
    close["reason"] = json!("fired");
    refused(
        &s.post(&second, &format!("/employees/{main}/close"), close).await,
        "не меняются",
    );

    // Владелец меняет ему роль — вернуть «Владельца» уже нельзя.
    let path = format!("/employees/{seller}");
    let r = s
        .post(&s.owner, &path, person("Татьяна", &seller_role, "+77015550001"))
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    let r = s
        .post(&s.owner, &path, person("Татьяна", &owner_role, "+77015550001"))
        .await;
    refused(&r, "Владелец в магазине один");
    t.drop().await;
}

#[tokio::test]
async fn pin_reset_shows_temporary_once_and_owner_is_protected() {
    let t = TestDb::new().await;
    let s = shop(&t).await;
    let seller = s.user(RoleCode::Seller);
    let (device, _) = login(&s.app, &s.seeded, RoleCode::Seller).await;

    let path = format!("/employees/{seller}/pin");
    let ask = s.post(&s.manager, &path, json!({ "confirmation": null })).await;
    assert_eq!(ask.status, StatusCode::PRECONDITION_REQUIRED, "{:?}", ask.body);
    let done = s.post(&s.manager, &path, confirm(PIN)).await;
    assert_eq!(done.status, StatusCode::OK, "{:?}", done.body);
    let temporary = done.body["temporary_pin"].as_str().unwrap().to_owned();

    let enter = async |pin: &str| {
        let body = json!({ "user_id": seller, "pin": pin });
        let headers = [("x-device-token", device.as_str())];
        call(&s.app, "POST", "/api/v1/auth/login/pin", &headers, Some(body)).await
    };
    if temporary != PIN {
        assert_eq!(enter(PIN).await.status, StatusCode::UNAUTHORIZED, "прежний PIN-код");
    }
    let entered = enter(&temporary).await;
    assert_eq!(entered.status, StatusCode::OK, "{:?}", entered.body);
    assert_eq!(entered.body["must_change_pin"], true);

    // PIN-код владельца управляющий не сбрасывает — отказ до запроса подтверждения.
    let owner = s.user(RoleCode::Owner);
    let r = s
        .post(
            &s.manager,
            &format!("/employees/{owner}/pin"),
            json!({ "confirmation": null }),
        )
        .await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(text(&r).contains("только сам владелец"), "{:?}", r.body);
    let r = s.post(&s.owner, &format!("/employees/{owner}/pin"), confirm(PIN)).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    t.drop().await;
}

#[tokio::test]
async fn badges_new_code_only_after_confirmation() {
    let t = TestDb::new().await;
    let s = shop(&t).await;
    let seller = s.user(RoleCode::Seller);
    let codes = async || -> Vec<String> {
        sqlx::query_scalar("SELECT code FROM badges WHERE user_id = $1 AND revoked_at IS NULL")
            .bind(seller)
            .fetch_all(&t.owner)
            .await
            .unwrap()
    };
    let before = codes().await;

    let ask = json!({ "user_ids": [seller], "confirmation": null });
    let r = s.post(&s.manager, "/badges", ask).await;
    assert_eq!(r.status, StatusCode::PRECONDITION_REQUIRED);
    let mut body = confirm("1111");
    body["user_ids"] = json!([seller]);
    assert_eq!(
        s.post(&s.manager, "/badges", body.clone()).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(codes().await, before, "до подтверждения прежний бейдж работает");

    body["confirmation"]["pin"] = json!(PIN);
    let r = s.post(&s.manager, "/badges", body.clone()).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let badge = &r.body[0];
    assert_eq!(badge["name"], "Татьяна");
    assert_eq!(badge["position"], "Продавец", "должность пуста — роль");
    assert_eq!(badge["shop"], "Демо");
    assert_eq!(codes().await, vec![badge["code"].as_str().unwrap().to_owned()]);
    assert_ne!(codes().await, before);

    // Бейдж владельца управляющий не выпускает — и остальные из той же печати не меняются.
    let now = codes().await;
    body["user_ids"] = json!([seller, s.user(RoleCode::Owner)]);
    let r = s.post(&s.manager, "/badges", body).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(codes().await, now);
    let card = s.get(&s.owner, &format!("/employees/{seller}")).await.body;
    assert_eq!(card["history"][0]["event"], "badge");
    assert_eq!(card["history"][0]["confirmed_by"], "pin");
    t.drop().await;
}

#[tokio::test]
async fn access_closed_and_opened_by_owner_only() {
    let t = TestDb::new().await;
    let s = shop(&t).await;
    let seller = s.user(RoleCode::Seller);
    let seller_auth = login(&s.app, &s.seeded, RoleCode::Seller).await.1;
    let close = format!("/employees/{seller}/close");
    let mut body = confirm(PIN);
    body["reason"] = json!("fired");

    assert_eq!(
        s.post(&s.manager, &close, body.clone()).await.status,
        StatusCode::FORBIDDEN
    );
    // Право в роли не делает управляющего владельцем.
    sqlx::query(
        "INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
         SELECT tenant_id, id, 'staff.access.close', 'all', true FROM roles WHERE code = 'manager'",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    assert_eq!(
        s.post(&s.manager, &close, body.clone()).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    let mut no_reason = body.clone();
    no_reason["reason"] = json!("  ");
    assert_eq!(
        s.post(&s.owner, &close, no_reason).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let own = format!("/employees/{}/close", s.user(RoleCode::Owner));
    assert_eq!(
        s.post(&s.owner, &own, body.clone()).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    let r = s.post(&s.owner, &close, body).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    // Открытая сессия продавца больше не действует.
    let me = call(
        &s.app,
        "GET",
        "/api/v1/auth/me",
        &[("authorization", &seller_auth)],
        None,
    )
    .await;
    assert_eq!(me.status, StatusCode::UNAUTHORIZED);
    let card = s.get(&s.owner, &format!("/employees/{seller}")).await.body;
    assert_eq!(card["employee"]["closed_reason"], "fired");
    assert!(card["employee"]["badge_at"].is_null(), "бейдж отключён");
    assert_eq!(card["history"][0]["reason"], "fired");
    // Закрытому ни PIN-кода, ни бейджа.
    for (path, extra) in [
        (format!("/employees/{seller}/pin"), json!(null)),
        ("/badges".to_owned(), json!([seller])),
    ] {
        let mut b = confirm(PIN);
        b["user_ids"] = extra;
        assert_eq!(
            s.post(&s.owner, &path, b).await.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{path}"
        );
    }

    let open = format!("/employees/{seller}/open");
    let r = s.post(&s.owner, &open, confirm(PIN)).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["temporary_pin"].as_str().unwrap().len(), 4);
    let card = s.get(&s.owner, &format!("/employees/{seller}")).await.body;
    assert!(card["employee"]["closed_at"].is_null());
    assert!(card["employee"]["badge_at"].is_null(), "прежний бейдж не заработал");
    assert_eq!(card["employee"]["pin_temporary"], true);
    t.drop().await;
}

#[tokio::test]
async fn month_and_shifts_from_register() {
    let t = TestDb::new().await;
    let s = shop(&t).await;
    let auth = [("authorization", s.owner.as_str())];
    let body = json!({ "cash_start": 0 });
    let opened = call(&s.app, "POST", "/api/v1/pos/shifts/open", &auth, Some(body)).await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    let owner = s.user(RoleCode::Owner);
    let card = s.get(&s.owner, &format!("/employees/{owner}")).await.body;
    assert_eq!(card["employee"]["on_shift"], true);
    assert_eq!(card["month_shifts"], 1);
    assert_eq!(card["month_checks"], 0);
    assert_eq!(card["shifts"].as_array().unwrap().len(), 1);
    assert!(card["shifts"][0]["ended_at"].is_null());
    assert!(card["employee"]["login_at"].is_string());
    t.drop().await;
}

/// Замечание 705: закрыли доступ или в роли не стало «продавать» — работа на открытой смене заканчивается, чек на
/// сотрудника не провести.
#[tokio::test]
async fn without_access_to_the_till_nobody_stays_on_shift() {
    let t = TestDb::new().await;
    let s = shop(&t).await;
    let opened = call(
        &s.app,
        "POST",
        "/api/v1/pos/shifts/open",
        &[("authorization", s.owner.as_str())],
        Some(json!({ "cash_start": 0 })),
    )
    .await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    let (seller, manager) = (s.user(RoleCode::Seller), s.user(RoleCode::Manager));
    let join = |user: Uuid| {
        let owner = t.owner.clone();
        async move {
            sqlx::query(
                "INSERT INTO shift_staff (id, tenant_id, shift_id, user_id, started_at, confirmed_by)
                 SELECT gen_random_uuid(), tenant_id, id, $1, now(), 'pin' FROM shifts",
            )
            .bind(user)
            .execute(&owner)
            .await
            .unwrap();
        }
    };
    let on_shift = |user: Uuid| {
        let s = &s;
        async move { s.get(&s.owner, &format!("/employees/{user}")).await.body["employee"]["on_shift"].clone() }
    };
    join(seller).await;
    join(manager).await;
    assert_eq!(
        (on_shift(seller).await, on_shift(manager).await),
        (json!(true), json!(true))
    );

    let mut body = confirm(PIN);
    body["reason"] = json!("fired");
    let r = s.post(&s.owner, &format!("/employees/{seller}/close"), body).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    assert_eq!(
        (on_shift(seller).await, on_shift(manager).await),
        (json!(false), json!(true))
    );

    // Право продавать сняли с роли: событие приходит через очередь.
    sqlx::query("DELETE FROM role_permissions p USING roles r WHERE r.id = p.role_id AND r.code = 'manager' AND p.permission = 'pos.sell'")
        .execute(&t.owner)
        .await
        .unwrap();
    let role: Uuid = sqlx::query_scalar("SELECT id FROM roles WHERE code = 'manager'")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    let mut tx = t.owner.begin().await.unwrap();
    assert_eq!(module_pos::release(&mut tx, None, Some(role), None).await.unwrap(), 1);
    assert_eq!(module_pos::release(&mut tx, None, Some(role), None).await.unwrap(), 0);
    tx.commit().await.unwrap();
    assert_eq!(on_shift(manager).await, json!(false));
    assert_eq!(on_shift(s.user(RoleCode::Owner)).await, json!(true));
    t.drop().await;
}

#[tokio::test]
async fn other_shop_is_not_visible() {
    let t = TestDb::new().await;
    let s = shop(&t).await;
    let other = seed::demo(&t.db, "Другой", "other-staff@example.kz", PASSWORD)
        .await
        .unwrap();
    let alien = other.users[0].user_id;
    assert_eq!(
        s.get(&s.owner, &format!("/employees/{alien}")).await.status,
        StatusCode::NOT_FOUND
    );
    let list = s.get(&s.owner, "/employees").await;
    assert!(!text(&list).contains(&alien.to_string()));
    t.drop().await;
}

/// Вопросы 111, 115, 116 (ADR-0055): ручная скидка — в карточке сотрудника. Начальное значение — по роли, менять можно
/// каждому отдельно; в «Ролях и правах» её нет.
#[tokio::test]
async fn discount_is_set_for_each_employee() {
    let t = TestDb::new().await;
    let s = shop(&t).await;
    let list = s.get(&s.owner, "/employees").await.body;
    let default = |code: &str| {
        let roles = list["roles"].as_array().unwrap();
        roles.iter().find(|r| r["code"] == code).unwrap()["discount_max_bp"].clone()
    };
    assert_eq!(
        (default("owner"), default("manager"), default("seller")),
        (json!(10_000), json!(1_000), Value::Null)
    );
    let of = |id: Uuid| {
        let rows = list["rows"].as_array().unwrap();
        rows.iter().find(|r| r["user_id"] == json!(id)).unwrap()["discount_max_bp"].clone()
    };
    assert_eq!(of(s.user(RoleCode::Manager)), json!(1_000));
    assert_eq!(of(s.user(RoleCode::Seller)), Value::Null);

    // Своя скидка у нового продавца; в истории — изменение, соседних сотрудников оно не касается.
    let role = s.role("seller").await;
    let mut body = person("Айгерим", &role, "+77015554433");
    body["discount_max_bp"] = json!(550);
    let id = s.post(&s.owner, "/employees", body.clone()).await.body["user_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let path = format!("/employees/{id}");
    assert_eq!(
        s.get(&s.owner, &path).await.body["employee"]["discount_max_bp"],
        json!(550)
    );
    for bad in [0, 10_001, -100] {
        body["discount_max_bp"] = json!(bad);
        let r = s.post(&s.owner, &path, body.clone()).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{bad}: {:?}", r.body);
    }
    body["discount_max_bp"] = Value::Null;
    let r = s.post(&s.owner, &path, body).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    let card = s.get(&s.owner, &path).await.body;
    assert!(card["employee"]["discount_max_bp"].is_null());
    assert_eq!(
        card["history"][0]["changes"],
        json!([{ "field": "discount", "old": "550", "new": null }])
    );

    // Право менять карточки не даёт поднять скидку себе.
    sqlx::query(
        "INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
         SELECT tenant_id, id, 'staff.edit', 'all', false FROM roles WHERE code = 'manager'",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    let manager = s.user(RoleCode::Manager);
    let mut own = person("Марина", &s.role("manager").await, "+77010000003");
    own["discount_max_bp"] = json!(5_000);
    let r = s.post(&s.manager, &format!("/employees/{manager}"), own).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    assert!(text(&r).contains("Свою скидку"), "{:?}", r.body);

    // У роли ручная скидка не выдаётся, у неё только PIN-код; в правах вошедшего — по его карточке.
    let auth = [("authorization", s.owner.as_str())];
    let role = call(&s.app, "GET", &format!("/api/v1/auth/roles/{role}"), &auth, None).await;
    let rights = role.body["permissions"].as_array().unwrap();
    let discount = rights.iter().find(|p| p["code"] == "pos.discount.manual").unwrap();
    assert_eq!(
        (&discount["by_employee"], &discount["granted"]),
        (&json!(true), &json!(false))
    );
    let seller = login(&s.app, &s.seeded, RoleCode::Seller).await.1;
    for (who, has) in [(&s.owner, true), (&s.manager, true), (&seller, false)] {
        let me = call(
            &s.app,
            "GET",
            "/api/v1/auth/me",
            &[("authorization", who.as_str())],
            None,
        )
        .await;
        assert_eq!(text(&me).contains("pos.discount.manual"), has, "{:?}", me.body);
    }
    t.drop().await;
}

/// Действия в кассе у сотрудника (ADR-0119): своё значение важнее роли, совпавшее с ролью не хранится; себе и больше
/// своего дать нельзя.
#[tokio::test]
async fn till_rights_of_one_employee() {
    let t = TestDb::new().await;
    let s = shop(&t).await;
    let id = s.user(RoleCode::Seller);
    let path = format!("/employees/{id}/rights");
    let set = |code: &str, mode: &str, max: Value| json!({ "code": code, "mode": mode, "max": max });
    let mode = |body: &Value, code: &str| {
        let r = body["rights"].as_array().unwrap().iter();
        r.clone().find(|r| r["code"] == code).unwrap().clone()
    };
    let card = s.get(&s.owner, &format!("/employees/{id}")).await.body;
    assert_eq!(mode(&card, "pos.return")["mode"], "allow");
    assert_eq!(mode(&card, "pos.cash_out")["mode"], "ask");
    assert_eq!(mode(&card, "pos.discount.manual")["mode"], "ask");

    let r = s
        .post(&s.owner, &path, set("pos.return", "allow", json!(5_000_000)))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(mode(&r.body, "pos.return")["max"], 5_000_000);
    assert_eq!(
        r.body["history"][0]["changes"],
        json!([{ "field": "right.pos.return", "old": "allow", "new": "allow 5000000" }])
    );
    for (code, m) in [("pos.cash_out", "deny"), ("pos.cash_in_out", "allow")] {
        let r = s.post(&s.owner, &path, set(code, m, Value::Null)).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    }
    // Действует сразу: внесение — своё право, изъятие запрещено.
    let seller = login(&s.app, &s.seeded, RoleCode::Seller).await.1;
    let auth = [("authorization", seller.as_str())];
    let me = call(&s.app, "GET", "/api/v1/auth/me", &auth, None).await.body;
    let has = |code: &str| me["permissions"].as_array().unwrap().contains(&json!(code));
    assert!(has("pos.cash_in_out") && !has("pos.cash_out"));
    assert_eq!(
        (&me["denied"], &me["return_max"]),
        (&json!(["pos.cash_out"]), &json!(5_000_000))
    );
    // Вернули как у роли — своего значения больше нет.
    s.post(&s.owner, &path, set("pos.cash_out", "ask", Value::Null)).await;
    let own: Value = sqlx::query_scalar("SELECT rights FROM users WHERE id = $1")
        .bind(id)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(own, json!({ "pos.cash_in_out": "allow" }));

    for bad in [
        set("pos.discount.manual", "allow", Value::Null),
        set("pos.return", "allow", json!(0)),
        set("stock.unpost", "allow", Value::Null),
        set("pos.return", "maybe", Value::Null),
    ] {
        let r = s.post(&s.owner, &path, bad).await;
        assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    }
    // Управляющий с правом менять карточки: скидка у него до 10 %, больше не даст; себе и владельцу не меняет.
    sqlx::query(
        "INSERT INTO role_permissions (tenant_id, role_id, permission, scope, require_pin)
         SELECT tenant_id, id, 'staff.edit', 'all', false FROM roles WHERE code = 'manager'",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    let r = s
        .post(&s.manager, &path, set("pos.discount.manual", "allow", json!(1_000)))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let r = s
        .post(&s.manager, &path, set("pos.discount.manual", "allow", json!(1_001)))
        .await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    for who in [RoleCode::Manager, RoleCode::Owner] {
        let r = s
            .post(
                &s.manager,
                &format!("/employees/{}/rights", s.user(who)),
                set("pos.return", "allow", json!(100)),
            )
            .await;
        assert!(r.status.is_client_error(), "{:?}", r.body);
    }
    t.drop().await;
}

/// Миграция 110007 на заведённых сотрудниках: у кого роль разрешала скидку, тот её сохраняет — владелец без предела,
/// остальные до 10 %; у продавца скидки нет. Перенос записан в журнал.
#[tokio::test]
async fn discount_migration_moves_right_from_role_to_employee() {
    let t = TestDb::new().await;
    let s = shop(&t).await;
    let run = async |sql: &'static str| sqlx::raw_sql(sql).execute(&t.owner).await.unwrap();
    run(include_str!(
        "../../../crates/modules/auth/migrations/110007_user_discount.down.sql"
    ))
    .await;
    run(include_str!(
        "../../../crates/modules/auth/migrations/110007_user_discount.up.sql"
    ))
    .await;
    for (role, max) in [
        (RoleCode::Owner, Some(10_000)),
        (RoleCode::Manager, Some(1_000)),
        (RoleCode::Seller, None),
    ] {
        let got: Option<i32> = sqlx::query_scalar("SELECT discount_max_bp FROM users WHERE id = $1")
            .bind(s.user(role))
            .fetch_one(&t.owner)
            .await
            .unwrap();
        assert_eq!(got, max, "{role:?}");
    }
    let left: i64 =
        sqlx::query_scalar("SELECT count(*) FROM role_permissions WHERE permission = 'pos.discount.manual'")
            .fetch_one(&t.owner)
            .await
            .unwrap();
    assert_eq!(left, 0);
    let logged: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_log WHERE comment LIKE '%ADR-0055%'")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(logged, 2);
    t.drop().await;
}
