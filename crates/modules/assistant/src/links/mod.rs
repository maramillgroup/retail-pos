//! Свой ИИ владельца (ADR-0130): Claude, ChatGPT и другие службы подключаются к серверу учёта по MCP и работают теми же
//! инструментами, что и Помощник, — чтение и черновики, с правами владельца. За ИИ платит сам владелец своей подпиской.
//!
//! Подключение — строка `ai_links`. Ключи доступа подписаны сервером и в базе не хранятся: в ней только номер
//! действующего ключа обновления, поэтому отозванное подключение перестаёт работать сразу.

mod mcp;
mod oauth;
mod tables;

use axum::Router;
use axum::http::{HeaderMap, header};
use axum::routing::{get, post};
use chrono::{DateTime, Duration, Utc};
use contracts::assistant::{AiLink, AiLinks};
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, AppState, Ctx, Db};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

/// Адрес, который владелец вставляет в свой ИИ.
const PATH: &str = "/mcp";
/// Сколько действуют код после согласия владельца, ключ доступа и ключ обновления: им служба продлевает доступ сама.
const CODE_MINUTES: i64 = 5;
const ACCESS_MINUTES: i64 = 60;
const REFRESH_DAYS: i64 = 90;
/// Ответ с новым ключом мог не дойти: прежний ключ обновления столько ещё годится.
const GRACE_MINUTES: i64 = 2;

/// Метка маршрутов сервера учёта: у сервера ПК подключений нет, о них он спрашивает сервер учёта.
#[derive(Clone, Copy)]
pub struct Here;

/// Маршруты вне `/api/v1`: их адреса задают MCP и OAuth. Доступ проверяют сами: вход — по паролю владельца, работа — по
/// ключу подключения.
pub fn router() -> Router<AppState> {
    Router::new()
        .route(PATH, post(mcp::handle))
        .route("/.well-known/oauth-protected-resource", get(oauth::resource))
        .route("/.well-known/oauth-protected-resource/mcp", get(oauth::resource))
        .route("/.well-known/oauth-authorization-server", get(oauth::server))
        .route("/mcp/register", post(oauth::register))
        .route("/mcp/authorize", get(oauth::page).post(oauth::submit))
        .route("/mcp/token", post(oauth::token))
        .route("/mcp/table/{key}", get(tables::page).post(tables::upload))
}

/// Адрес сервера, как его видит обратившийся: в программе и репозитории его нет (ADR-0024). Снаружи — всегда HTTPS.
fn base(headers: &HeaderMap) -> AppResult<String> {
    let host = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .filter(|h| !h.is_empty() && h.chars().all(|c| c.is_ascii_alphanumeric() || ".-:".contains(c)))
        .ok_or(AppError::NotFound)?;
    let local = ["localhost", "127.0.0.1"].contains(&host.split(':').next().unwrap_or_default());
    Ok(format!("{}://{host}", if local { "http" } else { "https" }))
}

/// Ключ подключения. `n` — номер ключа обновления; у кода и ключа доступа не проверяется.
#[derive(Serialize, Deserialize)]
struct Key {
    tenant: Uuid,
    link: Uuid,
    n: i32,
    exp: i64,
}

const ACCESS: &str = "ai-access";
const REFRESH: &str = "ai-refresh";

/// Пара ключей для службы.
struct Keys {
    access: String,
    refresh: String,
}

fn keys(st: &AppState, tenant: Uuid, link: Uuid, n: i32) -> AppResult<Keys> {
    let now = Utc::now();
    let key = |n, term: Duration| Key {
        tenant,
        link,
        n,
        exp: (now + term).timestamp(),
    };
    Ok(Keys {
        access: st.sessions.seal(ACCESS, &key(0, Duration::minutes(ACCESS_MINUTES)))?,
        refresh: st.sessions.seal(REFRESH, &key(n, Duration::days(REFRESH_DAYS)))?,
    })
}

fn opened(st: &AppState, purpose: &str, key: &str) -> Option<Key> {
    st.sessions
        .open::<Key>(purpose, key)
        .filter(|k| k.exp > Utc::now().timestamp())
}

/// Владелец разрешил доступ. Подключение начнёт действовать, когда служба обменяет код на ключи.
async fn create(db: &Db, tenant: Uuid, user: Uuid, store: Uuid, service: &str) -> AppResult<Uuid> {
    let id = Uuid::now_v7();
    let mut tx = db.tenant_tx(tenant).await?;
    sqlx::query("DELETE FROM ai_links WHERE generation = 0 AND created_at < now() - interval '1 day'")
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO ai_links (id, tenant_id, store_id, user_id, service) VALUES ($1, $2, $3, $4, $5)")
        .bind(id)
        .bind(tenant)
        .bind(store)
        .bind(user)
        .bind(service)
        .execute(&mut *tx)
        .await?;
    log(&mut tx, tenant, (user, None), id, Action::Create, service).await?;
    tx.commit().await?;
    Ok(id)
}

async fn log(
    conn: &mut sqlx::PgConnection,
    tenant_id: Uuid,
    (user, device_id): (Uuid, Option<Uuid>),
    id: Uuid,
    action: Action,
    service: &str,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id,
            user_id: Some(user),
            device_id,
            entity: "ai_links",
            entity_id: id,
            action,
            confirmed_by: Confirmed::None,
            diff: Some(json!({ "service": service })),
            comment: None,
        },
    )
    .await
}

/// Код обменивают один раз. Обменяли второй — код перехвачен, и подключение закрывается целиком.
async fn exchange(st: &AppState, tenant: Uuid, link: Uuid) -> AppResult<Option<Keys>> {
    let mut tx = st.db.tenant_tx(tenant).await?;
    let first = sqlx::query(
        "UPDATE ai_links SET generation = 1, rotated_at = now()
         WHERE id = $1 AND generation = 0 AND revoked_at IS NULL",
    )
    .bind(link)
    .execute(&mut *tx)
    .await?
    .rows_affected()
        == 1;
    if !first {
        close(&mut tx, link).await?;
    }
    tx.commit().await?;
    if first {
        keys(st, tenant, link, 1).map(Some)
    } else {
        Ok(None)
    }
}

/// Новые ключи по ключу обновления. Пришёл давно заменённый — им воспользовался кто-то ещё, подключение закрывается.
async fn refresh(st: &AppState, key: &str) -> AppResult<Option<Keys>> {
    let Some(k) = opened(st, REFRESH, key) else {
        return Ok(None);
    };
    let mut tx = st.db.tenant_tx(k.tenant).await?;
    let row: Option<(i32, bool, Uuid)> = sqlx::query_as(
        "SELECT generation, rotated_at > now() - make_interval(mins => $2), user_id FROM ai_links
         WHERE id = $1 AND revoked_at IS NULL FOR UPDATE",
    )
    .bind(k.link)
    .bind(i32::try_from(GRACE_MINUTES).unwrap_or_default())
    .fetch_optional(&mut *tx)
    .await?;
    let Some((current, fresh, user)) = row else {
        return Ok(None);
    };
    let n = if k.n == current {
        let next = current.saturating_add(1);
        sqlx::query("UPDATE ai_links SET generation = $2, rotated_at = now() WHERE id = $1")
            .bind(k.link)
            .bind(next)
            .execute(&mut *tx)
            .await?;
        next
    } else if fresh && k.n.saturating_add(1) == current {
        current
    } else {
        close(&mut tx, k.link).await?;
        tx.commit().await?;
        return Ok(None);
    };
    tx.commit().await?;
    match st.auth.granted(&st.db, k.tenant, user).await {
        Ok(_) => keys(st, k.tenant, k.link, n).map(Some),
        Err(AppError::Unauthorized) => Ok(None),
        Err(e) => Err(e),
    }
}

async fn close(conn: &mut sqlx::PgConnection, id: Uuid) -> AppResult<Option<String>> {
    Ok(sqlx::query_scalar(
        "UPDATE ai_links SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING service",
    )
    .bind(id)
    .fetch_optional(conn)
    .await?)
}

/// Подключение, от которого пришёл запрос: права владельца читаются заново на каждый запрос.
struct Link {
    id: Uuid,
    service: String,
    ctx: Ctx,
}

async fn authorize(st: &AppState, key: &str) -> AppResult<Link> {
    let k = opened(st, ACCESS, key).ok_or(AppError::Unauthorized)?;
    link(st, k.tenant, k.link).await
}

/// Действующее подключение и права владельца на сейчас.
async fn link(st: &AppState, tenant: Uuid, id: Uuid) -> AppResult<Link> {
    let mut tx = st.db.tenant_tx(tenant).await?;
    if !crate::config::links(&mut tx).await?.enabled {
        return Err(AppError::Unauthorized);
    }
    let (store, user, service, stale): (Uuid, Uuid, String, bool) = sqlx::query_as(
        "SELECT store_id, user_id, service, coalesce(last_used_at < now() - interval '1 minute', true)
         FROM ai_links WHERE id = $1 AND revoked_at IS NULL",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::Unauthorized)?;
    if stale {
        sqlx::query("UPDATE ai_links SET last_used_at = now() WHERE id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    let granted = st.auth.granted(&st.db, tenant, user).await?;
    Ok(Link {
        id,
        service,
        ctx: Ctx {
            tenant_id: tenant,
            store_id: Some(store),
            device_id: None,
            user_id: Some(user),
            granted,
            pin_free: false,
        },
    })
}

/// Строка списка: id, служба, когда подключили и когда ИИ обращался последний раз.
type Row = (Uuid, String, DateTime<Utc>, Option<DateTime<Utc>>);

/// «Настройки › Помощник»: адрес и подключённые ИИ этого магазина. `here` — нет у сервера ПК: связи с сервером учёта нет.
pub async fn list(db: &Db, ctx: &Ctx, headers: &HeaderMap, here: bool) -> AppResult<AiLinks> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let on = here && crate::config::links(&mut tx).await?.enabled;
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id, service, created_at, last_used_at FROM ai_links
         WHERE store_id = $1 AND revoked_at IS NULL AND generation > 0
           AND rotated_at > now() - make_interval(days => $2)
         ORDER BY created_at DESC",
    )
    .bind(ctx.store()?)
    .bind(i32::try_from(REFRESH_DAYS).unwrap_or_default())
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(AiLinks {
        online: here,
        url: if on {
            Some(format!("{}{PATH}", base(headers)?))
        } else {
            None
        },
        links: rows
            .into_iter()
            .map(|(id, service, at, used)| AiLink {
                id,
                service,
                created_at: at.to_rfc3339(),
                last_used_at: used.map(|t| t.to_rfc3339()),
            })
            .collect(),
    })
}

pub async fn revoke(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<()> {
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let service = close(&mut tx, id).await?.ok_or(AppError::NotFound)?;
    log(
        &mut tx,
        ctx.tenant_id,
        (by, ctx.device_id),
        id,
        Action::Delete,
        &service,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
