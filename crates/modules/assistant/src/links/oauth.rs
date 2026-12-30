//! Вход владельца для его ИИ: OAuth 2.1 с PKCE, как требует MCP (спецификация 2025-11-25). Служба регистрируется сама,
//! владелец вводит e-mail и пароль на нашей странице и разрешает доступ, служба получает ключи — пароля она не видит.
//!
//! Регистраций сервер не хранит: `client_id` — подписанный им же список адресов возврата.

use std::collections::BTreeMap;

use axum::Json;
use axum::extract::{Form, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{Html, IntoResponse, Response};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{Duration, Utc};
use module_auth::services::{login, owner};
use platform::http::client_ip;
use platform::{AppError, AppResult, AppState};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::{CODE_MINUTES, Key, Keys, PATH, base};

/// Попыток входа с одного адреса в интернете за час и со всех за сутки. Неверный пароль ещё считает сам вход владельца.
const PER_HOUR: i64 = 60;
const PER_DAY: i64 = 10_000;
/// Столько минут действует страница согласия после входа.
const CONSENT_MINUTES: i64 = 10;
/// Адресов возврата у одной службы не больше.
const MAX_REDIRECTS: usize = 10;

const CLIENT: &str = "ai-client";
const CONSENT: &str = "ai-consent";
const CODE: &str = "ai-code";

/// Описание для службы: что защищено и где вход.
pub async fn resource(headers: HeaderMap) -> AppResult<Json<Value>> {
    let base = base(&headers)?;
    Ok(Json(json!({
        "resource": format!("{base}{PATH}"),
        "authorization_servers": [base],
        "bearer_methods_supported": ["header"],
    })))
}

pub async fn server(headers: HeaderMap) -> AppResult<Json<Value>> {
    let base = base(&headers)?;
    Ok(Json(json!({
        "issuer": base,
        "authorization_endpoint": format!("{base}/mcp/authorize"),
        "token_endpoint": format!("{base}/mcp/token"),
        "registration_endpoint": format!("{base}/mcp/register"),
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none"],
        "authorization_response_iss_parameter_supported": true,
    })))
}

/// Ошибка в виде, который ждёт служба (RFC 6749, 7591).
fn refuse(code: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({ "error": code })),
    )
        .into_response()
}

#[derive(Serialize, Deserialize)]
struct Client {
    redirects: Vec<String>,
}

#[derive(Deserialize)]
pub struct Registration {
    redirect_uris: Vec<String>,
}

async fn services(st: &AppState) -> AppResult<Option<BTreeMap<String, String>>> {
    let mut tx = st.db.system_tx().await?;
    let cfg = crate::config::links(&mut tx).await?;
    tx.commit().await?;
    Ok(cfg.enabled.then_some(cfg.services))
}

const LOCAL: [&str; 2] = ["localhost", "127.0.0.1"];

/// Служба из списка сервера по адресу возврата. Без HTTPS — только программа на самом компьютере, если она в списке.
fn service<'a>(services: &'a BTreeMap<String, String>, redirect: &str) -> Option<&'a str> {
    let url = Url::parse(redirect).ok()?;
    let host = url.host_str()?;
    let safe = url.scheme() == "https" || (url.scheme() == "http" && LOCAL.contains(&host));
    let plain = url.fragment().is_none() && url.username().is_empty() && url.password().is_none();
    services.get(host).filter(|_| safe && plain).map(String::as_str)
}

/// Тот же адрес; у программы на компьютере порт каждый раз свой (RFC 8252 §7.3).
fn same_redirect(known: &str, given: &str) -> bool {
    if known == given {
        return true;
    }
    let portless = |s: &str| {
        let mut u = Url::parse(s).ok()?;
        if u.scheme() != "http" || !LOCAL.contains(&u.host_str()?) {
            return None;
        }
        u.set_port(None).ok()?;
        Some(u)
    };
    portless(known).is_some_and(|k| portless(given) == Some(k))
}

pub async fn register(State(st): State<AppState>, Json(r): Json<Registration>) -> AppResult<Response> {
    let Some(known) = services(&st).await? else {
        return Ok(refuse("access_denied"));
    };
    let good = (1..=MAX_REDIRECTS).contains(&r.redirect_uris.len())
        && r.redirect_uris.iter().all(|u| service(&known, u).is_some());
    if !good {
        return Ok(refuse("invalid_redirect_uri"));
    }
    let client_id = st.sessions.seal(
        CLIENT,
        &Client {
            redirects: r.redirect_uris.clone(),
        },
    )?;
    let body = json!({
        "client_id": client_id,
        "redirect_uris": r.redirect_uris,
        "token_endpoint_auth_method": "none",
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
    });
    Ok((StatusCode::CREATED, [(header::CACHE_CONTROL, "no-store")], Json(body)).into_response())
}

/// С чем служба прислала владельца.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Asked {
    response_type: String,
    client_id: String,
    redirect_uri: String,
    state: Option<String>,
    code_challenge: String,
    code_challenge_method: String,
    resource: Option<String>,
}

/// Что владелец прислал со страницы: сначала e-mail и пароль, затем согласие. Поля запроса повторяются в каждой форме;
/// список их один — [`Asked::fields`].
#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Filled {
    response_type: String,
    client_id: String,
    redirect_uri: String,
    state: Option<String>,
    code_challenge: String,
    code_challenge_method: String,
    resource: Option<String>,
    email: String,
    password: String,
    consent: String,
    store: Option<Uuid>,
}

impl Filled {
    fn asked(&self) -> Asked {
        Asked {
            response_type: self.response_type.clone(),
            client_id: self.client_id.clone(),
            redirect_uri: self.redirect_uri.clone(),
            state: self.state.clone(),
            code_challenge: self.code_challenge.clone(),
            code_challenge_method: self.code_challenge_method.clone(),
            resource: self.resource.clone(),
        }
    }
}

impl Asked {
    fn fields(&self) -> Vec<(&str, &str)> {
        let mut f = vec![
            ("response_type", self.response_type.as_str()),
            ("client_id", &self.client_id),
            ("redirect_uri", &self.redirect_uri),
            ("code_challenge", &self.code_challenge),
            ("code_challenge_method", &self.code_challenge_method),
        ];
        f.extend(self.state.as_deref().map(|v| ("state", v)));
        f.extend(self.resource.as_deref().map(|v| ("resource", v)));
        f
    }

    /// Ответ службе на её адрес.
    fn back(&self, base: &str, answer: (&str, &str)) -> AppResult<String> {
        let mut url = Url::parse(&self.redirect_uri).map_err(|_| AppError::NotFound)?;
        {
            let mut q = url.query_pairs_mut();
            q.append_pair(answer.0, answer.1);
            if let Some(s) = &self.state {
                q.append_pair("state", s);
            }
            q.append_pair("iss", base);
        }
        Ok(url.into())
    }
}

/// Кому открывают доступ — или текст, почему нельзя. На непроверенный адрес возврата ответ не уходит.
async fn check(st: &AppState, a: &Asked, base: &str) -> AppResult<Result<String, &'static str>> {
    let Some(known) = services(st).await? else {
        return Ok(Err(i18n::tr("ai-link-off")));
    };
    let client = st.sessions.open::<Client>(CLIENT, &a.client_id);
    let registered = client.is_some_and(|c| c.redirects.iter().any(|r| same_redirect(r, &a.redirect_uri)));
    let ours = a
        .resource
        .as_deref()
        .is_none_or(|r| r.trim_end_matches('/') == format!("{base}{PATH}"));
    let flow = a.response_type == "code" && a.code_challenge_method == "S256" && a.code_challenge.len() == 43 && ours;
    Ok(match service(&known, &a.redirect_uri) {
        Some(name) if registered && flow => Ok(name.to_owned()),
        _ => Err(i18n::tr("ai-link-bad")),
    })
}

/// Владелец вошёл: в какие магазины он может пустить ИИ. Действует только для этого же запроса службы.
#[derive(Serialize, Deserialize)]
struct Consent {
    /// Магазин, владелец, точка.
    stores: Vec<(Uuid, Uuid, Uuid)>,
    challenge: String,
    exp: i64,
}

#[derive(Serialize, Deserialize)]
struct Code {
    key: Key,
    challenge: String,
    redirect: String,
    client: String,
}

pub async fn page(State(st): State<AppState>, headers: HeaderMap, Query(a): Query<Asked>) -> AppResult<Response> {
    let base = base(&headers)?;
    match check(&st, &a, &base).await? {
        Ok(name) => Ok(sign_in(&a, &base, &name, "", None)),
        Err(text) => Ok(stop(text)),
    }
}

pub async fn submit(State(st): State<AppState>, headers: HeaderMap, Form(f): Form<Filled>) -> AppResult<Response> {
    let base = base(&headers)?;
    let a = f.asked();
    let name = match check(&st, &a, &base).await? {
        Ok(name) => name,
        Err(text) => return Ok(stop(text)),
    };
    if !f.consent.is_empty() {
        return allow(&st, &f, &a, &base, &name).await;
    }
    let found = async {
        owner::take(&st.db, "ai", client_ip(&headers), PER_HOUR, PER_DAY).await?;
        login::owner_access(&st.db, &f.email, &f.password).await
    };
    match found.await {
        Ok(stores) => {
            let consent = st.sessions.seal(
                CONSENT,
                &Consent {
                    stores: stores
                        .iter()
                        .map(|s| (s.tenant_id, s.user_id, s.store.store_id))
                        .collect(),
                    challenge: a.code_challenge.clone(),
                    exp: (Utc::now() + Duration::minutes(CONSENT_MINUTES)).timestamp(),
                },
            )?;
            consent_page(&a, &base, &name, &consent, &stores)
        }
        Err(e @ (AppError::Validation(_) | AppError::TooMany(_))) => {
            Ok(sign_in(&a, &base, &name, &f.email, Some(&e.to_string())))
        }
        Err(e) => Err(e),
    }
}

async fn allow(st: &AppState, f: &Filled, a: &Asked, base: &str, name: &str) -> AppResult<Response> {
    let consent = st
        .sessions
        .open::<Consent>(CONSENT, &f.consent)
        .filter(|c| c.exp > Utc::now().timestamp() && c.challenge == a.code_challenge);
    let Some(consent) = consent else {
        return Ok(sign_in(a, base, name, "", Some(i18n::tr("ai-link-again"))));
    };
    let chosen = consent.stores.iter().find(|(.., store)| Some(*store) == f.store);
    let Some(&(tenant, user, store)) = chosen else {
        return Ok(sign_in(a, base, name, "", Some(i18n::tr("ai-link-again"))));
    };
    let link = super::create(&st.db, tenant, user, store, name).await?;
    let code = st.sessions.seal(
        CODE,
        &Code {
            key: Key {
                tenant,
                link,
                n: 0,
                exp: (Utc::now() + Duration::minutes(CODE_MINUTES)).timestamp(),
            },
            challenge: a.code_challenge.clone(),
            redirect: a.redirect_uri.clone(),
            client: a.client_id.clone(),
        },
    )?;
    let to = HeaderValue::from_str(&a.back(base, ("code", &code))?).map_err(|e| AppError::Internal(e.to_string()))?;
    Ok((
        StatusCode::SEE_OTHER,
        [
            (header::LOCATION, to),
            (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
            (header::REFERRER_POLICY, HeaderValue::from_static("no-referrer")),
        ],
    )
        .into_response())
}

#[derive(Default, Deserialize)]
#[serde(default)]
pub struct TokenAsk {
    grant_type: String,
    code: String,
    redirect_uri: String,
    client_id: String,
    code_verifier: String,
    refresh_token: String,
}

pub async fn token(State(st): State<AppState>, Form(t): Form<TokenAsk>) -> AppResult<Response> {
    let keys = match t.grant_type.as_str() {
        "authorization_code" => {
            let verifier = URL_SAFE_NO_PAD.encode(Sha256::digest(t.code_verifier.as_bytes()));
            let code = st.sessions.open::<Code>(CODE, &t.code).filter(|c| {
                c.key.exp > Utc::now().timestamp()
                    && c.challenge == verifier
                    && c.redirect == t.redirect_uri
                    && c.client == t.client_id
            });
            match code {
                Some(c) => super::exchange(&st, c.key.tenant, c.key.link).await?,
                None => None,
            }
        }
        "refresh_token" => super::refresh(&st, &t.refresh_token).await?,
        _ => return Ok(refuse("unsupported_grant_type")),
    };
    let Some(Keys { access, refresh }) = keys else {
        return Ok(refuse("invalid_grant"));
    };
    let body = json!({
        "access_token": access,
        "token_type": "Bearer",
        "expires_in": super::ACCESS_MINUTES * 60,
        "refresh_token": refresh,
    });
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(body)).into_response())
}

pub(super) fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// `form-action` не задан: браузер проверяет им и переходы после формы, а куда служба ведёт дальше, мы не знаем.
const CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'";

pub(super) fn html(status: StatusCode, title: &str, body: &str) -> Response {
    let page = include_str!("page.html")
        .replace("{lang}", i18n::current().code())
        .replace("{title}", &escape(title))
        .replace("{body}", body);
    let mut r = (status, Html(page)).into_response();
    let h = r.headers_mut();
    for (k, v) in [
        (header::CACHE_CONTROL, "no-store"),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::X_FRAME_OPTIONS, "DENY"),
        (header::CONTENT_SECURITY_POLICY, CSP),
    ] {
        h.insert(k, HeaderValue::from_static(v));
    }
    r
}

fn stop(text: &str) -> Response {
    let body = format!(r#"<p role="alert">{}</p>"#, escape(text));
    html(StatusCode::BAD_REQUEST, i18n::tr("ai-link-title"), &body)
}

fn hidden(fields: &[(&str, &str)]) -> String {
    fields
        .iter()
        .map(|(k, v)| format!(r#"<input type="hidden" name="{k}" value="{}">"#, escape(v)))
        .collect()
}

/// Кому открывают доступ: название и адрес, куда вернётся ответ.
fn whom(a: &Asked, name: &str) -> String {
    let host = Url::parse(&a.redirect_uri)
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .unwrap_or_default();
    format!("<p>{}</p>", escape(&i18n::t!("ai-link-whom", name = name, host = host)))
}

fn sign_in(a: &Asked, base: &str, name: &str, email: &str, error: Option<&str>) -> Response {
    let error = error.map_or(String::new(), |e| {
        format!(r#"<p class="error" role="alert">{}</p>"#, escape(e))
    });
    let body = format!(
        r#"{}{error}<form method="post" action="{base}/mcp/authorize">{}
<label>{}<input type="email" name="email" value="{}" autocomplete="username" required autofocus></label>
<label>{}<input type="password" name="password" autocomplete="current-password" required></label>
<button>{}</button></form>"#,
        whom(a, name),
        hidden(&a.fields()),
        i18n::tr("ai-link-email"),
        escape(email),
        i18n::tr("ai-link-password"),
        i18n::tr("ai-link-next"),
    );
    html(StatusCode::OK, i18n::tr("ai-link-title"), &body)
}

fn consent_page(
    a: &Asked,
    base: &str,
    name: &str,
    consent: &str,
    stores: &[login::OwnerAccess],
) -> AppResult<Response> {
    let choice: String = stores
        .iter()
        .enumerate()
        .map(|(i, s)| {
            format!(
                r#"<label class="store"><input type="radio" name="store" value="{}" required{}>{}</label>"#,
                s.store.store_id,
                if i == 0 { " checked" } else { "" },
                escape(
                    &[s.store.name.as_str(), &s.store.city]
                        .map(str::trim)
                        .into_iter()
                        .filter(|x| !x.is_empty())
                        .collect::<Vec<_>>()
                        .join(", ")
                ),
            )
        })
        .collect();
    let list = |items: [&str; 2]| -> String { items.iter().map(|t| format!("<li>{t}</li>")).collect() };
    let mut fields = a.fields();
    fields.push(("consent", consent));
    let body = format!(
        r#"{}<form method="post" action="{base}/mcp/authorize">{}
<fieldset><legend>{}</legend>{choice}</fieldset>
<h2>{}</h2><ul>{}</ul><h2>{}</h2><ul>{}</ul>
<p>{}</p>
<button>{}</button><a href="{}">{}</a></form>"#,
        whom(a, name),
        hidden(&fields),
        i18n::tr("ai-link-store"),
        i18n::tr("ai-link-can"),
        list([i18n::tr("ai-link-can-read"), i18n::tr("ai-link-can-draft")]),
        i18n::tr("ai-link-cannot"),
        list([i18n::tr("ai-link-cannot-post"), i18n::tr("ai-link-cannot-people")]),
        escape(&i18n::t!("ai-link-abroad", name = name)),
        i18n::tr("ai-link-allow"),
        escape(&a.back(base, ("error", "access_denied"))?),
        i18n::tr("ai-link-deny"),
    );
    Ok(html(StatusCode::OK, i18n::tr("ai-link-title"), &body))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_listed_services_over_https() {
        let known: BTreeMap<String, String> = [("claude.ai", "Claude"), ("localhost", "Программа")]
            .map(|(k, v)| (k.into(), v.into()))
            .into();
        assert_eq!(
            service(&known, "https://claude.ai/api/mcp/auth_callback"),
            Some("Claude")
        );
        assert_eq!(service(&known, "http://localhost:3118/callback"), Some("Программа"));
        for bad in [
            "http://claude.ai/x",
            "https://claude.ai.evil.test/x",
            "https://claude.ai@evil.test/x",
            "https://user@claude.ai/x",
            "https://claude.ai/x#y",
            "http://127.0.0.1/x",
            "javascript:alert(1)",
        ] {
            assert_eq!(service(&known, bad), None, "{bad}");
        }
    }

    #[test]
    fn port_is_ignored_only_on_this_computer() {
        assert!(same_redirect(
            "http://localhost/callback",
            "http://localhost:3118/callback"
        ));
        assert!(!same_redirect(
            "http://localhost/callback",
            "http://localhost:3118/other"
        ));
        assert!(!same_redirect("https://claude.ai/a", "https://claude.ai:444/a"));
    }
}
