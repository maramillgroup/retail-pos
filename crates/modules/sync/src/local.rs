//! ПК: связь базы ПК с сервером учёта, отправка журнала изменений, состояние связи (ADR-0044 п. 1).
//! Работает под ролью-владельцем базы ПК: её запросы не пишутся в журнал (журнал пишут только подключения сервера ПК
//! с `retail.node = 'local'`).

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

use crate::data::Replace;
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

    /// Единственный выход ПК к серверу учёта.
    async fn exchange(&self, req: reqwest::RequestBuilder) -> AppResult<reqwest::Response> {
        if self.net.blocks(&self.base) {
            return Err(AppError::Internal("нет связи с сервером: выход в сеть закрыт".into()));
        }
        req.header(DEVICE_HEADER, &self.token)
            .send()
            .await
            .map_err(|e| AppError::Internal(format!("нет связи с сервером: {e}")))
    }

    /// Запрос другого модуля к серверу учёта от имени этого компьютера; ответ — как есть, с любым кодом.
    pub async fn forward(
        &self,
        method: reqwest::Method,
        path: &str,
        body: impl Into<reqwest::Body>,
        timeout: Duration,
    ) -> AppResult<reqwest::Response> {
        let req = self
            .client
            .request(method, format!("{}/api/v1{path}", self.base))
            .header("content-type", "application/json")
            .timeout(timeout)
            .body(body);
        self.exchange(req).await
    }

    async fn send(&self, req: reqwest::RequestBuilder) -> AppResult<reqwest::Response> {
        let r = self.exchange(req).await?;
        if !r.status().is_success() {
            let code = r.status().as_u16();
            let text = r.text().await.unwrap_or_default();
            if code == 409 && text.contains("\"data_restored\"") {
                return Err(AppError::DataRestored);
            }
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

/// Заменить данные магазина в базе ПК начальной копией; у пустой базы — просто загрузить.
async fn load(tx: &mut PgConnection, snap: &Snapshot) -> AppResult<()> {
    let names: Vec<String> = snap.tables.iter().map(|t| t.name.clone()).collect();
    let mut replace = Replace::begin(tx, snap.tenant_id, &names).await?;
    for name in replace.order.clone() {
        let mut rows = snap.tables.iter().find(|t| t.name == name).map(|t| t.rows.clone());
        replace.load(tx, &name, || Ok(rows.take().unwrap_or_default())).await?;
        // Номера строк выдавал сервер: свои — дальше них.
        let shape = tables::shape(tx, &name).await?;
        tables::bump_identity(tx, &name, &shape).await?;
    }
    replace.finish(tx).await
}

/// Что сделать с базой ПК до замены данных: сохранить её копию и неотправленные изменения.
pub type Keep = Arc<dyn Fn() -> BoxFuture<'static, AppResult<()>> + Send + Sync>;

/// Магазин восстановили из копии (ADR-0068): база ПК заменяется данными сервера одной транзакцией. Продажа, начатая в
/// эту минуту, ждёт; неотправленное сохраняет `keep`.
pub async fn reload(owner: &PgPool, up: &dyn Upstream, keep: &Keep) -> AppResult<()> {
    let snap = up.snapshot().await?;
    let mut tx = owner.begin().await?;
    let names: Vec<String> = tables::PUSHED.iter().map(|t| tables::quote(t)).collect();
    // Писать нельзя, читать (и делать копию базы) можно.
    sqlx::query(&format!("LOCK TABLE {} IN EXCLUSIVE MODE", names.join(", ")))
        .execute(&mut *tx)
        .await?;
    keep().await?;
    load(&mut tx, &snap).await?;
    sqlx::query("DELETE FROM sync_log").execute(&mut *tx).await?;
    sqlx::query("UPDATE sync_state SET epoch = $1 WHERE id = 1")
        .bind(snap.epoch)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

async fn epoch(owner: &PgPool) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar("SELECT epoch FROM sync_state WHERE id = 1")
        .fetch_optional(owner)
        .await?
        .flatten())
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
        load(&mut tx, &snap).await?;
    }
    sqlx::query(
        "INSERT INTO sync_state (id, upstream, device_token, device_id, tenant_id, epoch) VALUES (1, $1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET upstream = EXCLUDED.upstream, device_token = EXCLUDED.device_token,
                                        device_id = EXCLUDED.device_id",
    )
    .bind(&input.upstream)
    .bind(&input.device_token)
    .bind(snap.device_id)
    .bind(snap.tenant_id)
    .bind(snap.epoch)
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
            epoch: epoch(owner).await?,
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
                   AND x.status IN ('counting', 'review')) AS full_number,
                (SELECT count(*) FROM sync_log) AS unsent, s.epoch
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
        unsent: me.get("unsent"),
        epoch: me.get("epoch"),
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
            unsent: input.unsent,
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
                unsent: 0,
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
        "SELECT last_ok_at, offline_since, last_error, epoch,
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
            epoch: None,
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
            epoch: r.get::<Option<Uuid>, _>("epoch").map(|e| e.to_string()),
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
pub fn spawn_pusher(owner: PgPool, net: Net, keep: Keep) {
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
            let sent = match push_all(&owner, &up).await {
                Ok(_) => match presence_once(&owner, &up).await {
                    Err(AppError::DataRestored) => Err(AppError::DataRestored),
                    // Прежний сервер учёта этого не знает — обмен данными от этого не зависит.
                    Err(e) => {
                        tracing::debug!(error = %e, "sync: состояние компьютеров не получено");
                        Ok(())
                    }
                    Ok(()) => Ok(()),
                },
                Err(e) => Err(e),
            };
            let sent = match sent {
                Err(AppError::DataRestored) => {
                    tracing::info!("sync: магазин восстановлен из копии — данные загружаются заново");
                    reload(&owner, &up, &keep).await
                }
                other => other,
            };
            match sent {
                Ok(()) => {
                    pause = Duration::from_secs(1);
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
