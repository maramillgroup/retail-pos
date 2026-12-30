//! Свой ИИ владельца (ADR-0130): вход и согласие, ключи и их отзыв, инструменты через MCP — только чтение и черновики.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use axum::Router;
use axum::body::Body;
use axum::http::{HeaderMap, Request, StatusCode};
use base64::Engine;
use common::{TestDb, call, sign_in};
use contracts::RoleCode;
use http_body_util::BodyExt;
use platform::session::SessionKeys;
use reqwest::Url;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tower::ServiceExt;
use uuid::Uuid;

const EMAIL: &str = "owner@links.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";
const HOST: &str = "shop.test";
const BACK: &str = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER: &str = "verifier-verifier-verifier-verifier-verifier";
const META: &str = "https://shop.test/.well-known/oauth-protected-resource/mcp";

struct Raw {
    status: StatusCode,
    headers: HeaderMap,
    text: String,
}

impl Raw {
    fn json(&self) -> Value {
        serde_json::from_str(&self.text).unwrap_or(Value::Null)
    }

    fn header(&self, name: &str) -> &str {
        self.headers.get(name).map_or("", |v| v.to_str().unwrap())
    }
}

async fn send(app: &Router, method: &str, path: &str, headers: &[(&str, &str)], body: String) -> Raw {
    let mut req = Request::builder().method(method).uri(path).header("host", HOST);
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let r = app.clone().oneshot(req.body(Body::from(body)).unwrap()).await.unwrap();
    let (status, headers) = (r.status(), r.headers().clone());
    let bytes = r.into_body().collect().await.unwrap().to_bytes();
    Raw {
        status,
        headers,
        text: String::from_utf8(bytes.to_vec()).unwrap(),
    }
}

fn encoded(fields: &[(&str, &str)]) -> String {
    let mut u = Url::parse("http://x").unwrap();
    u.query_pairs_mut().extend_pairs(fields);
    u.query().unwrap().to_owned()
}

async fn form(app: &Router, path: &str, fields: &[(&str, &str)]) -> Raw {
    let kind = [("content-type", "application/x-www-form-urlencoded")];
    send(app, "POST", path, &kind, encoded(fields)).await
}

/// Значение скрытого поля или переключателя со страницы.
fn field<'a>(html: &'a str, name: &str) -> &'a str {
    let from = html.split(&format!(r#"name="{name}" value=""#)).nth(1).unwrap();
    from.split('"').next().unwrap()
}

struct World {
    t: TestDb,
    app: Router,
    s: Seeded,
    owner: String,
    device: String,
    client: String,
    challenge: String,
}

async fn world() -> World {
    let t = TestDb::new().await;
    let app = t.app();
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (device, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let r = register(&app, &[BACK]).await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.text);
    let client = r.json()["client_id"].as_str().unwrap().to_owned();
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(VERIFIER));
    World {
        t,
        app,
        s,
        owner,
        device,
        client,
        challenge,
    }
}

async fn register(app: &Router, back: &[&str]) -> Raw {
    let body = json!({ "client_name": "Банк", "redirect_uris": back }).to_string();
    send(
        app,
        "POST",
        "/mcp/register",
        &[("content-type", "application/json")],
        body,
    )
    .await
}

impl World {
    fn asked<'a>(&'a self, more: &[(&'a str, &'a str)]) -> Vec<(&'a str, &'a str)> {
        let mut f = vec![
            ("response_type", "code"),
            ("client_id", self.client.as_str()),
            ("redirect_uri", BACK),
            ("state", "a&b\"<i>"),
            ("code_challenge", &self.challenge),
            ("code_challenge_method", "S256"),
            ("resource", "https://shop.test/mcp"),
        ];
        for (k, v) in more {
            f.retain(|(n, _)| n != k);
            f.push((k, v));
        }
        f
    }

    /// Владелец вошёл и разрешил доступ: куда вернули службу.
    async fn code(&self) -> String {
        let r = form(
            &self.app,
            "/mcp/authorize",
            &self.asked(&[("email", EMAIL), ("password", PASSWORD)]),
        )
        .await;
        assert_eq!(r.status, StatusCode::OK, "{}", r.text);
        let (consent, store) = (field(&r.text, "consent"), field(&r.text, "store"));
        let r = form(
            &self.app,
            "/mcp/authorize",
            &self.asked(&[("consent", consent), ("store", store)]),
        )
        .await;
        assert_eq!(r.status, StatusCode::SEE_OTHER, "{}", r.text);
        let to = Url::parse(r.header("location")).unwrap();
        assert!(to.as_str().starts_with(BACK));
        let q: std::collections::HashMap<_, _> = to.query_pairs().into_owned().collect();
        assert_eq!(q["state"], "a&b\"<i>");
        assert_eq!(q["iss"], "https://shop.test");
        q["code"].clone()
    }

    async fn token(&self, code: &str, verifier: &str) -> Raw {
        let f = [
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", BACK),
            ("client_id", &self.client),
            ("code_verifier", verifier),
        ];
        form(&self.app, "/mcp/token", &f).await
    }

    /// Подключённый ИИ: ключ доступа и ключ обновления.
    async fn link(&self) -> (String, String) {
        let r = self.token(&self.code().await, VERIFIER).await;
        assert_eq!(r.status, StatusCode::OK, "{}", r.text);
        pair(&r)
    }

    async fn refresh(&self, key: &str) -> Raw {
        let f = [("grant_type", "refresh_token"), ("refresh_token", key)];
        form(&self.app, "/mcp/token", &f).await
    }

    async fn rpc(&self, key: &str, method: &str, params: Value) -> Raw {
        let auth = format!("Bearer {key}");
        let body = json!({ "jsonrpc": "2.0", "id": 7, "method": method, "params": params });
        let headers = [("authorization", auth.as_str()), ("content-type", "application/json")];
        send(&self.app, "POST", "/mcp", &headers, body.to_string()).await
    }

    /// Инструмент: все части ответа и «ошибка».
    async fn tool(&self, key: &str, name: &str, arguments: Value) -> (String, bool) {
        let r = self
            .rpc(key, "tools/call", json!({ "name": name, "arguments": arguments }))
            .await;
        assert_eq!(r.status, StatusCode::OK, "{}", r.text);
        let v = r.json()["result"].clone();
        let parts = v["content"].as_array().unwrap();
        let text: Vec<&str> = parts.iter().map(|c| c["text"].as_str().unwrap()).collect();
        (text.join("\n"), v["isError"].as_bool().unwrap())
    }

    async fn tools(&self, key: &str) -> Vec<String> {
        let v = self.rpc(key, "tools/list", json!({})).await.json();
        let all = v["result"]["tools"].as_array().unwrap();
        all.iter().map(|t| t["name"].as_str().unwrap().to_owned()).collect()
    }

    async fn api(&self, app: &Router, method: &str, path: &str, body: Option<Value>) -> common::Resp {
        let headers = [("authorization", self.owner.as_str()), ("host", HOST)];
        call(app, method, &format!("/api/v1/{path}"), &headers, body).await
    }

    async fn links(&self) -> Value {
        self.api(&self.app, "GET", "assistant/links", None).await.body
    }

    async fn count(&self, sql: &str) -> i64 {
        sqlx::query_scalar(sql).fetch_one(&self.t.owner).await.unwrap()
    }

    async fn run(&self, sql: &str) {
        sqlx::query(sql).execute(&self.t.owner).await.unwrap();
    }
}

fn pair(r: &Raw) -> (String, String) {
    let v = r.json();
    let s = |k: &str| v[k].as_str().unwrap().to_owned();
    (s("access_token"), s("refresh_token"))
}

fn line(article: &str) -> Value {
    json!({ "article": article, "name": format!("Туфли {article}"), "category": "Обувь", "product_type": "Туфли",
            "sizes": "37", "cost": "10000" })
}

/// Служба находит вход сама: ответ 401 → описание → сервер входа; чужим службам и адресам вход не показывается.
#[tokio::test]
async fn service_finds_the_sign_in_and_strangers_are_refused() {
    let w = world().await;
    let r = send(&w.app, "POST", "/mcp", &[], "{}".into()).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    assert_eq!(
        r.header("www-authenticate"),
        format!(r#"Bearer resource_metadata="{META}""#)
    );
    let m = send(
        &w.app,
        "GET",
        META.trim_start_matches("https://shop.test"),
        &[],
        String::new(),
    )
    .await;
    assert_eq!(m.json()["resource"], "https://shop.test/mcp");
    assert_eq!(m.json()["authorization_servers"], json!(["https://shop.test"]));
    let m = send(
        &w.app,
        "GET",
        "/.well-known/oauth-authorization-server",
        &[],
        String::new(),
    )
    .await;
    assert_eq!(m.json()["issuer"], "https://shop.test");
    assert_eq!(m.json()["code_challenge_methods_supported"], json!(["S256"]));

    for bad in [
        &["https://evil.test/cb"][..],
        &[BACK, "https://claude.ai.evil.test/cb"],
        &["http://claude.ai/cb"],
        &[],
    ] {
        let r = register(&w.app, bad).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{bad:?}");
        assert_eq!(r.json()["error"], "invalid_redirect_uri");
    }

    // Название — службы из нашего списка, а не то, что прислал запрос («Банк»); чужой ввод на странице безвреден.
    let page = async |more: &[(&str, &str)]| {
        let path = format!("/mcp/authorize?{}", encoded(&w.asked(more)));
        send(&w.app, "GET", &path, &[], String::new()).await
    };
    let ok = page(&[]).await;
    assert_eq!(ok.status, StatusCode::OK);
    assert!(ok.text.contains("Claude") && ok.text.contains("claude.ai") && !ok.text.contains("Банк"));
    assert!(!ok.text.contains("<i>"));
    assert_eq!(ok.header("x-frame-options"), "DENY");
    assert!(ok.header("content-security-policy").contains("default-src 'none'"));
    for bad in [
        ("redirect_uri", "https://claude.ai/other"),
        ("redirect_uri", "https://evil.test/cb"),
        ("client_id", "нет"),
        ("code_challenge_method", "plain"),
        ("resource", "https://other.test/mcp"),
    ] {
        let r = page(&[bad]).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{bad:?}");
        assert!(!r.text.contains("<form"), "{bad:?}");
    }
}

/// Вход — только паролем владельца; код — один раз и только той службе, что его просила.
#[tokio::test]
async fn owner_signs_in_and_the_code_works_once() {
    let w = world().await;
    let wrong = w.asked(&[("email", EMAIL), ("password", "нет")]);
    let r = form(&w.app, "/mcp/authorize", &wrong).await;
    assert!(r.text.contains(r#"role="alert""#) && r.text.contains(r#"name="password""#));
    assert!(!r.text.contains(r#"name="consent""#));
    let store = w.s.store_id.to_string();
    let forged = w.asked(&[("consent", "подделка"), ("store", &store)]);
    let r = form(&w.app, "/mcp/authorize", &forged).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(w.count("SELECT count(*) FROM ai_links").await, 0);

    let code = w.code().await;
    assert_eq!(w.links().await["links"], json!([]), "служба доступ ещё не забрала");
    let r = w.token(&code, "чужой").await;
    assert_eq!(
        (r.status, r.json()["error"].clone()),
        (StatusCode::BAD_REQUEST, json!("invalid_grant"))
    );
    let first = w.token(&code, VERIFIER).await;
    let (access, refresh) = pair(&first);
    assert_eq!(first.header("cache-control"), "no-store");
    assert_eq!(w.rpc(&access, "ping", json!({})).await.status, StatusCode::OK);
    // Ключ обновления доступа не даёт, а код второй раз закрывает всё подключение.
    assert_eq!(
        w.rpc(&refresh, "ping", json!({})).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(w.token(&code, VERIFIER).await.json()["error"], "invalid_grant");
    assert_eq!(w.rpc(&access, "ping", json!({})).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(w.refresh(&refresh).await.json()["error"], "invalid_grant");
}

/// Ключ обновления меняется каждый раз; прежний две минуты ещё годится, позже — подключение закрыто.
#[tokio::test]
async fn refresh_key_changes_and_a_stolen_one_closes_the_link() {
    let w = world().await;
    let (_, first) = w.link().await;
    let (access, second) = pair(&w.refresh(&first).await);
    assert_eq!(w.rpc(&access, "ping", json!({})).await.status, StatusCode::OK);
    // Ответ не дошёл — служба повторила запрос с прежним ключом.
    let (_, again) = pair(&w.refresh(&first).await);
    let (_, third) = pair(&w.refresh(&again).await);
    assert_ne!(second, third);
    w.run("UPDATE ai_links SET rotated_at = now() - interval '5 minutes'")
        .await;
    assert_eq!(w.refresh(&second).await.json()["error"], "invalid_grant");
    assert_eq!(w.refresh(&third).await.json()["error"], "invalid_grant");
    assert_eq!(w.links().await["links"], json!([]));
}

/// «Настройки»: адрес, список и «Отключить» — действует сразу; доступ и права читаются на каждый запрос.
#[tokio::test]
async fn owner_sees_and_disconnects_the_ai() {
    let w = world().await;
    let (access, refresh) = w.link().await;
    w.rpc(&access, "ping", json!({})).await;
    let v = w.links().await;
    assert_eq!(
        (&v["online"], &v["url"]),
        (&json!(true), &json!("https://shop.test/mcp"))
    );
    assert_eq!(v["links"][0]["service"], "Claude");
    assert!(v["links"][0]["last_used_at"].is_string());
    let path = format!("assistant/links/{}/revoke", v["links"][0]["id"].as_str().unwrap());

    let seller = w.s.users.iter().find(|u| u.role == RoleCode::Seller).unwrap();
    let (_, seller) = sign_in(&w.app, EMAIL, PASSWORD, seller.user_id, &seller.temporary_pin, "7319").await;
    let full = format!("/api/v1/{path}");
    let r = call(&w.app, "POST", &full, &[("authorization", &seller)], Some(json!({}))).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);

    // Доступ сотрудника закрыт — закрыт и его ИИ.
    w.run("UPDATE users SET access_closed_at = now() WHERE id = (SELECT user_id FROM ai_links)")
        .await;
    assert_eq!(w.rpc(&access, "ping", json!({})).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(w.refresh(&refresh).await.json()["error"], "invalid_grant");
    w.run("UPDATE users SET access_closed_at = NULL").await;

    assert_eq!(
        w.api(&w.app, "POST", &path, Some(json!({}))).await.status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(w.links().await["links"], json!([]));
    assert_eq!(w.rpc(&access, "ping", json!({})).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(w.refresh(&refresh).await.json()["error"], "invalid_grant");
    assert_eq!(
        w.api(&w.app, "POST", &path, Some(json!({}))).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        w.count("SELECT count(*) FROM audit_log WHERE entity = 'ai_links'")
            .await,
        2
    );

    // Подключения выключены настройкой сервера: адреса нет, вход закрыт, прежние ключи не действуют.
    let (access, _) = w.link().await;
    let mut tx = w.t.db.system_tx().await.unwrap();
    module_assistant::config::set(&mut tx, "links", &json!({ "enabled": false }))
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(w.links().await["url"], Value::Null);
    assert_eq!(w.rpc(&access, "ping", json!({})).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(register(&w.app, &[BACK]).await.status, StatusCode::BAD_REQUEST);
}

/// Протокол: версии, уведомления, неизвестные методы и чужие страницы.
#[tokio::test]
async fn protocol_answers_as_the_specification_says() {
    let w = world().await;
    let (key, _) = w.link().await;
    let hello = w
        .rpc(&key, "initialize", json!({ "protocolVersion": "2025-06-18" }))
        .await
        .json();
    assert_eq!(hello["id"], 7);
    assert_eq!(hello["result"]["protocolVersion"], "2025-06-18");
    assert!(
        hello["result"]["instructions"]
            .as_str()
            .unwrap()
            .contains("только черновиками")
    );
    let hello = w
        .rpc(&key, "initialize", json!({ "protocolVersion": "2030-01-01" }))
        .await
        .json();
    assert_eq!(hello["result"]["protocolVersion"], "2025-11-25");
    assert_eq!(
        w.rpc(&key, "resources/list", json!({})).await.json()["error"]["code"],
        -32601
    );

    let auth = format!("Bearer {key}");
    let send = async |more: (&str, &str), body: &str| {
        send(&w.app, "POST", "/mcp", &[("authorization", &auth), more], body.into()).await
    };
    let note = r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
    let ping = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
    let json = ("content-type", "application/json");
    assert_eq!(send(json, note).await.status, StatusCode::ACCEPTED);
    assert_eq!(send(json, "[]").await.status, StatusCode::BAD_REQUEST);
    assert_eq!(send(json, "{").await.json()["error"]["code"], -32700);
    assert_eq!(
        send(("mcp-protocol-version", "2024-01-01"), ping).await.status,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        send(("mcp-protocol-version", "2025-11-25"), ping).await.status,
        StatusCode::OK
    );
    assert_eq!(
        send(("origin", "https://evil.test"), ping).await.status,
        StatusCode::FORBIDDEN
    );
    assert_eq!(send(("origin", "https://claude.ai"), ping).await.status, StatusCode::OK);
    let get = common::call(&w.app, "GET", "/mcp", &[("host", HOST)], None).await;
    assert_eq!(get.status, StatusCode::METHOD_NOT_ALLOWED);
}

/// ИИ видит данные и готовит черновики с пометкой, но провести ничего не может; чужой черновик не дополняет.
#[tokio::test]
async fn ai_reads_and_prepares_drafts_only() {
    let w = world().await;
    let (key, _) = w.link().await;
    let v = w.rpc(&key, "tools/list", json!({})).await.json();
    for t in v["result"]["tools"].as_array().unwrap() {
        let draft = ["create_", "request_table", "receipt_from"]
            .iter()
            .any(|p| t["name"].as_str().unwrap().starts_with(p));
        assert_eq!(t["annotations"]["readOnlyHint"], !draft, "{t}");
        assert_eq!(t["inputSchema"]["type"], "object", "{t}");
    }
    let (_, failed) = w.tool(&key, "sales", json!({})).await;
    assert!(!failed);
    let (_, failed) = w.tool(&key, "post_document", json!({})).await;
    assert!(failed);

    let input = json!({ "markup_percent": 100, "supplier": "ТОО +7 701 555 44 33", "lines": [line("AI-1")] });
    let (text, failed) = w.tool(&key, "create_receipt_draft", input).await;
    assert!(!failed, "{text}");
    assert!(text.contains("черновик") && text.contains("Приёмк"), "{text}");
    let list = w.api(&w.app, "GET", "stock/receipts", None).await.body;
    let id = list["rows"][0]["id"].as_str().unwrap().to_owned();
    let doc = w.api(&w.app, "GET", &format!("stock/documents/{id}"), None).await.body;
    assert_eq!(doc["status"], "draft");
    assert!(
        doc["comment"].as_str().unwrap().contains("Подготовил ИИ: Claude"),
        "{doc}"
    );
    assert_eq!(w.count("SELECT count(*) FROM stock_moves").await, 0);
    let (text, _) = w.tool(&key, "list_documents", json!({})).await;
    assert!(!text.contains("555 44 33"), "телефон скрыт: {text}");

    // Свой черновик дополняет, подключённый заново — уже нет.
    let more = json!({ "document_id": id, "markup_percent": 100, "lines": [line("AI-2")] });
    let (text, failed) = w.tool(&key, "create_receipt_draft", more).await;
    assert!(!failed, "{text}");
    let (other, _) = w.link().await;
    let more = json!({ "document_id": id, "markup_percent": 100, "lines": [line("AI-3")] });
    assert!(w.tool(&other, "create_receipt_draft", more).await.1);

    // Товар принят — ИИ готовит списание, остаток прежний.
    let doc = w.api(&w.app, "GET", &format!("stock/documents/{id}"), None).await.body;
    assert_eq!(doc["total_qty"], 2);
    let pin = json!({ "confirmation": { "by": "pin", "pin": PIN } });
    let r = w
        .api(&w.app, "POST", &format!("stock/receipts/{id}/post"), Some(pin))
        .await;
    assert!(r.status.is_success(), "{:?}", r.body);
    let moves = w.count("SELECT count(*) FROM stock_moves").await;
    let (text, _) = w.tool(&key, "references", json!({})).await;
    let refs: Value = serde_json::from_str(&text).unwrap();
    let reason = refs["writeoff_reasons"][0].clone();
    let article = doc["lines"][0]["article"].clone();
    let input =
        json!({ "comment": "с витрины", "lines": [{ "article": article, "size": "37", "qty": 1, "reason": reason }] });
    let (text, failed) = w.tool(&key, "create_writeoff_draft", input).await;
    assert!(!failed, "{text}");
    assert_eq!(w.count("SELECT count(*) FROM stock_moves").await, moves);
    let marked =
        "SELECT count(*) FROM documents WHERE status = 'draft' AND comment = 'Подготовил ИИ: Claude. с витрины'";
    assert_eq!(w.count(marked).await, 1);

    // Те же переключатели, что у Помощника.
    let mut set = w.api(&w.app, "GET", "assistant/settings", None).await.body["settings"].clone();
    set["drafts_enabled"] = json!(false);
    w.api(&w.app, "POST", "assistant/settings", Some(set.clone())).await;
    let now = w.tools(&key).await;
    assert!(
        now.contains(&"sales".into()) && !now.iter().any(|n| n.starts_with("create_")),
        "{now:?}"
    );
    set["data_enabled"] = json!(false);
    w.api(&w.app, "POST", "assistant/settings", Some(set)).await;
    assert_eq!(w.tools(&key).await, ["search_help"]);
}

/// ПК: адрес и список — с сервера учёта, там же и отключение; без связи — «нет связи», а не пустой список.
#[tokio::test]
async fn store_computer_asks_the_server_about_links() {
    let w = world().await;
    let (access, _) = w.link().await;
    let served = w.app.clone();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, served).await.unwrap() });
    let pc = TestDb::new().await;
    let file = std::env::temp_dir().join(format!("net-{}.json", Uuid::now_v7()));
    let keys = SessionKeys::new(b"local-secret-local-secret-local-secret".to_vec(), 12);
    let state = retail_server::state(pc.db.clone(), keys);
    let app = retail_server::local_app(state, &[], pc.owner.clone(), module_sync::net::Net::open(&file));
    let body = json!({ "upstream": upstream, "device_token": w.device });
    let r = call(&app, "POST", "/api/v1/sync/local/bootstrap", &[], Some(body)).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let owner = w.s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap().user_id;
    let body = json!({ "user_id": owner, "pin": PIN });
    let l = call(
        &app,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", &w.device)],
        Some(body),
    )
    .await;
    let auth = common::bearer(l.body["session_token"].as_str().unwrap());
    let get = async || {
        call(
            &app,
            "GET",
            "/api/v1/assistant/links",
            &[("authorization", &auth)],
            None,
        )
        .await
        .body
    };

    // У сервера ПК самого входа для ИИ нет.
    let r = call(&app, "POST", "/mcp", &[("host", HOST)], Some(json!({}))).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let v = get().await;
    assert_eq!(v["online"], true, "{v}");
    assert_eq!(v["url"], format!("{upstream}/mcp"));
    let path = format!(
        "/api/v1/assistant/links/{}/revoke",
        v["links"][0]["id"].as_str().unwrap()
    );
    let r = call(&app, "POST", &path, &[("authorization", &auth)], Some(json!({}))).await;
    assert!(r.status.is_success(), "{:?}", r.body);
    assert_eq!(w.rpc(&access, "ping", json!({})).await.status, StatusCode::UNAUTHORIZED);

    server.abort();
    let _ = server.await;
    let v = get().await;
    assert_eq!((&v["online"], &v["url"]), (&json!(false), &Value::Null), "{v}");
    pc.drop().await;
}

const TABLE_HEAD: &str =
    "Артикул;Заводской артикул;Название;Категория;Тип;Размеры;Закупочная цена;Цена продажи;Подошва";

/// Файл формой, как его отправляют браузер и curl.
async fn upload(w: &World, url: &str, accept: &str, name: &str, text: &str) -> Raw {
    let path = url.strip_prefix("https://shop.test").unwrap();
    let body = format!(
        "--XX\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\n\r\n{text}\r\n--XX--\r\n"
    );
    let headers = [("content-type", "multipart/form-data; boundary=XX"), ("accept", accept)];
    send(&w.app, "POST", path, &headers, body).await
}

impl World {
    /// Ответ инструмента о таблице и его длина.
    async fn table(&self, key: &str, name: &str, arguments: Value) -> (Value, usize) {
        let r = self
            .rpc(key, "tools/call", json!({ "name": name, "arguments": arguments }))
            .await;
        let v = r.json()["result"].clone();
        assert_eq!(v["isError"], false, "{v}");
        let text = v["content"][0]["text"].as_str().unwrap();
        (serde_json::from_str(text).unwrap(), r.text.chars().count())
    }
}

/// 442 строки — файлом: ИИ передаёт только ссылку и ответы, черновик собирает сервер, проводит человек.
#[tokio::test]
async fn whole_file_becomes_one_draft() {
    let w = world().await;
    let (key, _) = w.link().await;
    let (asked, _) = w.table(&key, "request_table_file", json!({})).await;
    let (id, url) = (asked["table_id"].clone(), asked["url"].as_str().unwrap().to_owned());
    let (v, _) = w.table(&key, "receipt_from_table", json!({ "table_id": id })).await;
    assert_eq!(v["waiting_for_file"], true);

    let path = url.strip_prefix("https://shop.test").unwrap();
    let page = send(&w.app, "GET", path, &[("accept", "text/html")], String::new()).await;
    assert_eq!(page.status, StatusCode::OK);
    assert!(
        page.text.contains(r#"type="file""#) && page.text.contains("Claude"),
        "{}",
        page.text
    );
    // Не тот файл ссылку не расходует.
    let r = upload(&w, &url, "text/html", "товары.xls", "x").await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    assert!(r.text.contains("Сохраните файл в формате .xlsx") && r.text.contains(r#"type="file""#));

    let mut file = format!("{TABLE_HEAD}\n");
    for n in 1..=440 {
        file += &format!(
            "{};F-{n};Туфли {n};Обувь жен.;Туфли;37, 38×2;10000;21000;кожа\n",
            9000 + n
        );
    }
    file += "9441;F-441;Туфли 441;Обувь жен.;Туфли;99;10000;21000;\n";
    file += "9001;F-1;Туфли 1;Обувь жен.;Туфли;39;10000;21000;кожа\n";
    let r = upload(&w, &url, "*/*", "товары.csv", &file).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.text);
    assert!(r.text.contains("442") && !r.text.contains('<'), "{}", r.text);
    assert_eq!(upload(&w, &url, "*/*", "ещё.csv", &file).await.status, StatusCode::GONE);

    // Одна и та же ошибка в 442 строках — одной записью, ответ короткий.
    let (v, size) = w
        .table(&key, "receipt_from_table", json!({ "table_id": id, "create": true }))
        .await;
    assert_eq!(
        (&v["created"], &v["rows"], &v["unmapped"]),
        (&json!(false), &json!(442), &json!(["Подошва"]))
    );
    assert!(v["errors"].as_array().unwrap().iter().any(|e| e["count"] == 442), "{v}");
    assert!(size < 6_000, "{size}: {v}");

    let answers = json!({ "table_id": id, "merge_duplicates": true, "columns": [{ "header": "Подошва", "field": "attr" }],
                          "replace": [{ "field": "category", "from": "Обувь жен.", "to": "Обувь" }] });
    let (v, _) = w.table(&key, "receipt_from_table", answers).await;
    assert_eq!(
        (&v["ready"], &v["rows_with_errors"], &v["merged_duplicates"]),
        (&json!(440), &json!(1), &json!(1)),
        "{v}"
    );
    assert_eq!(v["errors"][0]["lines"], json!([442]));
    let go = json!({ "table_id": id, "create": true });
    let (v, _) = w.table(&key, "receipt_from_table", go.clone()).await;
    assert_eq!(v["created"], false, "ошибка в строке — не создан: {v}");
    let fix = json!({ "table_id": id, "create": true, "fix": [{ "line": 442, "field": "sizes", "value": "39" }] });
    let (v, size) = w.table(&key, "receipt_from_table", fix).await;
    // 440 строк по 3 пары, строка 442 — 1 и объединённая — ещё 1.
    assert_eq!(
        (&v["created"], &v["qty"], &v["sale_amount"]),
        (&json!(true), &json!(1322), &json!("27762000")),
        "{v}"
    );
    assert_eq!(
        (&v["document_products"], &v["document_qty"]),
        (&json!(441), &json!(1322))
    );
    assert!(size < 3_000, "{size}: {v}");

    let doc = v["document_id"].as_str().unwrap().to_owned();
    let d = w.api(&w.app, "GET", &format!("stock/documents/{doc}"), None).await.body;
    assert_eq!((&d["status"], &d["total_qty"]), (&json!("draft"), &json!(1322)));
    assert!(d["comment"].as_str().unwrap().contains("Подготовил ИИ: Claude"));
    assert_eq!(w.count("SELECT count(*) FROM stock_moves").await, 0);
    assert_eq!(
        w.count("SELECT count(*) FROM ai_link_tables WHERE file IS NOT NULL")
            .await,
        0
    );
    // Повтор того же запроса второго черновика не создаёт.
    let (v, _) = w.table(&key, "receipt_from_table", go).await;
    assert_eq!((&v["already_created"], &v["document_id"]), (&json!(true), &json!(doc)));
    assert_eq!(w.count("SELECT count(*) FROM documents").await, 1);
    // Черновик свой: ИИ может его дополнить, а столбец «Подошва» магазин запомнил.
    let more = json!({ "text": "Название;Категория;Размеры;Цена продажи;Подошва\nБоты;Обувь;40;5000;ТЭП",
                       "document_id": doc, "create": true });
    let (v, _) = w.table(&key, "receipt_from_table", more).await;
    assert_eq!(
        v["unmapped"],
        json!(["Подошва"]),
        "текст с фото разбирается без памяти магазина"
    );
}

/// Таблица с фото — одним текстом; сомнения подсвечены в черновике; товар, который уже есть, молча не прибавляется.
#[tokio::test]
async fn photo_table_is_one_text_and_questions_come_together() {
    let w = world().await;
    let (key, _) = w.link().await;
    let text = "Артикул;Заводской артикул;Название;Категория;Размеры;Цена продажи;Проверить\n\
                8001;Z-1;Туфли;Обувь;36, 37;20000;\n8002;Z-2;Ботинки;Обувь;38;30000;цена размыта";
    let (v, _) = w
        .table(
            &key,
            "receipt_from_table",
            json!({ "text": text, "create": true, "cost_from_price_markup": 100 }),
        )
        .await;
    assert_eq!(
        (&v["created"], &v["lines_to_check"], &v["estimated_costs"]),
        (&json!(true), &json!(1), &json!(2)),
        "{v}"
    );
    assert_eq!(v["cost"], "35000");
    let doc = v["document_id"].as_str().unwrap();
    assert_eq!(
        w.count("SELECT count(*) FROM documents WHERE source = 'photo_ai'")
            .await,
        1
    );
    let pin = json!({ "confirmation": { "by": "pin", "pin": PIN } });
    let path = format!("stock/receipts/{doc}/checked");
    w.api(&w.app, "POST", &path, Some(json!({}))).await;
    let r = w
        .api(&w.app, "POST", &format!("stock/receipts/{doc}/post"), Some(pin))
        .await;
    assert!(r.status.is_success(), "{:?}", r.body);

    // Тот же номер и тот же заводской артикул с другим названием.
    let text = "Артикул;Заводской артикул;Название;Категория;Размеры;Цена продажи\n\
                8001;Z-1;Туфли;Обувь;36;20000\n;Z-2;Сапоги;Обувь;38;30000";
    let (v, _) = w
        .table(&key, "receipt_from_table", json!({ "text": text, "create": true }))
        .await;
    assert_eq!(
        (&v["created"], &v["in_store"]["count"], &v["similar"]["count"]),
        (&json!(false), &json!(1), &json!(1)),
        "{v}"
    );
    assert_eq!(v["similar"]["examples"][0]["cards"][0]["article"], "8002");
    let answers = json!({ "table_id": v["table_id"], "in_store": "skip", "similar": "new", "create": true });
    let (v, _) = w.table(&key, "receipt_from_table", answers).await;
    assert_eq!(
        (&v["created"], &v["new_products"], &v["found_products"]),
        (&json!(true), &json!(1), &json!(0)),
        "{v}"
    );
}

/// Ссылка — только на одну таблицу и только пока действует подключение; чужое подключение таблицу не видит.
#[tokio::test]
async fn upload_link_dies_with_the_connection() {
    let w = world().await;
    let (key, _) = w.link().await;
    let (first, _) = w.table(&key, "request_table_file", json!({})).await;
    let url = first["url"].as_str().unwrap();
    let forged = format!("{}A", url);
    assert_eq!(
        upload(&w, &forged, "*/*", "x.csv", "Артикул\n1").await.status,
        StatusCode::GONE
    );
    assert_eq!(
        upload(&w, url, "*/*", "x.csv", "").await.status,
        StatusCode::BAD_REQUEST
    );
    let (other, _) = w.link().await;
    let (_, failed) = w
        .tool(&other, "receipt_from_table", json!({ "table_id": first["table_id"] }))
        .await;
    assert!(failed);
    w.run("UPDATE ai_links SET revoked_at = now()").await;
    assert_eq!(
        upload(&w, url, "*/*", "x.csv", "Артикул\n1").await.status,
        StatusCode::GONE
    );
    let path = url.strip_prefix("https://shop.test").unwrap();
    assert_eq!(
        send(&w.app, "GET", path, &[], String::new()).await.status,
        StatusCode::GONE
    );
}
