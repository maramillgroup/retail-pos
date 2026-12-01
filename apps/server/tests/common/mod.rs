//! Тестовая база: отдельная БД на каждый тест, миграции под ролью-владельцем,
//! сервер — под ролью retail_app (на неё действует RLS).
//! Переменные: TEST_OWNER_DATABASE_URL, TEST_APP_DATABASE_URL — подключения к любой БД сервера
//! (имя базы в них заменяется на временное).

#![allow(dead_code, clippy::expect_used, clippy::unwrap_used)]

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use platform::session::SessionKeys;
use platform::{Db, migrate};
use serde_json::Value;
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
        sqlx::query(&format!("CREATE DATABASE {name}"))
            .execute(&mut admin)
            .await
            .expect("create database");
        admin.close().await.ok();
        let owner = PgPool::connect(&with_db(&owner_url, &name)).await.expect("owner pool");
        migrate::run_all(&owner, &retail_server::migrations())
            .await
            .expect("миграции");
        let db = Db::connect(&with_db(&app_url, &name)).await.expect("app pool");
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
        retail_server::app(retail_server::state(self.db.clone(), keys))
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
