//! Страница программы для телефона (ADR-0095): отдаётся под `/phone/`, чужих файлов не показывает.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use axum::response::Response;
use http_body_util::BodyExt;
use tower::ServiceExt;

async fn get(dir: &std::path::Path, path: &str) -> Response {
    let req = Request::get(path).body(Body::empty()).unwrap();
    retail_server::phone::pages(dir).oneshot(req).await.unwrap()
}

#[tokio::test]
async fn phone_page_is_served_with_its_files() {
    let root = std::env::temp_dir().join(format!("phone-{}", uuid::Uuid::now_v7()));
    let dir = root.join("dist");
    std::fs::create_dir_all(dir.join("assets")).unwrap();
    std::fs::write(dir.join("index.html"), "<title>Телефон</title>").unwrap();
    std::fs::write(dir.join("assets/reader-1.wasm"), "wasm").unwrap();
    std::fs::write(root.join("secret.env"), "секрет").unwrap();

    let short = get(&dir, "/phone").await;
    assert_eq!(short.status(), StatusCode::PERMANENT_REDIRECT);
    assert_eq!(short.headers()[header::LOCATION], "/phone/");

    let page = get(&dir, "/phone/").await;
    assert_eq!(page.status(), StatusCode::OK);
    assert_eq!(page.headers()[header::CACHE_CONTROL], "no-cache");
    let csp = page.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap();
    assert!(csp.contains("'wasm-unsafe-eval'"), "{csp}");
    let body = page.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&body[..], "<title>Телефон</title>".as_bytes());

    let wasm = get(&dir, "/phone/assets/reader-1.wasm").await;
    assert_eq!(wasm.headers()[header::CONTENT_TYPE], "application/wasm");
    assert!(
        wasm.headers()[header::CACHE_CONTROL]
            .to_str()
            .unwrap()
            .contains("immutable")
    );

    for path in ["/phone/none.js", "/phone/../secret.env", "/phone/%2e%2e/secret.env"] {
        let res = get(&dir, path).await;
        assert_eq!(res.status(), StatusCode::NOT_FOUND, "{path}");
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store", "{path}");
    }
    std::fs::remove_dir_all(root).unwrap();
}
