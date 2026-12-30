//! ПК: сотрудники, роли, PIN-коды и «PIN и защита» меняются на сервере учёта, под входом самого сотрудника. Запрос с
//! экрана уходит туда как есть, ответ возвращается на экран, изменённые строки сразу приходят обменом. Без связи —
//! отказ с объяснением; касса, вход и подтверждения без связи работают по полученным данным.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::body::{Body, Bytes};
use axum::extract::{Request, State};
use axum::http::{Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use chrono::Utc;
use contracts::api::{AskView, BadgeLoginRequest, Confirmation, LoginResponse, PinLoginRequest};
use platform::session::SessionKeys;
use platform::{AppError, AppResult};
use sqlx::PgPool;
use tokio::sync::{Mutex, OnceCell};

use crate::local::{HttpUpstream, upstream_of};
use crate::net::Net;

/// Тело запроса: карточка сотрудника, роль с правами.
const MAX_BODY: usize = 1024 * 1024;
/// Дольше сессия не действует и на сервере.
const KEEP: Duration = Duration::from_secs(12 * 3600);

/// Меняет ли `POST` по этому пути (после `/api/v1`) сотрудников, роли, PIN-коды, пароль владельца, защиту магазина или
/// чужое устройство.
pub fn is_account_change(path: &str) -> bool {
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    matches!(
        parts.as_slice(),
        ["auth", "pin" | "password", "change"]
            | ["auth", "devices", _, "unlink"]
            | ["auth", "security" | "roles"]
            | ["auth", "devices", _, "owner" | "till"]
            | ["auth", "devices", "codes"]
            | ["auth", "devices", "codes", _, "cancel"]
            | ["auth", "roles", _]
            | ["auth", "roles", _, "name" | "delete"]
            | ["staff", "employees" | "badges"]
            | ["assistant", "links", _, "revoke"]
            | ["staff", "employees", _]
            | ["staff", "employees", _, "pin" | "close" | "open" | "rights"]
    )
}

/// Сессия сотрудника на сервере учёта; пусто — при входе её не получили (не было связи).
type Session = Arc<OnceCell<Option<String>>>;

pub(crate) struct Accounts {
    owner: PgPool,
    net: Net,
    /// Ключ сессий этого компьютера: по нему видно, кто на нём работает.
    keys: SessionKeys,
    /// Сессия на ПК → сессия на сервере учёта. Только в памяти: PIN-код не хранится нигде.
    sessions: Mutex<HashMap<String, (Instant, Session)>>,
}

impl Accounts {
    pub(crate) fn new(owner: PgPool, net: Net, keys: SessionKeys) -> Arc<Accounts> {
        Arc::new(Accounts {
            owner,
            net,
            keys,
            sessions: Mutex::default(),
        })
    }

    async fn upstream(&self) -> AppResult<HttpUpstream> {
        upstream_of(&self.owner, &self.net).await?.ok_or_else(offline)
    }

    /// Тот же вход на сервере учёта.
    async fn sign_in(&self, given: &Confirmation) -> AppResult<String> {
        let up = self.upstream().await?;
        let r = up.exchange(up.post("auth/login/computer").json(given)).await?;
        if !r.status().is_success() {
            return Err(AppError::Internal(format!("сервер ответил {}", r.status())));
        }
        let r: LoginResponse = r.json().await.map_err(|e| AppError::Internal(e.to_string()))?;
        Ok(r.session_token)
    }

    /// Сотрудник вошёл на ПК: войти за него и на сервере учёта. В фоне — вход на ПК связи не ждёт.
    async fn remember(self: &Arc<Self>, token: String, given: Confirmation) {
        let session = Session::default();
        {
            let mut all = self.sessions.lock().await;
            all.retain(|_, (at, _)| at.elapsed() < KEEP);
            all.insert(token, (Instant::now(), session.clone()));
        }
        let me = self.clone();
        tokio::spawn(async move {
            session
                .get_or_init(|| async {
                    me.sign_in(&given)
                        .await
                        .inspect_err(|e| tracing::info!(error = %e, "sync: вход на сервере учёта не выполнен"))
                        .ok()
                })
                .await;
        });
    }

    /// Сессия на сервере учёта; вход ещё идёт — подождать его.
    async fn session(&self, token: &str) -> Option<String> {
        let session = self.sessions.lock().await.get(token).map(|(_, s)| s.clone())?;
        // Вход начат раньше, чем компьютер узнал свою сессию; его предел ожидания — в `HttpUpstream`.
        for _ in 0..200 {
            if let Some(done) = session.get() {
                return done.clone();
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        None
    }

    async fn change(&self, path: &str, token: &str, body: Bytes) -> AppResult<Response> {
        if self.net.is_pin_free() {
            return Err(AppError::Validation(i18n::tr("accounts-pin-free").into()));
        }
        let up = self.upstream().await?;
        let Some(session) = self.session(token).await else {
            // Связь есть — помешал вход без неё; нет — дело в связи.
            crate::local::Upstream::ping(&up).await.map_err(|_| offline())?;
            return Err(AppError::Validation(i18n::tr("accounts-sign-in-again").into()));
        };
        if path.starts_with("auth/devices/") {
            // Владельца не меняют при открытой смене: открытая здесь только что должна быть уже на сервере.
            crate::local::exchange(&self.owner, &up).await.map_err(|_| offline())?;
        }
        let req = up
            .post(path)
            .header("content-type", "application/json")
            .bearer_auth(session)
            .body(body);
        let r = up.exchange(req).await.map_err(|e| {
            tracing::info!(error = %e, "sync: правка сотрудников не передана");
            offline()
        })?;
        let status = StatusCode::from_u16(r.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        // Прокси перед сервером: сам сервер не отвечает.
        if (502..=504).contains(&status.as_u16()) {
            return Err(offline());
        }
        let mut out = Response::builder().status(status);
        if let Some(t) = r.headers().get("content-type") {
            out = out.header(header::CONTENT_TYPE, t.as_bytes());
        }
        let answer = r.bytes().await.map_err(|e| AppError::Internal(e.to_string()))?;
        if status.is_success()
            && let Err(e) = crate::pull::pull_all(&self.owner, &up).await
        {
            // Изменения уже на сервере: придут следующим обменом.
            tracing::info!(error = %e, "sync: правка сотрудников ещё не получена");
        }
        out.body(Body::from(answer))
            .map_err(|e| AppError::Internal(e.to_string()))
    }
}

fn offline() -> AppError {
    AppError::Validation(i18n::tr("accounts-offline").into())
}

/// Запрос разрешения (ADR-0121) идёт на сервер учёта. Спрашивает компьютер — за сотрудника, который на нём работает: вход
/// мог быть без связи (замечание 1301). Отвечают только под входом самого сотрудника.
fn is_ask(path: &str) -> bool {
    path == "auth/asks" || path.starts_with("auth/asks/")
}

impl Accounts {
    async fn ask(&self, req: Request, path: &str, next: Next) -> AppResult<Response> {
        let offline = || AppError::Validation(i18n::tr("ask-offline").into());
        let up = self.upstream().await.map_err(|_| offline())?;
        let token = session_of(req.headers()).ok_or(AppError::Unauthorized)?.to_owned();
        let user = self.keys.verify(&token, Utc::now())?.user_id;
        let (mut head, body) = req.into_parts();
        let get = head.method == Method::GET;
        let sent = if path.ends_with("/answer") {
            if self.net.is_pin_free() {
                return Err(AppError::Validation(i18n::tr("ask-pin-free").into()));
            }
            let Some(session) = self.session(&token).await else {
                crate::local::Upstream::ping(&up).await.map_err(|_| offline())?;
                return Err(AppError::Validation(i18n::tr("ask-sign-in-again").into()));
            };
            up.post(path).bearer_auth(session)
        } else {
            let own = path.replacen("auth/", &format!("auth/computer/{user}/"), 1);
            if get { up.get(&own) } else { up.post(&own) }
        };
        let sent = if get {
            sent
        } else {
            sent.header("content-type", "application/json").body(read(body).await?)
        };
        let r = up.exchange(sent).await.map_err(|_| offline())?;
        let status = StatusCode::from_u16(r.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        if (502..=504).contains(&status.as_u16()) {
            return Err(offline());
        }
        let answer = r.bytes().await.map_err(|_| offline())?;
        if get && status.is_success() {
            let v: AskView = serde_json::from_slice(&answer).map_err(|e| AppError::Internal(e.to_string()))?;
            // Действие проводит этот компьютер: ответ сохраняет маршрут — под входом сотрудника.
            head.extensions.insert(v);
            return Ok(next.run(Request::from_parts(head, Body::empty())).await);
        }
        Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(answer))
            .map_err(|e| AppError::Internal(e.to_string()))
    }
}

/// Что знает только сервер учёта: когда устройства были на связи, какой ИИ подключён. `None` — ответит сам компьютер.
async fn from_server(st: &Accounts, path: &str, token: Option<&str>) -> Option<Response> {
    let up = st.upstream().await.ok()?;
    let session = st.session(token?).await?;
    let r = up.exchange(up.get(path).bearer_auth(session)).await.ok()?;
    if !r.status().is_success() {
        return None;
    }
    Some(axum::Json(r.json::<serde_json::Value>().await.ok()?).into_response())
}

fn session_of(headers: &axum::http::HeaderMap) -> Option<&str> {
    headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
}

/// Чем вошли, если это запрос входа.
fn login_of(path: &str, body: &[u8]) -> Option<Confirmation> {
    match path {
        "auth/login/pin" => {
            let r: PinLoginRequest = serde_json::from_slice(body).ok()?;
            Some(Confirmation::Pin {
                pin: r.pin,
                user_id: Some(r.user_id),
            })
        }
        "auth/login/badge" => {
            let r: BadgeLoginRequest = serde_json::from_slice(body).ok()?;
            Some(Confirmation::Badge { code: r.code })
        }
        _ => None,
    }
}

async fn read(body: Body) -> AppResult<Bytes> {
    axum::body::to_bytes(body, MAX_BODY)
        .await
        .map_err(|e| AppError::Validation(e.to_string()))
}

/// Слой над маршрутами сервера ПК.
pub(crate) async fn layer(State(st): State<Arc<Accounts>>, req: Request, next: Next) -> Response {
    let path = req.uri().path().strip_prefix("/api/v1/").unwrap_or_default().to_owned();
    if req.method() == Method::GET && matches!(path.as_str(), "auth/devices" | "assistant/links") {
        return match from_server(&st, &path, session_of(req.headers())).await {
            Some(r) => r,
            None => next.run(req).await,
        };
    }
    if is_ask(&path) {
        return st
            .ask(req, &path, next)
            .await
            .unwrap_or_else(IntoResponse::into_response);
    }
    let login = matches!(path.as_str(), "auth/login/pin" | "auth/login/badge");
    if req.method() != Method::POST || !(login || is_account_change(&path)) {
        return next.run(req).await;
    }
    handle(&st, &path, login, req, next)
        .await
        .unwrap_or_else(IntoResponse::into_response)
}

async fn handle(st: &Arc<Accounts>, path: &str, login: bool, req: Request, next: Next) -> AppResult<Response> {
    let (head, body) = req.into_parts();
    let body = read(body).await?;
    if !login {
        let token = session_of(&head.headers).ok_or(AppError::Unauthorized)?;
        return st.change(path, token, body).await;
    }
    let given = login_of(path, &body);
    let r = next.run(Request::from_parts(head, Body::from(body))).await;
    if !r.status().is_success() || st.net.is_pin_free() {
        return Ok(r);
    }
    let (head, body) = r.into_parts();
    let body = read(body).await?;
    if let (Some(given), Ok(done)) = (given, serde_json::from_slice::<LoginResponse>(&body)) {
        st.remember(done.session_token, given).await;
    }
    Ok(Response::from_parts(head, Body::from(body)))
}

#[cfg(test)]
mod tests {
    use super::is_account_change;

    /// Новый маршрут, который что-то меняет у сотрудников или ролей, должен попасть в один из списков.
    #[test]
    fn every_account_route_is_listed() {
        // Меняют не учётные записи: регистрация и вход, Face ID (только на сервере учёта), подтверждения. Запросы
        // разрешения уходят на сервер учёта своим путём (`is_ask`).
        const OTHER: [&str; 20] = [
            "/devices/register",
            "/devices/register/stores",
            "/devices/register/people",
            "/devices/unlink",
            "/login/pin",
            "/login/badge",
            "/login/computer",
            "/logout/{kind}",
            "/login/face/start",
            "/login/face",
            "/face/start",
            "/face",
            "/face/off",
            "/confirm/face/start",
            "/confirm/face",
            "/asks",
            "/asks/{id}/cancel",
            "/asks/{id}/answer",
            "/computer/{user}/asks",
            "/computer/{user}/asks/{id}/cancel",
        ];
        let routes = module_auth::routes();
        for r in routes.specs().iter().filter(|r| r.method == "POST") {
            let listed = is_account_change(&format!("/auth{}", r.path));
            assert!(
                listed != OTHER.contains(&r.path.as_str()),
                "маршрут {} — учётные записи или нет?",
                r.path
            );
        }
    }

    #[test]
    fn staff_and_payroll_paths() {
        assert!(is_account_change("/staff/employees/1/pin"));
        assert!(is_account_change("/staff/employees/1/rights"));
        assert!(is_account_change("staff/employees"));
        assert!(!is_account_change("/staff/employees/1/schemes"));
        assert!(!is_account_change("/staff/payroll/entries"));
    }
}
