//! ПК: связь базы ПК с сервером учёта, отправка журнала изменений, состояние связи (ADR-0044 п. 1).
//! Работает под ролью-владельцем базы ПК: её запросы не пишутся в журнал (журнал пишут только подключения сервера ПК
//! с `retail.node = 'local'`).

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use axum::extract::State;
use axum::http::StatusCode;
use axum::{Extension, Json, Router};
use contracts::Permission;
use contracts::pos::TakeShiftInput;
use contracts::sync::{
    BootstrapInput, FilesInput, HandOver, LocalStatus, OfflineTest, Presence, PresenceInput, Pull, PushFailed,
    PushInput, PushResult, Snapshot, SyncRow, TakeInput,
};
use module_core::{audit, links};
use platform::http::{BoxFuture, DEVICE_HEADER};
use platform::session::SessionKeys;
use platform::{Access, AppError, AppResult, AppState, Ctx, Db, Routes};
use serde_json::Value;
use sqlx::{PgConnection, PgPool, Row};
use uuid::Uuid;

use crate::accounts;
use crate::central::MAX_ROWS;
use crate::data::Replace;
use crate::net::Net;
use crate::tables;

/// Строк в одном пакете отправки.
pub const BATCH: i64 = 500;
/// Через сколько повторить операцию, которую сервер не принял.
pub const HELD_MINUTES: i32 = 10;
/// Связь считается живой, если сервер отвечал не позже этого.
pub const ONLINE_WINDOW_SECS: i64 = 30;

/// Сервер учёта, с которым связана база ПК.
pub trait Upstream: Send + Sync {
    fn snapshot(&self) -> BoxFuture<'_, AppResult<Snapshot>>;
    fn push<'a>(&'a self, batch: &'a PushInput) -> BoxFuture<'a, AppResult<PushResult>>;
    /// Чужие изменения после места `after`; `epoch` — номер данных этого компьютера.
    fn pull(&self, after: i64, epoch: Option<Uuid>) -> BoxFuture<'_, AppResult<Pull>>;
    /// Забрать документ, начатый на другом компьютере.
    fn take(&self, document: Uuid, user: Option<Uuid>) -> BoxFuture<'_, AppResult<()>>;
    /// Продолжить здесь смену, открытую на другом компьютере.
    fn take_shift<'a>(&'a self, input: &'a HandOver) -> BoxFuture<'a, AppResult<()>>;
    /// У каких файлов на сервере нет содержимого.
    fn files_missing<'a>(&'a self, q: &'a FilesInput) -> BoxFuture<'a, AppResult<Vec<Uuid>>>;
    fn file_put(&self, id: Uuid, bytes: Vec<u8>) -> BoxFuture<'_, AppResult<()>>;
    /// Содержимое файла; `None` — его ещё не прислал другой компьютер.
    fn file_get(&self, id: Uuid) -> BoxFuture<'_, AppResult<Option<Vec<u8>>>>;
    /// Проверка связи; ответ — сколько миграций в сборке сервера (0 — прежний сервер, он о них не сообщает).
    fn ping(&self) -> BoxFuture<'_, AppResult<u32>>;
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

    /// Единственный выход ПК к серверу учёта.
    pub(crate) async fn exchange(&self, req: reqwest::RequestBuilder) -> AppResult<reqwest::Response> {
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
            // Устройство отвязали на сервере учёта. Другой ответ 401 (прокси) этого не значит.
            if code == 401
                && serde_json::from_str::<contracts::api::ApiError>(&text).is_ok_and(|e| e.code == "device_unknown")
            {
                return Err(AppError::DeviceUnknown);
            }
            // Отказ с объяснением для сотрудника (документ не забрать) — показать как есть.
            if code == 409
                && let Ok(e) = serde_json::from_str::<contracts::api::ApiError>(&text)
            {
                match e.code.as_str() {
                    "data_restored" => return Err(AppError::DataRestored),
                    "conflict" => return Err(AppError::Conflict(e.message)),
                    _ => {}
                }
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
    fn pull(&self, after: i64, epoch: Option<Uuid>) -> BoxFuture<'_, AppResult<Pull>> {
        Box::pin(async move {
            let epoch = epoch.map(|e| format!("&epoch={e}")).unwrap_or_default();
            let r = self
                .send(
                    self.client
                        .get(format!("{}/api/v1/sync/pull?after={after}{epoch}", self.base)),
                )
                .await?;
            r.json().await.map_err(|e| AppError::Internal(e.to_string()))
        })
    }
    fn take(&self, document: Uuid, user: Option<Uuid>) -> BoxFuture<'_, AppResult<()>> {
        Box::pin(async move {
            let body = TakeInput {
                document_id: document,
                user_id: user,
            };
            self.send(self.client.post(format!("{}/api/v1/sync/take", self.base)).json(&body))
                .await?;
            Ok(())
        })
    }
    fn take_shift<'a>(&'a self, input: &'a HandOver) -> BoxFuture<'a, AppResult<()>> {
        Box::pin(async move {
            self.send(
                self.client
                    .post(format!("{}/api/v1/sync/take-shift", self.base))
                    .json(input),
            )
            .await?;
            Ok(())
        })
    }
    fn files_missing<'a>(&'a self, q: &'a FilesInput) -> BoxFuture<'a, AppResult<Vec<Uuid>>> {
        Box::pin(async move {
            let r = self
                .send(
                    self.client
                        .post(format!("{}/api/v1/sync/files/missing", self.base))
                        .json(q),
                )
                .await?;
            r.json().await.map_err(|e| AppError::Internal(e.to_string()))
        })
    }
    fn file_put(&self, id: Uuid, bytes: Vec<u8>) -> BoxFuture<'_, AppResult<()>> {
        Box::pin(async move {
            self.send(
                self.client
                    .post(format!("{}/api/v1/sync/files/{id}", self.base))
                    .body(bytes),
            )
            .await?;
            Ok(())
        })
    }
    fn file_get(&self, id: Uuid) -> BoxFuture<'_, AppResult<Option<Vec<u8>>>> {
        Box::pin(async move {
            let r = self
                .send(self.client.get(format!("{}/api/v1/sync/files/{id}", self.base)))
                .await?;
            if r.status().as_u16() == 204 {
                return Ok(None);
            }
            let b = r.bytes().await.map_err(|e| AppError::Internal(e.to_string()))?;
            Ok(Some(b.to_vec()))
        })
    }
    fn ping(&self) -> BoxFuture<'_, AppResult<u32>> {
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
            let known = health.get("migrations").and_then(Value::as_u64).unwrap_or_default();
            Ok(u32::try_from(known).unwrap_or(u32::MAX))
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
    replace.finish(tx).await?;
    number_devices(tx).await
}

/// Компьютер зарегистрировали заново, а смена на нём открыта: она остаётся за ним. Иначе её не закрыть, и сотрудники,
/// отмеченные на ней, нигде не смогли бы продавать. Правка уходит на сервер, как любая правка кассы.
/// Пока он был без связи, смену могли продолжить на другом компьютере (ADR-0082): `now` — где она по данным сервера.
async fn keep_shift(tx: &mut PgConnection, device: Uuid, now: &[Value]) -> AppResult<()> {
    sqlx::query("SELECT set_config('retail.node', 'local', true)")
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE shifts SET device_id = $1
         WHERE status = 'open' AND device_id <> $1 AND device_id = (SELECT device_id FROM sync_state WHERE id = 1)
           AND NOT EXISTS (SELECT FROM jsonb_array_elements($2) x
                           WHERE x ->> 'id' = shifts.id::text AND x ->> 'device_id' <> shifts.device_id::text)
           AND EXISTS (SELECT FROM devices n JOIN devices o ON o.store_id = n.store_id
                       WHERE n.id = $1 AND o.id = shifts.device_id)
           AND NOT EXISTS (SELECT FROM shifts x WHERE x.device_id = $1 AND x.status = 'open')",
    )
    .bind(device)
    .bind(Value::Array(now.to_vec()))
    .execute(&mut *tx)
    .await?;
    sqlx::query("SELECT set_config('retail.node', '', true)")
        .execute(tx)
        .await?;
    Ok(())
}

/// Прежний сервер учёта номеров компьютеров не присылает: они считаются здесь по его же правилу (замечание 483).
async fn number_devices(tx: &mut PgConnection) -> AppResult<()> {
    sqlx::query("SELECT number_devices()").execute(tx).await?;
    Ok(())
}

/// База, созданная прежней версией программы: пароль владельца из неё убирается, он нужен только серверу учёта.
pub async fn forget_passwords(owner: &PgPool) -> AppResult<()> {
    let mut tx = owner.begin().await?;
    sqlx::query("SELECT set_config('retail.sync_quiet', 'on', true)")
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE users SET password_hash = '' WHERE password_hash <> ''")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Неотправленные изменения, сохранённые перед заменой данных: сколько и в каком файле.
pub struct Unsent {
    pub rows: usize,
    pub file: String,
}

/// Что сделать с базой ПК до замены данных: сохранить её копию и неотправленные изменения.
pub type Keep = Arc<dyn Fn() -> BoxFuture<'static, AppResult<Option<Unsent>>> + Send + Sync>;

/// Магазин восстановили из копии (ADR-0068): база ПК заменяется данными сервера одной транзакцией. Продажа, начатая в
/// эту минуту, ждёт; неотправленное сохраняет `keep`.
pub async fn reload(owner: &PgPool, up: &dyn Upstream, keep: &Keep) -> AppResult<()> {
    let snap = up.snapshot().await?;
    let mut tx = owner.begin().await?;
    let names: Vec<String> = tables::PUSHED
        .iter()
        .chain(tables::COUNTED)
        .map(|t| tables::quote(t))
        .collect();
    // Писать нельзя, читать (и делать копию базы) можно.
    sqlx::query(&format!("LOCK TABLE {} IN EXCLUSIVE MODE", names.join(", ")))
        .execute(&mut *tx)
        .await?;
    let unsent = keep().await?;
    load(&mut tx, &snap).await?;
    for t in ["sync_log", "sync_missed", "sync_files"] {
        sqlx::query(&format!("DELETE FROM {t}")).execute(&mut *tx).await?;
    }
    let schema: String = sqlx::query_scalar(crate::pull::SCHEMA).fetch_one(&mut *tx).await?;
    sqlx::query("UPDATE sync_state SET epoch = $1, pulled = $2, pulled_schema = $3 WHERE id = 1")
        .bind(snap.epoch)
        .bind(snap.cursor)
        .bind(schema)
        .execute(&mut *tx)
        .await?;
    if let Some(u) = unsent
        && let Some((device, tenant)) = this_device(&mut tx).await?
    {
        let about = serde_json::json!({ "device_id": device, "rows": u.rows, "file": u.file });
        module_core::outbox::publish(&mut tx, tenant, "sync.restored.unsent", about).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Этот компьютер и его магазин; `None` — ещё не связан.
async fn this_device(conn: &mut PgConnection) -> AppResult<Option<(Uuid, Uuid)>> {
    Ok(
        sqlx::query_as("SELECT device_id, tenant_id FROM sync_state WHERE id = 1")
            .fetch_optional(conn)
            .await?,
    )
}

pub(crate) async fn epoch(owner: &PgPool) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar("SELECT epoch FROM sync_state WHERE id = 1")
        .fetch_optional(owner)
        .await?
        .flatten())
}

/// Строки, на которые ссылаются другие строки той же таблицы, — раньше них. По ключу этого не узнать: id чека создаёт
/// окно программы, и он случайный.
pub(crate) fn parents_first<'a>(rows: Vec<&'a Value>, refs: &[(String, String)]) -> Vec<&'a Value> {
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

/// Компьютер, который отвязали от магазина: в базе ПК он отмечен отключённым.
const UNLINKED: &str =
    "SELECT EXISTS (SELECT FROM sync_state s JOIN devices d ON d.id = s.device_id WHERE d.revoked_at IS NOT NULL)";

/// Компьютер отвязали и подключают к другому магазину (замечание 836): данные прежнего магазина уже на сервере учёта,
/// здесь они убираются целиком. Иначе фоновые проверки прежнего магазина писали бы в журнал обмена нового.
/// Не отвязан или что-то не передано — отказ: данные остаются. Записанное после отвязки (сама отвязка в журнале
/// действий, фоновые уведомления) передавать уже некому, оно не мешает.
async fn clear(tx: &mut PgConnection) -> AppResult<()> {
    let unlinked: bool = sqlx::query_scalar(UNLINKED).fetch_one(&mut *tx).await?;
    let unsent: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT FROM sync_log l, sync_state s JOIN devices d ON d.id = s.device_id
                        WHERE l.at < d.revoked_at)",
    )
    .fetch_one(&mut *tx)
    .await?;
    if !unlinked || unsent {
        return Err(AppError::Conflict(i18n::tr("sync-other-store").into()));
    }
    // Все таблицы магазина ссылаются на `tenants`; справочники программы (валюты, единицы) — нет, они остаются.
    sqlx::query("TRUNCATE tenants, sync_state, sync_log, sync_missed, sync_files CASCADE")
        .execute(tx)
        .await?;
    Ok(())
}

/// Связать базу ПК с сервером: начальная копия данных магазина одной транзакцией.
pub async fn bootstrap(owner: &PgPool, up: &dyn Upstream, input: &BootstrapInput) -> AppResult<LocalStatus> {
    let snap = up.snapshot().await?;
    let mut tx = owner.begin().await?;
    sqlx::query("SELECT set_config('retail.sync_quiet', 'on', true)")
        .execute(&mut *tx)
        .await?;
    let mut linked: Option<Uuid> = sqlx::query_scalar("SELECT tenant_id FROM sync_state WHERE id = 1")
        .fetch_optional(&mut *tx)
        .await?;
    if linked.is_some_and(|t| t != snap.tenant_id) {
        clear(&mut tx).await?;
        linked = None;
    }
    if linked.is_some() {
        // Компьютер зарегистрировали заново: без его строки в базе ПК нет ни входа, ни номера для чеков.
        if let Some(t) = snap.tables.iter().find(|t| t.name == "devices") {
            let s = tables::shape(&mut tx, "devices").await?;
            for r in &t.rows {
                tables::upsert(&mut tx, "devices", &s, r).await?;
            }
            number_devices(&mut tx).await?;
            let shifts = snap.tables.iter().find(|t| t.name == "shifts");
            keep_shift(&mut tx, snap.device_id, shifts.map_or(&[], |t| &t.rows)).await?;
        }
    } else {
        load(&mut tx, &snap).await?;
    }
    // База уже была связана — чужие изменения сверяются со всей копией при первом обмене.
    let schema: String = sqlx::query_scalar(crate::pull::SCHEMA).fetch_one(&mut *tx).await?;
    sqlx::query(
        "INSERT INTO sync_state (id, upstream, device_token, device_id, tenant_id, epoch, pulled, pulled_schema)
         VALUES (1, $1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET upstream = EXCLUDED.upstream, device_token = EXCLUDED.device_token,
                                        device_id = EXCLUDED.device_id, pulled_schema = NULL",
    )
    .bind(&input.upstream)
    .bind(&input.device_token)
    .bind(snap.device_id)
    .bind(snap.tenant_id)
    .bind(snap.epoch)
    .bind(snap.cursor)
    .bind(schema)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE sync_state SET last_ok_at = now(), offline_since = NULL, last_error = NULL WHERE id = 1")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    status(owner).await
}

/// Одна отправка: изменения завершённых транзакций (по порядку записи), около `BATCH` строк, операции целиком. Ответ —
/// сколько строк разобрано; отправлять нечего — проверка связи. Операции, которые сервер не принял, откладываются на
/// `HELD_MINUTES` и не держат остальные (ADR-0063).
pub async fn push_once(owner: &PgPool, up: &dyn Upstream) -> AppResult<usize> {
    // Только транзакции, завершённые раньше самой старой незавершённой: строка ещё идущей транзакции с меньшим
    // номером не будет пропущена.
    let rows: Vec<SyncRow> = sqlx::query(
        "WITH ready AS (SELECT xid FROM sync_log
                        WHERE xid < pg_snapshot_xmin(pg_current_snapshot())
                          AND (held_until IS NULL OR held_until <= now()) ORDER BY seq LIMIT $1)
         SELECT seq, tbl, op, pk, row, xid::text::bigint AS tx, cols, at FROM sync_log
         WHERE xid IN (SELECT xid FROM ready) ORDER BY seq LIMIT $2",
    )
    .bind(BATCH)
    .bind(i64::try_from(MAX_ROWS).unwrap_or(BATCH))
    .fetch_all(owner)
    .await?
    .iter()
    .map(|r| SyncRow {
        seq: r.get("seq"),
        tbl: r.get("tbl"),
        op: r.get("op"),
        pk: r.get("pk"),
        row: r.get("row"),
        tx: Some(r.get("tx")),
        cols: r.get("cols"),
        at: Some(r.get("at")),
    })
    .collect();
    let rows = with_held(owner, rows).await?;
    // Сервер старше программы принял бы строки, не поняв новых полей и правил: данные ждут его обновления.
    let ready = up.ping().await.and_then(|theirs| {
        if theirs < platform::migrate::known() {
            Err(AppError::ServerOld)
        } else {
            Ok(())
        }
    });
    let result = if let Err(e) = ready {
        Err(e)
    } else if rows.is_empty() {
        Ok(0)
    } else {
        let batch = PushInput {
            batch_id: Uuid::now_v7(),
            rows,
            epoch: epoch(owner).await?,
            sent_at: Some(chrono::Utc::now()),
            pulled: sqlx::query_scalar("SELECT pulled FROM sync_state WHERE id = 1")
                .fetch_optional(owner)
                .await?
                .flatten(),
        };
        match up.push(&batch).await {
            Ok(r) => {
                settle(owner, &batch.rows, &r.failed).await?;
                Ok(batch.rows.len())
            }
            Err(e) => Err(e),
        }
    };
    match &result {
        Ok(_) => {
            sqlx::query(
                "UPDATE sync_state SET last_ok_at = now(), last_try_at = now(), offline_since = NULL, last_error = NULL,
                        server_old = false
                 WHERE id = 1",
            )
            .execute(owner)
            .await?;
        }
        Err(e) => {
            sqlx::query(
                "UPDATE sync_state SET last_try_at = now(), offline_since = coalesce(offline_since, now()),
                        last_error = $1, server_old = $2 WHERE id = 1",
            )
            .bind(e.to_string())
            .bind(matches!(e, AppError::ServerOld))
            .execute(owner)
            .await?;
        }
    }
    result
}

/// Правка строки, прежняя правка которой отложена, уходит вместе с её полями: принятая, она заменит отложенную.
async fn with_held(owner: &PgPool, mut rows: Vec<SyncRow>) -> AppResult<Vec<SyncRow>> {
    let held = sqlx::query("SELECT seq, tbl, pk, cols FROM sync_log WHERE held_until IS NOT NULL")
        .fetch_all(owner)
        .await?;
    for h in &held {
        let (seq, tbl, pk): (i64, String, Value) = (h.get("seq"), h.get("tbl"), h.get("pk"));
        let before: Option<Vec<String>> = h.get("cols");
        for r in rows.iter_mut().filter(|r| r.seq > seq && r.tbl == tbl && r.pk == pk) {
            r.cols = match (r.cols.take(), &before) {
                (Some(mut now), Some(old)) => {
                    now.extend(old.iter().filter(|c| !now.contains(c)).cloned().collect::<Vec<_>>());
                    Some(now)
                }
                _ => None,
            };
        }
    }
    Ok(rows)
}

/// Итог отправки: принятое — из журнала, непринятое — отложить и сообщить владельцу.
async fn settle(owner: &PgPool, rows: &[SyncRow], failed: &[PushFailed]) -> AppResult<()> {
    let errors: HashMap<i64, &str> = failed.iter().map(|f| (f.tx, f.error.as_str())).collect();
    let sent: Vec<i64> = rows
        .iter()
        .filter(|r| !r.tx.is_some_and(|t| errors.contains_key(&t)))
        .map(|r| r.seq)
        .collect();
    let mut tx = owner.begin().await?;
    for (id, error) in &errors {
        tracing::warn!(tx = id, error, "sync: операция отложена");
        sqlx::query(
            "UPDATE sync_log SET held_until = now() + $2 * interval '1 minute', held_error = $3
             WHERE xid::text::bigint = $1",
        )
        .bind(id)
        .bind(HELD_MINUTES)
        .bind(error)
        .execute(&mut *tx)
        .await?;
    }
    // Строка — состояние целиком: принятое новое заменяет отложенное старое той же строки, иначе повтор вернул бы
    // прежние значения. Причина отказа могла уйти вместе с ним — остальное отложенное пробуется сразу.
    let replaced = sqlx::query(
        "DELETE FROM sync_log h USING sync_log s
         WHERE s.seq = ANY($1) AND h.held_until IS NOT NULL AND h.tbl = s.tbl AND h.pk = s.pk AND h.seq < s.seq
           AND NOT h.seq = ANY($1)",
    )
    .bind(&sent)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if replaced > 0 {
        sqlx::query("UPDATE sync_log SET held_until = now() WHERE held_until IS NOT NULL")
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query("DELETE FROM sync_log WHERE seq = ANY($1)")
        .bind(&sent)
        .execute(&mut *tx)
        .await?;
    if !errors.is_empty()
        && let Some((device, tenant)) = this_device(&mut tx).await?
    {
        let about = serde_json::json!({ "device_id": device });
        module_core::outbox::publish(&mut tx, tenant, "sync.operation.held", about).await?;
    }
    tx.commit().await?;
    Ok(())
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
        let pending: i64 =
            sqlx::query_scalar("SELECT count(*) FROM sync_log WHERE held_until IS NULL OR held_until <= now()")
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
                (SELECT count(*) FROM sync_log) AS pending, s.epoch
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
        pending: me.get("pending"),
        epoch: me.get("epoch"),
    };
    let others = up.presence(&input).await?;
    let (tenant_id, store_id): (Uuid, Uuid) = (me.get("tenant_id"), me.get("store_id"));
    let name: String = me.get("name");
    let mut tx = owner.begin().await?;
    sqlx::query("UPDATE sync_state SET links_at = $1 WHERE id = 1")
        .bind(chrono::Utc::now())
        .execute(&mut *tx)
        .await?;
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
            pending: input.pending,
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
                pending: o.pending,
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
        "SELECT last_ok_at, offline_since, last_error, epoch, server_old,
                (offline_since IS NULL AND coalesce(last_ok_at > now() - $1 * interval '1 second', false)) AS online
         FROM sync_state WHERE id = 1",
    )
    .bind(ONLINE_WINDOW_SECS)
    .fetch_optional(owner)
    .await?;
    // Отвязанный компьютер ни с каким магазином не связан: после новой регистрации данные загружаются (замечание 836).
    let unlinked: bool = sqlx::query_scalar(UNLINKED).fetch_one(owner).await?;
    Ok(match row.filter(|_| !unlinked) {
        None => LocalStatus {
            linked: false,
            online: false,
            pending,
            offline_since: None,
            last_ok_at: None,
            last_error: None,
            server_old: false,
            pin_free: false,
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
            server_old: r.get("server_old"),
            pin_free: false,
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

/// Один обмен: отправить своё, узнать о других компьютерах, забрать чужое. Чужое — после вести о них: всё, что они к ней
/// передали, придёт (`settled`). Без связи — ошибка; чужое и состояние компьютеров своей отправке не мешают.
pub(crate) async fn exchange(owner: &PgPool, up: &dyn Upstream) -> AppResult<()> {
    push_all(owner, up).await?;
    match presence_once(owner, up).await {
        Err(e @ (AppError::DataRestored | AppError::DeviceUnknown)) => return Err(e),
        // Прежний сервер учёта этого не знает — обмен данными от этого не зависит.
        Err(e) => tracing::debug!(error = %e, "sync: состояние компьютеров не получено"),
        Ok(()) => {}
    }
    match crate::pull::pull_all(owner, up).await {
        Err(e @ (AppError::DataRestored | AppError::DeviceUnknown)) => Err(e),
        Err(e) => {
            tracing::info!(error = %e, "sync: чужие изменения не получены");
            Ok(())
        }
        Ok(_) => Ok(()),
    }
}

/// Компьютер отвязали на сервере учёта (ADR-0109): войти на нём больше нельзя, неотправленное остаётся в его базе и
/// уйдёт, если подключить его к тому же магазину. Отмечается регистрация, с которой обращались: пока шёл обмен,
/// компьютер могли подключить заново, и новая остаётся действующей.
pub async fn unlinked(owner: &PgPool, up: &HttpUpstream) -> AppResult<()> {
    sqlx::query(
        "UPDATE devices SET revoked_at = now(), updated_at = now()
         WHERE revoked_at IS NULL
           AND id = (SELECT device_id FROM sync_state WHERE id = 1 AND device_token = $1)",
    )
    .bind(&up.token)
    .execute(owner)
    .await?;
    Ok(())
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
            let sent = match exchange(&owner, &up).await {
                Err(AppError::DataRestored) => {
                    tracing::info!("sync: магазин восстановлен из копии — данные загружаются заново");
                    reload(&owner, &up, &keep).await
                }
                Err(AppError::DeviceUnknown) => {
                    tracing::info!("sync: компьютер отвязан на сервере учёта");
                    unlinked(&owner, &up).await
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

/// Данные магазина собраны все (закрытие месяца: ADR-0067, вопрос 164).
pub enum Settled {
    Yes,
    /// Этот компьютер без связи, не всё передал или не всё получил.
    NotHere,
    /// Другой компьютер магазина после `since` не был на связи или не всё передал — его название.
    Other(String),
}

/// Всё ли до `since` (конец закрываемого месяца) передано и получено всеми компьютерами магазина. На сервере учёта проверяются только компьютеры магазина.
pub async fn settled(conn: &mut PgConnection, store: Uuid, since: chrono::DateTime<chrono::Utc>) -> AppResult<Settled> {
    let here: Option<bool> = sqlx::query_scalar(
        "SELECT coalesce(last_ok_at > now() - make_interval(secs => $1) AND offline_since IS NULL
                         AND pulled_at >= links_at, false)
                AND NOT EXISTS (SELECT FROM sync_log) AND NOT EXISTS (SELECT FROM sync_missed)
         FROM sync_state",
    )
    .bind(ONLINE_WINDOW_SECS as f64)
    .fetch_optional(&mut *conn)
    .await?;
    if here == Some(false) {
        return Ok(Settled::NotHere);
    }
    Ok(match links::not_settled(conn, store, since).await? {
        Some(name) => Settled::Other(name),
        None => Settled::Yes,
    })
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
        .post("/unlink", Access::Permission(Permission::SettingsCompany), unlink_route)
        .post("/take", Access::Session, take_route)
        .post(
            "/take-shift",
            Access::Permission(Permission::PosShiftOpenClose),
            take_shift_route,
        )
        .get("/offline-test", Access::Public, offline_test)
        .post("/offline-test/start", Access::Session, offline_test_start)
        // Выключить можно и без входа: компьютер отвязали — войти некому, а регистрации нужна связь.
        .post("/offline-test/stop", Access::Public, offline_test_stop)
        .post("/pin-free/start", Access::Session, pin_free_start)
        .post("/pin-free/stop", Access::Session, pin_free_stop)
}

/// Маршруты сервера ПК поверх маршрутов сервера учёта.
pub fn nest_into(app: Router<AppState>, owner: PgPool, net: Net, keys: SessionKeys) -> Router<AppState> {
    routes()
        .nest_into(app, "sync/local")
        .layer(axum::middleware::from_fn_with_state(
            accounts::Accounts::new(owner.clone(), net.clone(), keys),
            accounts::layer,
        ))
        .layer(Extension(Arc::new(LocalState { owner, net })))
}

async fn bootstrap_route(
    Extension(st): Extension<Arc<LocalState>>,
    Json(b): Json<BootstrapInput>,
) -> AppResult<Json<LocalStatus>> {
    let up = HttpUpstream::new(&b.upstream, &b.device_token, &st.net)?;
    let mut linked = bootstrap(&st.owner, &up, &b).await?;
    st.net.linked(&up.base)?;
    linked.pin_free = st.net.is_pin_free();
    Ok(Json(linked))
}

/// «Отвязать этот компьютер» (замечания 623, 624): сначала всё своё уходит на сервер учёта, потом компьютер отключается
/// на нём и у себя. Без связи — отказ: иначе сервер считал бы компьютер действующим, а последние продажи пропали бы.
async fn unlink_route(
    State(s): State<AppState>,
    Extension(st): Extension<Arc<LocalState>>,
    ctx: Ctx,
    Json(req): Json<contracts::api::DeleteRoleRequest>,
) -> AppResult<StatusCode> {
    let who = module_auth::services::devices::confirm_unlink(&s.db, &ctx, &req).await?;
    let offline = || AppError::Validation(i18n::tr("device-unlink-offline").into());
    if let Some(up) = upstream_of(&st.owner, &st.net).await? {
        if let Err(e) = exchange(&st.owner, &up).await {
            tracing::info!(error = %e, "sync: компьютер не отвязан, связи нет");
            return Err(offline());
        }
        let left: bool = sqlx::query_scalar("SELECT EXISTS (SELECT FROM sync_log)")
            .fetch_one(&st.owner)
            .await?;
        if left {
            return Err(AppError::Validation(i18n::tr("device-unlink-unsent").into()));
        }
        let r = up
            .exchange(up.post("core/devices/unlink").json(&contracts::api::UnlinkedBy {
                user_id: Some(who.user_id),
                confirmed_by: Some(who.by.code().to_owned()),
            }))
            .await
            .map_err(|_| offline())?;
        // 401 — сервер уже отключил этот компьютер.
        if !r.status().is_success() && r.status() != StatusCode::UNAUTHORIZED {
            return Err(offline());
        }
    }
    module_core::devices::unlink(&s.db, ctx.device()?, Some((who.user_id, who.by))).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// «Продолжить здесь»: сервер передаёт документ, и он сразу приходит сюда.
async fn take_route(
    Extension(st): Extension<Arc<LocalState>>,
    ctx: Ctx,
    Json(b): Json<TakeInput>,
) -> AppResult<Json<()>> {
    let up = upstream_of(&st.owner, &st.net).await?.ok_or(AppError::NotFound)?;
    take(&st.owner, &up, b.document_id, ctx.user_id).await?;
    Ok(Json(()))
}

/// Забрать документ и получить его последние правки.
pub async fn take(owner: &PgPool, up: &dyn Upstream, document: Uuid, user: Option<Uuid>) -> AppResult<()> {
    match up.take(document, user).await {
        Err(AppError::Internal(e)) => {
            tracing::info!(error = %e, "sync: документ не забрать");
            return Err(AppError::Conflict(i18n::tr("take-offline").into()));
        }
        done => done?,
    }
    crate::pull::pull_all(owner, up).await?;
    Ok(())
}

/// «Продолжить смену» здесь: PIN-код проверяется на этом компьютере, чья смена — решает сервер.
async fn take_shift_route(
    State(s): State<AppState>,
    Extension(st): Extension<Arc<LocalState>>,
    ctx: Ctx,
    Json(b): Json<TakeShiftInput>,
) -> AppResult<Json<()>> {
    let up = upstream_of(&st.owner, &st.net).await?.ok_or(AppError::NotFound)?;
    take_shift(&s.db, &st.owner, &up, &ctx, &b).await?;
    Ok(Json(()))
}

/// Продолжить смену другого компьютера и получить её чеки. Смену берёт вошедший сотрудник.
pub async fn take_shift(
    db: &Db,
    owner: &PgPool,
    up: &dyn Upstream,
    ctx: &Ctx,
    input: &TakeShiftInput,
) -> AppResult<()> {
    let user_id = ctx.user()?;
    let given = input.confirmation.as_ref();
    let who = module_auth::confirm_by_any(db, ctx, Permission::PosShiftOpenClose, given, chrono::Utc::now()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    module_pos::services::handover::check(&mut tx, ctx.device()?.device_id, input.cash_counted).await?;
    tx.commit().await?;
    let ask = HandOver {
        shift_id: input.shift_id,
        from_device: input.device_id,
        user_id,
        confirmed_by: who.by.as_str().to_owned(),
        cash_counted: input.cash_counted,
    };
    // Своё — раньше: только что закрытую здесь смену сервер ещё считал бы открытой.
    let done = async {
        push_all(owner, up).await?;
        up.take_shift(&ask).await?;
        crate::pull::pull_all(owner, up).await
    };
    match done.await {
        Err(AppError::Internal(e)) => {
            tracing::info!(error = %e, "sync: смену не продолжить");
            Err(AppError::Conflict(i18n::tr("shift-take-offline").into()))
        }
        other => other.map(|_| ()),
    }
}

async fn status_route(Extension(st): Extension<Arc<LocalState>>) -> AppResult<Json<LocalStatus>> {
    Ok(Json(LocalStatus {
        pin_free: st.net.is_pin_free(),
        ..status(&st.owner).await?
    }))
}

fn offline_test_of(net: &Net) -> Json<OfflineTest> {
    Json(OfflineTest {
        available: net.is_dev(),
        on: net.is_closed(),
        pin_free: net.is_pin_free(),
    })
}

async fn offline_test(Extension(st): Extension<Arc<LocalState>>) -> Json<OfflineTest> {
    offline_test_of(&st.net)
}

async fn owner_only(s: &AppState, ctx: &Ctx) -> AppResult<()> {
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    let owner = module_auth::is_owner(&mut tx, ctx.user()?).await?;
    tx.commit().await?;
    if owner { Ok(()) } else { Err(AppError::Forbidden) }
}

/// Включает только владелец (задача 442).
async fn offline_test_start(
    State(s): State<AppState>,
    Extension(st): Extension<Arc<LocalState>>,
    ctx: Ctx,
) -> AppResult<Json<OfflineTest>> {
    owner_only(&s, &ctx).await?;
    st.net.set_closed(true)?;
    Ok(offline_test_of(&st.net))
}

async fn offline_test_stop(Extension(st): Extension<Arc<LocalState>>) -> AppResult<Json<OfflineTest>> {
    st.net.set_closed(false)?;
    Ok(offline_test_of(&st.net))
}

/// «Проверка без PIN-кодов» (ADR-0079): включает только владелец и своим PIN-кодом, даже если он уже вошёл (замечание
/// 837); выключить можно без кода. Включение и выключение — в журнале действий.
async fn pin_free_start(
    State(s): State<AppState>,
    Extension(st): Extension<Arc<LocalState>>,
    ctx: Ctx,
    Json(req): Json<contracts::api::DeleteRoleRequest>,
) -> AppResult<Json<OfflineTest>> {
    owner_only(&s, &ctx).await?;
    let who =
        module_auth::confirm_by_owner(&s.db, &ctx, req.confirmation.as_ref(), i18n::tr("pin-free-owner-only")).await?;
    pin_free_set(&s, &st, &ctx, true, who.by).await
}

async fn pin_free_stop(
    State(s): State<AppState>,
    Extension(st): Extension<Arc<LocalState>>,
    ctx: Ctx,
) -> AppResult<Json<OfflineTest>> {
    pin_free_set(&s, &st, &ctx, false, audit::Confirmed::None).await
}

async fn pin_free_set(
    s: &AppState,
    st: &LocalState,
    ctx: &Ctx,
    on: bool,
    by: audit::Confirmed,
) -> AppResult<Json<OfflineTest>> {
    if st.net.is_pin_free() != on {
        let device = ctx.device()?.device_id;
        let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
        audit::record(
            &mut tx,
            audit::Entry {
                tenant_id: ctx.tenant_id,
                user_id: Some(ctx.user()?),
                device_id: Some(device),
                entity: "devices",
                entity_id: device,
                action: audit::Action::Update,
                confirmed_by: by,
                diff: Some(serde_json::json!({ "pin_free": on })),
                comment: Some(if on {
                    i18n::tr("pin-free-on")
                } else {
                    i18n::tr("pin-free-off")
                }),
            },
        )
        .await?;
        // Отказ (рабочий сервер) — раньше записи в журнал: транзакция не фиксируется.
        st.net.set_pin_free(on)?;
        tx.commit().await?;
    }
    Ok(offline_test_of(&st.net))
}
