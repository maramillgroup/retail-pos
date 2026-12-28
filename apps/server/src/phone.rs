//! Программа для телефона в браузере (ADR-0095): готовые файлы `apps/mobile/ui/dist` под `/phone/`. iPhone открывает
//! их в Safari со значка на экране «Домой». Папка приходит вместе с релизом сервера.

use std::collections::HashMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use axum::body::Bytes;
use axum::extract::{Path as UrlPath, Query, Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, header};
use axum::middleware::{self, Next};
use axum::response::{Html, IntoResponse, Redirect, Response};
use axum::routing::get;
use axum::{Json, Router};
use image::{ImageFormat, ImageReader, Rgb, RgbImage, RgbaImage, imageops};
use module_sales::customers::{ShopFace, shop_face, shop_logo};
use platform::files::FileStore;
use platform::{AppError, AppResult, Db};
use serde::Deserialize;
use tower::ServiceExt;
use tower_http::services::ServeDir;
use uuid::Uuid;

/// Страница ходит только на свой сервер; камера — для сканера, `wasm-unsafe-eval` — для разбора штрихкода.
const CSP: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; \
                   connect-src 'self'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; \
                   manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

/// Что в `index.html` меняется на своё у магазина.
const ICON: &str = r#"href="./icon-180.png""#;
const MANIFEST: &str = r#"href="./manifest.webmanifest""#;
const NAME: &str = r#"<meta name="apple-mobile-web-app-title" content=""#;
const TITLE: &str = "<title>";

/// Готовые значки в памяти: логотип сервер уменьшает один раз, а не на каждый запрос.
const KEPT: usize = 256;
/// Сторона логотипа, которую ещё разбираем: редактор сохраняет 1024.
const MAX_SIDE: u32 = 4096;

type Kept = Mutex<HashMap<(Uuid, Shape), Bytes>>;

/// Магазины, чьи значки и названия показывает страница.
#[derive(Clone)]
pub struct Shops {
    db: Db,
    files: FileStore,
    kept: Arc<Kept>,
}

impl Shops {
    pub fn new(db: Db, files: FileStore) -> Self {
        Shops {
            db,
            files,
            kept: Arc::default(),
        }
    }

    /// Магазин по коду; кода нет или он чужой — страница остаётся общей.
    async fn face(&self, code: &str) -> Option<ShopFace> {
        match shop_face(&self.db, code).await {
            Ok(face) => Some(face),
            Err(AppError::NotFound) => None,
            Err(e) => {
                tracing::warn!(error = %e, "магазин для значка телефона не прочитан");
                None
            }
        }
    }

    async fn icon(&self, code: &str, logo: Uuid, shape: Shape) -> AppResult<Bytes> {
        let key = (logo, shape);
        let known = self
            .kept
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(&key)
            .cloned();
        if let Some(png) = known {
            return Ok(png);
        }
        let file = shop_logo(&self.db, &self.files, code).await?;
        let png = tokio::task::spawn_blocking(move || draw(&file, shape))
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
            .map_err(|e| AppError::Internal(format!("значок из логотипа: {e}")))?;
        let png = Bytes::from(png);
        let mut kept = self.kept.lock().unwrap_or_else(PoisonError::into_inner);
        if kept.len() >= KEPT {
            kept.clear();
        }
        kept.insert(key, png.clone());
        Ok(png)
    }
}

/// Вид значка. Рисунок общий с программой для компьютера (ADR-0111): логотип во весь квадрат, углы скругляет телефон.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Shape {
    side: u32,
    /// Android сам вырезает круг или другую форму: логотип в 80 % ширины, вокруг — цвет его фона.
    maskable: bool,
}

const SHAPES: [(&str, Shape); 4] = [
    (
        "icon-180.png",
        Shape {
            side: 180,
            maskable: false,
        },
    ),
    (
        "icon-192.png",
        Shape {
            side: 192,
            maskable: false,
        },
    ),
    (
        "icon-512.png",
        Shape {
            side: 512,
            maskable: false,
        },
    ),
    (
        "icon-maskable-512.png",
        Shape {
            side: 512,
            maskable: true,
        },
    ),
];

/// Значок без прозрачных мест: на iPhone они стали бы чёрными.
fn draw(file: &[u8], shape: Shape) -> image::ImageResult<Vec<u8>> {
    let mut reader = ImageReader::new(Cursor::new(file)).with_guessed_format()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    reader.limits(limits);
    let logo = reader.decode()?.to_rgba8();
    let ground = ground(&logo);
    let room = if shape.maskable { shape.side * 4 / 5 } else { shape.side };
    let long = logo.width().max(logo.height()).max(1);
    let (w, h) = (
        (logo.width() * room / long).max(1),
        (logo.height() * room / long).max(1),
    );
    let small = imageops::resize(&logo, w, h, imageops::FilterType::Lanczos3);
    let mut out = RgbImage::from_pixel(shape.side, shape.side, ground);
    let (left, top) = ((shape.side - w) / 2, (shape.side - h) / 2);
    for (x, y, p) in small.enumerate_pixels() {
        let a = u32::from(p[3]);
        let mix = |i: usize| ((u32::from(p[i]) * a + u32::from(ground[i]) * (255 - a)) / 255) as u8;
        out.put_pixel(left + x, top + y, Rgb([mix(0), mix(1), mix(2)]));
    }
    let mut png = Cursor::new(Vec::new());
    out.write_to(&mut png, ImageFormat::Png)?;
    Ok(png.into_inner())
}

/// Цвет фона логотипа — из его угла; угол прозрачный — белый.
fn ground(logo: &RgbaImage) -> Rgb<u8> {
    match logo.get_pixel_checked(0, 0) {
        Some(p) if p[3] == 255 => Rgb([p[0], p[1], p[2]]),
        _ => Rgb([255, 255, 255]),
    }
}

#[derive(Clone)]
struct Page {
    dir: PathBuf,
    shops: Shops,
}

/// Файлы программы из `dir`; значок и название — магазина из адреса `/phone/?s=<код>` или из `shop` в cookie. Других
/// данных магазина в них нет, поэтому входа не требуют.
pub fn pages(dir: &Path, shops: Shops) -> Router {
    let page = Page {
        dir: dir.to_owned(),
        shops,
    };
    Router::new()
        // Адреса внутри страницы — от её папки, поэтому нужна косая черта в конце.
        .route("/phone", get(async || Redirect::permanent("/phone/")))
        .route("/phone/", get(index))
        .route("/phone/store/{code}/manifest.webmanifest", get(manifest))
        .route("/phone/store/{code}/{file}", get(icon))
        .route("/phone/{*file}", get(file))
        .with_state(page)
        .layer(middleware::from_fn(headers))
}

#[derive(Deserialize)]
struct ShopQuery {
    s: Option<String>,
}

/// Код магазина подставляется в адреса, поэтому принимается только в своём виде.
fn is_code(code: &str) -> bool {
    code.len() == 12 && code.bytes().all(|b| b.is_ascii_hexdigit())
}

fn cookie(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|v| v.trim().strip_prefix("shop=").map(str::to_owned))
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Текст между `start` и `end` — название магазина.
fn named(html: &str, start: &str, end: &str, name: &str) -> String {
    let Some((head, rest)) = html.split_once(start) else {
        return html.to_owned();
    };
    let tail = rest.split_once(end).map_or("", |(_, tail)| tail);
    format!("{head}{start}{name}{end}{tail}")
}

/// iPhone берёт значок и название из самой страницы, когда её открывают, поэтому подставляет их сервер.
async fn index(State(st): State<Page>, Query(q): Query<ShopQuery>, headers: HeaderMap) -> Response {
    let Ok(mut html) = tokio::fs::read_to_string(st.dir.join("index.html")).await else {
        return AppError::NotFound.into_response();
    };
    if let Some(code) = q.s.or_else(|| cookie(&headers)).filter(|c| is_code(c))
        && let Some(face) = st.shops.face(&code).await
    {
        let name = escape(&face.name);
        if let Some(logo) = face.logo {
            let icon = format!(r#"href="./store/{code}/icon-180.png?v={}""#, logo.simple());
            html = html.replace(ICON, &icon);
        }
        html = html.replace(MANIFEST, &format!(r#"href="./store/{code}/manifest.webmanifest""#));
        html = named(&named(&html, NAME, "\"", &name), TITLE, "</title>", &name);
    }
    ([(header::VARY, "Cookie")], Html(html)).into_response()
}

/// Android сам перечитывает этот адрес и обновляет значок, когда логотип сменили.
async fn manifest(State(st): State<Page>, UrlPath(code): UrlPath<String>) -> Response {
    let Some(face) = (if is_code(&code) {
        st.shops.face(&code).await
    } else {
        None
    }) else {
        return AppError::NotFound.into_response();
    };
    let start = format!("/phone/?s={code}");
    let icon = |file: &str, size: &str, purpose: &str| {
        let src = match face.logo {
            Some(logo) => format!("/phone/store/{code}/{file}?v={}", logo.simple()),
            None => format!("/phone/{file}"),
        };
        serde_json::json!({ "src": src, "sizes": size, "type": "image/png", "purpose": purpose })
    };
    let mut icons = vec![
        icon("icon-192.png", "192x192", "any"),
        icon("icon-512.png", "512x512", "any"),
    ];
    if face.logo.is_some() {
        icons.push(icon("icon-maskable-512.png", "512x512", "maskable"));
    }
    let body = serde_json::json!({
        "id": start,
        "name": face.name,
        "short_name": face.name,
        "lang": "ru",
        "start_url": start,
        "scope": "/phone/",
        "display": "standalone",
        "background_color": "#f4f2ed",
        "theme_color": "#f4f2ed",
        "icons": icons,
    });
    ([(header::CONTENT_TYPE, "application/manifest+json")], Json(body)).into_response()
}

/// Остальные файлы программы.
async fn file(State(st): State<Page>, UrlPath(path): UrlPath<String>, req: Request) -> Response {
    let (mut parts, body) = req.into_parts();
    // Путь уже разобран; чужие каталоги не отдаёт сам `ServeDir`.
    let inner = parts.uri.path().strip_prefix("/phone").unwrap_or("/").parse();
    let Ok(uri) = inner else {
        tracing::debug!(path, "адрес файла не разобран");
        return AppError::NotFound.into_response();
    };
    parts.uri = uri;
    match ServeDir::new(&st.dir).oneshot(Request::from_parts(parts, body)).await {
        Ok(res) => res.into_response(),
        Err(never) => match never {},
    }
}

async fn icon(State(st): State<Page>, UrlPath((code, file)): UrlPath<(String, String)>) -> Response {
    let Some((_, shape)) = SHAPES.iter().find(|(name, _)| *name == file) else {
        return AppError::NotFound.into_response();
    };
    if !is_code(&code) {
        return AppError::NotFound.into_response();
    }
    // Логотипа нет — общий значок программы.
    let common = || Redirect::temporary(&format!("/phone/{file}")).into_response();
    let Some(ShopFace { logo: Some(logo), .. }) = st.shops.face(&code).await else {
        return common();
    };
    match st.shops.icon(&code, logo, *shape).await {
        Ok(png) => ([(header::CONTENT_TYPE, "image/png")], png).into_response(),
        Err(e) => {
            tracing::warn!(error = %e, "значок телефона не собран");
            common()
        }
    }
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
