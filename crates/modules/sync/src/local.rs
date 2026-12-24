//! ПК: связь базы ПК с сервером учёта, отправка журнала изменений, состояние связи (ADR-0044 п. 1).
//! Работает под ролью-владельцем базы ПК: её запросы не пишутся в журнал (журнал пишут только подключения сервера ПК
//! с `retail.node = 'local'`).

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use axum::extract::State;
use axum::{Extension, Json, Router};
use contracts::sync::{
    BootstrapInput, LocalStatus, OfflineTest, Presence, PresenceInput, PushInput, PushResult, Snapshot, SyncRow,
};
use module_core::links;
use platform::http::{BoxFuture, DEVICE_HEADER};
use platform::{Access, AppError, AppResult, AppState, Ctx, Routes};
use serde_json::Value;
use sqlx::{PgConnection, PgPool, Row};
use uuid::Uuid;

use crate::net::Net;
use crate::tables;

/// Строк в одном пакете отправки.
pub const BATCH: i64 = 500;
/// Связь считается живой, если сервер отвечал не позже этого.
pub const ONLINE_WINDOW_SECS: i64 = 30;

/// Сервер учёта, с которым связана база ПК.
pub trait Upstream: Send + Sync {
    fn snapshot(&self) -> BoxFuture<'_, AppResult<Snapshot>>;
    fn push<'a>(&'a self, batch: &'a PushInput) -> BoxFuture<'a, AppResult<PushResult>>;
    /// Проверка связи, когда отправлять нечего.
    fn ping(&self) -> BoxFuture<'_, AppResult<()>>;
    /// Сообщить о себе и узнать о других компьютерах магазина (ADR-0062).
    fn presence<'a>(&'a self, me: &'a PresenceInput) -> BoxFuture<'a, AppResult<Vec<Presence>>>;
}

/// Сервер учёта по HTTP: адрес (`https://…`) и токен этого компьютера.
pub struct HttpUpstream {
    base: String,
    token: String,
    client: reqwest::Client,
    net: Net,
}

impl HttpUpstream {
    pub fn new(base: &str, token: &str, net: &Net) -> AppResult<HttpUpstream> {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(60))
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|e| AppError::Internal(e.to_string()))?;
        Ok(HttpUpstream {
            base: base.trim_end_matches('/').to_owned(),
            token: token.to_owned(),
            client,
            net: net.clone(),
        })
    }

    /// Запрос модуля к серверу учёта: `path` — после `/api/v1/`.
    pub fn get(&self, path: &str) -> reqwest::RequestBuilder {
        self.client.get(format!("{}/api/v1/{path}", self.base))
    }

    pub fn post(&self, path: &str) -> reqwest::RequestBuilder {
        self.client.post(format!("{}/api/v1/{path}", self.base))
    }

    /// Ответ сервера учёта на запрос модуля; `None` — связи нет. Ответ с ошибкой — ошибка.
    pub async fn fetch<T: serde::de::DeserializeOwned>(&self, req: reqwest::RequestBuilder) -> AppResult<Option<T>> {
        if self.net.blocks(&self.base) {
            return Ok(None);
        }
        let r = match req.header(DEVICE_HEADER, &self.token).send().await {
            Ok(r) => r,
            Err(e) => {
                tracing::info!(error = %e, "sync: нет связи с сервером");
                return Ok(None);
            }
        };
        let status = r.status().as_u16();
        // Прокси перед сервером: сам сервер не отвечает.
        if (502..=504).contains(&status) {
            return Ok(None);
        }
        if !r.status().is_success() {
            return Err(AppError::Internal(format!("сервер ответил {status}")));
        }
        r.json().await.map(Some).map_err(|e| AppError::Internal(e.to_string()))
    }

    /// Обмен журналом изменений с сервером учёта.
    async fn send(&self, req: reqwest::RequestBuilder) -> AppResult<reqwest::Response> {
        if self.net.blocks(&self.base) {
            return Err(AppError::Internal("нет связи с сервером: выход в сеть закрыт".into()));
        }
        let r = req
            .header(DEVICE_HEADER, &self.token)
            .send()
            .await
            .map_err(|e| AppError::Internal(format!("нет связи с сервером: {e}")))?;
        if !r.status().is_success() {
            let code = r.status().as_u16();
            let text = r.text().await.unwrap_or_default();
            return Err(AppError::Internal(format!("сервер ответил {code}: {text}")));
        }
        Ok(r)
    }
}

impl Upstream for HttpUpstream {
    fn snapshot(&self) -> BoxFuture<'_, AppResult<Snapshot>> {
        Box::pin(async move {
            let r = self
                .send(self.client.get(format!("{}/api/v1/sync/snapshot", self.base)))
                .await?;
            r.json().await.map_err(|e| AppError::Internal(e.to_string()))
        })
    }
    fn push<'a>(&'a self, batch: &'a PushInput) -> BoxFuture<'a, AppResult<PushResult>> {
        Box::pin(async move {
            let r = self
                .send(self.client.post(format!("{}/api/v1/sync/push", self.base)).json(batch))
                .await?;
            r.json().await.map_err(|e| AppError::Internal(e.to_string()))
        })
    }
    fn ping(&self) -> BoxFuture<'_, AppResult<()>> {
        Box::pin(async move {
            let r = self
                .send(self.client.get(format!("{}/api/v1/core/health", self.base)))
                .await?;
            // Прежний сервер о себе не сообщает — считается рабочим.
            let health: Value = r.json().await.unwrap_or_default();
            let dev = health.get("dev").and_then(Value::as_bool).unwrap_or(false);
            if let Err(e) = self.net.learn(&self.base, dev) {
                tracing::warn!(error = %e, "sync: вид сервера не записан");
            }
            Ok(())
        })
    }
    fn presence<'a>(&'a self, me: &'a PresenceInput) -> BoxFuture<'a, AppResult<Vec<Presence>>> {
        Box::pin(async move {
            let r = self
                .send(self.client.post(format!("{}/api/v1/sync/presence", self.base)).json(me))
                .await?;
            r.json().await.map_err(|e| AppError::Internal(e.to_string()))
        })
    }
}

/// Порядок таблиц для загрузки: сначала те, на которые ссылаются.
async fn load_order(conn: &mut PgConnection, names: &[String]) -> AppResult<Vec<String>> {
    let edges: Vec<(String, String)> = sqlx::query(
        "SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent
         FROM pg_constraint WHERE contype = 'f' AND conrelid <> confrelid",
    )
    .fetch_all(&mut *conn)
    .await?
    .iter()
    .map(|r| (r.get::<String, _>("child"), r.get::<String, _>("parent")))
    .collect();
    let set: HashSet<&String> = names.iter().collect();
    let mut deps: HashMap<&String, HashSet<&String>> = names.iter().map(|n| (n, HashSet::new())).collect();
    for (c, p) in &edges {
        if set.contains(c)
            && set.contains(p)
            && let Some(d) = deps.get_mut(c)
        {
            d.insert(p);
        }
    }
    let mut out: Vec<String> = Vec::new();
    while out.len() < names.len() {
        let before = out.len();
        for n in names {
            if out.contains(n) {
                continue;
            }
            if deps.get(n).is_some_and(|d| d.iter().all(|p| out.contains(p))) {
                out.push(n.clone());
            }
        }
        if out.len() == before {
            return Err(AppError::Internal("кольцо внешних ключей между таблицами".into()));
        }
    }
    Ok(out)
}

/// Колонки, которыми таблица ссылается сама на себя (исходный чек, исходная строка, родительский документ), и колонки,
/// на которые они ссылаются.
async fn self_refs(conn: &mut PgConnection, name: &str) -> AppResult<Vec<(String, String)>> {
    Ok(sqlx::query(
        "SELECT a.attname::text AS child, p.attname::text AS parent FROM pg_constraint c
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         JOIN pg_attribute p ON p.attrelid = c.confrelid AND p.attnum = c.confkey[1]
         WHERE c.contype = 'f' AND c.conrelid = c.confrelid AND c.conrelid = $1::regclass",
    )
    .bind(name)
    .fetch_all(conn)
    .await?
    .iter()
    .map(|r| (r.get("child"), r.get("parent")))
    .collect())
}

/// Строки, на которые ссылаются другие строки той же таблицы, — раньше них. По ключу этого не узнать: id чека создаёт
/// окно программы, и он случайный.
fn parents_first<'a>(rows: Vec<&'a Value>, refs: &[(String, String)]) -> Vec<&'a Value> {
    let mut out = Vec::with_capacity(rows.len());
    let mut waiting = rows;
    while !waiting.is_empty() {
        let ids: HashSet<(&str, &str)> = waiting
            .iter()
            .flat_map(|r| refs.iter().filter_map(|(_, p)| Some((p.as_str(), r.get(p)?.as_str()?))))
            .collect();
        let (later, ready): (Vec<&Value>, Vec<&Value>) = waiting.iter().partition(|r| {
            refs.iter().any(|(c, p)| {
                r.get(c)
                    .and_then(Value::as_str)
                    .is_some_and(|v| ids.contains(&(p.as_str(), v)))
            })
        });
        // Кольцо ссылок — порядка нет, решает база.
        if ready.is_empty() {
            out.extend(later);
            break;
        }
        out.extend(ready);
        waiting = later;
    }
    out
}

/// Ключ строки для порядка внутри таблицы: UUID v7 растут со временем.
fn order_key(row: &Value, pk: &[String]) -> String {
    pk.iter()
        .map(|c| row.get(c).map(Value::to_string).unwrap_or_default())
        .collect::<Vec<_>>()
        .join("|")
}

/// Связать пустую базу ПК с сервером: начальная копия данных магазина одной транзакцией.
pub async fn bootstrap(owner: &PgPool, up: &dyn Upstream, input: &BootstrapInput) -> AppResult<LocalStatus> {
    let snap = up.snapshot().await?;
    let mut tx = owner.begin().await?;
    let linked: Option<Uuid> = sqlx::query_scalar("SELECT tenant_id FROM sync_state WHERE id = 1")
        .fetch_optional(&mut *tx)
        .await?;
    if let Some(t) = linked {
        if t != snap.tenant_id {
            return Err(AppError::Conflict(i18n::tr("sync-other-store").into()));
        }
    } else {
        let names: Vec<String> = snap
            .tables
            .iter()
            .filter(|t| tables::known(&t.name))
            .map(|t| t.name.clone())
            .collect();
        let order = load_order(&mut tx, &names).await?;
        for name in &order {
            let Some(t) = snap.tables.iter().find(|x| &x.name == name) else {
                continue;
            };
            let s = tables::shape(&mut tx, name).await?;
            let mut rows: Vec<&Value> = t.rows.iter().collect();
            rows.sort_by_key(|r| order_key(r, &s.pk));
            let refs = self_refs(&mut tx, name).await?;
            for r in parents_first(rows, &refs) {
                tables::upsert(&mut tx, name, &s, r).await?;
            }
            tables::bump_identity(&mut tx, name, &s).await?;
        }
    }
    sqlx::query(
        "INSERT INTO sync_state (id, upstream, device_token, device_id, tenant_id) VALUES (1, $1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET upstream = EXCLUDED.upstream, device_token = EXCLUDED.device_token,
                                        device_id = EXCLUDED.device_id",
    )
    .bind(&input.upstream)
    .bind(&input.device_token)
    .bind(snap.device_id)
    .bind(snap.tenant_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE sync_state SET last_ok_at = now(), offline_since = NULL, last_error = NULL WHERE id = 1")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    status(owner).await
}

/// Одна отправка: изменения завершённых транзакций (по порядку записи), не больше `BATCH` строк. Ответ — сколько
/// строк ушло; отправлять нечего — проверка связи.
pub async fn push_once(owner: &PgPool, up: &dyn Upstream) -> AppResult<usize> {
    // Только транзакции, завершённые раньше самой старой незавершённой: строка ещё идущей транзакции с меньшим
    // номером не будет пропущена.
    let rows: Vec<SyncRow> = sqlx::query(
        "SELECT seq, tbl, op, pk, row FROM sync_log
         WHERE xid < pg_snapshot_xmin(pg_current_snapshot()) ORDER BY seq LIMIT $1",
    )
    .bind(BATCH)
    .fetch_all(owner)
    .await?
    .iter()
    .map(|r| SyncRow {
        seq: r.get("seq"),
        tbl: r.get("tbl"),
        op: r.get("op"),
        pk: r.get("pk"),
        row: r.get("row"),
    })
    .collect();
    let result = if rows.is_empty() {
        up.ping().await.map(|()| 0)
    } else {
        let batch = PushInput {
            batch_id: Uuid::now_v7(),
            rows,
        };
        match up.push(&batch).await {
            Ok(_) => {
                let seqs: Vec<i64> = batch.rows.iter().map(|r| r.seq).collect();
                sqlx::query("DELETE FROM sync_log WHERE seq = ANY($1)")
                    .bind(&seqs)
                    .execute(owner)
                    .await?;
                Ok(seqs.len())
            }
            Err(e) => Err(e),
        }
    };
    match &result {
        Ok(_) => {
            sqlx::query(
                "UPDATE sync_state SET last_ok_at = now(), last_try_at = now(), offline_since = NULL, last_error = NULL
                 WHERE id = 1",
            )
            .execute(owner)
            .await?;
        }
        Err(e) => {
            sqlx::query(
                "UPDATE sync_state SET last_try_at = now(), offline_since = coalesce(offline_since, now()),
                        last_error = $1 WHERE id = 1",
            )
            .bind(e.to_string())
            .execute(owner)
            .await?;
        }
    }
    result
}

/// Отправлять всё, что есть, пока связь есть. Строки ещё идущих транзакций (в том числе чужих: номер транзакции общий
/// для всей PostgreSQL, например у копии базы) ждут их завершения — до 10 с, затем остаются до следующей отправки.
pub async fn push_all(owner: &PgPool, up: &dyn Upstream) -> AppResult<usize> {
    let mut total = 0;
    let mut waits = 0;
    loop {
        let n = push_once(owner, up).await?;
        total += n;
        if n > 0 {
            waits = 0;
            continue;
        }
        let pending: i64 = sqlx::query_scalar("SELECT count(*) FROM sync_log")
            .fetch_one(owner)
            .await?;
        if pending == 0 || waits >= 50 {
            return Ok(total);
        }
        waits += 1;
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    }
}

/// Обмен о себе и других компьютерах магазина (ADR-0062): ПК узнаёт, где идёт полная инвентаризация и какие кассы
/// пропали. Связи нет — последнее известное остаётся: касса, узнавшая об остановке, не продаёт и без связи.
pub async fn presence_once(owner: &PgPool, up: &dyn Upstream) -> AppResult<()> {
    let Some(me) = sqlx::query(
        "SELECT s.device_id, s.tenant_id, d.store_id, d.name,
                EXISTS (SELECT FROM shifts x WHERE x.device_id = s.device_id AND x.closed_at IS NULL) AS shift_open,
                (SELECT max(coalesce(x.number, 0)) FROM documents x
                 WHERE x.store_id = d.store_id AND x.doc_type = 'inventory' AND x.inventory_kind = 'full'
                   AND x.status IN ('counting', 'review')) AS full_number
         FROM sync_state s JOIN devices d ON d.id = s.device_id WHERE s.id = 1",
    )
    .fetch_optional(owner)
    .await?
    else {
        return Ok(());
    };
    let input = PresenceInput {
        shift_open: me.get("shift_open"),
        full_number: me.get("full_number"),
    };
    let others = up.presence(&input).await?;
    let (tenant_id, store_id): (Uuid, Uuid) = (me.get("tenant_id"), me.get("store_id"));
    let name: String = me.get("name");
    let mut tx = owner.begin().await?;
    sqlx::query("DELETE FROM device_links").execute(&mut *tx).await?;
    links::save(
        &mut tx,
        &links::Link {
            device_id: me.get("device_id"),
            tenant_id,
            store_id,
            name: &name,
            own: true,
            silent_secs: 0.0,
            shift_open: input.shift_open,
            full_number: None,
        },
    )
    .await?;
    for o in &others {
        links::save(
            &mut tx,
            &links::Link {
                device_id: o.device_id,
                tenant_id,
                store_id,
                name: &o.name,
                own: false,
                silent_secs: o.silent_secs,
                shift_open: o.shift_open,
                full_number: o.full_number,
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn status(owner: &PgPool) -> AppResult<LocalStatus> {
    let pending: i64 = sqlx::query_scalar("SELECT count(*) FROM sync_log")
        .fetch_one(owner)
        .await?;
    let row = sqlx::query(
        "SELECT last_ok_at, offline_since, last_error,
                (offline_since IS NULL AND coalesce(last_ok_at > now() - $1 * interval '1 second', false)) AS online
         FROM sync_state WHERE id = 1",
    )
    .bind(ONLINE_WINDOW_SECS)
    .fetch_optional(owner)
    .await?;
    Ok(match row {
        None => LocalStatus {
            linked: false,
            online: false,
            pending,
            offline_since: None,
            last_ok_at: None,
            last_error: None,
        },
        Some(r) => LocalStatus {
            linked: true,
            online: r.get("online"),
            pending,
            offline_since: r
                .get::<Option<chrono::DateTime<chrono::Utc>>, _>("offline_since")
                .map(|t| t.to_rfc3339()),
            last_ok_at: r
                .get::<Option<chrono::DateTime<chrono::Utc>>, _>("last_ok_at")
                .map(|t| t.to_rfc3339()),
            last_error: r.get("last_error"),
        },
    })
}

/// Сервер учёта по сохранённой связи базы ПК.
pub async fn upstream_of(owner: &PgPool, net: &Net) -> AppResult<Option<HttpUpstream>> {
    let row = sqlx::query("SELECT upstream, device_token FROM sync_state WHERE id = 1")
        .fetch_optional(owner)
        .await?;
    row.map(|r| {
        HttpUpstream::new(
            &r.get::<String, _>("upstream"),
            &r.get::<String, _>("device_token"),
            net,
        )
    })
    .transpose()
}

/// Отправка в фоне: сразу при изменениях, без связи — повтор с растущей паузой от 1 с до 5 мин (ТЗ §3.3); выход в
/// сеть закрыли или открыли — сразу.
pub fn spawn_pusher(owner: PgPool, net: Net) {
    tokio::spawn(async move {
        let mut pause = Duration::from_secs(1);
        let mut seen = net.seen();
        loop {
            let up = match upstream_of(&owner, &net).await {
                Ok(Some(u)) => u,
                Ok(None) => {
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    continue;
                }
                Err(e) => {
                    tracing::warn!(error = %e, "sync: состояние связи не прочитано");
                    tokio::time::sleep(Duration::from_secs(5)).await;
                    continue;
                }
            };
            match push_all(&owner, &up).await {
                Ok(_) => {
                    pause = Duration::from_secs(1);
                    // Прежний сервер учёта этого не знает — обмен данными от этого не зависит.
                    if let Err(e) = presence_once(&owner, &up).await {
                        tracing::debug!(error = %e, "sync: состояние компьютеров не получено");
                    }
                    net.wait(&mut seen, Duration::from_secs(3)).await;
                }
                Err(e) => {
                    tracing::info!(error = %e, pause = pause.as_secs(), "sync: нет связи с сервером");
                    pause = if net.wait(&mut seen, pause).await {
                        Duration::from_secs(1)
                    } else {
                        (pause * 2).min(Duration::from_secs(300))
                    };
                }
            }
        }
    });
}

#[derive(Clone)]
struct LocalState {
    owner: PgPool,
    net: Net,
}

/// Маршруты сервера ПК (`/api/v1/sync/local`): связать базу с сервером учёта, состояние связи, имитация отсутствия
/// связи. Только на ПК.
pub fn routes() -> Routes {
    Routes::new()
        .post("/bootstrap", Access::Public, bootstrap_route)
        .get("/status", Access::Public, status_route)
        .get("/offline-test", Access::Public, offline_test)
        .post("/offline-test/start", Access::Session, offline_test_start)
        // Выключить можно и без входа: компьютер отвязали — войти некому, а регистрации нужна связь.
        .post("/offline-test/stop", Access::Public, offline_test_stop)
}

/// Маршруты сервера ПК поверх маршрутов сервера учёта.
pub fn nest_into(app: Router<AppState>, owner: PgPool, net: Net) -> Router<AppState> {
    routes()
        .nest_into(app, "sync/local")
        .layer(Extension(Arc::new(LocalState { owner, net })))
}

async fn bootstrap_route(
    Extension(st): Extension<Arc<LocalState>>,
    Json(b): Json<BootstrapInput>,
) -> AppResult<Json<LocalStatus>> {
    let up = HttpUpstream::new(&b.upstream, &b.device_token, &st.net)?;
    Ok(Json(bootstrap(&st.owner, &up, &b).await?))
}

async fn status_route(Extension(st): Extension<Arc<LocalState>>) -> AppResult<Json<LocalStatus>> {
    Ok(Json(status(&st.owner).await?))
}

fn offline_test_of(net: &Net) -> Json<OfflineTest> {
    Json(OfflineTest {
        available: net.is_dev(),
        on: net.is_closed(),
    })
}

async fn offline_test(Extension(st): Extension<Arc<LocalState>>) -> Json<OfflineTest> {
    offline_test_of(&st.net)
}

/// Включает только владелец (задача 442).
async fn offline_test_start(
    State(s): State<AppState>,
    Extension(st): Extension<Arc<LocalState>>,
    ctx: Ctx,
) -> AppResult<Json<OfflineTest>> {
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    if !module_auth::is_owner(&mut tx, ctx.user()?).await? {
        return Err(AppError::Forbidden);
    }
    tx.commit().await?;
    st.net.set_closed(true)?;
    Ok(offline_test_of(&st.net))
}

async fn offline_test_stop(Extension(st): Extension<Arc<LocalState>>) -> AppResult<Json<OfflineTest>> {
    st.net.set_closed(false)?;
    Ok(offline_test_of(&st.net))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn original_check_is_loaded_before_its_return() {
        let refs = [("original_check_id".to_owned(), "id".to_owned())];
        let rows = [
            json!({ "id": "1", "original_check_id": "9" }),
            json!({ "id": "2", "original_check_id": null }),
            json!({ "id": "9", "original_check_id": null }),
        ];
        let ids: Vec<&str> = parents_first(rows.iter().collect(), &refs)
            .iter()
            .filter_map(|r| r["id"].as_str())
            .collect();
        assert_eq!(ids, ["2", "9", "1"]);
    }
}
