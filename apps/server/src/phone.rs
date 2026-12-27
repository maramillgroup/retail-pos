//! Программа для телефона в браузере (ADR-0095): готовые файлы `apps/mobile/ui/dist` под `/phone/`. iPhone открывает
//! их в Safari со значка на экране «Домой». Папка приходит вместе с релизом сервера.

use std::path::Path;

use axum::Router;
use axum::extract::Request;
use axum::http::{HeaderName, HeaderValue, header};
use axum::middleware::{self, Next};
use axum::response::{Redirect, Response};
use axum::routing::get;
use tower_http::services::ServeDir;

/// Страница ходит только на свой сервер; камера — для сканера, `wasm-unsafe-eval` — для разбора штрихкода.
const CSP: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; \
                   connect-src 'self'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; \
                   manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

/// Файлы программы из `dir`. Данных магазина в них нет, поэтому входа не требуют.
pub fn pages(dir: &Path) -> Router {
    Router::new()
        // Адреса внутри страницы — от её папки, поэтому нужна косая черта в конце.
        .route("/phone", get(async || Redirect::permanent("/phone/")))
        .nest_service("/phone/", ServeDir::new(dir))
        .layer(middleware::from_fn(headers))
}

async fn headers(req: Request, next: Next) -> Response {
    // Имя файла в `assets` меняется вместе с содержимым; саму страницу браузер каждый раз сверяет с сервером.
    let cache = if req.uri().path().starts_with("/phone/assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let mut res = next.run(req).await;
    let ok = res.status().is_success() || res.status().is_redirection();
    let set = [
        (header::CACHE_CONTROL, if ok { cache } else { "no-store" }),
        (header::CONTENT_SECURITY_POLICY, CSP),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (
            HeaderName::from_static("permissions-policy"),
            "camera=(self), microphone=(), geolocation=()",
        ),
    ];
    for (name, value) in set {
        res.headers_mut().insert(name, HeaderValue::from_static(value));
    }
    res
}
