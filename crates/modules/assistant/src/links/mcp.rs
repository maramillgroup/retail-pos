//! MCP (Model Context Protocol) поверх HTTP: ответ на каждый запрос — один JSON, сессий сервер не хранит. Версии
//! 2025-03-26 … 2025-11-25; служба с более новой переходит на них сама.

use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::{Json, http::HeaderValue};
use contracts::assistant::AssistantSettings;
use platform::{AppError, AppResult, AppState};
use reqwest::Url;
use serde_json::{Value, json};

use super::{Link, base, tables};
use crate::tools::{self, By, Found};
use crate::{chat, mask, settings};

const VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];
/// Строк в одной приёмке, набранной построчно, — не больше: длинная таблица идёт целиком (`tables`), иначе каждая
/// строка — сотни токенов владельца (ADR-0144).
const MAX_LINES: usize = 20;
const VERSION_HEADER: &str = "mcp-protocol-version";

const BAD_REQUEST: i32 = -32600;
const NO_METHOD: i32 = -32601;
const BAD_PARAMS: i32 = -32602;
const NOT_JSON: i32 = -32700;

fn error(id: &Value, code: i32, text: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": text } })
}

fn bad(code: i32, text: &str) -> Response {
    (StatusCode::BAD_REQUEST, Json(error(&Value::Null, code, text))).into_response()
}

pub async fn handle(State(st): State<AppState>, headers: HeaderMap, body: Bytes) -> AppResult<Response> {
    let base = base(&headers)?;
    let text = |k| headers.get(k).and_then(|v: &HeaderValue| v.to_str().ok());
    if let Some(origin) = text(header::ORIGIN)
        && !known_origin(&st, origin, &base).await?
    {
        return Err(AppError::Forbidden);
    }
    let link = match text(header::AUTHORIZATION).and_then(|v| v.strip_prefix("Bearer ")) {
        Some(key) => super::authorize(&st, key).await,
        None => Err(AppError::Unauthorized),
    };
    let link = match link {
        Ok(l) => l,
        // По этому заголовку служба находит вход и просит владельца войти.
        Err(AppError::Unauthorized) => {
            let ask = format!(r#"Bearer resource_metadata="{base}/.well-known/oauth-protected-resource/mcp""#);
            return Ok((StatusCode::UNAUTHORIZED, [(header::WWW_AUTHENTICATE, ask)]).into_response());
        }
        Err(e) => return Err(e),
    };
    if let Some(v) = headers.get(VERSION_HEADER).and_then(|v| v.to_str().ok())
        && !VERSIONS.contains(&v)
    {
        return Ok(bad(BAD_REQUEST, "Unsupported protocol version"));
    }
    let Ok(msg) = serde_json::from_slice::<Value>(&body) else {
        return Ok(bad(NOT_JSON, "Parse error"));
    };
    let Some(method) = msg.get("method").and_then(Value::as_str) else {
        return Ok(bad(BAD_REQUEST, "Invalid request"));
    };
    // Уведомление службы: ответа оно не ждёт.
    let Some(id) = msg.get("id").filter(|id| !id.is_null()) else {
        return Ok(StatusCode::ACCEPTED.into_response());
    };
    let params = msg.get("params").cloned().unwrap_or_default();
    let mut tx = st.db.tenant_tx(link.ctx.tenant_id).await?;
    let set = settings::load(&mut tx).await?;
    tx.commit().await?;
    let lang = match set.answer_lang.as_str() {
        "kk" => i18n::Lang::Kk,
        _ => i18n::current(),
    };
    let answer = i18n::scope(lang, answer(&st, &link, &set, &base, method, &params)).await?;
    Ok(Json(match answer {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, text)) => error(id, code, text),
    })
    .into_response())
}

/// Запрос из браузера — только со страниц подключаемых служб и со своих.
async fn known_origin(st: &AppState, origin: &str, base: &str) -> AppResult<bool> {
    if origin == base {
        return Ok(true);
    }
    let mut tx = st.db.system_tx().await?;
    let services = crate::config::links(&mut tx).await?.services;
    tx.commit().await?;
    let host = Url::parse(origin).ok().and_then(|u| u.host_str().map(str::to_owned));
    Ok(host.is_some_and(|h| services.contains_key(&h)))
}

async fn answer(
    st: &AppState,
    link: &Link,
    set: &AssistantSettings,
    base: &str,
    method: &str,
    params: &Value,
) -> AppResult<Result<Value, (i32, &'static str)>> {
    Ok(match method {
        "initialize" => {
            let asked = params.get("protocolVersion").and_then(Value::as_str);
            let version = asked.filter(|v| VERSIONS.contains(v)).unwrap_or(VERSIONS[0]);
            let facts = chat::facts(&st.db, &link.ctx, set).await?.join("\n");
            Ok(json!({
                "protocolVersion": version,
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "retail-pos", "title": i18n::tr("ai-link-server"), "version": env!("CARGO_PKG_VERSION") },
                "instructions": format!("{}\n\n{facts}", include_str!("../../prompts/link.md").trim()),
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => {
            let mut all = tools::list(&link.ctx, set);
            all.extend(tables::list(link, set));
            let tools: Vec<Value> = all
                .into_iter()
                .map(|mut t| {
                    if t.name == "create_receipt_draft" {
                        t.schema["properties"]["lines"]["maxItems"] = json!(MAX_LINES);
                    }
                    let read = !tools::drafts(&t.name) && !tables::has(&t.name);
                    json!({
                        "name": t.name,
                        "description": t.description,
                        "inputSchema": t.schema,
                        "annotations": { "readOnlyHint": read, "destructiveHint": false, "openWorldHint": false },
                    })
                })
                .collect();
            Ok(json!({ "tools": tools }))
        }
        "tools/call" => match params.get("name").and_then(Value::as_str) {
            Some(name) => Ok(call(
                st,
                link,
                set,
                base,
                (name, params.get("arguments").unwrap_or(&Value::Null)),
            )
            .await?),
            None => Err((BAD_PARAMS, "Tool name is required")),
        },
        _ => Err((NO_METHOD, "Method not found")),
    })
}

async fn call(
    st: &AppState,
    link: &Link,
    set: &AssistantSettings,
    base: &str,
    (name, input): (&str, &Value),
) -> AppResult<Value> {
    let by = By::Link {
        id: link.id,
        service: &link.service,
    };
    let mut found = Found::default();
    let done = if tables::has(name) {
        tables::run(st, link, set, base, (name, input), &mut found).await
    } else {
        tools::run(&st.db, &link.ctx, set, by, (name, input), &mut found).await
    };
    if !found.cards.is_empty() {
        let mut tx = st.db.tenant_tx(link.ctx.tenant_id).await?;
        for c in &found.cards {
            sqlx::query(
                "INSERT INTO ai_link_drafts (link_id, document_id, tenant_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
            )
            .bind(link.id)
            .bind(c.id)
            .bind(link.ctx.tenant_id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
    }
    let (text, failed) = match done {
        Ok(t) => (t, false),
        Err(t) => (t, true),
    };
    let mut content = vec![json!({ "type": "text", "text": mask::phones(&text) })];
    for c in &found.cards {
        let section = i18n::tr(if c.kind == "receipt" {
            "ai-source-receipts"
        } else {
            "ai-source-writeoffs"
        });
        let text = i18n::t!("ai-link-draft", title = c.title, section = section);
        content.push(json!({ "type": "text", "text": text }));
    }
    Ok(json!({ "content": content, "isError": failed }))
}
