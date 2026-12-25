//! Тестовая база: отдельная БД на каждый тест, миграции под ролью-владельцем,
//! сервер — под ролью retail_app (на неё действует RLS).
//! Переменные: TEST_OWNER_DATABASE_URL, TEST_APP_DATABASE_URL — подключения к любой БД сервера
//! (имя базы в них заменяется на временное).

#![allow(dead_code, clippy::expect_used, clippy::unwrap_used)]

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use platform::files::FileStore;
use platform::session::SessionKeys;
use platform::{Db, migrate};
use serde_json::Value;
use sqlx::postgres::PgPoolOptions;
use sqlx::{Connection, PgConnection, PgPool};
use tower::ServiceExt;
use uuid::Uuid;

pub struct TestDb {
    pub owner: PgPool,
    pub db: Db,
    name: String,
    admin_url: String,
}

fn with_db(url: &str, db: &str) -> String {
    match url.rfind('/') {
        Some(i) => format!("{}/{}", &url[..i], db),
        None => url.to_owned(),
    }
}

impl TestDb {
    pub async fn new() -> TestDb {
        let owner_url = std::env::var("TEST_OWNER_DATABASE_URL").expect("задайте TEST_OWNER_DATABASE_URL");
        let app_url = std::env::var("TEST_APP_DATABASE_URL").expect("задайте TEST_APP_DATABASE_URL");
        let name = format!("retail_test_{}", Uuid::now_v7().simple());
        let admin_url = with_db(&owner_url, "postgres");
        let mut admin = PgConnection::connect(&admin_url).await.expect("подключение владельца");
        // Локаль «C» — как у базы сервера ПК на Mac: lower() и ILIKE там не знают русских букв (замечание 522 к b1.17).
        sqlx::query(&format!(
            "CREATE DATABASE {name} TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'"
        ))
        .execute(&mut admin)
        .await
        .expect("create database");
        admin.close().await.ok();
        // Баз в одном тесте до четырёх, тесты идут параллельно, а соединений у сервера базы сто на всех.
        let owner = PgPoolOptions::new()
            .max_connections(3)
            .connect(&with_db(&owner_url, &name))
            .await
            .expect("owner pool");
        migrate::run_all(&owner, &retail_server::migrations())
            .await
            .expect("миграции");
        let db = Db::connect_with(&with_db(&app_url, &name), 3).await.expect("app pool");
        TestDb {
            owner,
            db,
            name,
            admin_url,
        }
    }

    pub async fn drop(self) {
        self.db.pool().close().await;
        self.owner.close().await;
        if let Ok(mut admin) = PgConnection::connect(&self.admin_url).await {
            let _ = sqlx::query(&format!("DROP DATABASE IF EXISTS {} WITH (FORCE)", self.name))
                .execute(&mut admin)
                .await;
        }
    }

    pub fn app(&self) -> Router {
        let keys = SessionKeys::new(b"test-secret-test-secret-test-secret!".to_vec(), 12);
        retail_server::app(retail_server::state_with_files(self.db.clone(), keys, self.files()))
    }

    /// Папка файлов — своя у каждой базы: у сервера и у каждого компьютера свой диск.
    pub fn files(&self) -> FileStore {
        FileStore::new(std::env::temp_dir().join("retail-pos-files").join(&self.name))
    }
}

pub struct Resp {
    pub status: StatusCode,
    pub body: Value,
}

pub async fn call(app: &Router, method: &str, path: &str, headers: &[(&str, &str)], body: Option<Value>) -> Resp {
    let mut req = Request::builder().method(method).uri(path);
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let req = match body {
        Some(b) => req
            .header("content-type", "application/json")
            .body(Body::from(b.to_string())),
        None => req.body(Body::empty()),
    }
    .expect("request");
    let resp = app.clone().oneshot(req).await.expect("response");
    let status = resp.status();
    let bytes = resp.into_body().collect().await.expect("body").to_bytes();
    let body = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or(Value::Null)
    };
    Resp { status, body }
}

pub fn bearer(token: &str) -> String {
    format!("Bearer {token}")
}

/// Регистрирует компьютер владельцем и входит сотрудником: временный PIN → свой PIN.
/// Возвращает (токен устройства, заголовок Authorization).
pub async fn sign_in(
    app: &Router,
    owner_email: &str,
    owner_password: &str,
    user: uuid::Uuid,
    temp_pin: &str,
    new_pin: &str,
) -> (String, String) {
    let r = call(
        app,
        "POST",
        "/api/v1/auth/devices/register",
        &[],
        Some(serde_json::json!({"email": owner_email, "password": owner_password, "device_name": "Касса", "platform": "windows", "app_version": "0.1.0"})),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let device = r.body["device_token"].as_str().unwrap().to_owned();
    let login = call(
        app,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", &device)],
        Some(serde_json::json!({"user_id": user, "pin": temp_pin})),
    )
    .await;
    assert_eq!(login.status, StatusCode::OK, "{:?}", login.body);
    let auth = bearer(login.body["session_token"].as_str().unwrap());
    // Временный PIN случаен и может совпасть с нужным — тогда меняем через промежуточный.
    let mut current = temp_pin.to_owned();
    if current == new_pin {
        let step: String = new_pin.chars().rev().collect::<String>();
        let step = if step == new_pin { "2580".to_owned() } else { step };
        change_pin(app, &auth, &current, &step).await;
        current = step;
    }
    change_pin(app, &auth, &current, new_pin).await;
    (device, auth)
}

async fn change_pin(app: &Router, auth: &str, current: &str, new_pin: &str) {
    let ch = call(
        app,
        "POST",
        "/api/v1/auth/pin/change",
        &[("authorization", auth)],
        Some(serde_json::json!({"current_pin": current, "new_pin": new_pin})),
    )
    .await;
    assert_eq!(ch.status, StatusCode::NO_CONTENT, "{:?}", ch.body);
}

/// Запрос с телом в виде байтов (загрузка файла); ответ JSON или пусто.
pub async fn call_raw(app: &Router, method: &str, path: &str, auth: &str, content_type: &str, body: Vec<u8>) -> Resp {
    use tower::ServiceExt;
    let mut req = axum::http::Request::builder()
        .method(method)
        .uri(path)
        .header("authorization", auth);
    if !content_type.is_empty() {
        req = req.header("content-type", content_type);
    }
    let resp = app
        .clone()
        .oneshot(req.body(axum::body::Body::from(body)).expect("request"))
        .await
        .expect("response");
    let status = resp.status();
    let bytes = http_body_util::BodyExt::collect(resp.into_body())
        .await
        .expect("body")
        .to_bytes();
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    Resp { status, body }
}
