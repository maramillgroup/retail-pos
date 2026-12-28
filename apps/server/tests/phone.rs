//! Страница программы для телефона (ADR-0095): отдаётся под `/phone/`, чужих файлов не показывает; значок и название на
//! экране «Домой» — магазина (ADR-0111).
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use axum::response::Response;
use common::{TestDb, call, call_raw, sign_in};
use contracts::RoleCode;
use http_body_util::BodyExt;
use image::{ImageFormat, Rgba, RgbaImage};
use retail_server::phone::{Shops, pages};
use retail_server::seed;
use tower::ServiceExt;

fn shops(t: &TestDb) -> Shops {
    Shops::new(t.db.clone(), t.files())
}

async fn ask(shops: &Shops, dir: &std::path::Path, path: &str, cookie: &str) -> Response {
    let req = Request::get(path)
        .header(header::COOKIE, cookie)
        .body(Body::empty())
        .unwrap();
    pages(dir, shops.clone()).oneshot(req).await.unwrap()
}

async fn bytes(res: Response) -> Vec<u8> {
    res.into_body().collect().await.unwrap().to_bytes().to_vec()
}

#[tokio::test]
async fn phone_page_is_served_with_its_files() {
    let t = TestDb::new().await;
    let shops = shops(&t);
    let get = async |dir: &std::path::Path, path: &str| ask(&shops, dir, path, "").await;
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
    t.drop().await;
}

const EMAIL: &str = "owner@phone.test";
const PASSWORD: &str = "owner-password-123";

/// Логотип: красный квадрат с чёрной серединой.
fn logo() -> Vec<u8> {
    let red = Rgba([200, 30, 40, 255]);
    let img = RgbaImage::from_fn(1024, 1024, |x, y| {
        let middle = (312..712).contains(&x) && (312..712).contains(&y);
        if middle { Rgba([0, 0, 0, 255]) } else { red }
    });
    let mut out = std::io::Cursor::new(Vec::new());
    img.write_to(&mut out, ImageFormat::Png).unwrap();
    out.into_inner()
}

/// Замечание 1143: значок на экране «Домой» — логотип магазина, подпись — его название.
#[tokio::test]
async fn home_screen_icon_is_the_shop_logo() {
    let t = TestDb::new().await;
    let app = t.app();
    let seeded = seed::demo(&t.db, "Мода & <Стиль>", EMAIL, PASSWORD).await.unwrap();
    let u = seeded.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (device, owner) = sign_in(&app, EMAIL, PASSWORD, u.user_id, &u.temporary_pin, "4821").await;
    let shops = shops(&t);
    // Настоящая страница программы: изменят её строки — тест упадёт.
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../mobile/ui");
    let get = async |path: &str, cookie: &str| ask(&shops, &dir, path, cookie).await;
    let text = async |path: &str, cookie: &str| String::from_utf8(bytes(get(path, cookie).await).await).unwrap();

    // Адрес страницы телефон получает до входа сотрудника.
    let link = call(
        &app,
        "GET",
        "/api/v1/sales/phone-page",
        &[("x-device-token", &device)],
        None,
    )
    .await;
    assert_eq!(link.status, StatusCode::OK, "{:?}", link.body);
    let path = link.body["path"].as_str().unwrap().to_owned();
    let code = link.body["code"].as_str().unwrap().to_owned();
    assert_eq!(path, format!("/phone/?s={code}"));

    // Логотипа ещё нет: название — магазина, значок — общий.
    let plain = text("/phone/", "").await;
    assert!(plain.contains("<title>Учёт магазина</title>"));
    let named = text(&path, "").await;
    assert!(named.contains("<title>Мода &amp; &lt;Стиль&gt;</title>"), "{named}");
    assert!(named.contains(r#"href="./icon-180.png""#));
    let res = get(&format!("/phone/store/{code}/icon-180.png"), "").await;
    assert_eq!(res.headers()[header::LOCATION], "/phone/icon-180.png");

    let file = call_raw(&app, "POST", "/api/v1/core/files", &owner, "image/png", logo()).await;
    let id = file.body["id"].as_str().unwrap();
    let body = serde_json::json!({ "logo_file_id": id, "source_file_id": null, "crop": null });
    let r = call(
        &app,
        "POST",
        "/api/v1/core/company/logo",
        &[("authorization", &owner)],
        Some(body),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);

    // Ссылка и память браузера действуют одинаково.
    for (path, cookie) in [(path.as_str(), String::new()), ("/phone/", format!("a=1; shop={code}"))] {
        let page = text(path, &cookie).await;
        let icon = format!(r#"rel="apple-touch-icon" href="./store/{code}/icon-180.png?v="#);
        assert!(page.contains(&icon), "{page}");
        assert!(page.contains(&format!(r#"rel="manifest" href="./store/{code}/manifest.webmanifest""#)));
        assert!(page.contains(r#"name="apple-mobile-web-app-title" content="Мода &amp; &lt;Стиль&gt;""#));
    }

    let res = get(&format!("/phone/store/{code}/manifest.webmanifest"), "").await;
    assert_eq!(res.headers()[header::CONTENT_TYPE], "application/manifest+json");
    let m: serde_json::Value = serde_json::from_slice(&bytes(res).await).unwrap();
    assert_eq!(
        (m["name"].as_str(), m["start_url"].as_str()),
        (Some("Мода & <Стиль>"), Some(path.as_str()))
    );
    assert_eq!(m["icons"].as_array().unwrap().len(), 3);
    for i in m["icons"].as_array().unwrap() {
        let res = get(i["src"].as_str().unwrap(), "").await;
        assert_eq!(res.headers()[header::CONTENT_TYPE], "image/png");
        let png = image::load_from_memory(&bytes(res).await).unwrap();
        assert_eq!(format!("{0}x{0}", png.width()), i["sizes"].as_str().unwrap());
    }

    // iPhone: логотип до самых углов и без прозрачности; Android для круга — логотип в 80 % на цвете его фона.
    let picture = async |file: &str| {
        let res = get(&format!("/phone/store/{code}/{file}"), "").await;
        image::load_from_memory(&bytes(res).await).unwrap()
    };
    let near = |p: &image::Rgb<u8>, want: [i32; 3]| p.0.iter().zip(want).all(|(a, b)| (i32::from(*a) - b).abs() < 12);
    let phone = picture("icon-180.png").await;
    assert!(!phone.color().has_alpha());
    let phone = phone.to_rgb8();
    assert_eq!(phone.dimensions(), (180, 180));
    assert!(near(phone.get_pixel(0, 0), [200, 30, 40]) && near(phone.get_pixel(90, 90), [0, 0, 0]));
    assert!(near(phone.get_pixel(60, 90), [0, 0, 0]));
    // Чёрная середина начинается с 30 % ширины логотипа: у значка с полями — с 10 % + 24 %.
    let round = picture("icon-maskable-512.png").await.to_rgb8();
    assert!(near(round.get_pixel(0, 0), [200, 30, 40]));
    assert!(near(round.get_pixel(166, 256), [200, 30, 40]) && near(round.get_pixel(185, 256), [0, 0, 0]));

    for bad in [
        "/phone/store/000000000000/manifest.webmanifest",
        "/phone/store/..%2f..%2fx/icon-180.png",
    ] {
        assert_eq!(get(bad, "").await.status(), StatusCode::NOT_FOUND, "{bad}");
    }
    assert!(
        text("/phone/?s=000000000000", "")
            .await
            .contains("<title>Учёт магазина</title>")
    );
    t.drop().await;
}
