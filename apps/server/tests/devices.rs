//! Личные и общие устройства (ADR-0107): на личном входит только его владелец.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::http::StatusCode;
use common::{Resp, TestDb, bearer, call};
use contracts::RoleCode;
use module_sync::net::Net;
use platform::session::SessionKeys;
use retail_server::seed::{self, SeededUser};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@example.test";
const PASSWORD: &str = "owner-password-123";

async fn post(app: &Router, path: &str, headers: &[(&str, &str)], body: Value) -> Resp {
    call(app, "POST", &format!("/api/v1{path}"), headers, Some(body)).await
}

/// Подключить устройство; `owner` — чьё оно.
async fn register(app: &Router, name: &str, owner: Option<Uuid>) -> Resp {
    let platform = if name == "Ноутбук" { "macos" } else { "ios" };
    let body = json!({"email": EMAIL, "password": PASSWORD, "device_name": name, "platform": platform, "app_version": "1", "owner_user_id": owner});
    post(app, "/auth/devices/register", &[], body).await
}

fn token(r: &Resp) -> String {
    r.body["device_token"].as_str().unwrap().to_owned()
}

fn id_of(token: &str) -> Uuid {
    Uuid::parse_str(token.split_once('.').unwrap().0).unwrap()
}

async fn enter(app: &Router, device: &str, user: Uuid, pin: &str) -> Resp {
    let body = json!({"user_id": user, "pin": pin});
    post(app, "/auth/login/pin", &[("x-device-token", device)], body).await
}

/// Войти и сменить временный PIN-код.
async fn own_pin(app: &Router, device: &str, user: &SeededUser, pin: &str) -> String {
    let r = enter(app, device, user.user_id, &user.temporary_pin).await;
    let auth = bearer(r.body["session_token"].as_str().unwrap());
    let body = json!({"current_pin": user.temporary_pin, "new_pin": pin});
    let r = post(app, "/auth/pin/change", &[("authorization", &auth)], body).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    auth
}

async fn names(app: &Router, device: &str) -> Vec<(String, bool)> {
    let r = call(
        app,
        "GET",
        "/api/v1/auth/lock-screen/users",
        &[("x-device-token", device)],
        None,
    )
    .await;
    let list = r.body.as_array().unwrap().clone();
    list.iter()
        .map(|u| {
            (
                u["user_id"].as_str().unwrap().to_owned(),
                u["own_device"].as_bool().unwrap(),
            )
        })
        .collect()
}

async fn set(app: &Router, auth: &str, device: &str, to: Option<Uuid>, by: (Uuid, &str)) -> Resp {
    let body = json!({"owner_user_id": to, "confirmation": {"by": "pin", "pin": by.1, "user_id": by.0}});
    let path = format!("/auth/devices/{}/owner", id_of(device));
    post(app, &path, &[("authorization", auth)], body).await
}

/// ADR-0119: на личном устройстве его владелец свои действия не подтверждает, пока этого не требует роль.
#[tokio::test]
async fn personal_device_owner_confirms_only_when_the_role_says_so() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let owner = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let shared = token(&register(&app, "Касса", None).await);
    let boss = own_pin(&app, &shared, owner, "4821").await;
    let phone = token(&register(&app, "Телефон", Some(owner.user_id)).await);
    let mine = enter(&app, &phone, owner.user_id, "4821").await;
    let mine = bearer(mine.body["session_token"].as_str().unwrap());
    let asks = async |auth: &str| {
        let me = call(&app, "GET", "/api/v1/auth/me", &[("authorization", auth)], None).await;
        let list = me.body["security"]["confirm"].as_array().unwrap().clone();
        list.contains(&json!("pos.return"))
    };
    let delete_role = async |auth: &str| {
        let body = json!({ "name": "Роль", "copy_from": null, "confirmation": null });
        let role = post(&app, "/auth/roles", &[("authorization", auth)], body).await.body["role_id"].clone();
        let path = format!("/auth/roles/{}/delete", role.as_str().unwrap());
        let r = post(&app, &path, &[("authorization", auth)], json!({ "confirmation": null })).await;
        sqlx::query("DELETE FROM roles WHERE name = 'Роль'")
            .execute(&t.owner)
            .await
            .ok();
        r.status
    };
    assert!(asks(&boss).await);
    assert!(!asks(&mine).await);
    assert_eq!(delete_role(&boss).await, StatusCode::PRECONDITION_REQUIRED);
    assert_eq!(delete_role(&mine).await, StatusCode::NO_CONTENT);
    sqlx::query("UPDATE roles SET confirm_personal = true WHERE code = 'owner'")
        .execute(&t.owner)
        .await
        .unwrap();
    assert!(asks(&mine).await);
    assert_eq!(delete_role(&mine).await, StatusCode::PRECONDITION_REQUIRED);
    t.drop().await;
}

#[tokio::test]
async fn personal_device_lets_only_its_owner_in() {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let user = |role| s.users.iter().find(|u| u.role == role).unwrap();
    let (owner, manager, seller) = (user(RoleCode::Owner), user(RoleCode::Manager), user(RoleCode::Seller));
    let shared = token(&register(&app, "Касса", None).await);
    let boss = own_pin(&app, &shared, owner, "4821").await;
    let sale = own_pin(&app, &shared, seller, "5937").await;
    own_pin(&app, &shared, manager, "6048").await;
    assert_eq!(names(&app, &shared).await.len(), s.users.len());
    assert!(names(&app, &shared).await.iter().all(|u| !u.1));

    // При подключении выбирают, чьё устройство: сотрудники — только по паролю владельца магазина.
    let body = json!({"email": EMAIL, "password": "не тот пароль"});
    let wrong = post(&app, "/auth/devices/register/people", &[], body).await;
    assert_eq!(wrong.status, StatusCode::UNPROCESSABLE_ENTITY);
    let body = json!({"email": EMAIL, "password": PASSWORD});
    let people = post(&app, "/auth/devices/register/people", &[], body).await;
    assert_eq!(people.body.as_array().unwrap().len(), s.users.len());
    let nobody = register(&app, "Телефон", Some(Uuid::now_v7())).await;
    assert_eq!(nobody.status, StatusCode::UNPROCESSABLE_ENTITY);

    let phone = token(&register(&app, "Телефон Татьяны", Some(seller.user_id)).await);
    assert_eq!(names(&app, &phone).await, vec![(seller.user_id.to_string(), true)]);
    let foreign = enter(&app, &phone, manager.user_id, "6048").await;
    assert_eq!(foreign.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(foreign.body["message"].as_str().unwrap().contains("личное"));
    let badge: String = sqlx::query_scalar("SELECT code FROM badges WHERE user_id = $1 AND revoked_at IS NULL")
        .bind(manager.user_id)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    let head = [("x-device-token", phone.as_str())];
    let foreign = post(&app, "/auth/login/badge", &head, json!({ "code": badge })).await;
    assert_eq!(foreign.status, StatusCode::UNPROCESSABLE_ENTITY);
    let own = enter(&app, &phone, seller.user_id, "5937").await;
    assert_eq!(own.status, StatusCode::OK, "{:?}", own.body);
    let own = bearer(own.body["session_token"].as_str().unwrap());
    // Программа знает, что устройство личное: кто работает, она не спрашивает (ADR-0113).
    for (auth, mine) in [(&own, true), (&boss, false)] {
        let me = call(&app, "GET", "/api/v1/auth/me", &[("authorization", auth)], None).await;
        assert_eq!(me.body["own_device"], mine, "{:?}", me.body);
    }

    // Список и владелец устройства — по праву «Устройства»; у продавца его нет ни для входа, ни для подтверждения.
    let list = |auth: String| {
        let app = app.clone();
        async move { call(&app, "GET", "/api/v1/auth/devices", &[("authorization", &auth)], None).await }
    };
    assert_eq!(list(sale.clone()).await.status, StatusCode::FORBIDDEN);
    let rows = list(boss.clone()).await.body;
    assert_eq!(rows[0]["this"], true);
    assert_eq!(rows[0]["owner_user_id"], Value::Null);
    assert_eq!(rows[1]["owner_user_id"], json!(seller.user_id));
    let by = (owner.user_id, "4821");
    let not_yours = set(&app, &sale, &phone, None, by).await;
    assert_eq!(not_yours.status, StatusCode::FORBIDDEN);
    let no_right = set(&app, &boss, &phone, None, (seller.user_id, "5937")).await;
    assert_eq!(no_right.status, StatusCode::UNPROCESSABLE_ENTITY);
    let wrong = set(&app, &boss, &phone, None, (owner.user_id, "1111")).await;
    assert_eq!(wrong.body["code"], "wrong_pin");

    // Касса на телефоне — отдельная (ADR-0141); меняет её тот, у кого есть право «Устройства».
    let till = async |auth: &str, own: bool| {
        let path = format!("/auth/devices/{}/till", id_of(&phone));
        post(
            &app,
            &path,
            &[("authorization", auth)],
            json!({ "own_till": own, "confirmation": { "by": "pin", "pin": by.1, "user_id": by.0 } }),
        )
        .await
    };
    assert_eq!(rows[1]["own_till"], false);
    assert_eq!(till(&sale, true).await.status, StatusCode::FORBIDDEN);
    let r = till(&boss, true).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    assert_eq!(list(boss.clone()).await.body[1]["own_till"], true);

    // Открыта смена отдельной кассы — владельца не меняют.
    let open = json!({"cash_start": 0, "staff": [{"by": "pin", "pin": "5937", "user_id": seller.user_id}],
                      "confirmation": {"by": "pin", "pin": "5937", "user_id": seller.user_id}});
    let r = post(&app, "/pos/shifts/open", &[("authorization", &own)], open).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let busy = set(&app, &boss, &phone, Some(manager.user_id), by).await;
    assert!(busy.body["message"].as_str().unwrap().contains("открыта смена"));
    sqlx::query("UPDATE shifts SET status = 'closed', closed_at = now(), closed_by = opened_by, cash_counted = 0")
        .execute(&t.owner)
        .await
        .unwrap();

    // Телефон отдали управляющему: вход прежнего владельца сразу перестаёт действовать, ключ удаляется.
    sqlx::query(
        "INSERT INTO face_keys (device_id, tenant_id, user_id, credential_id, public_key, origin)
         SELECT id, tenant_id, owner_user_id, 'k', decode(repeat('04', 65), 'hex'), 'https://x' FROM devices WHERE owner_user_id IS NOT NULL",
    )
    .execute(&t.owner)
    .await
    .unwrap();
    let ok = set(&app, &boss, &phone, Some(manager.user_id), by).await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    let me = call(&app, "GET", "/api/v1/auth/me", &[("authorization", &own)], None).await;
    assert_eq!(me.status, StatusCode::UNAUTHORIZED);
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM face_keys")
        .fetch_one(&t.owner)
        .await
        .unwrap();
    assert_eq!(left, 0);
    assert_eq!(
        enter(&app, &phone, manager.user_id, "6048").await.status,
        StatusCode::OK
    );

    // Владельцу закрыли доступ — не входит никто; общее устройство снова впускает всех.
    sqlx::query("UPDATE users SET access_closed_at = now() WHERE id = $1")
        .bind(manager.user_id)
        .execute(&t.owner)
        .await
        .unwrap();
    assert!(names(&app, &phone).await.is_empty());
    let ok = set(&app, &boss, &phone, None, by).await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    assert_eq!(names(&app, &phone).await.len(), s.users.len() - 1);
    t.drop().await;
}

/// С компьютера: подтверждение сверяет сервер учёта, правило приходит обменом и действует на самом компьютере.
#[tokio::test]
async fn owner_is_set_from_a_computer_and_works_there() {
    let central = TestDb::new().await;
    let pc = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let user = |role| s.users.iter().find(|u| u.role == role).unwrap();
    let (owner, seller) = (user(RoleCode::Owner), user(RoleCode::Seller));
    let device = token(&register(&capp, "Ноутбук", None).await);
    own_pin(&capp, &device, owner, "4821").await;
    let phone = token(&register(&capp, "Телефон", None).await);

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream = format!("http://{}", listener.local_addr().unwrap());
    let served = capp.clone();
    tokio::spawn(async move { axum::serve(listener, served).await.unwrap() });
    let file = std::env::temp_dir().join(format!("net-{}.json", Uuid::now_v7()));
    let keys = SessionKeys::new(b"local-secret-local-secret-local-secret".to_vec(), 12);
    let state = retail_server::state(pc.db.clone(), keys);
    let lapp = retail_server::local_app(state, &[], pc.owner.clone(), Net::open(&file));
    let link = json!({ "upstream": upstream, "device_token": device });
    let r = post(&lapp, "/sync/local/bootstrap", &[], link).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let r = enter(&lapp, &device, owner.user_id, "4821").await;
    let auth = bearer(r.body["session_token"].as_str().unwrap());

    let wrong = set(&lapp, &auth, &phone, Some(seller.user_id), (owner.user_id, "1111")).await;
    assert_eq!(wrong.body["code"], "wrong_pin", "{:?}", wrong.body);
    let by = (owner.user_id, "4821");
    let ok = set(&lapp, &auth, &phone, Some(seller.user_id), by).await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    assert_eq!(names(&capp, &phone).await, vec![(seller.user_id.to_string(), true)]);
    let rows = call(&lapp, "GET", "/api/v1/auth/devices", &[("authorization", &auth)], None).await;
    assert_eq!(rows.body[1]["owner_user_id"], json!(seller.user_id));

    // Сам компьютер стал личным: без связи на нём тоже входит только его владелец.
    let ok = set(&lapp, &auth, &device, Some(owner.user_id), by).await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{:?}", ok.body);
    assert_eq!(names(&lapp, &device).await, vec![(owner.user_id.to_string(), true)]);
    let foreign = enter(&lapp, &device, seller.user_id, &seller.temporary_pin).await;
    assert_eq!(foreign.status, StatusCode::UNPROCESSABLE_ENTITY);
    std::fs::remove_file(&file).ok();
    central.drop().await;
    pc.drop().await;
}
