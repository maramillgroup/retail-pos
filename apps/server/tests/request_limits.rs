//! Защита разбора запросов: глубоко вложенный JSON и слишком большое тело дают ответ с ошибкой, а не роняют сервер.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use common::{TestDb, call};
use http_body_util::BodyExt;
use tower::ServiceExt;

/// Сырой запрос без входа: тело как есть, ответ — только код.
async fn post_raw(app: &Router, path: &str, body: Vec<u8>) -> StatusCode {
    let req = Request::builder()
        .method("POST")
        .uri(path)
        .header("content-type", "application/json")
        .body(Body::from(body))
        .expect("request");
    let resp = app.clone().oneshot(req).await.expect("response");
    let status = resp.status();
    let _ = resp.into_body().collect().await;
    status
}

async fn still_alive(app: &Router) {
    let r = call(app, "GET", "/api/v1/core/health", &[], None).await;
    assert_eq!(r.status, StatusCode::OK);
}

#[tokio::test]
async fn deeply_nested_json_is_rejected_without_crashing() {
    let db = TestDb::new().await;
    let app = db.app();
    // 100 000 уровней вложенности (~200 КБ — меньше ограничения размера): разбор останавливается на пределе
    // глубины serde_json, сервер отвечает ошибкой запроса.
    let depth = 100_000;
    for path in ["/api/v1/auth/devices/register", "/api/v1/auth/login/pin"] {
        let body = format!("{{\"email\":{}{}}}", "[".repeat(depth), "]".repeat(depth));
        let status = post_raw(&app, path, body.into_bytes()).await;
        assert!(status.is_client_error(), "{path}: {status}");
        let body = format!("{}{}", "{\"a\":".repeat(depth), "}".repeat(depth));
        let status = post_raw(&app, path, body.into_bytes()).await;
        assert!(status.is_client_error(), "{path}: {status}");
    }
    still_alive(&app).await;
    db.drop().await;
}

#[tokio::test]
async fn request_body_over_limit_gets_413() {
    let db = TestDb::new().await;
    let app = db.app();
    let limit = retail_server::BODY_LIMIT;
    let mut big = b"{\"email\":\"".to_vec();
    big.resize(limit + 1, b'a');
    let status = post_raw(&app, "/api/v1/auth/devices/register", big).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    still_alive(&app).await;
    db.drop().await;
}
