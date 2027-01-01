//! Работа ПК без связи (ТЗ §3.3; ADR-0044 п. 1): база ПК связывается с сервером учёта начальной копией; без связи на
//! ПК проходят приход, списание, продажи и возврат; связь вернулась — журнал уходит на сервер, и на сервере всё
//! сошлось с ПК до штуки и тиына, без дублей (повтор пакета и повтор строк ничего не меняют). Операция, прерванная
//! посредине, не оставляет записи в журнале.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use axum::body::Body;
use axum::extract::Request;
use axum::http::StatusCode;
use axum::middleware::Next;
use axum::response::IntoResponse;
use axum::{Json, Router};
use common::{TestDb, call, sign_in};
use contracts::RoleCode;
use contracts::sync::{
    BootstrapInput, ClaimInput, Claimed, FilesInput, HandOver, Presence, PresenceInput, Pull, PushInput, PushResult,
    Snapshot,
};
use http_body_util::BodyExt;
use module_sync::files;
use module_sync::local::{self, Upstream};
use module_sync::net::Net;
use module_sync::once;
use module_sync::pull;
use module_sync::tables;
use platform::http::BoxFuture;
use platform::session::SessionKeys;
use platform::{AppError, AppResult, Db};
use retail_server::seed;
use serde_json::{Value, json};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{PgPool, Row};
use tower::ServiceExt;
use uuid::Uuid;

const EMAIL: &str = "owner@sync.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";
const DATE: &str = "2026-12-02";

/// Сервер учёта в тесте — тот же Router, что на сервере; `online = false` — связи нет.
struct TestUpstream {
    app: Router,
    token: String,
    online: AtomicBool,
    /// Столько ближайших ответов не дойдёт: сервер запрос выполнил, связь оборвалась на обратном пути.
    lost: AtomicUsize,
}

impl TestUpstream {
    async fn send(&self, method: &str, path: &str, body: Option<Value>) -> AppResult<Value> {
        if !self.online.load(Ordering::SeqCst) {
            return Err(AppError::Internal("нет связи с сервером".into()));
        }
        let r = call(&self.app, method, path, &[("x-device-token", &self.token)], body).await;
        if r.status == StatusCode::CONFLICT && r.body["code"] == "conflict" {
            return Err(AppError::Conflict(r.body["message"].as_str().unwrap().to_owned()));
        }
        if r.status == StatusCode::CONFLICT && r.body["code"] == "unsent" {
            return Err(AppError::Unsent(r.body["message"].as_str().unwrap().to_owned()));
        }
        if r.status != StatusCode::OK {
            return Err(AppError::Internal(format!("сервер ответил {}: {}", r.status, r.body)));
        }
        if self.lost.load(Ordering::SeqCst) > 0 {
            self.lost.fetch_sub(1, Ordering::SeqCst);
            return Err(AppError::Internal("нет связи с сервером: ответ не дошёл".into()));
        }
        Ok(r.body)
    }

    async fn raw(&self, method: &str, id: Uuid, bytes: Vec<u8>) -> (StatusCode, Vec<u8>) {
        raw(
            &self.app,
            method,
            &format!("/api/v1/sync/files/{id}"),
            ("x-device-token", &self.token),
            bytes,
        )
        .await
    }
}

/// Запрос с содержимым файла вместо JSON.
async fn raw(app: &Router, method: &str, path: &str, auth: (&str, &str), bytes: Vec<u8>) -> (StatusCode, Vec<u8>) {
    let req = Request::builder()
        .method(method)
        .uri(path)
        .header(auth.0, auth.1)
        .header("content-type", "image/png")
        .body(Body::from(bytes))
        .unwrap();
    let r = app.clone().oneshot(req).await.unwrap();
    let status = r.status();
    (status, r.into_body().collect().await.unwrap().to_bytes().to_vec())
}

impl Upstream for TestUpstream {
    fn snapshot(&self) -> BoxFuture<'_, AppResult<Snapshot>> {
        Box::pin(
            async move { Ok(serde_json::from_value(self.send("GET", "/api/v1/sync/snapshot", None).await?).unwrap()) },
        )
    }
    fn push<'a>(&'a self, batch: &'a PushInput) -> BoxFuture<'a, AppResult<PushResult>> {
        Box::pin(async move {
            let body = serde_json::to_value(batch).unwrap();
            Ok(serde_json::from_value(self.send("POST", "/api/v1/sync/push", Some(body)).await?).unwrap())
        })
    }
    fn pull(&self, after: i64, epoch: Option<Uuid>) -> BoxFuture<'_, AppResult<Pull>> {
        Box::pin(async move {
            let epoch = epoch.map(|e| format!("&epoch={e}")).unwrap_or_default();
            let path = format!("/api/v1/sync/pull?after={after}{epoch}");
            Ok(serde_json::from_value(self.send("GET", &path, None).await?).unwrap())
        })
    }
    fn claim<'a>(&'a self, input: &'a ClaimInput) -> BoxFuture<'a, AppResult<Claimed>> {
        Box::pin(async move {
            let body = serde_json::to_value(input).unwrap();
            Ok(serde_json::from_value(self.send("POST", "/api/v1/sync/claim", Some(body)).await?).unwrap())
        })
    }
    fn take_shift<'a>(&'a self, input: &'a HandOver) -> BoxFuture<'a, AppResult<()>> {
        Box::pin(async move {
            let body = serde_json::to_value(input).unwrap();
            self.send("POST", "/api/v1/sync/take-shift", Some(body))
                .await
                .map(|_| ())
        })
    }
    fn files_missing<'a>(&'a self, q: &'a FilesInput) -> BoxFuture<'a, AppResult<Vec<Uuid>>> {
        Box::pin(async move {
            let body = serde_json::to_value(q).unwrap();
            Ok(serde_json::from_value(self.send("POST", "/api/v1/sync/files/missing", Some(body)).await?).unwrap())
        })
    }
    fn file_put(&self, id: Uuid, bytes: Vec<u8>) -> BoxFuture<'_, AppResult<()>> {
        Box::pin(async move {
            let (status, _) = self.raw("POST", id, bytes).await;
            assert_eq!(status, StatusCode::OK);
            Ok(())
        })
    }
    fn file_get(&self, id: Uuid) -> BoxFuture<'_, AppResult<Option<Vec<u8>>>> {
        Box::pin(async move {
            let (status, bytes) = self.raw("GET", id, Vec::new()).await;
            Ok((status == StatusCode::OK).then_some(bytes))
        })
    }
    fn ping(&self) -> BoxFuture<'_, AppResult<u32>> {
        Box::pin(async move {
            let h = self.send("GET", "/api/v1/core/health", None).await?;
            Ok(u32::try_from(h["migrations"].as_u64().unwrap()).unwrap())
        })
    }
    fn presence<'a>(&'a self, me: &'a PresenceInput) -> BoxFuture<'a, AppResult<Vec<Presence>>> {
        Box::pin(async move {
            let body = serde_json::to_value(me).unwrap();
            Ok(serde_json::from_value(self.send("POST", "/api/v1/sync/presence", Some(body)).await?).unwrap())
        })
    }
}

/// Сервер ПК: тот же Router поверх базы ПК; его подключения пишут журнал изменений (`retail.node = 'local'`).
async fn local_pool(local: &TestDb) -> Db {
    let url = std::env::var("TEST_APP_DATABASE_URL").unwrap();
    let base: PgConnectOptions = url.parse().unwrap();
    let db_name: String = sqlx::query_scalar("SELECT current_database()")
        .fetch_one(&local.owner)
        .await
        .unwrap();
    let opts = base.database(&db_name).options([("retail.node", "local")]);
    let pool = PgPoolOptions::new()
        .max_connections(3)
        .connect_with(opts)
        .await
        .unwrap();
    Db::from_pool(pool)
}

async fn local_app(local: &TestDb) -> Router {
    let keys = SessionKeys::new(b"local-secret-local-secret-local-secret".to_vec(), 12);
    retail_server::app(retail_server::state_with_files(
        local_pool(local).await,
        keys,
        local.files(),
    ))
}

async fn post(app: &Router, auth: &str, path: &str, body: Value) -> common::Resp {
    call(app, "POST", path, &[("authorization", auth)], Some(body)).await
}

fn id(v: &Value) -> Uuid {
    Uuid::parse_str(v.as_str().unwrap()).unwrap()
}

fn confirm() -> Value {
    json!({ "confirmation": { "by": "pin", "pin": PIN } })
}

/// Все строки магазина в копируемой таблице — по ключу, для сравнения ПК и сервера. Пароль и счётчик неверных
/// PIN-кодов у компьютера и сервера не общие.
async fn rows(pool: &PgPool, t: &str, tenant: Uuid) -> Vec<String> {
    let tq = tables::quote(t);
    let filter = if t == "tenants" { "x.id" } else { "x.tenant_id" };
    let mut out: Vec<String> = sqlx::query(&format!(
        "SELECT CASE WHEN $2 THEN to_jsonb(x) - 'password_hash' - 'pin_failed_count' - 'pin_locked_until'
                     ELSE to_jsonb(x) END::text AS r
         FROM {tq} x WHERE {filter} = $1"
    ))
    .bind(tenant)
    .bind(t == "users")
    .fetch_all(pool)
    .await
    .unwrap()
    .iter()
    .map(|r| r.get::<String, _>("r"))
    .collect();
    out.sort();
    out
}

async fn assert_same(local: &PgPool, central: &PgPool, tenant: Uuid) {
    for t in tables::PUSHED {
        let (l, c) = (rows(local, t, tenant).await, rows(central, t, tenant).await);
        assert_eq!(
            l.len(),
            c.len(),
            "{t}: строк на ПК {} и на сервере {}",
            l.len(),
            c.len()
        );
        assert!(l == c, "{t}: строки на ПК и на сервере различаются");
    }
    let passwords: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE password_hash <> ''")
        .fetch_one(local)
        .await
        .unwrap();
    assert_eq!(passwords, 0, "пароль остаётся на сервере учёта");
}

#[tokio::test]
async fn offline_sales_return_receipt_writeoff_then_sync_matches_without_duplicates() {
    let central = TestDb::new().await;
    let local_db = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (device, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let up = TestUpstream {
        app: capp.clone(),
        token: device.clone(),
        online: AtomicBool::new(true),
        lost: AtomicUsize::new(0),
    };

    // Связать базу ПК с сервером: начальная копия.
    let st = local::bootstrap(
        &local_db.owner,
        &up,
        &BootstrapInput {
            upstream: "http://test".into(),
            device_token: device.clone(),
        },
    )
    .await
    .unwrap();
    assert!(st.linked && st.pending == 0, "{st:?}");
    assert_same(&local_db.owner, &central.owner, s.tenant_id).await;

    // Связи нет. Вход на ПК — тем же компьютером и PIN-кодом.
    up.online.store(false, Ordering::SeqCst);
    let lapp = local_app(&local_db).await;
    let login = call(
        &lapp,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", &device)],
        Some(json!({ "user_id": o.user_id, "pin": PIN })),
    )
    .await;
    assert_eq!(login.status, StatusCode::OK, "{:?}", login.body);
    let auth = format!("Bearer {}", login.body["session_token"].as_str().unwrap());

    // Приход: «Ботильоны» 37 × 3, 38 × 2.
    let refs = call(
        &lapp,
        "GET",
        "/api/v1/catalog/references",
        &[("authorization", &auth)],
        None,
    )
    .await
    .body;
    let find = |list: &str, key: &str, val: &str| {
        id(&refs[list].as_array().unwrap().iter().find(|x| x[key] == val).unwrap()["id"])
    };
    let scale = refs["size_scales"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "Обувь RU")
        .unwrap()
        .clone();
    let size = |l: &str| {
        id(&scale["values"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["label"] == l)
            .unwrap()["id"])
    };
    let doc = post(
        &lapp,
        &auth,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    assert_eq!(doc.status, StatusCode::OK, "{:?}", doc.body);
    let doc_id = id(&doc.body["id"]);
    let p = post(
        &lapp,
        &auth,
        &format!("/api/v1/stock/receipts/{doc_id}/products"),
        json!({
            "version": doc.body["version"], "name": "Ботильоны замша", "article": "BT-901", "category_id": find("categories", "name", "Обувь"),
            "type_name": "Ботильоны", "gender": "female", "season": "demi", "unit_cost": 1_200_000, "sale_price": 2_400_000,
            "sizes": [{ "size_value_id": size("37"), "qty": 3 }, { "size_value_id": size("38"), "qty": 2 }]
        }),
    )
    .await;
    assert_eq!(p.status, StatusCode::OK, "{:?}", p.body);
    let posted = post(
        &lapp,
        &auth,
        &format!("/api/v1/stock/receipts/{doc_id}/post"),
        confirm(),
    )
    .await;
    assert_eq!(posted.status, StatusCode::OK, "{:?}", posted.body);
    let lines = posted.body["lines"].as_array().unwrap();
    let sku = |l: &str| id(&lines.iter().find(|x| x["size_label"] == l).unwrap()["sku_id"]);
    let (sku37, sku38) = (sku("37"), sku("38"));

    // Списание 38 × 1.
    let reason = |op: &str| {
        id(&refs["reasons"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["operation"] == op && x["name"] != "другое")
            .unwrap()["id"])
    };
    let w = post(
        &lapp,
        &auth,
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": DATE, "lines": [{ "sku_id": sku38, "qty": 1, "reason_id": reason("writeoff") }] }),
    )
    .await;
    assert_eq!(w.status, StatusCode::OK, "{:?}", w.body);
    let wp = post(
        &lapp,
        &auth,
        &format!("/api/v1/stock/writeoffs/{}/post", id(&w.body["id"])),
        confirm(),
    )
    .await;
    assert_eq!(wp.status, StatusCode::OK, "{:?}", wp.body);

    // Смена, две продажи (наличные со сдачей, карта), возврат по первой.
    let opened = post(
        &lapp,
        &auth,
        "/api/v1/pos/shifts/open",
        json!({ "cash_start": 1_000_000 }),
    )
    .await;
    assert_eq!(opened.status, StatusCode::OK, "{:?}", opened.body);
    let a = Uuid::now_v7();
    let s1 = post(
        &lapp,
        &auth,
        "/api/v1/pos/checks",
        json!({ "id": a, "lines": [{ "sku_id": sku37, "qty": 2 }],
        "payments": [{ "method": "cash", "amount": 4_800_000, "cash_given": 5_000_000 }] }),
    )
    .await;
    assert_eq!(s1.status, StatusCode::OK, "{:?}", s1.body);
    let s2 = post(
        &lapp,
        &auth,
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku38, "qty": 1 }],
        "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] }),
    )
    .await;
    assert_eq!(s2.status, StatusCode::OK, "{:?}", s2.body);
    let r = post(&lapp, &auth, "/api/v1/pos/returns", json!({ "id": Uuid::now_v7(), "original_check_id": a,
        "lines": [{ "line_id": id(&s1.body["lines"][0]["id"]), "qty": 1 }], "reason_id": reason("return"), "reason_text": null,
        "confirmation": { "by": "pin", "pin": PIN } })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);

    // Без связи: отправка не проходит, журнал копится, ПК знает, с какого времени нет связи.
    assert!(local::push_once(&local_db.owner, &up).await.is_err());
    let st = local::status(&local_db.owner).await.unwrap();
    assert!(!st.online && st.offline_since.is_some() && st.pending > 0, "{st:?}");

    // Операция, прерванная посредине (выключение компьютера), не оставляет записи в журнале.
    let before: i64 = sqlx::query_scalar("SELECT count(*) FROM sync_log")
        .fetch_one(&local_db.owner)
        .await
        .unwrap();
    {
        let opts: PgConnectOptions = std::env::var("TEST_APP_DATABASE_URL").unwrap().parse().unwrap();
        let name: String = sqlx::query_scalar("SELECT current_database()")
            .fetch_one(&local_db.owner)
            .await
            .unwrap();
        let pool = PgPoolOptions::new()
            .max_connections(1)
            .connect_with(opts.database(&name).options([("retail.node", "local")]))
            .await
            .unwrap();
        let mut tx = pool.begin().await.unwrap();
        sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
            .bind(s.tenant_id.to_string())
            .execute(&mut *tx)
            .await
            .unwrap();
        sqlx::query("UPDATE products SET name = 'не сохранится' WHERE article = 'BT-901'")
            .execute(&mut *tx)
            .await
            .unwrap();
        let inside: i64 = sqlx::query_scalar("SELECT count(*) FROM sync_log")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        assert!(inside > before);
        drop(tx);
        pool.close().await;
    }
    let after: i64 = sqlx::query_scalar("SELECT count(*) FROM sync_log")
        .fetch_one(&local_db.owner)
        .await
        .unwrap();
    assert_eq!(after, before);

    // Связь вернулась — всё ушло, на сервере всё как на ПК.
    up.online.store(true, Ordering::SeqCst);
    let sent = local::push_all(&local_db.owner, &up).await.unwrap();
    assert!(sent > 0);
    let st = local::status(&local_db.owner).await.unwrap();
    assert!(st.online && st.pending == 0 && st.offline_since.is_none(), "{st:?}");
    assert_same(&local_db.owner, &central.owner, s.tenant_id).await;

    // До штуки и тиына: остатки и деньги смены на сервере.
    let qty = |pool: PgPool| async move {
        sqlx::query("SELECT sku_id, qty, cost_amount FROM stock_balances WHERE sku_id = ANY($1) ORDER BY sku_id")
            .bind(vec![sku37, sku38])
            .fetch_all(&pool)
            .await
            .unwrap()
            .iter()
            .map(|r| {
                (
                    r.get::<Uuid, _>("sku_id"),
                    r.get::<i32, _>("qty"),
                    r.get::<i64, _>("cost_amount"),
                )
            })
            .collect::<Vec<_>>()
    };
    let server = qty(central.owner.clone()).await;
    assert_eq!(server, qty(local_db.owner.clone()).await);
    // 37: 3 − 2 + 1 = 2; 38: 2 − 1 − 1 = 0.
    let q: Vec<i32> = server.iter().map(|x| x.1).collect();
    let want = if sku37 < sku38 { vec![2, 0] } else { vec![0, 2] };
    assert_eq!(q, want);
    let money: i64 = sqlx::query_scalar("SELECT coalesce(sum(total), 0)::bigint FROM pos_checks WHERE kind = 'sale'")
        .fetch_one(&central.owner)
        .await
        .unwrap();
    assert_eq!(money, 7_200_000);

    // Без дублей: тот же пакет второй раз не применяется; те же строки новым пакетом ничего не меняют.
    let again: Vec<contracts::sync::SyncRow> = Vec::new();
    let dup = PushInput {
        epoch: None,
        sent_at: None,
        pulled: None,
        batch_id: Uuid::now_v7(),
        rows: again,
    };
    let first = up.push(&dup).await.unwrap();
    let second = up.push(&dup).await.unwrap();
    assert!(!first.duplicate && second.duplicate);
    let snapshot_rows = up.snapshot().await.unwrap();
    let replay = PushInput {
        epoch: None,
        sent_at: None,
        pulled: None,
        batch_id: Uuid::now_v7(),
        rows: snapshot_rows
            .tables
            .iter()
            .filter(|t| tables::PUSHED.contains(&t.name.as_str()))
            .flat_map(|t| {
                t.rows.iter().map(|r| contracts::sync::SyncRow {
                    seq: 0,
                    tbl: t.name.clone(),
                    op: "upsert".into(),
                    pk: json!({}),
                    row: Some(r.clone()),
                    tx: None,
                    cols: None,
                    at: None,
                })
            })
            .take(module_sync::central::MAX_ROWS)
            .collect(),
    };
    assert!(!up.push(&replay).await.unwrap().duplicate);
    assert_same(&local_db.owner, &central.owner, s.tenant_id).await;

    // Чужой магазин в пакете — отказ, ничего не применено.
    let foreign = PushInput {
        epoch: None,
        sent_at: None,
        pulled: None,
        batch_id: Uuid::now_v7(),
        rows: vec![contracts::sync::SyncRow {
            seq: 0,
            tbl: "suppliers".into(),
            op: "upsert".into(),
            pk: json!({}),
            row: Some(json!({ "id": Uuid::now_v7(), "tenant_id": Uuid::now_v7(), "name": "Чужой" })),
            tx: None,
            cols: None,
            at: None,
        }],
    };
    assert!(up.push(&foreign).await.is_err());

    central.drop().await;
    local_db.drop().await;
}

/// Новая таблица магазина не теряется при работе без связи: каждая либо копируется (и на ней стоит триггер журнала),
/// либо только в начальной копии, либо явно не копируется.
#[tokio::test]
async fn every_store_table_is_tracked_or_listed() {
    let t = TestDb::new().await;
    let all: Vec<String> = sqlx::query_scalar(
        "SELECT c.relname::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r'
           AND (EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id') OR c.relname = 'tenants')
         ORDER BY 1",
    )
    .fetch_all(&t.owner)
    .await
    .unwrap();
    let unlisted: Vec<&String> = all
        .iter()
        .filter(|n| {
            !tables::PUSHED.contains(&n.as_str())
                && !tables::COUNTED.contains(&n.as_str())
                && !tables::SNAPSHOT_ONLY.contains(&n.as_str())
                && !tables::NOT_COPIED.contains(&n.as_str())
        })
        .collect();
    assert!(unlisted.is_empty(), "таблицы без решения о копировании: {unlisted:?}");
    let tracked: Vec<String> = sqlx::query_scalar(
        "SELECT c.relname::text FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE g.tgname = 'sync_capture'",
    )
    .fetch_all(&t.owner)
    .await
    .unwrap();
    let missing: Vec<&&str> = tables::PUSHED
        .iter()
        .filter(|n| !tracked.iter().any(|x| x == *n))
        .collect();
    assert!(missing.is_empty(), "нет триггера журнала: {missing:?}");
    t.drop().await;
}

/// Уведомление без связи (ADR-0046; задача 1): смена закрыта с расхождением на ПК — уведомление создаётся на ПК,
/// после обмена оно на сервере учёта одно, и разбор событий на сервере второго не создаёт.
#[tokio::test]
async fn offline_notification_is_created_locally_and_not_duplicated_after_sync() {
    let central = TestDb::new().await;
    let local_db = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (device, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let up = TestUpstream {
        app: capp.clone(),
        token: device.clone(),
        online: AtomicBool::new(true),
        lost: AtomicUsize::new(0),
    };
    local::bootstrap(
        &local_db.owner,
        &up,
        &BootstrapInput {
            upstream: "http://test".into(),
            device_token: device.clone(),
        },
    )
    .await
    .unwrap();
    up.online.store(false, Ordering::SeqCst);
    let lapp = local_app(&local_db).await;
    let login = call(
        &lapp,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", &device)],
        Some(json!({ "user_id": o.user_id, "pin": PIN })),
    )
    .await;
    let auth = format!("Bearer {}", login.body["session_token"].as_str().unwrap());
    let refs = call(
        &lapp,
        "GET",
        "/api/v1/catalog/references",
        &[("authorization", &auth)],
        None,
    )
    .await
    .body;
    let reason = refs["reasons"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["operation"] == "cash_diff" && x["name"] != "другое")
        .unwrap()["id"]
        .clone();
    post(
        &lapp,
        &auth,
        "/api/v1/pos/shifts/open",
        json!({ "cash_start": 1_000_000 }),
    )
    .await;
    let closed = post(
        &lapp,
        &auth,
        "/api/v1/pos/shifts/current/close",
        json!({ "cash_counted": 990_000, "cash_next": 0, "diff_reason_id": reason, "diff_comment": null,
                "z_sum": null, "z_number": null, "drop_held": true }),
    )
    .await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);

    // Шину событий разбирает сервер ПК — уведомление есть без связи.
    let local_app_db = {
        let opts: PgConnectOptions = std::env::var("TEST_APP_DATABASE_URL").unwrap().parse().unwrap();
        let name: String = sqlx::query_scalar("SELECT current_database()")
            .fetch_one(&local_db.owner)
            .await
            .unwrap();
        Db::from_pool(
            PgPoolOptions::new()
                .max_connections(2)
                .connect_with(opts.database(&name).options([("retail.node", "local")]))
                .await
                .unwrap(),
        )
    };
    module_core::outbox::run_once(&local_app_db, &retail_server::outbox_handlers(), 100)
        .await
        .unwrap();
    let count = |pool: PgPool| async move {
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM notifications WHERE event = 'pos.shift_diff'")
            .fetch_one(&pool)
            .await
            .unwrap()
    };
    let here = count(local_db.owner.clone()).await;
    assert!(here > 0);

    // Связь вернулась: на сервере столько же, и разбор событий сервера второго не создаёт (outbox не копируется).
    up.online.store(true, Ordering::SeqCst);
    local::push_all(&local_db.owner, &up).await.unwrap();
    assert_eq!(count(central.owner.clone()).await, here);
    module_core::outbox::run_once(&central.db, &retail_server::outbox_handlers(), 100)
        .await
        .unwrap();
    assert_eq!(count(central.owner.clone()).await, here);
    assert_same(&local_db.owner, &central.owner, s.tenant_id).await;
    central.drop().await;
    local_db.drop().await;
}

/// Задача 442: имитация отсутствия связи. Выход закрыт — к серверу не уходит ни одного запроса, в том числе после
/// перезапуска; включает только владелец; с рабочим сервером её нет; открыт — обмен обычным путём, без дублей.
#[tokio::test]
async fn offline_test_sends_nothing_until_switched_off() {
    let central = TestDb::new().await;
    let local_db = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let user = |r: RoleCode| s.users.iter().find(|u| u.role == r).unwrap();
    let o = user(RoleCode::Owner);
    let (device, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;

    // Сервер учёта по сети: считает запросы; `dev` — назвал ли он себя сервером разработки.
    let hits = Arc::new(AtomicUsize::new(0));
    let dev = Arc::new(AtomicBool::new(false));
    let (count, is_dev) = (hits.clone(), dev.clone());
    let served = capp
        .clone()
        .layer(axum::middleware::from_fn(move |req: Request, next: Next| {
            count.fetch_add(1, Ordering::SeqCst);
            let health = req.uri().path() == "/api/v1/core/health";
            let dev = is_dev.load(Ordering::SeqCst);
            async move {
                if health {
                    return Json(
                        json!({ "status": "ok", "version": "0", "dev": dev, "migrations": platform::migrate::known() }),
                    )
                    .into_response();
                }
                next.run(req).await
            }
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, served).await.unwrap() });

    // Сервер ПК; `open` — запуск программы: состояние читается из файла.
    let file = std::env::temp_dir().join(format!("net-{}.json", Uuid::now_v7()));
    let state = {
        let url = std::env::var("TEST_APP_DATABASE_URL").unwrap();
        let name: String = sqlx::query_scalar("SELECT current_database()")
            .fetch_one(&local_db.owner)
            .await
            .unwrap();
        let opts = url.parse::<PgConnectOptions>().unwrap().database(&name);
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .connect_with(opts.options([("retail.node", "local")]))
            .await
            .unwrap();
        let keys = SessionKeys::new(b"local-secret-local-secret-local-secret".to_vec(), 12);
        retail_server::state(Db::from_pool(pool), keys)
    };
    let open = || {
        let net = Net::open(&file);
        let origins = ["tauri://localhost".to_owned()];
        let app = retail_server::local_app(state.clone(), &origins, local_db.owner.clone(), net.clone());
        (app, net)
    };
    let (lapp, net) = open();
    let send = async |net: &Net| {
        let up = local::upstream_of(&local_db.owner, net).await.unwrap().unwrap();
        local::push_all(&local_db.owner, &up).await
    };
    let test_of = async |app: &Router| {
        call(app, "GET", "/api/v1/sync/local/offline-test", &[], None)
            .await
            .body
    };

    let linked = call(
        &lapp,
        "POST",
        "/api/v1/sync/local/bootstrap",
        &[],
        Some(json!({ "upstream": upstream, "device_token": device })),
    )
    .await;
    assert_eq!(linked.status, StatusCode::OK, "{:?}", linked.body);

    // Окну программы ответы доступны (CORS): без этого связь с базой ПК не работала.
    let req = Request::builder()
        .uri("/api/v1/sync/local/status")
        .header("origin", "tauri://localhost")
        .body(axum::body::Body::empty())
        .unwrap();
    let resp = lapp.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.headers()["access-control-allow-origin"], "tauri://localhost");

    let login = async |app: &Router, u: &seed::SeededUser, pin: &str| {
        let r = call(
            app,
            "POST",
            "/api/v1/auth/login/pin",
            &[("x-device-token", &device)],
            Some(json!({ "user_id": u.user_id, "pin": pin })),
        )
        .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        format!("Bearer {}", r.body["session_token"].as_str().unwrap())
    };
    let owner = login(&lapp, o, PIN).await;
    let start = "/api/v1/sync/local/offline-test/start";

    // Рабочий сервер: переключателя нет, закрыть выход нельзя.
    send(&net).await.unwrap();
    assert_eq!(
        test_of(&lapp).await,
        json!({ "available": false, "on": false, "pin_free": false })
    );
    assert_eq!(
        post(&lapp, &owner, start, json!({})).await.status,
        StatusCode::FORBIDDEN
    );

    // Сервер разработки: включает владелец, а управляющий и продавец — нет.
    dev.store(true, Ordering::SeqCst);
    send(&net).await.unwrap();
    assert_eq!(
        test_of(&lapp).await,
        json!({ "available": true, "on": false, "pin_free": false })
    );
    for role in [RoleCode::Manager, RoleCode::Seller] {
        let u = user(role);
        let auth = login(&lapp, u, &u.temporary_pin).await;
        assert_eq!(post(&lapp, &auth, start, json!({})).await.status, StatusCode::FORBIDDEN);
    }
    let on = post(&lapp, &owner, start, json!({})).await;
    assert_eq!(
        on.body,
        json!({ "available": true, "on": true, "pin_free": false }),
        "{:?}",
        on.status
    );

    // Работа идёт, наружу — ни одного запроса; то же после перезапуска программы.
    let before = hits.load(Ordering::SeqCst);
    let shift = post(
        &lapp,
        &owner,
        "/api/v1/pos/shifts/open",
        json!({ "cash_start": 1_000_000 }),
    )
    .await;
    assert_eq!(shift.status, StatusCode::OK, "{:?}", shift.body);
    assert!(send(&net).await.is_err());
    let (lapp, net) = open();
    assert_eq!(
        test_of(&lapp).await,
        json!({ "available": true, "on": true, "pin_free": false })
    );
    assert!(send(&net).await.is_err());
    let again = call(
        &lapp,
        "POST",
        "/api/v1/sync/local/bootstrap",
        &[],
        Some(json!({ "upstream": upstream, "device_token": device })),
    )
    .await;
    assert_ne!(again.status, StatusCode::OK);
    local::spawn_pusher(
        local_db.owner.clone(),
        net.clone(),
        Arc::new(|| Box::pin(async { Ok(None) })),
    );
    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    assert_eq!(hits.load(Ordering::SeqCst), before, "запрос ушёл на сервер");
    let st = local::status(&local_db.owner).await.unwrap();
    assert!(!st.online && st.offline_since.is_some() && st.pending > 0, "{st:?}");

    // Выключили — отправка в фоне сразу досылает всё сама.
    let off = post(&lapp, "", "/api/v1/sync/local/offline-test/stop", json!({})).await;
    assert_eq!(off.body, json!({ "available": true, "on": false, "pin_free": false }));
    let mut left = 50;
    loop {
        let st = local::status(&local_db.owner).await.unwrap();
        if st.online && st.pending == 0 {
            break;
        }
        assert!(left > 0, "не отправлено: {st:?}");
        left -= 1;
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    }
    assert_same(&local_db.owner, &central.owner, s.tenant_id).await;

    std::fs::remove_file(&file).ok();
    central.drop().await;
    local_db.drop().await;
}

/// ADR-0079: «Проверка без PIN-кодов». С рабочим сервером её не включить ни из программы, ни прямым запросом, ни файлом,
/// который остался от сервера разработки; сервер учёта сверяет PIN-код всегда. С сервером разработки её включает
/// владелец: вход и подтверждения проходят с любым кодом, в том числе без связи, а права — прежние.
#[tokio::test]
async fn pin_free_test_mode_only_with_dev_server_and_keeps_rights() {
    let central = TestDb::new().await;
    let local_db = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let user = |r: RoleCode| s.users.iter().find(|u| u.role == r).unwrap();
    let (o, m, seller) = (user(RoleCode::Owner), user(RoleCode::Manager), user(RoleCode::Seller));
    let (device, owner_central) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;

    assert!(
        receipt(&capp, &owner_central, "Сапоги", "S-1", 1)
            .await
            .status
            .is_success()
    );

    let dev = Arc::new(AtomicBool::new(false));
    let is_dev = dev.clone();
    let served = capp
        .clone()
        .layer(axum::middleware::from_fn(move |req: Request, next: Next| {
            let health = req.uri().path() == "/api/v1/core/health";
            let dev = is_dev.load(Ordering::SeqCst);
            async move {
                if health {
                    let known = platform::migrate::known();
                    return Json(json!({ "status": "ok", "version": "0", "dev": dev, "migrations": known }))
                        .into_response();
                }
                next.run(req).await
            }
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, served).await.unwrap() });

    let file = std::env::temp_dir().join(format!("net-{}.json", Uuid::now_v7()));
    let keys = SessionKeys::new(b"local-secret-local-secret-local-secret".to_vec(), 12);
    let state = retail_server::state(local_db.db.clone(), keys);
    let open = || {
        let net = Net::open(&file);
        let app = retail_server::local_app(state.clone(), &[], local_db.owner.clone(), net.clone());
        (app, net)
    };
    // Файл от сервера разработки остался, а компьютер связали с другим сервером — средства проверки выключаются сразу.
    let left = json!({ "dev_server": "https://dev.test", "closed": false, "pin_free": true });
    std::fs::write(&file, left.to_string()).unwrap();
    let (lapp, net) = open();
    let link = json!({ "upstream": upstream, "device_token": device });
    let linked = post(&lapp, "", "/api/v1/sync/local/bootstrap", link).await;
    assert_eq!(linked.status, StatusCode::OK, "{:?}", linked.body);
    assert_eq!(linked.body["pin_free"], json!(false));
    let ping = async |net: &Net| {
        let up = local::upstream_of(&local_db.owner, net).await.unwrap().unwrap();
        local::push_all(&local_db.owner, &up).await
    };
    let login = async |app: &Router, u: &seed::SeededUser, pin: &str| {
        let body = json!({ "user_id": u.user_id, "pin": pin });
        call(
            app,
            "POST",
            "/api/v1/auth/login/pin",
            &[("x-device-token", &device)],
            Some(body),
        )
        .await
    };
    let auth_of = |r: &common::Resp| format!("Bearer {}", r.body["session_token"].as_str().unwrap());
    let (start, stop) = ("/api/v1/sync/local/pin-free/start", "/api/v1/sync/local/pin-free/stop");
    // Продажа без остатка: у продавца права нет, подтверждает управляющий.
    let sku: Uuid = sqlx::query_scalar("SELECT id FROM skus WHERE tenant_id = $1 LIMIT 1")
        .bind(s.tenant_id)
        .fetch_one(&local_db.owner)
        .await
        .unwrap();
    let approve = async |app: &Router, auth: &str, who: Option<Uuid>, pin: &str| {
        let body = json!({ "check_id": Uuid::now_v7(), "kind": "no_stock",
                           "lines": [{ "sku_id": sku, "qty": 1, "discount": 0 }],
                           "confirmation": { "by": "pin", "pin": pin, "user_id": who } });
        post(app, auth, "/api/v1/pos/approvals", body).await
    };

    let by = |who: Uuid, pin: &str| json!({ "confirmation": { "by": "pin", "pin": pin, "user_id": who } });

    // Рабочий сервер: включить нельзя и с верным кодом владельца, чужой код не проходит.
    ping(&net).await.unwrap();
    let owner = auth_of(&login(&lapp, o, PIN).await);
    assert_eq!(
        post(&lapp, &owner, start, by(o.user_id, PIN)).await.status,
        StatusCode::FORBIDDEN
    );
    assert_ne!(login(&lapp, o, "0000").await.status, StatusCode::OK);
    // У сервера учёта такого маршрута нет вовсе.
    assert_eq!(
        post(&capp, &owner_central, start, json!({})).await.status,
        StatusCode::NOT_FOUND
    );

    // Сервер разработки: включает только владелец.
    dev.store(true, Ordering::SeqCst);
    ping(&net).await.unwrap();
    let manager = auth_of(&login(&lapp, m, &m.temporary_pin).await);
    assert_eq!(
        post(&lapp, &manager, start, json!({})).await.status,
        StatusCode::FORBIDDEN
    );
    assert_eq!(post(&lapp, "", start, json!({})).await.status, StatusCode::UNAUTHORIZED);
    // Замечание 837: владелец уже вошёл, но без его PIN-кода прямой запрос не проходит — ни пустой, ни с неверным кодом,
    // ни с кодом управляющего.
    let none = post(&lapp, &owner, start, json!({})).await;
    assert_eq!(none.body["code"], json!("confirm_required"), "{:?}", none.body);
    for wrong in [
        by(o.user_id, ""),
        by(o.user_id, "0000"),
        by(m.user_id, &m.temporary_pin),
    ] {
        let r = post(&lapp, &owner, start, wrong).await;
        assert!(!r.status.is_success(), "{:?}", r.body);
    }
    assert!(!net.is_pin_free());
    let on = post(&lapp, &owner, start, by(o.user_id, PIN)).await;
    assert_eq!(
        on.body,
        json!({ "available": true, "on": false, "pin_free": true }),
        "{:?}",
        on.status
    );

    // Без связи и после перезапуска: входят все, временный PIN-код менять не просят.
    net.set_closed(true).unwrap();
    let (lapp, net) = open();
    let r = login(&lapp, seller, "0000").await;
    assert_eq!(
        (r.status, &r.body["must_change_pin"]),
        (StatusCode::OK, &json!(false)),
        "{:?}",
        r.body
    );
    let seller_auth = auth_of(&r);
    let me = call(
        &lapp,
        "GET",
        "/api/v1/auth/me",
        &[("authorization", &seller_auth)],
        None,
    )
    .await;
    assert_eq!(me.body["must_change_pin"], json!(false));
    // Права прежние: чего продавцу нельзя, того нельзя, и подтвердить действие без своего права он не может.
    let roles = call(
        &lapp,
        "GET",
        "/api/v1/auth/roles",
        &[("authorization", &seller_auth)],
        None,
    )
    .await;
    assert_eq!(roles.status, StatusCode::FORBIDDEN);
    // Замечание 1301: вошёл без PIN-кода и без связи; связь есть — запрос на телефон уходит. Отвечают с телефона.
    let ask = json!({ "id": Uuid::now_v7(), "permission": "pos.cash_in_out", "title": "Внесение", "lines": [],
                      "amount": 700, "percent_bp": null });
    let asks = "/api/v1/auth/asks";
    let r = post(&lapp, &seller_auth, asks, ask.clone()).await;
    assert_eq!(r.body["message"], json!(i18n::tr("ask-offline")), "{:?}", r.body);
    net.set_closed(false).unwrap();
    let r = post(&lapp, &seller_auth, asks, ask.clone()).await;
    assert_eq!(
        (r.status, &r.body["status"]),
        (StatusCode::OK, &json!("waiting")),
        "{:?}",
        r.body
    );
    let one = format!("{asks}/{}", ask["id"].as_str().unwrap());
    let answer = json!({ "allow": true, "confirmation": by(o.user_id, "0000")["confirmation"] });
    let r = post(&lapp, &owner, &format!("{one}/answer"), answer).await;
    assert_eq!(r.body["message"], json!(i18n::tr("ask-pin-free")), "{:?}", r.body);
    let r = post(&lapp, &seller_auth, &format!("{one}/cancel"), json!({})).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    net.set_closed(true).unwrap();
    let shift = post(&lapp, &owner, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(shift.status, StatusCode::OK, "{:?}", shift.body);
    let own = approve(&lapp, &seller_auth, None, "0000").await;
    assert_eq!(own.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", own.body);
    let by_manager = approve(&lapp, &seller_auth, Some(m.user_id), "0000").await;
    assert!(by_manager.status.is_success(), "{:?}", by_manager.body);
    // Подтверждения нет вовсе — окно по-прежнему нужно.
    let none = approve(&lapp, &seller_auth, Some(m.user_id), "").await;
    assert_eq!(none.body["code"], json!("confirm_required"), "{:?}", none.body);
    // Закрытый доступ остаётся закрытым.
    sqlx::query("UPDATE users SET access_closed_at = now() WHERE id = $1")
        .bind(m.user_id)
        .execute(&local_db.owner)
        .await
        .unwrap();
    assert_ne!(login(&lapp, m, "0000").await.status, StatusCode::OK);
    assert!(
        !approve(&lapp, &seller_auth, Some(m.user_id), "0000")
            .await
            .status
            .is_success()
    );

    // Выключили — PIN-код снова нужен; оба действия — в журнале. Свой PIN-код за это время не изменился.
    let off = post(&lapp, &seller_auth, stop, json!({})).await;
    assert_eq!(off.body["pin_free"], json!(false));
    assert_ne!(login(&lapp, o, "0000").await.status, StatusCode::OK);
    assert_eq!(login(&lapp, o, PIN).await.status, StatusCode::OK);
    let marks: Vec<bool> =
        sqlx::query_scalar("SELECT (diff->>'pin_free')::bool FROM audit_log WHERE diff ? 'pin_free' ORDER BY at, id")
            .fetch_all(&local_db.owner)
            .await
            .unwrap();
    assert_eq!(marks, [true, false]);
    let confirmed: Vec<String> =
        sqlx::query_scalar("SELECT confirmed_by::text FROM audit_log WHERE diff ? 'pin_free' ORDER BY at, id")
            .fetch_all(&local_db.owner)
            .await
            .unwrap();
    assert_eq!(confirmed, ["pin", "none"]);

    // Сервер перестал быть сервером разработки — выключается при первой же проверке связи.
    post(&lapp, &owner, start, by(o.user_id, PIN)).await;
    assert!(net.is_pin_free());
    net.set_closed(false).unwrap();
    dev.store(false, Ordering::SeqCst);
    let up = local::upstream_of(&local_db.owner, &net).await.unwrap().unwrap();
    local::Upstream::ping(&up).await.unwrap();
    assert!(!net.is_pin_free() && !net.is_dev());
    assert_ne!(login(&lapp, o, "0000").await.status, StatusCode::OK);

    std::fs::remove_file(&file).ok();
    central.drop().await;
    local_db.drop().await;
}

/// Ручная скидка сотрудника (ADR-0055) приходит на ПК начальной копией и при обмене; меняет её сервер учёта. Правка с ПК, в
/// том числе прежней версии, на сервере не применяется, а ПК получает строку сервера.
#[tokio::test]
async fn employee_discount_reaches_pc_and_pc_does_not_change_it() {
    let central = TestDb::new().await;
    let local_db = TestDb::new().await;
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let of = |role: RoleCode| s.users.iter().find(|u| u.role == role).unwrap();
    let (o, m) = (of(RoleCode::Owner), of(RoleCode::Manager));
    let capp = central.app();
    let (device, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let up = TestUpstream {
        app: capp.clone(),
        token: device.clone(),
        online: AtomicBool::new(true),
        lost: AtomicUsize::new(0),
    };
    let input = BootstrapInput {
        upstream: "http://test".into(),
        device_token: device.clone(),
    };
    local::bootstrap(&local_db.owner, &up, &input).await.unwrap();
    let max = async |pool: &PgPool| -> Option<i32> {
        sqlx::query_scalar("SELECT discount_max_bp FROM users WHERE id = $1")
            .bind(m.user_id)
            .fetch_one(pool)
            .await
            .unwrap()
    };
    assert_eq!(max(&local_db.owner).await, Some(1_000));

    up.online.store(false, Ordering::SeqCst);
    let lapp = local_app(&local_db).await;
    let login = call(
        &lapp,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", &device)],
        Some(json!({ "user_id": o.user_id, "pin": PIN })),
    )
    .await;
    let auth = format!("Bearer {}", login.body["session_token"].as_str().unwrap());
    let path = format!("/api/v1/staff/employees/{}", m.user_id);
    let card = call(&lapp, "GET", &path, &[("authorization", &auth)], None).await;
    let body = json!({ "first_name": "Марина", "role_id": card.body["employee"]["role_id"], "discount_max_bp": 1_500 });
    let saved = post(&lapp, &auth, &path, body).await;
    assert_eq!(saved.status, StatusCode::NO_CONTENT, "{:?}", saved.body);
    assert_eq!(
        (max(&local_db.owner).await, max(&central.owner).await),
        (Some(1_500), Some(1_000))
    );
    up.online.store(true, Ordering::SeqCst);
    local::push_all(&local_db.owner, &up).await.unwrap();
    assert_eq!(max(&central.owner).await, Some(1_000));
    pull::pull_all(&local_db.owner, &up).await.unwrap();
    assert_eq!(max(&local_db.owner).await, Some(1_000));

    // На сервере скидку изменили — она приходит на ПК.
    let cauth = pin_login(&capp, &device, o.user_id, PIN).await;
    let body = json!({ "first_name": "Марина", "role_id": card.body["employee"]["role_id"], "discount_max_bp": 1_500 });
    assert_eq!(post(&capp, &cauth, &path, body).await.status, StatusCode::NO_CONTENT);
    pull::pull_all(&local_db.owner, &up).await.unwrap();
    assert_eq!(max(&local_db.owner).await, Some(1_500));

    let mut row: Value = sqlx::query_scalar("SELECT to_jsonb(u) FROM users u WHERE id = $1")
        .bind(m.user_id)
        .fetch_one(&central.owner)
        .await
        .unwrap();
    row.as_object_mut().unwrap().remove("discount_max_bp");
    row["first_name"] = json!("Марина К.");
    let old = json!({ "batch_id": Uuid::now_v7(),
        "rows": [{ "seq": 1, "tbl": "users", "op": "upsert", "pk": { "id": m.user_id }, "row": row }] });
    up.send("POST", "/api/v1/sync/push", Some(old)).await.unwrap();
    let name: String = sqlx::query_scalar("SELECT first_name FROM users WHERE id = $1")
        .bind(m.user_id)
        .fetch_one(&central.owner)
        .await
        .unwrap();
    assert_eq!((name.as_str(), max(&central.owner).await), ("Марина", Some(1_500)));
    central.drop().await;
    local_db.drop().await;
}

/// «Финансы» без связи (ADR-0067): расход из кассы, доставка к приёмке, исправление, удаление и повтор — на ПК; после
/// обмена на сервере то же до тиына. Месяц закрывается только при связи и когда всё передано.
#[tokio::test]
async fn offline_expenses_reach_the_server_and_month_closes_only_online() {
    let central = TestDb::new().await;
    let local_db = TestDb::new().await;
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let capp = central.app();
    let (device, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let up = TestUpstream {
        app: capp.clone(),
        token: device.clone(),
        online: AtomicBool::new(true),
        lost: AtomicUsize::new(0),
    };
    let input = BootstrapInput {
        upstream: "http://test".into(),
        device_token: device.clone(),
    };
    local::bootstrap(&local_db.owner, &up, &input).await.unwrap();
    up.online.store(false, Ordering::SeqCst);
    let lapp = local_app(&local_db).await;
    let login = call(
        &lapp,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", &device)],
        Some(json!({ "user_id": o.user_id, "pin": PIN })),
    )
    .await;
    let auth = format!("Bearer {}", login.body["session_token"].as_str().unwrap());
    let ok = async |path: &str, body: Value| -> Value {
        let r = post(&lapp, &auth, path, body).await;
        assert!(r.status.is_success(), "{path}: {:?}", r.body);
        r.body
    };
    let get = async |path: &str| call(&lapp, "GET", path, &[("authorization", &auth)], None).await.body;

    let refs = get("/api/v1/catalog/references").await;
    let by = |list: &Value, key: &str, v: &str| list.as_array().unwrap().iter().find(|x| x[key] == v).unwrap().clone();
    let sizes = by(&refs["size_scales"], "name", "Обувь RU")["values"].clone();
    let d = ok("/api/v1/stock/receipts", json!({ "doc_date": DATE, "lines": [] })).await;
    let receipt = d["id"].as_str().unwrap().to_owned();
    ok(
        &format!("/api/v1/stock/receipts/{receipt}/products"),
        json!({ "version": d["version"], "name": "Ботильоны", "article": "A-1",
            "category_id": by(&refs["categories"], "name", "Обувь")["id"], "type_name": "Ботильоны", "gender": "female",
            "season": "demi", "unit_cost": 1_200_000, "sale_price": 2_400_000,
            "sizes": [{ "size_value_id": by(&sizes, "label", "37")["id"], "qty": 3 }] }),
    )
    .await;
    ok(&format!("/api/v1/stock/receipts/{receipt}/post"), confirm()).await;
    ok("/api/v1/pos/shifts/open", json!({ "cash_start": 5_000_000 })).await;

    let categories = get("/api/v1/money/expenses").await["categories"].clone();
    let today: chrono::NaiveDate =
        sqlx::query_scalar("SELECT (now() AT TIME ZONE timezone)::date FROM tenants WHERE id = $1")
            .bind(s.tenant_id)
            .fetch_one(&central.owner)
            .await
            .unwrap();
    let expense = |category: &str, amount: i64, method: &str| {
        json!({ "id": Uuid::now_v7(), "category_id": by(&categories, "name", category)["id"], "amount": amount,
            "date": today, "method": method, "confirmation": { "by": "pin", "pin": PIN } })
    };
    let mut delivery = expense("Доставка", 400_001, "bank");
    delivery["receipt_id"] = json!(receipt);
    ok("/api/v1/money/expenses", delivery).await;
    ok("/api/v1/money/expenses", expense("Реклама", 300_000, "cash")).await;
    let gone = ok("/api/v1/money/expenses", expense("Реклама", 200_000, "cash")).await;
    let mut rent = expense("Аренда", 900_000, "bank");
    rent["repeat"] = json!(true);
    ok("/api/v1/money/expenses", rent).await;

    // Зарплата (ADR-0070): схема, день табеля, премия и выплата — тоже без связи.
    let month = today.format("%Y-%m").to_string();
    let user = o.user_id;
    ok(
        &format!("/api/v1/staff/employees/{user}/schemes"),
        json!({ "id": Uuid::now_v7(), "valid_from": format!("{month}-01"), "shift_rate": 500_000, "percent_base": "own",
            "goods_categories": [] }),
    )
    .await;
    let day = json!({ "fix": { "kind": "sick", "reason": "справка" }, "confirmation": { "by": "pin", "pin": PIN } });
    let yesterday = today.pred_opt().unwrap();
    ok(&format!("/api/v1/staff/timesheet/{user}/{yesterday}"), day).await;
    for (kind, method) in [("bonus", None), ("pay", Some("bank"))] {
        ok(
            "/api/v1/staff/payroll/entries",
            json!({ "id": Uuid::now_v7(), "user_id": user, "month": month, "kind": kind, "amount": 100_000,
                "method": method, "comment": "к празднику", "confirmation": { "by": "pin", "pin": PIN } }),
        )
        .await;
    }

    // Первая передача, затем удаление: и оно доходит до сервера.
    up.online.store(true, Ordering::SeqCst);
    local::push_all(&local_db.owner, &up).await.unwrap();
    assert_same(&local_db.owner, &central.owner, s.tenant_id).await;
    let gone = gone["row"]["id"].as_str().unwrap();
    ok(&format!("/api/v1/money/expenses/{gone}/delete"), confirm()).await;

    let close = "/api/v1/money/months/2026-11/close";
    let refused = post(&lapp, &auth, close, confirm()).await;
    assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(
        refused.body["message"].as_str().unwrap().contains("при связи"),
        "{:?}",
        refused.body
    );
    local::push_all(&local_db.owner, &up).await.unwrap();
    assert_same(&local_db.owner, &central.owner, s.tenant_id).await;
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM expenses")
        .fetch_one(&central.owner)
        .await
        .unwrap();
    assert_eq!(left, 4);
    // Всё передано и связь есть: дальше решает уже сам месяц, а не связь.
    local::presence_once(&local_db.owner, &up).await.unwrap();
    pull::pull_all(&local_db.owner, &up).await.unwrap();
    let r = post(&lapp, &auth, close, confirm()).await;
    assert!(
        !r.body["message"].as_str().unwrap().contains("при связи"),
        "{:?}",
        r.body
    );
    central.drop().await;
    local_db.drop().await;
}

/// Первый вход сотрудника: временный PIN-код → свой. Меняется на сервере учёта, до копии на ПК.
async fn own_pin(central: &Router, device: &str, user: Uuid, temp: &str) {
    let auth = pin_login(central, device, user, temp).await;
    let c = post(
        central,
        &auth,
        "/api/v1/auth/pin/change",
        json!({ "current_pin": temp, "new_pin": "7395" }),
    )
    .await;
    assert!(c.status.is_success(), "{:?}", c.body);
}

async fn pin_login(app: &Router, device: &str, user: Uuid, pin: &str) -> String {
    let l = call(
        app,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", device)],
        Some(json!({ "user_id": user, "pin": pin })),
    )
    .await;
    assert_eq!(l.status, StatusCode::OK, "{:?}", l.body);
    format!("Bearer {}", l.body["session_token"].as_str().unwrap())
}

/// Проведённый приход нового товара одного размера.
async fn receipt(app: &Router, auth: &str, name: &str, art: &str, qty: i32) -> common::Resp {
    receipt_of(app, auth, "Ботильоны", name, art, qty).await
}

async fn receipt_of(app: &Router, auth: &str, kind: &str, name: &str, art: &str, qty: i32) -> common::Resp {
    let refs = call(
        app,
        "GET",
        "/api/v1/catalog/references",
        &[("authorization", auth)],
        None,
    )
    .await
    .body;
    let cat = refs["categories"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["name"] == "Обувь")
        .unwrap()["id"]
        .clone();
    let sc = refs["size_scales"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["name"] == "Обувь RU")
        .unwrap()
        .clone();
    let sz = sc["values"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["label"] == "37")
        .unwrap()["id"]
        .clone();
    let d = post(
        app,
        auth,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    let id = d.body["id"].as_str().unwrap().to_owned();
    let p = post(app, auth, &format!("/api/v1/stock/receipts/{id}/products"), json!({
        "version": d.body["version"], "name": name, "article": art, "category_id": cat, "type_name": kind,
        "gender": "female", "season": "demi", "unit_cost": 1_000_000, "sale_price": 2_000_000, "sizes": [{ "size_value_id": sz, "qty": qty }] })).await;
    assert_eq!(p.status, StatusCode::OK, "{:?}", p.body);
    let r = post(app, auth, &format!("/api/v1/stock/receipts/{id}/post"), confirm()).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    r
}

/// Два компьютера одного магазина (вопрос 127, ADR-0063): без связи с соседом каждый ведёт свой счёт чеков, смен и
/// документов и свои внутренние штрихкоды; сервер принимает обоих, номера не совпадают и не меняются.
#[tokio::test]
async fn two_computers_never_share_a_number() {
    let central = TestDb::new().await;
    let (da, db_) = (TestDb::new().await, TestDb::new().await);
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (dev_a, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let m = s.users.iter().find(|u| u.role == RoleCode::Manager).unwrap();
    own_pin(&capp, &dev_a, m.user_id, &m.temporary_pin).await;
    let mk = |token: &str| TestUpstream {
        app: capp.clone(),
        token: token.into(),
        online: AtomicBool::new(true),
        lost: AtomicUsize::new(0),
    };
    let boot = async |ldb: &TestDb, token: &str| {
        let up = mk(token);
        local::bootstrap(
            &ldb.owner,
            &up,
            &BootstrapInput {
                upstream: "http://test".into(),
                device_token: token.into(),
            },
        )
        .await
        .unwrap();
        let app = local_app(ldb).await;
        let l = call(
            &app,
            "POST",
            "/api/v1/auth/login/pin",
            &[("x-device-token", token)],
            Some(json!({ "user_id": o.user_id, "pin": PIN })),
        )
        .await;
        (up, app, format!("Bearer {}", l.body["session_token"].as_str().unwrap()))
    };
    let (ua, aa, ka) = boot(&da, &dev_a).await;
    let r = receipt(&aa, &ka, "Общие", "OBS-1", 5).await;
    let sku = r.body["lines"][0]["sku_id"].clone();
    local::push_all(&da.owner, &ua).await.unwrap();
    // Второй компьютер подключается, когда на складе 5 пар.
    let reg = call(&capp, "POST", "/api/v1/auth/devices/register", &[], Some(json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Windows", "platform": "windows", "app_version": "1.14.0" }))).await;
    assert_eq!(reg.status, StatusCode::OK, "{:?}", reg.body);
    let dev_b = reg.body["device_token"].as_str().unwrap().to_owned();
    let (ub, ab, kb) = boot(&db_, &dev_b).await;
    let sale = async |app: &Router, auth: &str| -> Value {
        let op = post(app, auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
        assert_eq!(op.status, StatusCode::OK, "{:?}", op.body);
        let c = post(app, auth, "/api/v1/pos/checks", json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": 1 }], "payments": [{ "method": "card", "amount": 2_000_000, "cash_given": null }] })).await;
        assert_eq!(c.status, StatusCode::OK, "{:?}", c.body);
        c.body
    };
    let ca = sale(&aa, &ka).await;
    // Тот же владелец на двух кассах не бывает на смене одновременно: у второй кассы — свой продавец.
    let mb = pin_login(&ab, &dev_b, m.user_id, "7395").await;
    let cb = sale(&ab, &mb).await;
    assert_eq!(
        (&ca["number"], &ca["shift_number"]),
        (&json!(1_000_001), &json!(1_000_001))
    );
    assert_eq!(
        (&cb["number"], &cb["shift_number"]),
        (&json!(2_000_001), &json!(2_000_001))
    );

    let ra = receipt(&aa, &ka, "Товар A", "A-1", 1).await;
    let rb = receipt(&ab, &kb, "Товар B", "B-1", 1).await;
    assert_eq!(
        (&ra.body["number"], &rb.body["number"]),
        (&json!(1_000_002), &json!(2_000_001))
    );
    local::push_all(&da.owner, &ua).await.unwrap();
    local::push_all(&db_.owner, &ub).await.unwrap();

    let codes: Vec<String> = sqlx::query_scalar("SELECT code FROM barcodes WHERE kind = 'internal' ORDER BY code")
        .fetch_all(&central.owner)
        .await
        .unwrap();
    assert_eq!(codes, ["2001000000012", "2001000000029", "2002000000019"]);
    let numbers: Vec<i32> = sqlx::query_scalar("SELECT number FROM documents ORDER BY number")
        .fetch_all(&central.owner)
        .await
        .unwrap();
    assert_eq!(numbers, [1_000_001, 1_000_002, 2_000_001]);
    let checks: Vec<i32> = sqlx::query_scalar("SELECT number FROM pos_checks ORDER BY number")
        .fetch_all(&central.owner)
        .await
        .unwrap();
    assert_eq!(checks, [1_000_001, 2_000_001]);
    central.drop().await;
    da.drop().await;
    db_.drop().await;
}

/// Компьютер магазина со своей базой: связан с сервером, владелец вошёл.
struct Pc {
    db: TestDb,
    up: TestUpstream,
    app: Router,
    auth: String,
}

impl Pc {
    async fn new(capp: &Router, owner: Uuid, device: &str) -> Pc {
        let db = TestDb::new().await;
        let up = TestUpstream {
            app: capp.clone(),
            token: device.to_owned(),
            online: AtomicBool::new(true),
            lost: AtomicUsize::new(0),
        };
        let input = BootstrapInput {
            upstream: "http://test".into(),
            device_token: device.to_owned(),
        };
        local::bootstrap(&db.owner, &up, &input).await.unwrap();
        let app = local_app(&db).await;
        let login = call(
            &app,
            "POST",
            "/api/v1/auth/login/pin",
            &[("x-device-token", device)],
            Some(json!({ "user_id": owner, "pin": PIN })),
        )
        .await;
        assert_eq!(login.status, StatusCode::OK, "{:?}", login.body);
        let auth = format!("Bearer {}", login.body["session_token"].as_str().unwrap());
        Pc { db, up, app, auth }
    }

    async fn meet(&self) {
        local::push_all(&self.db.owner, &self.up).await.unwrap();
        pull::pull_all(&self.db.owner, &self.up).await.unwrap();
        local::presence_once(&self.db.owner, &self.up).await.unwrap();
    }

    async fn start(&self, kind: &str, force: bool) -> common::Resp {
        let mut b = confirm();
        b["kind"] = json!(kind);
        b["force"] = json!(force);
        post(&self.app, &self.auth, "/api/v1/stock/inventories", b).await
    }

    async fn stopped(&self) -> Value {
        call(
            &self.app,
            "GET",
            "/api/v1/pos/state",
            &[("authorization", &self.auth)],
            None,
        )
        .await
        .body["inventory"]
            .clone()
    }
}

/// Прошло столько секунд без обмена.
async fn wait_silent(pool: &PgPool, secs: f64) {
    sqlx::query("UPDATE device_links SET seen_at = seen_at - make_interval(secs => $1)")
        .bind(secs)
        .execute(pool)
        .await
        .unwrap();
}

/// Полная инвентаризация и кассы без связи, продажи останавливаются настройкой (ADR-0062): одна касса — связь не нужна; касса с открытой сменой пропала —
/// полную не начать, частичную можно, владелец начинает с отметкой; касса, узнавшая об остановке, не продаёт и без связи.
#[tokio::test]
async fn full_inventory_needs_every_open_register_online() {
    let central = TestDb::new().await;
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let capp = central.app();
    let (first, auth) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let zone = post(
        &capp,
        &auth,
        "/api/v1/catalog/locations/zones",
        json!({ "letter": "A", "name": "Зал" }),
    )
    .await;
    let place = json!({ "zone_id": zone.body["id"], "rack": 1, "shelf": null, "description": null });
    assert_eq!(
        post(&capp, &auth, "/api/v1/catalog/locations", place).await.status,
        StatusCode::OK
    );

    let stop = json!({ "stop_sales": true });
    let stop = post(&capp, &auth, "/api/v1/core/settings/inventory", stop).await;
    assert_eq!(stop.status, StatusCode::OK, "{:?}", stop.body);

    // Компьютер один и без связи — полная начинается.
    let a = Pc::new(&capp, o.user_id, &first).await;
    a.meet().await;
    a.up.online.store(false, Ordering::SeqCst);
    wait_silent(&a.db.owner, 600.0).await;
    let alone = a.start("full", false).await;
    assert_eq!(alone.status, StatusCode::OK, "{:?}", alone.body);
    let doc = format!("/api/v1/stock/inventories/{}", id(&alone.body["id"]));
    let cancel = post(&a.app, &a.auth, &format!("{doc}/cancel"), confirm()).await;
    assert_eq!(cancel.status, StatusCode::OK, "{:?}", cancel.body);

    // Вторая касса открыла смену и на связи.
    a.up.online.store(true, Ordering::SeqCst);
    let reg = json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Касса у входа",
        "platform": "windows", "app_version": "0.1.0" });
    let reg = call(&capp, "POST", "/api/v1/auth/devices/register", &[], Some(reg)).await;
    assert_eq!(reg.status, StatusCode::OK, "{:?}", reg.body);
    let b = Pc::new(&capp, o.user_id, reg.body["device_token"].as_str().unwrap()).await;
    let shift = post(&b.app, &b.auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(shift.status, StatusCode::OK, "{:?}", shift.body);
    b.meet().await;
    a.meet().await;

    // Вторая касса пропала: программа называет её; частичная начинается; владелец начинает полную с отметкой.
    wait_silent(&central.owner, 60.0).await;
    a.meet().await;
    let refused = post(&a.app, &a.auth, &format!("{doc}/start"), confirm()).await;
    assert_eq!(refused.status, StatusCode::CONFLICT);
    assert_eq!(refused.body["code"], "registers_offline");
    assert!(refused.body["message"].as_str().unwrap().contains("Касса у входа"));
    let partial = a.start("partial", false).await;
    assert_eq!(partial.status, StatusCode::OK, "{:?}", partial.body);
    let p = format!("/api/v1/stock/inventories/{}/cancel", id(&partial.body["id"]));
    assert_eq!(post(&a.app, &a.auth, &p, confirm()).await.status, StatusCode::OK);
    let forced = a.start("full", true).await;
    assert_eq!(forced.status, StatusCode::OK, "{:?}", forced.body);
    let forced = id(&forced.body["id"]);
    let mark: Option<String> =
        sqlx::query_scalar("SELECT comment FROM audit_log WHERE entity_id = $1 AND action = 'create'")
            .bind(forced)
            .fetch_one(&a.db.owner)
            .await
            .unwrap();
    assert!(mark.unwrap().contains("Касса у входа"));

    // Касса вернулась — узнала об остановке; связь снова пропала — всё равно не продаёт.
    assert_eq!(b.stopped().await, Value::Null);
    a.meet().await;
    b.meet().await;
    b.up.online.store(false, Ordering::SeqCst);
    wait_silent(&b.db.owner, 600.0).await;
    assert_eq!(b.stopped().await, json!(1_000_003));
    let other = b.start("full", false).await;
    assert_eq!(other.status, StatusCode::CONFLICT, "{:?}", other.body);

    // Счёт отменили, касса на связи — продаёт; без связи сама полную не начинает.
    let end = format!("/api/v1/stock/inventories/{forced}/cancel");
    assert_eq!(post(&a.app, &a.auth, &end, confirm()).await.status, StatusCode::OK);
    a.meet().await;
    b.up.online.store(true, Ordering::SeqCst);
    b.meet().await;
    assert_eq!(b.stopped().await, Value::Null);
    wait_silent(&b.db.owner, 600.0).await;
    let cut = b.start("full", false).await;
    assert_eq!(
        (cut.status, &cut.body["code"]),
        (StatusCode::CONFLICT, &json!("conflict"))
    );
    b.meet().await;
    let ok = b.start("full", false).await;
    assert_eq!(ok.status, StatusCode::OK, "{:?}", ok.body);

    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Полная, когда касса продаёт (ADR-0147): без связи начинается, а проводится, когда касса передала продажи, — или
/// владельцем с отметкой. Две полные, начатые без связи, обмен не останавливают, остатки исправляет одна.
#[tokio::test]
async fn full_inventory_waits_for_offline_sales() {
    const INV: &str = "/api/v1/stock/inventories";
    let central = TestDb::new().await;
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let capp = central.app();
    let (first, auth) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let zone = json!({ "letter": "A", "name": "Зал" });
    let zone = post(&capp, &auth, "/api/v1/catalog/locations/zones", zone).await;
    let place = json!({ "zone_id": zone.body["id"], "rack": 1, "shelf": null, "description": null });
    let place = post(&capp, &auth, "/api/v1/catalog/locations", place).await.body["id"].clone();
    let goods = receipt(&capp, &auth, "Ботильоны", "BT-1", 3).await;
    let sku = goods.body["lines"][0]["sku_id"].clone();
    let a = Pc::new(&capp, o.user_id, &first).await;
    let b = second_pc(&capp, o.user_id).await;
    let shift = post(&b.app, &b.auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(shift.status, StatusCode::OK, "{:?}", shift.body);
    sell(&b, &sku, 1).await;
    b.meet().await;
    a.meet().await;

    // Касса пропала — полная начинается без вопросов; эта касса продаёт дальше.
    b.up.online.store(false, Ordering::SeqCst);
    wait_silent(&central.owner, 60.0).await;
    wait_silent(&b.db.owner, 60.0).await;
    a.meet().await;
    let full = a.start("full", false).await;
    assert_eq!(full.status, StatusCode::OK, "{:?}", full.body);
    let doc = format!("{INV}/{}", id(&full.body["id"]));
    sell(&b, &sku, 1).await;
    let step = async |doc: &str, what: &str, body: Value| {
        let r = post(&a.app, &a.auth, &format!("{doc}/{what}"), body).await;
        assert_eq!(r.status, StatusCode::OK, "{what}: {:?}", r.body);
        r.body
    };
    step(&doc, "place", json!({ "location_id": place })).await;
    step(&doc, "add", json!({ "sku_id": sku, "qty": 1 })).await;
    step(&doc, "done", json!({})).await;
    let v = step(&doc, "finish", json!({})).await;
    assert_eq!(
        v["review"]["rows"][0]["kind"], "shortage",
        "продажа ещё не пришла: {:?}",
        v["review"]
    );
    let refused = post(&a.app, &a.auth, &format!("{doc}/post"), confirm()).await;
    assert_eq!(
        (refused.status, &refused.body["code"]),
        (StatusCode::CONFLICT, &json!("registers_offline")),
        "{:?}",
        refused.body
    );
    assert!(refused.body["message"].as_str().unwrap().contains("Windows"));

    // Та же касса без связи начала свою полную.
    let second = b.start("full", false).await;
    assert_eq!(second.status, StatusCode::OK, "{:?}", second.body);
    let second = format!("{INV}/{}", id(&second.body["id"]));

    // Связь вернулась: продажа дошла, недостачи нет; вторая полная не даёт провести первую, пока её не отменят.
    b.up.online.store(true, Ordering::SeqCst);
    b.meet().await;
    a.meet().await;
    let v = read(&a, &doc).await;
    assert_eq!(v["review"]["rows"], json!([]), "{:?}", v["review"]);
    let two = post(&a.app, &a.auth, &format!("{doc}/post"), confirm()).await;
    assert_eq!(
        (two.status, &two.body["code"]),
        (StatusCode::CONFLICT, &json!("conflict"))
    );
    let cancel = post(&b.app, &b.auth, &format!("{second}/cancel"), confirm()).await;
    assert_eq!(cancel.status, StatusCode::OK, "{:?}", cancel.body);
    b.meet().await;
    a.meet().await;
    step(&doc, "post", confirm()).await;
    assert_eq!(on_hand(&a.db.owner, &sku).await.0, 1);

    // Касса сломалась насовсем: владелец проводит без неё, в документе — отметка.
    let full = a.start("full", false).await;
    assert_eq!(full.status, StatusCode::OK, "{:?}", full.body);
    let doc = format!("{INV}/{}", id(&full.body["id"]));
    step(&doc, "place", json!({ "location_id": place })).await;
    step(&doc, "add", json!({ "sku_id": sku, "qty": 1 })).await;
    step(&doc, "done", json!({})).await;
    step(&doc, "finish", json!({})).await;
    wait_silent(&a.db.owner, 20.0).await;
    let refused = post(&a.app, &a.auth, &format!("{doc}/post"), confirm()).await;
    assert_eq!(refused.body["code"], "registers_offline", "{:?}", refused.body);
    let mut force = confirm();
    force["force"] = json!(true);
    step(&doc, "post", force).await;
    let mark: Option<String> = sqlx::query_scalar(
        "SELECT comment FROM audit_log WHERE entity_id = $1::uuid AND action = 'post' AND comment IS NOT NULL",
    )
    .bind(doc.rsplit('/').next().unwrap())
    .fetch_one(&a.db.owner)
    .await
    .unwrap();
    assert!(mark.unwrap().contains("Windows"));

    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Вторая касса магазина: регистрация, база, вход владельца.
async fn second_pc(capp: &Router, owner: Uuid) -> Pc {
    let reg = call(
        capp,
        "POST",
        "/api/v1/auth/devices/register",
        &[],
        Some(json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Windows", "platform": "windows", "app_version": "1.15.0" })),
    )
    .await;
    assert_eq!(reg.status, StatusCode::OK, "{:?}", reg.body);
    Pc::new(capp, owner, reg.body["device_token"].as_str().unwrap()).await
}

async fn sell(pc: &Pc, sku: &Value, qty: i64) {
    let body = json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": qty }],
                       "payments": [{ "method": "card", "amount": 2_000_000 * qty, "cash_given": null }] });
    let c = post(&pc.app, &pc.auth, "/api/v1/pos/checks", body).await;
    assert_eq!(c.status, StatusCode::OK, "{:?}", c.body);
}

/// Остаток, его себестоимость и остаток партий варианта.
async fn on_hand(pool: &PgPool, sku: &Value) -> (i32, i64, i64) {
    sqlx::query_as(
        "SELECT qty, cost_amount, (SELECT coalesce(sum(qty_left), 0)::bigint FROM batches b WHERE b.sku_id = s.sku_id)
         FROM stock_balances s WHERE sku_id = $1::uuid",
    )
    .bind(sku.as_str().unwrap())
    .fetch_one(pool)
    .await
    .unwrap()
}

/// Остатки двух компьютеров складываются из движений, а не затирают друг друга; последние пары, проданные дважды, —
/// минус; чек по приходу, который на другом компьютере отменили, не теряется (ADR-0063).
#[tokio::test]
async fn balances_of_two_computers_add_up() {
    let central = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (dev, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let a = Pc::new(&capp, o.user_id, &dev).await;
    let r = receipt(&a.app, &a.auth, "Общие", "OBS-1", 5).await;
    let gone = receipt(&a.app, &a.auth, "Отменят", "OBS-2", 2).await;
    let (sku, gone_sku) = (
        r.body["lines"][0]["sku_id"].clone(),
        gone.body["lines"][0]["sku_id"].clone(),
    );
    a.meet().await;
    let b = second_pc(&capp, o.user_id).await;
    // Без связи владелец открыл смену на обеих кассах — сервер принимает обе.
    for pc in [&a, &b] {
        let op = post(&pc.app, &pc.auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
        assert_eq!(op.status, StatusCode::OK, "{:?}", op.body);
    }
    sell(&a, &sku, 1).await;
    sell(&b, &sku, 2).await;
    a.meet().await;
    b.meet().await;
    assert_eq!(on_hand(&central.owner, &sku).await, (2, 2_000_000, 2));
    let shifts: i64 = sqlx::query_scalar("SELECT count(*) FROM shift_staff WHERE ended_at IS NULL")
        .fetch_one(&central.owner)
        .await
        .unwrap();
    assert_eq!(shifts, 2);

    // На сервере 2 пары; A видит 4, B видит 3 — продают по 2 и 1: одной не хватило.
    sell(&a, &sku, 2).await;
    sell(&b, &sku, 1).await;
    b.meet().await;
    a.meet().await;
    assert_eq!(on_hand(&central.owner, &sku).await, (-1, -1_000_000, 0));

    // B продал из прихода, который A тем временем отменил.
    sell(&b, &gone_sku, 1).await;
    let path = format!("/api/v1/stock/documents/{}/unpost", gone.body["id"].as_str().unwrap());
    let mut body = confirm();
    body["reason"] = json!("ошибка");
    let u = post(&a.app, &a.auth, &path, body).await;
    assert_eq!(u.status, StatusCode::OK, "{:?}", u.body);
    a.meet().await;
    b.meet().await;
    assert_eq!(on_hand(&central.owner, &gone_sku).await, (-1, -1_000_000, 0));
    assert_eq!(local::status(&b.db.owner).await.unwrap().pending, 0);
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Доставку привязали на одном компьютере, а другой без связи продал ту же приёмку, не зная о ней, и привязал свою:
/// себестоимость остатка и прибыль везде одинаковы, доставка учтена целиком (ADR-0067). Месяц не закрывается, пока
/// другой компьютер передал не всё.
#[tokio::test]
async fn delivery_of_two_computers_is_counted_once() {
    let central = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (dev, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let a = Pc::new(&capp, o.user_id, &dev).await;
    let r = receipt(&a.app, &a.auth, "Общие", "OBS-1", 5).await;
    let sku = r.body["lines"][0]["sku_id"].clone();
    a.meet().await;
    let b = second_pc(&capp, o.user_id).await;
    let op = post(&b.app, &b.auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(op.status, StatusCode::OK, "{:?}", op.body);
    a.meet().await;

    let get = async |pc: &Pc, path: &str| {
        let r = call(&pc.app, "GET", path, &[("authorization", &pc.auth)], None).await;
        assert_eq!(r.status, StatusCode::OK, "{path}: {:?}", r.body);
        r.body
    };
    let today: chrono::NaiveDate =
        sqlx::query_scalar("SELECT (now() AT TIME ZONE timezone)::date FROM tenants WHERE id = $1")
            .bind(s.tenant_id)
            .fetch_one(&central.owner)
            .await
            .unwrap();
    let deliver = async |pc: &Pc, amount: i64| -> Value {
        let list = get(pc, "/api/v1/money/expenses").await;
        let delivery = list["categories"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["name"] == "Доставка");
        let body = json!({ "id": Uuid::now_v7(), "category_id": delivery.unwrap()["id"], "amount": amount, "date": today,
            "method": "bank", "receipt_id": r.body["id"], "confirmation": { "by": "pin", "pin": PIN } });
        let e = post(&pc.app, &pc.auth, "/api/v1/money/expenses", body).await;
        assert!(e.status.is_success(), "{:?}", e.body);
        e.body["row"]["id"].clone()
    };
    // Себестоимость «Прибыли»; валовая прибыль «Аналитики» за месяц и за сегодня — та же (ADR-0071).
    let cogs = async |pc: &Pc| {
        let total = get(pc, "/api/v1/money/profit?period=&compare=none").await["total"].clone();
        for period in ["", "today"] {
            let x = get(pc, &format!("/api/v1/analytics/overview?period={period}&compare=none")).await;
            assert_eq!(x["profit"]["gross"]["value"], total["gross"], "{period}: {x:?}");
        }
        total["cogs"].as_i64().unwrap()
    };

    // A: 100 000 тиынов на пять пар — по 20 000. B об этом не знает и продаёт две пары по 1 000 000.
    deliver(&a, 100_000).await;
    sell(&b, &sku, 2).await;
    a.meet().await;
    b.meet().await;
    a.meet().await;
    for pool in [&central.owner, &a.db.owner, &b.db.owner] {
        assert_eq!(on_hand(pool, &sku).await, (3, 3_060_000, 3));
    }
    // Доставка двух проданных пар — в себестоимости продаж.
    assert_eq!((cogs(&a).await, cogs(&b).await), (2_040_000, 2_040_000));

    // Каждый привязал свою доставку на те же пять пар: по 6 000 и по 12 000; доля двух проданных — в расходах месяца.
    let first = deliver(&a, 30_000).await;
    deliver(&b, 60_000).await;
    b.meet().await;
    a.meet().await;
    b.meet().await;
    for pool in [&central.owner, &a.db.owner, &b.db.owner] {
        assert_eq!(on_hand(pool, &sku).await, (3, 3_114_000, 3));
    }
    assert_eq!((cogs(&a).await, cogs(&b).await), (2_076_000, 2_076_000));

    // Удаление доставки тоже доходит до всех.
    let gone = format!("/api/v1/money/expenses/{}/delete", first.as_str().unwrap());
    let d = post(&a.app, &a.auth, &gone, confirm()).await;
    assert!(d.status.is_success(), "{:?}", d.body);
    a.meet().await;
    b.meet().await;
    for pool in [&central.owner, &a.db.owner, &b.db.owner] {
        assert_eq!(on_hand(pool, &sku).await, (3, 3_096_000, 3));
    }
    assert_eq!((cogs(&a).await, cogs(&b).await), (2_064_000, 2_064_000));
    assert_everywhere(&central.owner, &[&a, &b], s.tenant_id).await;

    // Закрытие месяца: B на связи, но чек ещё не передал.
    let close = async || -> String {
        a.meet().await;
        pull::pull_all(&a.db.owner, &a.up).await.unwrap();
        let month = (today - chrono::Months::new(1)).format("%Y-%m");
        let r = post(
            &a.app,
            &a.auth,
            &format!("/api/v1/money/months/{month}/close"),
            confirm(),
        )
        .await;
        r.body["message"].as_str().unwrap_or_default().to_owned()
    };
    sell(&b, &sku, 1).await;
    local::presence_once(&b.db.owner, &b.up).await.unwrap();
    let refused = close().await;
    assert!(refused.contains("«Windows»"), "{refused}");
    b.meet().await;
    let passed = close().await;
    assert!(
        !passed.contains("«Windows»") && !passed.contains("при связи"),
        "{passed}"
    );

    // В первые дни месяца прошлый месяц закрывается на самом деле: запись о закрытии тоже передаётся.
    a.meet().await;
    pull::pull_all(&a.db.owner, &a.up).await.unwrap();

    // Передал всё, но после конца месяца на связь не выходил.
    let store: Uuid = sqlx::query_scalar("SELECT store_id FROM device_links WHERE own")
        .fetch_one(&a.db.owner)
        .await
        .unwrap();
    let mut conn = a.db.owner.acquire().await.unwrap();
    let hour = chrono::Duration::hours(1);
    let now = chrono::Utc::now();
    let later = local::settled(&mut conn, store, now + hour).await.unwrap();
    assert!(matches!(later, local::Settled::Other(n) if n == "Windows"));
    let earlier = local::settled(&mut conn, store, now - hour).await.unwrap();
    assert!(matches!(earlier, local::Settled::Yes));
    drop(conn);
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Операция, которую сервер не принимает (одинаковый артикул завели на двух компьютерах), откладывается: остальное
/// уходит, владельцу — уведомление; исправили запись — отложенное ушло само (ADR-0063).
#[tokio::test]
async fn rejected_operation_does_not_stop_the_rest() {
    let central = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (dev, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let a = Pc::new(&capp, o.user_id, &dev).await;
    let r = receipt(&a.app, &a.auth, "Общие", "OBS-1", 5).await;
    let sku = r.body["lines"][0]["sku_id"].clone();
    a.meet().await;
    let b = second_pc(&capp, o.user_id).await;
    receipt(&a.app, &a.auth, "Туфли", "DUP-1", 1).await;
    a.meet().await;
    let dup = receipt(&b.app, &b.auth, "Туфли", "DUP-1", 3).await;
    let dup_sku = dup.body["lines"][0]["sku_id"].clone();
    let op = post(&b.app, &b.auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(op.status, StatusCode::OK, "{:?}", op.body);
    sell(&b, &sku, 1).await;
    b.meet().await;
    assert_eq!(on_hand(&central.owner, &sku).await, (4, 4_000_000, 4), "чек дошёл");
    let there = "SELECT count(*) FROM stock_moves WHERE sku_id = $1::uuid";
    let count = async || -> i64 {
        sqlx::query_scalar(there)
            .bind(dup_sku.as_str().unwrap())
            .fetch_one(&central.owner)
            .await
            .unwrap()
    };
    assert_eq!(count().await, 0);
    let st = local::status(&b.db.owner).await.unwrap();
    assert!(st.pending > 0 && st.online, "{st:?}");
    // Отложенное не отправляется при каждом обмене.
    let batches = async || -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM sync_batches WHERE status <> 'ok'")
            .fetch_one(&central.owner)
            .await
            .unwrap()
    };
    let before = batches().await;
    module_core::outbox::run_once(&local_pool(&b.db).await, &retail_server::outbox_handlers(), 100)
        .await
        .unwrap();
    b.meet().await;
    assert_eq!(batches().await, before);
    let told: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications WHERE event = 'system.sync_held'")
        .fetch_one(&central.owner)
        .await
        .unwrap();
    assert_eq!(told, 1, "владелец узнал, один раз");

    // Артикул исправили на компьютере B.
    local_sql(&b, "UPDATE products SET article = 'DUP-2' WHERE article = 'DUP-1'").await;
    b.meet().await;
    assert_eq!(on_hand(&central.owner, &dup_sku).await, (3, 3_000_000, 3));
    assert_eq!(local::status(&b.db.owner).await.unwrap().pending, 0);
    let article: String =
        sqlx::query_scalar("SELECT p.article FROM products p JOIN skus k ON k.product_id = p.id WHERE k.id = $1::uuid")
            .bind(dup_sku.as_str().unwrap())
            .fetch_one(&central.owner)
            .await
            .unwrap();
    assert_eq!(article, "DUP-2", "отложенная прежняя запись новую не затёрла");
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Всё, что есть у магазина, — одинаково на сервере и на компьютерах (ADR-0063, часть 2).
async fn assert_everywhere(central: &PgPool, pcs: &[&Pc], tenant: Uuid) {
    for pc in pcs {
        assert_same(&pc.db.owner, central, tenant).await;
        let all = "SELECT coalesce(string_agg(sku_id || ':' || qty || ':' || cost_amount, ',' ORDER BY sku_id), '')
                   FROM stock_balances";
        let here: String = sqlx::query_scalar(all).fetch_one(&pc.db.owner).await.unwrap();
        let there: String = sqlx::query_scalar(all).fetch_one(central).await.unwrap();
        assert_eq!(here, there, "остатки");
        let missed: i64 = sqlx::query_scalar("SELECT count(*) FROM sync_missed")
            .fetch_one(&pc.db.owner)
            .await
            .unwrap();
        assert_eq!(missed, 0);
    }
}

/// Продажи, приходы, цены и удаления одного компьютера приходят на другой; уже связанный компьютер прежней версии
/// сверяется со всей копией; без связи каждый работает сам, после неё все данные совпадают.
#[tokio::test]
async fn computers_see_each_other() {
    let central = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (dev, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let a = Pc::new(&capp, o.user_id, &dev).await;
    let b = second_pc(&capp, o.user_id).await;
    // A связали прежней версией программы: места в журнале нет.
    sqlx::query("UPDATE sync_state SET pulled = NULL, pulled_schema = NULL")
        .execute(&a.db.owner)
        .await
        .unwrap();
    let r = receipt(&b.app, &b.auth, "С компьютера B", "B-1", 5).await;
    let sku = r.body["lines"][0]["sku_id"].clone();
    b.meet().await;
    a.meet().await;
    b.meet().await;
    assert_everywhere(&central.owner, &[&a, &b], s.tenant_id).await;
    assert_eq!(on_hand(&a.db.owner, &sku).await, (5, 5_000_000, 5));

    // Товар, пришедший с B, продаётся на A; B видит остаток, чек и смену.
    for pc in [&a, &b] {
        let op = post(&pc.app, &pc.auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
        assert_eq!(op.status, StatusCode::OK, "{:?}", op.body);
    }
    sell(&a, &sku, 2).await;
    a.meet().await;
    b.meet().await;
    a.meet().await;
    assert_everywhere(&central.owner, &[&a, &b], s.tenant_id).await;
    assert_eq!(on_hand(&b.db.owner, &sku).await, (3, 3_000_000, 3));

    // Связи нет у обоих: каждый продаёт и принимает своё, на A удаляют черновик.
    let draft = post(
        &a.app,
        &a.auth,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": [] }),
    )
    .await;
    a.meet().await;
    b.meet().await;
    let id = draft.body["id"].as_str().unwrap();
    sqlx::query("SELECT 1 FROM documents WHERE id = $1::uuid")
        .bind(id)
        .fetch_one(&b.db.owner)
        .await
        .expect("черновик виден на B");
    local_sql(&a, &format!("DELETE FROM documents WHERE id = '{id}'")).await;
    receipt(&a.app, &a.auth, "С компьютера A", "A-2", 4).await;
    sell(&a, &sku, 2).await;
    sell(&b, &sku, 3).await;
    for _ in 0..2 {
        a.meet().await;
        b.meet().await;
    }
    assert_everywhere(&central.owner, &[&a, &b], s.tenant_id).await;
    assert_eq!(on_hand(&a.db.owner, &sku).await, (-2, -2_000_000, 0));
    let gone: i64 = sqlx::query_scalar("SELECT count(*) FROM documents WHERE id = $1::uuid")
        .bind(id)
        .fetch_one(&b.db.owner)
        .await
        .unwrap();
    assert_eq!(gone, 0, "удаление дошло");
    // Нового нет — передавать нечего.
    assert_eq!(pull::pull_all(&a.db.owner, &a.up).await.unwrap(), 0);
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Правка на компьютере — как из его программы: с записью в журнал отправки.
async fn local_sql(pc: &Pc, sql: &str) {
    let mut tx = pc.db.owner.begin().await.unwrap();
    sqlx::query("SELECT set_config('retail.node', 'local', true)")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query(sql).execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();
}

async fn two_linked() -> (TestDb, Pc, Pc, Uuid) {
    let central = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (dev, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let a = Pc::new(&capp, o.user_id, &dev).await;
    let b = second_pc(&capp, o.user_id).await;
    (central, a, b, s.tenant_id)
}

/// Уведомлений события на сервере после разбора его очереди.
async fn told(central: &TestDb, event: &str) -> i64 {
    module_core::outbox::run_once(&central.db, &retail_server::outbox_handlers(), 100)
        .await
        .unwrap();
    sqlx::query_scalar("SELECT count(DISTINCT source) FROM notifications WHERE event = $1")
        .bind(event)
        .fetch_one(&central.owner)
        .await
        .unwrap()
}

/// Фото, снятое без связи на одном компьютере, появляется на сервере и на другом; пропавшее из папки — скачивается снова.
#[tokio::test]
async fn photos_reach_every_computer() {
    let (central, a, b, _) = two_linked().await;
    a.up.online.store(false, Ordering::SeqCst);
    let photo = vec![7u8; 300_000];
    let (status, body) = raw(
        &a.app,
        "POST",
        "/api/v1/core/files",
        ("authorization", &a.auth),
        photo.clone(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let id = serde_json::from_slice::<Value>(&body).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let pass = async |pc: &Pc| files::exchange(&pc.db.owner, &pc.db.files(), &pc.up).await;
    // Строка о файле ещё не ушла — содержимое ждёт вместе с ней.
    assert_eq!(pass(&a).await.unwrap(), 0);
    a.up.online.store(true, Ordering::SeqCst);

    // Строка пришла раньше снимка: второй компьютер попробует позже.
    a.meet().await;
    b.meet().await;
    assert_eq!(pass(&b).await.unwrap(), 1);
    let path = format!("/api/v1/core/files/{id}");
    assert_eq!(
        raw(&b.app, "GET", &path, ("authorization", &b.auth), vec![]).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(pass(&a).await.unwrap(), 1);
    assert_eq!(pass(&a).await.unwrap(), 0);
    assert_eq!(pass(&b).await.unwrap(), 0);
    let later = "UPDATE sync_files SET retry_at = now()";
    sqlx::query(later).execute(&b.db.owner).await.unwrap();
    assert_eq!(pass(&b).await.unwrap(), 1);
    assert_eq!(
        raw(&b.app, "GET", &path, ("authorization", &b.auth), vec![]).await,
        (StatusCode::OK, photo.clone())
    );

    // Папку удалили — после запуска фото возвращается с сервера.
    std::fs::remove_dir_all(b.db.files().dir()).unwrap();
    files::recheck(&b.db.owner, &b.db.files()).await.unwrap();
    assert_eq!(pass(&b).await.unwrap(), 1);
    assert_eq!(
        raw(&b.app, "GET", &path, ("authorization", &b.auth), vec![]).await.1,
        photo
    );

    // Чужое содержимое под этим номером сервер не принимает.
    let (status, _) = a.up.raw("POST", id.parse().unwrap(), b"other".to_vec()).await;
    assert_ne!(status, StatusCode::OK);
    central.drop().await;
}

/// Вопрос 128: одно поле, изменённое на двух компьютерах, — действует последняя по времени правка, даже если она пришла
/// на сервер первой; разные поля остаются оба; владельцу — уведомление.
#[tokio::test]
async fn the_last_change_of_each_field_wins() {
    let (central, a, b, tenant) = two_linked().await;
    receipt(&a.app, &a.auth, "Туфли", "ART-1", 1).await;
    a.meet().await;
    b.meet().await;
    let set = |what: &str| format!("UPDATE products SET {what}, version = version + 1 WHERE article = 'ART-1'");
    local_sql(&a, &set("sale_price = 2100000, name = 'Туфли красные'")).await;
    local_sql(&b, &set("sale_price = 2200000, season = 'winter'")).await;
    // Позже исправленное на B пришло раньше; A был без связи.
    b.meet().await;
    a.meet().await;
    b.meet().await;
    a.meet().await;
    let row = "SELECT sale_price, name, season, version FROM products WHERE article = 'ART-1'";
    for pool in [&central.owner, &a.db.owner, &b.db.owner] {
        let r: (i64, String, String, i32) = sqlx::query_as(row).fetch_one(pool).await.unwrap();
        assert_eq!(
            (r.0, r.1.as_str(), r.2.as_str()),
            (2_200_000, "Туфли красные", "winter")
        );
    }
    assert_eq!(told(&central, "stock.price_conflict").await, 1);
    b.meet().await;
    a.meet().await;
    b.meet().await;
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;

    // Теперь по очереди, каждый видел правку другого: это не расхождение.
    local_sql(&a, &set("sale_price = 1900000")).await;
    a.meet().await;
    b.meet().await;
    local_sql(&b, &set("sale_price = 1800000")).await;
    b.meet().await;
    a.meet().await;
    let price: i64 = sqlx::query_scalar("SELECT sale_price FROM products WHERE article = 'ART-1'")
        .fetch_one(&a.db.owner)
        .await
        .unwrap();
    assert_eq!(price, 1_800_000);
    assert_eq!(told(&central, "stock.price_conflict").await, 1);
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Действие без связи помнит, когда попало на сервер учёта (ADR-0135); отметку видят оба компьютера, а повторно присланная
/// запись её не меняет. Действие при связи отметки не имеет.
#[tokio::test]
async fn actions_made_offline_remember_when_they_came() {
    let (central, a, b, _) = two_linked().await;
    let draft = || json!({ "doc_date": DATE, "lines": [] });
    let old = id(&post(&a.app, &a.auth, "/api/v1/stock/receipts", draft()).await.body["id"]);
    let doc = id(&post(&a.app, &a.auth, "/api/v1/stock/receipts", draft()).await.body["id"]);
    // Черновик завели час назад, связь появилась только сейчас: так лежит в очереди на отправку.
    sqlx::query(
        "UPDATE sync_log SET row = jsonb_set(row, '{at}', to_jsonb(now() - interval '1 hour'))
         WHERE tbl = 'audit_log' AND row->>'entity_id' = $1",
    )
    .bind(old.to_string())
    .execute(&a.db.owner)
    .await
    .unwrap();
    let marks = async |db: &sqlx::PgPool| -> Vec<(Uuid, Option<String>)> {
        sqlx::query_as(
            "SELECT entity_id, diff->>'received_at' FROM audit_log WHERE entity_id = ANY($1) ORDER BY entity_id",
        )
        .bind([old, doc])
        .fetch_all(db)
        .await
        .unwrap()
    };
    a.meet().await;
    a.meet().await;
    b.meet().await;
    let seen = marks(&central.owner).await;
    assert_eq!(seen.len(), 2, "{seen:?}");
    assert!(seen[0].1.is_some() && seen[1].1.is_none(), "{seen:?}");
    assert_eq!(marks(&a.db.owner).await, seen);
    assert_eq!(marks(&b.db.owner).await, seen);

    // Та же запись ещё раз, теперь без отметки: первая остаётся.
    sqlx::query("UPDATE audit_log SET diff = diff - 'received_at', at = at - interval '1 hour' WHERE entity_id = $1")
        .bind(old)
        .execute(&a.db.owner)
        .await
        .unwrap();
    a.meet().await;
    a.meet().await;
    assert_eq!(marks(&central.owner).await, seen);

    for t in [central, a.db, b.db] {
        t.drop().await;
    }
}

/// Черновик приёмки с размером товара; ответ — номер документа.
async fn draft_with(pc: &Pc, skus: &[&Value]) -> Uuid {
    let lines: Vec<Value> = skus.iter().map(|s| line_of(s, 1)).collect();
    let d = post(
        &pc.app,
        &pc.auth,
        "/api/v1/stock/receipts",
        json!({ "doc_date": DATE, "lines": lines }),
    )
    .await;
    assert_eq!(d.status, StatusCode::OK, "{:?}", d.body);
    id(&d.body["id"])
}

fn line_of(sku: &Value, qty: i64) -> Value {
    json!({ "sku_id": sku, "qty": qty, "unit_cost": 1_000_000, "sale_price": 2_000_000, "photo_file_ids": [] })
}

async fn see(pc: &Pc, doc: Uuid) -> Value {
    read(pc, &format!("/api/v1/stock/documents/{doc}")).await
}

/// Каким программа получила документ.
fn as_seen(d: &Value) -> Value {
    let lines: Vec<Value> = d["lines"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| line_of(&l["sku_id"], l["qty"].as_i64().unwrap()))
        .collect();
    json!({ "doc_date": DATE, "comment": d["comment"], "lines": lines })
}

/// Правка в открытом документе `seen`; `None` — количество не меняли.
async fn edit(pc: &Pc, seen: &Value, comment: Option<&str>, qty: Option<(&Value, i64)>) -> common::Resp {
    let base = as_seen(seen);
    let mut body = base.clone();
    if let Some(c) = comment {
        body["comment"] = json!(c);
    }
    if let Some((sku, qty)) = qty {
        let lines = body["lines"].as_array_mut().unwrap();
        lines.iter_mut().find(|l| &l["sku_id"] == sku).unwrap()["qty"] = json!(qty);
    }
    body["base"] = base;
    let path = format!("/api/v1/stock/receipts/{}", seen["id"].as_str().unwrap());
    post(&pc.app, &pc.auth, &path, body).await
}

async fn close(pc: &Pc, doc: Uuid) -> common::Resp {
    let path = format!("/api/v1/stock/receipts/{doc}/post");
    post(&pc.app, &pc.auth, &path, confirm()).await
}

fn qty_of(d: &Value, sku: &Value) -> i64 {
    let lines = d["lines"].as_array().unwrap();
    lines.iter().find(|l| &l["sku_id"] == sku).unwrap()["qty"]
        .as_i64()
        .unwrap()
}

/// Два товара, известные обоим компьютерам.
async fn two_goods(a: &Pc, b: &Pc) -> (Value, Value) {
    let x = receipt(&a.app, &a.auth, "Туфли", "ART-1", 2).await.body["lines"][0]["sku_id"].clone();
    let y = receipt(&a.app, &a.auth, "Сапоги", "ART-2", 2).await.body["lines"][0]["sku_id"].clone();
    a.meet().await;
    b.meet().await;
    (x, y)
}

/// ADR-0137: черновик меняют на любом компьютере, без передачи. Одновременные правки остаются обе; у одной строки
/// действует последняя. Программа прежней версии (без `base`) поверх чужой правки не сохраняет.
#[tokio::test]
async fn a_draft_is_changed_on_any_computer() {
    let (central, a, b, tenant) = two_linked().await;
    let (x, y) = two_goods(&a, &b).await;
    let doc = draft_with(&a, &[&x, &y]).await;
    a.meet().await;
    b.meet().await;
    let seen = see(&b, doc).await;
    assert_eq!(seen["editable"], true, "{seen:?}");
    assert_eq!(seen["elsewhere"], Value::Null);
    assert_eq!(seen["others"].as_array().unwrap().len(), 1, "{seen:?}");

    // Оба меняют открытый документ, не видя правки друг друга.
    let (at_a, at_b) = (see(&a, doc).await, seen);
    let r = edit(&a, &at_a, None, Some((&x, 5))).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let r = edit(&b, &at_b, Some("правка"), Some((&y, 7))).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    a.meet().await;
    b.meet().await;
    a.meet().await;
    for pc in [&a, &b] {
        let d = see(pc, doc).await;
        assert_eq!((qty_of(&d, &x), qty_of(&d, &y)), (5, 7), "{d:?}");
        assert_eq!((&d["comment"], &d["total_qty"]), (&json!("правка"), &json!(12)));
    }

    // Документ у B открыт с прежними данными: в его правку чужие не попадают.
    let r = edit(&b, &at_b, None, Some((&y, 9))).await;
    assert_eq!((qty_of(&r.body, &x), qty_of(&r.body, &y)), (5, 9), "{:?}", r.body);
    let mut old = as_seen(&at_b);
    old["version"] = at_b["version"].clone();
    let path = format!("/api/v1/stock/receipts/{doc}");
    let r = post(&b.app, &b.auth, &path, old).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{:?}", r.body);

    b.meet().await;
    a.meet().await;
    b.meet().await;
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    for t in [central, a.db, b.db] {
        t.drop().await;
    }
}

/// ADR-0137: проводят один раз. Перед проведением приходят последние правки другого компьютера; второй раз — отказ;
/// правка, сделанная без связи в уже проведённом документе, не входит, о ней — уведомление.
#[tokio::test]
async fn a_document_is_posted_once() {
    let (central, a, b, tenant) = two_linked().await;
    let (x, y) = two_goods(&a, &b).await;
    let doc = draft_with(&a, &[&x, &y]).await;
    a.meet().await;
    b.meet().await;
    let at_a = see(&a, doc).await;
    edit(&a, &at_a, None, Some((&x, 5))).await;
    a.meet().await;

    // У B этой правки ещё нет; A на связи, но после вопроса ещё не отозвался — B ждёт его.
    assert_eq!(qty_of(&see(&b, doc).await, &x), 1);
    let ready = async {
        tokio::time::sleep(std::time::Duration::from_millis(700)).await;
        a.meet().await;
    };
    let (r, ()) = tokio::join!(once::before(&b.db.owner, &b.up, doc, false), ready);
    r.unwrap();
    let busy = once::before(&a.db.owner, &a.up, doc, false).await;
    assert!(matches!(busy, Err(AppError::Conflict(_))), "{busy:?}");
    let r = close(&b, doc).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(qty_of(&r.body, &x), 5);

    // A об этом не знает и ещё правит, потом проводит: оба действия опоздали.
    let r = edit(&a, &see(&a, doc).await, Some("поздно"), Some((&y, 9))).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    b.meet().await;
    // Без связи A провести не может: документ последним меняли на B.
    a.meet().await;
    assert_eq!(told(&central, "system.sync_held").await, 1);
    a.meet().await;
    b.meet().await;
    let d = see(&a, doc).await;
    assert_eq!((&d["status"], qty_of(&d, &y)), (&json!("posted"), 1), "{d:?}");
    assert_ne!(d["comment"], "поздно");
    let r = close(&a, doc).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    for pool in [&central.owner, &a.db.owner, &b.db.owner] {
        assert_eq!(on_hand(pool, &x).await.0, 7);
    }
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    for t in [central, a.db, b.db] {
        t.drop().await;
    }
}

/// ADR-0137: без связи компьютер правит любой черновик, а проводит только тот, что последним меняли на нём. Другой
/// компьютер пропал: всё передал — работа продолжается, мог передать не всё — один вопрос.
#[tokio::test]
async fn a_lost_computer_does_not_stop_the_document() {
    let (central, a, b, tenant) = two_linked().await;
    let (x, y) = two_goods(&a, &b).await;
    let (doc, second) = (draft_with(&a, &[&x]).await, draft_with(&a, &[&y]).await);
    a.meet().await;
    b.meet().await;

    b.up.online.store(false, Ordering::SeqCst);
    let r = edit(&b, &see(&b, doc).await, Some("без связи"), None).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    once::before(&b.db.owner, &b.up, doc, false).await.unwrap();
    let r = close(&b, doc).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{:?}", r.body);
    b.up.online.store(true, Ordering::SeqCst);

    // A молчит, но всё передал.
    wait_silent(&central.owner, 600.0).await;
    b.meet().await;
    once::before(&b.db.owner, &b.up, doc, false).await.unwrap();
    let r = close(&b, doc).await;
    assert_eq!(
        (r.status, &r.body["comment"]),
        (StatusCode::OK, &json!("без связи")),
        "{:?}",
        r.body
    );

    // A молчит, а в последний раз передал не всё.
    sqlx::query("UPDATE device_links SET pending = 3 WHERE name <> (SELECT name FROM devices WHERE number = 2)")
        .execute(&central.owner)
        .await
        .unwrap();
    let asked = once::before(&b.db.owner, &b.up, second, false).await;
    assert!(matches!(asked, Err(AppError::Unsent(_))), "{asked:?}");
    once::before(&b.db.owner, &b.up, second, true).await.unwrap();
    let r = close(&b, second).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    b.meet().await;
    a.meet().await;
    b.meet().await;
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    for t in [central, a.db, b.db] {
        t.drop().await;
    }
}

/// ADR-0137: одну инвентаризацию считают на двух компьютерах — разные места. Одно место начали на обоих без связи:
/// считает тот, кто раньше дошёл до сервера, у второго место освобождено.
#[tokio::test]
async fn one_inventory_is_counted_on_two_computers() {
    let (central, a, b, tenant) = two_linked().await;
    let (x, _) = two_goods(&a, &b).await;
    let zone = json!({ "letter": "A", "name": "Зал" });
    let zone = post(&a.app, &a.auth, "/api/v1/catalog/locations/zones", zone).await;
    for rack in [1, 2] {
        let place = json!({ "zone_id": zone.body["id"], "rack": rack, "shelf": null, "description": null });
        let r = post(&a.app, &a.auth, "/api/v1/catalog/locations", place).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    }
    let places: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM locations WHERE rack IS NOT NULL ORDER BY rack")
        .fetch_all(&a.db.owner)
        .await
        .unwrap();
    let started = a.start("partial", false).await;
    assert_eq!(started.status, StatusCode::OK, "{:?}", started.body);
    let doc = id(&started.body["id"]);
    a.meet().await;
    b.meet().await;
    let act = async |pc: &Pc, what: &str, body: Value| {
        let path = format!("/api/v1/stock/inventories/{doc}/{what}");
        let r = post(&pc.app, &pc.auth, &path, body).await;
        assert_eq!(r.status, StatusCode::OK, "{what}: {:?}", r.body);
        r.body
    };
    // Оба без связи начали место 1.
    for pc in [&a, &b] {
        act(pc, "counter", confirm()).await;
        act(pc, "place", json!({ "location_id": places[0] })).await;
        act(pc, "add", json!({ "sku_id": x, "qty": 1 })).await;
    }
    a.meet().await;
    b.meet().await;
    b.meet().await;
    a.meet().await;
    let open: Vec<(bool, bool)> = sqlx::query_as(
        "SELECT finished_at IS NULL, voided FROM inventory_counts WHERE location_id = $1 ORDER BY attempt DESC",
    )
    .bind(places[0])
    .fetch_all(&central.owner)
    .await
    .unwrap();
    assert_eq!(open, [(true, false), (false, true)]);
    // Сотрудник заканчивает первое место на A и считает второе на B.
    act(&a, "done", json!({ "location_id": places[0] })).await;
    a.meet().await;
    b.meet().await;
    act(&b, "place", json!({ "location_id": places[1] })).await;
    act(&b, "add", json!({ "sku_id": x, "qty": 1 })).await;
    act(&b, "done", json!({ "location_id": places[1] })).await;
    once::before(&b.db.owner, &b.up, doc, true).await.unwrap();
    let v = act(&b, "finish", json!({})).await;
    assert_eq!(v["status"], "review", "{v:?}");
    b.meet().await;
    a.meet().await;
    let path = format!("/api/v1/stock/inventories/{doc}/post");
    once::before(&a.db.owner, &a.up, doc, true).await.unwrap();
    let r = post(&a.app, &a.auth, &path, confirm()).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    a.meet().await;
    b.meet().await;
    assert_eq!(on_hand(&b.db.owner, &x).await.0, 2);
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    for t in [central, a.db, b.db] {
        t.drop().await;
    }
}

/// Вопрос 130: без связи возврат только по своим чекам; вернули на двух компьютерах — уведомление, «возвращено» не
/// больше проданного. Последнюю пару продали дважды — минус и одно уведомление (ТЗ §3.3).
#[tokio::test]
async fn returns_and_last_pair_on_two_computers() {
    let (central, a, b, _) = two_linked().await;
    let r = receipt(&a.app, &a.auth, "Туфли", "ART-1", 2).await;
    let sku = r.body["lines"][0]["sku_id"].clone();
    a.meet().await;
    b.meet().await;
    for pc in [&a, &b] {
        let op = post(&pc.app, &pc.auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
        assert_eq!(op.status, StatusCode::OK, "{:?}", op.body);
    }
    sell(&a, &sku, 1).await;
    a.meet().await;
    b.meet().await;
    let (check, line): (Uuid, Uuid) = sqlx::query_as("SELECT check_id, id FROM pos_check_lines")
        .fetch_one(&b.db.owner)
        .await
        .unwrap();
    let reason: Uuid =
        sqlx::query_scalar("SELECT id FROM reasons WHERE operation = 'return' AND name <> 'другое' LIMIT 1")
            .fetch_one(&b.db.owner)
            .await
            .unwrap();
    let back = async |pc: &Pc| {
        let mut body = confirm();
        body["id"] = json!(Uuid::now_v7());
        body["original_check_id"] = json!(check);
        body["reason_id"] = json!(reason);
        body["lines"] = json!([{ "line_id": line, "qty": 1 }]);
        post(&pc.app, &pc.auth, "/api/v1/pos/returns", body).await
    };
    // B без связи: чек пробит на A.
    wait_silent(&b.db.owner, 600.0).await;
    let refused = back(&b).await;
    assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", refused.body);
    // A без связи возвращает по своему чеку, B на связи об этом не знает.
    assert_eq!(back(&a).await.status, StatusCode::OK);
    b.meet().await;
    let r = back(&b).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    b.meet().await;
    a.meet().await;
    b.meet().await;
    for pool in [&central.owner, &a.db.owner, &b.db.owner] {
        let returned: i32 = sqlx::query_scalar("SELECT returned_qty FROM pos_check_lines WHERE id = $1")
            .bind(line)
            .fetch_one(pool)
            .await
            .unwrap();
        assert_eq!(returned, 1);
        assert_eq!(on_hand(pool, &sku).await.0, 3);
    }
    assert_eq!(told(&central, "pos.return_twice").await, 1);

    sell(&a, &sku, 2).await;
    sell(&b, &sku, 2).await;
    work(&[&a, &b]).await;
    for _ in 0..2 {
        a.meet().await;
        b.meet().await;
    }
    work(&[&a, &b]).await;
    for _ in 0..2 {
        a.meet().await;
        b.meet().await;
    }
    assert_eq!(on_hand(&central.owner, &sku).await.0, -1);
    assert_eq!(told(&central, "stock.negative").await, 1);

    // Замечание 840: продажу без остатка подтвердили PIN-кодом при связи — уведомление одно, от этой кассы; второй
    // компьютер, получив обе продажи сразу или по одной, о «двух устройствах без связи» не сообщает.
    for (article, apart) in [("ART-2", true), ("ART-3", false)] {
        let before = told(&central, "stock.negative").await;
        let r = receipt(&a.app, &a.auth, "Сапоги", article, 1).await;
        let sku = r.body["lines"][0]["sku_id"].clone();
        a.meet().await;
        b.meet().await;
        sell(&a, &sku, 1).await;
        if apart {
            a.meet().await;
            b.meet().await;
        }
        let mut body = json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": 1 }],
            "payments": [{ "method": "card", "amount": 2_000_000, "cash_given": null }] });
        let refused = post(&a.app, &a.auth, "/api/v1/pos/checks", body.clone()).await;
        assert_eq!(refused.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", refused.body);
        body["no_stock_confirmation"] = confirm()["confirmation"].clone();
        let sold = post(&a.app, &a.auth, "/api/v1/pos/checks", body).await;
        assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
        work(&[&a]).await;
        a.meet().await;
        b.meet().await;
        work(&[&b]).await;
        b.meet().await;
        assert_eq!(on_hand(&b.db.owner, &sku).await.0, -1);
        assert_eq!(told(&central, "stock.negative").await, before + 1, "{article}");
    }
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Заказы онлайн на двух компьютерах без связи (ADR-0072 п. 8): номера свои, последние пары отложены дважды — товар у
/// более раннего заказа; один компьютер выдал, другой отменил — заказ выдан везде.
#[tokio::test]
async fn orders_on_two_computers() {
    let (central, a, b, tenant) = two_linked().await;
    let r = receipt(&a.app, &a.auth, "Туфли", "ART-1", 2).await;
    let sku = r.body["lines"][0]["sku_id"].clone();
    a.meet().await;
    b.meet().await;
    let order = async |pc: &Pc| {
        let body = json!({ "id": Uuid::now_v7(), "channel": "phone", "contact_name": "Айжан",
            "contact_phone": "+7 701 123 45 67", "delivery": "pickup", "address": null, "comment": null, "paid": false,
            "lines": [{ "sku_id": sku, "qty": 2 }], "version": null });
        let o = post(&pc.app, &pc.auth, "/api/v1/sales/orders", body).await;
        assert_eq!(o.status, StatusCode::OK, "{:?}", o.body);
        o.body
    };
    let (first, second) = (order(&a).await, order(&b).await);
    let no = |o: &Value| o["order"]["number"].as_i64().unwrap();
    assert_eq!((no(&first) % 1_000_000, no(&second) % 1_000_000), (1, 1));
    assert_ne!(no(&first), no(&second), "у каждого компьютера свой счёт");
    let settle = async || {
        for _ in 0..2 {
            work(&[&a, &b]).await;
            a.meet().await;
            b.meet().await;
        }
        a.meet().await;
    };
    settle().await;
    let card = async |pc: &Pc, o: &Value| {
        let path = format!("/api/v1/sales/orders/{}", o["order"]["id"].as_str().unwrap());
        let r = call(&pc.app, "GET", &path, &[("authorization", &pc.auth)], None).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body
    };
    for pc in [&a, &b] {
        assert_eq!(card(pc, &first).await["order"]["short"], false);
        assert_eq!(card(pc, &second).await["order"]["short"], true);
    }

    // Связи нет: A выдаёт первый заказ чеком, B его же отменяет.
    let op = post(&a.app, &a.auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(op.status, StatusCode::OK, "{:?}", op.body);
    let total = &first["order"]["total"];
    let check = json!({ "id": Uuid::now_v7(), "order_id": first["order"]["id"], "lines": [{ "sku_id": sku, "qty": 2 }],
                        "payments": [{ "method": "card", "amount": total, "cash_given": null }] });
    let c = post(&a.app, &a.auth, "/api/v1/pos/checks", check).await;
    assert_eq!(c.status, StatusCode::OK, "{:?}", c.body);
    let reason: Uuid =
        sqlx::query_scalar("SELECT id FROM reasons WHERE operation = 'order_cancel' AND name = 'нет товара'")
            .fetch_one(&b.db.owner)
            .await
            .unwrap();
    for o in [&first, &second] {
        let path = format!("/api/v1/sales/orders/{}/cancel", o["order"]["id"].as_str().unwrap());
        let r = post(&b.app, &b.auth, &path, json!({ "reason_id": reason, "text": null })).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    }
    settle().await;
    told(&central, "orders.new").await;
    settle().await;
    for pc in [&a, &b] {
        assert_eq!(card(pc, &first).await["order"]["status"], "issued");
        assert_eq!(card(pc, &first).await["order"]["payment"], "paid", "замечание 484");
        assert_eq!(card(pc, &second).await["order"]["status"], "cancelled");
    }

    // Возврат на A виден в заказе и на B.
    let reason: Uuid =
        sqlx::query_scalar("SELECT id FROM reasons WHERE operation = 'return' AND name <> 'другое' LIMIT 1")
            .fetch_one(&a.db.owner)
            .await
            .unwrap();
    let back = json!({ "id": Uuid::now_v7(), "original_check_id": c.body["id"],
                       "lines": [{ "line_id": c.body["lines"][0]["id"], "qty": 1 }], "reason_id": reason,
                       "reason_text": null, "confirmation": { "by": "pin", "pin": PIN } });
    let r = post(&a.app, &a.auth, "/api/v1/pos/returns", back).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    settle().await;
    for pc in [&a, &b] {
        assert_eq!(card(pc, &first).await["order"]["payment"], "part_returned");
    }
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Компьютеры разбирают свои события — как в программе, раз в секунду.
async fn work(pcs: &[&Pc]) {
    for pc in pcs {
        // Соединения закрываем сразу: у сервера базы их предел, а компьютеров в тестах много.
        let db = local_pool(&pc.db).await;
        module_core::outbox::run_once(&db, &retail_server::outbox_handlers(), 100)
            .await
            .unwrap();
        db.pool().close().await;
    }
}

/// Полный день трёх компьютеров магазина: связи нет ни у кого, каждый принимает, продаёт, возвращает, списывает, меняет
/// цену, снимает фото и закрывает смену; связь возвращается с обрывами и у всех сразу. Итог — одни и те же данные на
/// сервере и на каждом компьютере, без дублей и потерь.
#[tokio::test]
async fn three_computers_work_a_day_offline_and_agree() {
    let (central, a, b, tenant) = two_linked().await;
    let common_goods = receipt(&a.app, &a.auth, "Общие", "OBS-1", 30).await.body["lines"][0]["sku_id"].clone();
    a.meet().await;
    let owner: Uuid = sqlx::query_scalar("SELECT created_by FROM documents LIMIT 1")
        .fetch_one(&central.owner)
        .await
        .unwrap();
    // Третий компьютер подключают к работающему магазину: он получает всё, что было.
    let c = second_pc(&central.app(), owner).await;
    b.meet().await;
    assert_eq!(on_hand(&c.db.owner, &common_goods).await.0, 30);

    let pcs = [&a, &b, &c];
    let mut photos = Vec::new();
    for (i, pc) in pcs.iter().enumerate() {
        pc.up.online.store(false, Ordering::SeqCst);
        let n = i64::try_from(i).unwrap() + 1;
        let own = receipt(&pc.app, &pc.auth, &format!("Модель {n}"), &format!("DAY-{n}"), 5).await;
        let own = own.body["lines"][0]["sku_id"].clone();
        let shift = post(&pc.app, &pc.auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
        assert_eq!(shift.status, StatusCode::OK, "{:?}", shift.body);
        // Общих продано 1 + 2 + 3, своих — по две; одна своя вернулась, одна списана.
        sell(pc, &common_goods, n).await;
        sell(pc, &own, 2).await;
        let (check, line): (Uuid, Uuid) =
            sqlx::query_as("SELECT check_id, id FROM pos_check_lines WHERE sku_id = $1::uuid")
                .bind(own.as_str().unwrap())
                .fetch_one(&pc.db.owner)
                .await
                .unwrap();
        let reason = async |op: &str| -> Uuid {
            sqlx::query_scalar("SELECT id FROM reasons WHERE operation = $1 AND name <> 'другое' LIMIT 1")
                .bind(op)
                .fetch_one(&pc.db.owner)
                .await
                .unwrap()
        };
        let mut back = confirm();
        back["id"] = json!(Uuid::now_v7());
        back["original_check_id"] = json!(check);
        back["reason_id"] = json!(reason("return").await);
        back["lines"] = json!([{ "line_id": line, "qty": 1 }]);
        let r = post(&pc.app, &pc.auth, "/api/v1/pos/returns", back).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let w = post(
            &pc.app,
            &pc.auth,
            "/api/v1/stock/writeoffs",
            json!({ "doc_date": DATE, "lines": [{ "sku_id": own, "qty": 1, "reason_id": reason("writeoff").await }] }),
        )
        .await;
        let path = format!("/api/v1/stock/writeoffs/{}/post", id(&w.body["id"]));
        let w = post(&pc.app, &pc.auth, &path, confirm()).await;
        assert_eq!(w.status, StatusCode::OK, "{:?}", w.body);
        local_sql(
            pc,
            &format!(
                "UPDATE products SET sale_price = {}, version = version + 1 WHERE article = 'OBS-1'",
                2_000_000 + n * 100_000
            ),
        )
        .await;
        let (_, body) = raw(
            &pc.app,
            "POST",
            "/api/v1/core/files",
            ("authorization", &pc.auth),
            vec![7; 1000 + i],
        )
        .await;
        photos.push(
            serde_json::from_slice::<Value>(&body).unwrap()["id"]
                .as_str()
                .unwrap()
                .to_owned(),
        );
        let close = json!({ "cash_counted": 0, "cash_next": 0, "diff_reason_id": null, "diff_comment": null,
                            "z_sum": null, "z_number": null, "drop_held": true });
        let closed = post(&pc.app, &pc.auth, "/api/v1/pos/shifts/current/close", close).await;
        assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    }

    // Связь вернулась у всех сразу, и у каждого несколько ответов сервера теряются.
    for pc in pcs {
        pc.up.online.store(true, Ordering::SeqCst);
        pc.up.lost.store(2, Ordering::SeqCst);
    }
    let round = async |pc: &Pc| {
        let _ = local::push_all(&pc.db.owner, &pc.up).await;
        let _ = pull::pull_all(&pc.db.owner, &pc.up).await;
        let _ = files::exchange(&pc.db.owner, &pc.db.files(), &pc.up).await;
    };
    for _ in 0..4 {
        tokio::join!(round(&a), round(&b), round(&c));
    }
    work(&pcs).await;
    for _ in 0..2 {
        for pc in pcs {
            sqlx::query("UPDATE sync_files SET retry_at = now()")
                .execute(&pc.db.owner)
                .await
                .unwrap();
            pc.meet().await;
            files::exchange(&pc.db.owner, &pc.db.files(), &pc.up).await.unwrap();
        }
    }
    assert_everywhere(&central.owner, &pcs, tenant).await;

    for pool in [&central.owner, &a.db.owner, &b.db.owner, &c.db.owner] {
        assert_eq!(on_hand(pool, &common_goods).await.0, 30 - 6);
        // 5 − 2 + 1 − 1 у каждой своей модели.
        let own: Vec<i32> = sqlx::query_scalar(
            "SELECT b.qty FROM stock_balances b JOIN skus s ON s.id = b.sku_id JOIN products p ON p.id = s.product_id
             WHERE p.article LIKE 'DAY-%' ORDER BY p.article",
        )
        .fetch_all(pool)
        .await
        .unwrap();
        assert_eq!(own, [3, 3, 3]);
        let (checks, numbers, sold, returned): (i64, i64, i64, i64) = sqlx::query_as(
            "SELECT count(*), count(DISTINCT (kind, number)),
                    (sum(total) FILTER (WHERE kind = 'sale'))::bigint, (sum(total) FILTER (WHERE kind = 'return'))::bigint
             FROM pos_checks",
        )
        .fetch_one(pool)
        .await
        .unwrap();
        // Продано 6 общих и 6 своих, возвращено 3 — по 20 000.
        assert_eq!((checks, numbers, sold, returned.abs()), (9, 9, 24_000_000, 6_000_000));
        let price: i64 = sqlx::query_scalar("SELECT sale_price FROM products WHERE article = 'OBS-1'")
            .fetch_one(pool)
            .await
            .unwrap();
        assert_eq!(price, 2_300_000, "последней цену меняли на третьем");
        let open: i64 = sqlx::query_scalar("SELECT count(*) FROM shifts WHERE status <> 'closed'")
            .fetch_one(pool)
            .await
            .unwrap();
        assert_eq!(open, 0);
    }
    for pc in pcs {
        for (i, f) in photos.iter().enumerate() {
            let path = format!("/api/v1/core/files/{f}");
            let got = raw(&pc.app, "GET", &path, ("authorization", &pc.auth), vec![]).await;
            assert_eq!(got, (StatusCode::OK, vec![7; 1000 + i]));
        }
    }
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
    c.db.drop().await;
}

/// Без связи на двух компьютерах завели один и тот же вид товара и один и тот же размер — это одна запись, продажи обоих
/// на месте. Одинаковый артикул у разных товаров — в `rejected_operation_does_not_stop_the_rest`.
#[tokio::test]
async fn the_same_type_and_size_made_twice_become_one() {
    let (central, a, b, tenant) = two_linked().await;
    let r = receipt(&a.app, &a.auth, "Туфли", "ART-1", 5).await;
    a.meet().await;
    b.meet().await;
    let product = r.body["lines"][0]["product_id"].clone();
    let size: Uuid = sqlx::query_scalar(
        "SELECT v.id FROM size_values v JOIN size_scales c ON c.id = v.scale_id WHERE c.name = 'Обувь RU' AND v.label = '41'",
    )
    .fetch_one(&a.db.owner)
    .await
    .unwrap();
    let mut skus = Vec::new();
    for (pc, art) in [(&a, "SAND-1"), (&b, "SAND-2")] {
        receipt_of(&pc.app, &pc.auth, "Сандалии", "Сандалии", art, 1).await;
        let (version, category): (i32, Uuid) =
            sqlx::query_as("SELECT version, category_id FROM products WHERE article = 'ART-1'")
                .fetch_one(&pc.db.owner)
                .await
                .unwrap();
        let edit = json!({
            "version": version, "name": "Туфли", "article": "ART-1",
            "category_id": category, "type_name": "Ботильоны", "unit_code": null, "gender": "female",
            "season": "demi", "color": null, "material": null, "brand": null, "country": null, "attributes": [],
            "description": null, "photo_file_ids": [], "add_sizes": [size], "remove_skus": [],
            "sale_price": 2_000_000, "location_id": null, "confirmation": null });
        let path = format!("/api/v1/stock/products/{}", product.as_str().unwrap());
        let done = post(&pc.app, &pc.auth, &path, edit).await;
        assert_eq!(done.status, StatusCode::OK, "{:?}", done.body);
        let sku: Uuid = sqlx::query_scalar("SELECT id FROM skus WHERE size_value_id = $1")
            .bind(size)
            .fetch_one(&pc.db.owner)
            .await
            .unwrap();
        skus.push(sku);
        let op = post(&pc.app, &pc.auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
        assert_eq!(op.status, StatusCode::OK, "{:?}", op.body);
        let lines = json!([{ "sku_id": sku, "qty": 3, "unit_cost": 1_000_000, "sale_price_new": 2_000_000 }]);
        let d = post(
            &pc.app,
            &pc.auth,
            "/api/v1/stock/receipts",
            json!({ "doc_date": DATE, "lines": lines }),
        )
        .await;
        assert_eq!(d.status, StatusCode::OK, "{:?}", d.body);
        let path = format!("/api/v1/stock/receipts/{}/post", id(&d.body["id"]));
        let d = post(&pc.app, &pc.auth, &path, confirm()).await;
        assert_eq!(d.status, StatusCode::OK, "{:?}", d.body);
        sell(pc, &json!(sku), 1).await;
    }
    assert_eq!(skus[0], skus[1]);
    for _ in 0..2 {
        a.meet().await;
        b.meet().await;
    }
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    for pool in [&central.owner, &a.db.owner, &b.db.owner] {
        assert_eq!(on_hand(pool, &json!(skus[0])).await, (4, 4_000_000, 4));
        let (types, codes, primary): (i64, i64, i64) = sqlx::query_as(
            "SELECT (SELECT count(*) FROM product_types WHERE name = 'Сандалии'), count(*), count(*) FILTER (WHERE is_primary)
             FROM barcodes WHERE sku_id = $1",
        )
        .bind(skus[0])
        .fetch_one(pool)
        .await
        .unwrap();
        assert_eq!(
            (types, codes, primary),
            (1, 2, 1),
            "оба напечатанных штрихкода читаются"
        );
    }

    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Зарплата на двух компьютерах (ADR-0070): правки порознь складываются, расчёт одинаков; месяц закрывается, только
/// когда соседний компьютер передал своё, и закрыт на обоих.
#[tokio::test]
async fn payroll_of_two_computers_agrees() {
    let (central, a, b, tenant) = two_linked().await;
    let (user, first): (Uuid, chrono::NaiveDate) = sqlx::query_as(
        "SELECT u.id, (date_trunc('month', now() AT TIME ZONE t.timezone) - interval '1 month')::date
         FROM users u JOIN tenants t ON t.id = u.tenant_id JOIN roles r ON r.id = u.role_id WHERE r.code = 'seller'",
    )
    .fetch_one(&central.owner)
    .await
    .unwrap();
    let month = first.format("%Y-%m").to_string();
    let ok = async |pc: &Pc, path: &str, body: Value| {
        let r = post(&pc.app, &pc.auth, &format!("/api/v1/staff/{path}"), body).await;
        assert!(r.status.is_success(), "{path}: {:?}", r.body);
    };
    let sheet = async |pc: &Pc| {
        let path = format!("/api/v1/staff/timesheet?month={month}");
        let r = call(&pc.app, "GET", &path, &[("authorization", &pc.auth)], None).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body
    };
    let day = |kind: &str| {
        json!({ "fix": { "kind": kind, "from": "10:00", "to": "20:00", "reason": "забыли отметить" },
                "confirmation": { "by": "pin", "pin": PIN } })
    };
    let entry = |kind: &str, amount: i64, method: Option<&str>| {
        json!({ "id": Uuid::now_v7(), "user_id": user, "month": month, "kind": kind, "amount": amount, "method": method,
                "comment": "проверка", "confirmation": { "by": "pin", "pin": PIN } })
    };
    ok(
        &a,
        &format!("employees/{user}/schemes"),
        json!({ "id": Uuid::now_v7(), "valid_from": first, "shift_rate": 500_000, "percent_base": "own",
                "goods_categories": [] }),
    )
    .await;
    a.meet().await;
    b.meet().await;

    // Порознь: на одном смена и премия, на другом другая смена и выплата; один и тот же день правят оба — позже второй.
    ok(&a, &format!("timesheet/{user}/{month}-03"), day("work")).await;
    ok(&a, &format!("timesheet/{user}/{month}-05"), day("work")).await;
    ok(&a, "payroll/entries", entry("bonus", 100_000, None)).await;
    ok(&b, &format!("timesheet/{user}/{month}-04"), day("work")).await;
    ok(&b, &format!("timesheet/{user}/{month}-05"), day("off")).await;
    ok(&b, "payroll/entries", entry("pay", 300_000, Some("bank"))).await;

    // Соседний компьютер ещё не передал своё — месяц не закрыть.
    a.meet().await;
    let close = format!("/api/v1/staff/payroll/months/{month}/close");
    sqlx::query(
        "UPDATE device_links SET pending = 1 WHERE device_id = (SELECT id FROM devices WHERE name = 'Windows')",
    )
    .execute(&central.owner)
    .await
    .unwrap();
    a.meet().await;
    // Закрытие требует данных, полученных после сведений о связи соседей.
    pull::pull_all(&a.db.owner, &a.up).await.unwrap();
    let r = post(&a.app, &a.auth, &close, confirm()).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    assert!(r.body["message"].as_str().unwrap().contains("Windows"), "{:?}", r.body);

    b.meet().await;
    a.meet().await;
    b.meet().await;
    a.meet().await;
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    let (sa, sb) = (sheet(&a).await, sheet(&b).await);
    assert_eq!(sa["rows"], sb["rows"]);
    let row = sa["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["user_id"] == json!(user))
        .unwrap();
    // Две смены по 5 000, премия 1 000, выплачено 3 000.
    assert_eq!(
        (&row["accrued"], &row["paid"], &row["due"]),
        (&json!(1_100_000), &json!(300_000), &json!(800_000))
    );

    pull::pull_all(&a.db.owner, &a.up).await.unwrap();
    let r = post(&a.app, &a.auth, &close, confirm()).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    a.meet().await;
    b.meet().await;
    assert_eq!(sheet(&a).await["rows"], sheet(&b).await["rows"]);
    let late = format!("/api/v1/staff/timesheet/{user}/{month}-04");
    let r = post(&b.app, &b.auth, &late, day("off")).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", r.body);
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// «На смене» (ADR-0128): отметка с одного компьютера видна на другом и переходит в кассу, открытую там; порознь отметили
/// одного — после связи он на смене один раз, и «Закончить» заканчивает обе отметки.
#[tokio::test]
async fn duty_marks_of_two_computers_agree() {
    let (central, a, b, tenant) = two_linked().await;
    let me: Uuid =
        sqlx::query_scalar("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'owner'")
            .fetch_one(&central.owner)
            .await
            .unwrap();
    let ok = async |pc: &Pc, path: &str| {
        let r = post(&pc.app, &pc.auth, path, confirm()).await;
        assert!(r.status.is_success(), "{path}: {:?}", r.body);
    };
    let on = async |pc: &Pc| -> Vec<(Value, Value)> {
        let r = read(pc, "/api/v1/pos/duty").await;
        let people = r["people"].as_array().unwrap();
        people
            .iter()
            .map(|p| (p["user_id"].clone(), p["closes_till"].clone()))
            .collect()
    };
    let everyone = async || {
        for pc in [&a, &b, &a, &b] {
            pc.meet().await;
        }
        assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    };
    everyone().await;

    // Пришёл и отметился на первом, кассу открыл на втором: там он и в кассе, начало — время прихода.
    ok(&a, "/api/v1/pos/duty").await;
    everyone().await;
    assert_eq!(on(&b).await, [(json!(me), json!(false))]);
    let r = open_shift(&b, 0).await;
    assert!(r.status.is_success(), "{:?}", r.body);
    assert_eq!(on(&b).await, [(json!(me), json!(true))]);
    everyone().await;
    // Касса общая (ADR-0141): на первом он тоже в ней.
    assert_eq!(on(&a).await, [(json!(me), json!(true))]);
    let r = close_shift(&b, 0).await;
    assert!(r.status.is_success(), "{:?}", r.body);
    everyone().await;
    assert!(on(&a).await.is_empty() && on(&b).await.is_empty());

    // Без связи отметился на обоих.
    ok(&a, "/api/v1/pos/duty").await;
    ok(&b, "/api/v1/pos/duty").await;
    everyone().await;
    assert_eq!(on(&a).await.len(), 1);
    assert_eq!(on(&b).await.len(), 1);
    ok(&a, &format!("/api/v1/pos/duty/{me}/end")).await;
    everyone().await;
    assert!(on(&a).await.is_empty() && on(&b).await.is_empty());
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Покупатели (ADR-0066): зарегистрированный на сервере виден на каждом компьютере; правки соединяются; удаление по просьбе
/// действует, даже если на другом компьютере карточку без связи правили позже.
#[tokio::test]
async fn customers_reach_every_computer_and_erased_stay_erased() {
    let (central, a, b, tenant) = two_linked().await;
    let ids = [Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7()];
    let mut tx = central.db.tenant_tx(tenant).await.unwrap();
    for (n, c) in ids.iter().enumerate() {
        sqlx::query(
            "INSERT INTO customers (id, tenant_id, phone, first_name, registered_at, source)
             VALUES ($1, $2, $3, 'Айжан', now(), 'qr')",
        )
        .bind(c)
        .bind(tenant)
        .bind(format!("+7701000000{n}"))
        .execute(&mut *tx)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO customer_consents (id, tenant_id, customer_id, kind, granted, at, rules_version, ip, user_agent)
             VALUES ($1, $2, $3, 'pd_processing', true, now(), '2026-12-24', '10.0.0.1', 'Телефон')",
        )
        .bind(Uuid::now_v7())
        .bind(tenant)
        .bind(c)
        .execute(&mut *tx)
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();
    a.meet().await;
    b.meet().await;
    let found = call(
        &a.app,
        "GET",
        "/api/v1/sales/customers/find?phone=0000",
        &[("authorization", &a.auth)],
        None,
    )
    .await;
    assert_eq!(found.body[0]["id"], json!(ids[0]), "{:?}", found.body);

    // Без связи: A удаляет первого, B позже меняет ему телефон и имя; у третьего — разные поля.
    let erased = post(
        &a.app,
        &a.auth,
        &format!("/api/v1/sales/customers/{}/erase", ids[0]),
        confirm(),
    )
    .await;
    assert_eq!(erased.status, StatusCode::NO_CONTENT, "{:?}", erased.body);
    let set = |c: Uuid, what: &str| format!("UPDATE customers SET {what}, version = version + 1 WHERE id = '{c}'");
    local_sql(&a, &set(ids[2], "preferences = 'Лаковая обувь'")).await;
    local_sql(&b, &set(ids[0], "phone = '+77019999999', first_name = 'Сауле'")).await;
    local_sql(&b, &set(ids[2], "city = 'Алматы'")).await;
    // Один номер двум покупателям на разных компьютерах: обмен не останавливается.
    local_sql(&a, &set(ids[1], "phone = '+77015555555'")).await;
    local_sql(&b, &set(ids[2], "phone = '+77015555555'")).await;
    // Более поздняя правка B приходит на сервер раньше удаления.
    b.meet().await;
    a.meet().await;
    b.meet().await;
    a.meet().await;
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    for pool in [&central.owner, &a.db.owner, &b.db.owner] {
        let first: (bool, Option<String>, Option<String>) =
            sqlx::query_as("SELECT anonymized_at IS NOT NULL, phone, first_name FROM customers WHERE id = $1")
                .bind(ids[0])
                .fetch_one(pool)
                .await
                .unwrap();
        assert_eq!(first, (true, None, None));
        let traces: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM customer_consents WHERE customer_id = $1 AND (ip IS NOT NULL OR user_agent IS NOT NULL)",
        )
        .bind(ids[0])
        .fetch_one(pool)
        .await
        .unwrap();
        assert_eq!(traces, 0);
        let third: (Option<String>, Option<String>) =
            sqlx::query_as("SELECT preferences, city FROM customers WHERE id = $1")
                .bind(ids[2])
                .fetch_one(pool)
                .await
                .unwrap();
        assert_eq!(third, (Some("Лаковая обувь".to_owned()), Some("Алматы".to_owned())));
        let same: i64 = sqlx::query_scalar("SELECT count(*) FROM customers WHERE phone = '+77015555555'")
            .fetch_one(pool)
            .await
            .unwrap();
        assert_eq!(same, 2);
    }
    for pc in [&a, &b] {
        let waiting: i64 = sqlx::query_scalar("SELECT count(*) FROM sync_log")
            .fetch_one(&pc.db.owner)
            .await
            .unwrap();
        assert_eq!(waiting, 0);
    }
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Акции (ADR-0065): созданная на одном компьютере действует на другом; состав, название и досрочное завершение,
/// изменённые без связи на разных компьютерах, соединяются.
#[tokio::test]
async fn promotions_reach_every_computer() {
    let (central, a, b, tenant) = two_linked().await;
    let one = receipt(&a.app, &a.auth, "Туфли", "P-1", 5).await.body["lines"][0].clone();
    let two = receipt(&a.app, &a.auth, "Сапоги", "P-2", 5).await.body["lines"][0].clone();
    let body = |name: &str, products: Value, version: Value| {
        json!({ "name": name, "kind": "percent", "percent_bp": 1000, "money": null, "check_from": null,
                "window_days": null, "signup_days": null, "starts_on": "2026-01-01", "ends_on": null,
                "all_products": false, "products": products, "version": version })
    };
    let made = post(
        &a.app,
        &a.auth,
        "/api/v1/sales/promos",
        body("Осень", json!([one["product_id"]]), Value::Null),
    )
    .await;
    assert_eq!(made.status, StatusCode::OK, "{:?}", made.body);
    let promo = made.body["promo"]["id"].as_str().unwrap().to_owned();
    a.meet().await;
    b.meet().await;
    // Событие обработали и компьютер, и сервер — автору-владельцу не пишем ни там, ни там.
    assert_eq!(told(&central, "promos.new").await, 0);

    let quote = |sku: &Value| json!({ "lines": [{ "sku_id": sku, "qty": 1 }] });
    let discount = |r: &common::Resp| r.body["lines"][0]["discount"].as_i64().unwrap();
    let q = post(&b.app, &b.auth, "/api/v1/pos/quote", quote(&one["sku_id"])).await;
    assert_eq!(q.status, StatusCode::OK, "{:?}", q.body);
    assert!(discount(&q) > 0, "скидка действует на другом компьютере");
    let q = post(&b.app, &b.auth, "/api/v1/pos/quote", quote(&two["sku_id"])).await;
    assert_eq!(discount(&q), 0, "товар не в акции");

    // Без связи: A меняет название и состав, B завершает акцию.
    let path = format!("/api/v1/sales/promos/{promo}");
    let changed = post(
        &a.app,
        &a.auth,
        &path,
        body(
            "Зима",
            json!([two["product_id"]]),
            made.body["promo"]["version"].clone(),
        ),
    )
    .await;
    assert_eq!(changed.status, StatusCode::OK, "{:?}", changed.body);
    let finished = post(&b.app, &b.auth, &format!("{path}/finish"), confirm()).await;
    assert_eq!(finished.status, StatusCode::OK, "{:?}", finished.body);
    for _ in 0..2 {
        a.meet().await;
        b.meet().await;
    }
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    for pool in [&central.owner, &a.db.owner, &b.db.owner] {
        let row: (String, bool, String) = sqlx::query_as(
            "SELECT p.name, p.archived_at IS NOT NULL, string_agg(i.product_id::text, ',')
             FROM promotions p JOIN promotion_items i ON i.promotion_id = p.id WHERE p.id = $1::uuid GROUP BY p.id",
        )
        .bind(&promo)
        .fetch_one(pool)
        .await
        .unwrap();
        assert_eq!(
            row,
            ("Зима".to_owned(), true, two["product_id"].as_str().unwrap().to_owned())
        );
    }
    let q = post(&a.app, &a.auth, "/api/v1/pos/quote", quote(&two["sku_id"])).await;
    assert_eq!(discount(&q), 0, "завершённая акция не действует нигде");
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Программа новее сервера учёта (замечание 483): база ПК создаётся из копии прежнего сервера, номера компьютера в ней
/// нет. Касса продаёт сразу и без связи, а обновлённый сервер выдаёт тот же номер.
#[tokio::test]
async fn a_new_program_sells_before_the_server_is_updated() {
    let central = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (first, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let m = s.users.iter().find(|u| u.role == RoleCode::Manager).unwrap();
    own_pin(&capp, &first, m.user_id, &m.temporary_pin).await;
    let a = Pc::new(&capp, o.user_id, &first).await;
    let sku = receipt(&a.app, &a.auth, "Туфли", "OLD-1", 5).await.body["lines"][0]["sku_id"].clone();
    a.meet().await;

    let reg = call(&capp, "POST", "/api/v1/auth/devices/register", &[], Some(json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Windows", "platform": "windows", "app_version": "1.15.0" }))).await;
    let token = reg.body["device_token"].as_str().unwrap().to_owned();
    // Копия прежнего сервера: ни номеров компьютеров, ни места в журнале обмена.
    let up = OldServer(TestUpstream {
        app: capp.clone(),
        token: token.clone(),
        online: AtomicBool::new(true),
        lost: AtomicUsize::new(0),
    });
    let db = TestDb::new().await;
    let input = BootstrapInput {
        upstream: "http://test".into(),
        device_token: token.clone(),
    };
    local::bootstrap(&db.owner, &up, &input).await.unwrap();
    let numbers = "SELECT string_agg(name || '=' || number, ', ' ORDER BY number) FROM devices";
    let on = async |p: &PgPool| -> String { sqlx::query_scalar(numbers).fetch_one(p).await.unwrap() };
    assert_eq!(on(&db.owner).await, on(&central.owner).await);

    let app = local_app(&db).await;
    let auth = pin_login(&app, &token, m.user_id, "7395").await;
    let open = post(&app, &auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    let sale = async || {
        post(&app, &auth, "/api/v1/pos/checks", json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": 1 }], "payments": [{ "method": "card", "amount": 2_000_000, "cash_given": null }] })).await
    };
    let c = sale().await;
    assert_eq!(
        (c.status, &c.body["number"]),
        (StatusCode::OK, &json!(2_000_001)),
        "{:?}",
        c.body
    );

    // Пока он без связи, на прежнем сервере зарегистрировали третий компьютер: каждый считает себе свой номер, и сервер
    // при обновлении выдаёт те же.
    let reg = call(&capp, "POST", "/api/v1/auth/devices/register", &[], Some(json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Третий", "platform": "windows", "app_version": "1.15.0" }))).await;
    let third_token = reg.body["device_token"].as_str().unwrap().to_owned();
    let third_up = OldServer(TestUpstream {
        app: capp.clone(),
        token: third_token.clone(),
        online: AtomicBool::new(true),
        lost: AtomicUsize::new(0),
    });
    let third = TestDb::new().await;
    let input = BootstrapInput {
        upstream: "http://test".into(),
        device_token: third_token,
    };
    local::bootstrap(&third.owner, &third_up, &input).await.unwrap();
    let own = async |p: &PgPool| -> i32 {
        sqlx::query_scalar("SELECT d.number FROM sync_state s JOIN devices d ON d.id = s.device_id")
            .fetch_one(p)
            .await
            .unwrap()
    };
    assert_eq!((own(&db.owner).await, own(&third.owner).await), (2, 3));
    sqlx::query("UPDATE devices SET number = 0")
        .execute(&central.owner)
        .await
        .unwrap();
    sqlx::query("SELECT number_devices()")
        .execute(&central.owner)
        .await
        .unwrap();
    assert_eq!(on(&central.owner).await, "Касса=1, Windows=2, Третий=3");
    assert_eq!(on(&third.owner).await, on(&central.owner).await);
    third.drop().await;

    // Сервер обновили: номер тот же, счёт продолжается.
    local::push_all(&db.owner, &up.0).await.unwrap();
    pull::pull_all(&db.owner, &up.0).await.unwrap();
    assert_eq!(on(&db.owner).await, on(&central.owner).await);
    let missed: i64 = sqlx::query_scalar("SELECT count(*) FROM sync_missed")
        .fetch_one(&db.owner)
        .await
        .unwrap();
    assert_eq!(missed, 0);
    assert_eq!(sale().await.body["number"], json!(2_000_002));

    // Номера нет совсем — понятный текст вместо внутренней ошибки, чек не создан.
    sqlx::query("UPDATE devices SET number = 0")
        .execute(&db.owner)
        .await
        .unwrap();
    let c = sale().await;
    assert_eq!(
        (c.status, &c.body["code"]),
        (StatusCode::CONFLICT, &json!("no_number")),
        "{:?}",
        c.body
    );
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM pos_checks")
        .fetch_one(&db.owner)
        .await
        .unwrap();
    assert_eq!(n, 2);
    // База, созданная пробной сборкой без номера, лечится при обновлении программы, без связи.
    sqlx::query("SELECT number_devices()").execute(&db.owner).await.unwrap();
    assert_eq!(on(&db.owner).await, on(&central.owner).await);
    assert_eq!(sale().await.body["number"], json!(2_000_003));

    central.drop().await;
    a.db.drop().await;
    db.drop().await;
}

/// Сервер учёта до обмена между компьютерами: копия без номеров и без места в журнале.
struct OldServer(TestUpstream);

impl Upstream for OldServer {
    fn snapshot(&self) -> BoxFuture<'_, AppResult<Snapshot>> {
        Box::pin(async move {
            let mut s = self.0.snapshot().await?;
            s.cursor = None;
            for t in s.tables.iter_mut().filter(|t| t.name == "devices") {
                for r in &mut t.rows {
                    r.as_object_mut().unwrap().remove("number");
                }
            }
            Ok(s)
        })
    }
    fn push<'a>(&'a self, batch: &'a PushInput) -> BoxFuture<'a, AppResult<PushResult>> {
        self.0.push(batch)
    }
    fn pull(&self, after: i64, epoch: Option<Uuid>) -> BoxFuture<'_, AppResult<Pull>> {
        self.0.pull(after, epoch)
    }
    fn claim<'a>(&'a self, input: &'a ClaimInput) -> BoxFuture<'a, AppResult<Claimed>> {
        self.0.claim(input)
    }
    fn take_shift<'a>(&'a self, input: &'a HandOver) -> BoxFuture<'a, AppResult<()>> {
        self.0.take_shift(input)
    }
    fn files_missing<'a>(&'a self, q: &'a FilesInput) -> BoxFuture<'a, AppResult<Vec<Uuid>>> {
        self.0.files_missing(q)
    }
    fn file_put(&self, id: Uuid, bytes: Vec<u8>) -> BoxFuture<'_, AppResult<()>> {
        self.0.file_put(id, bytes)
    }
    fn file_get(&self, id: Uuid) -> BoxFuture<'_, AppResult<Option<Vec<u8>>>> {
        self.0.file_get(id)
    }
    fn ping(&self) -> BoxFuture<'_, AppResult<u32>> {
        Box::pin(async move { self.0.ping().await.map(|_| 0) })
    }
    fn presence<'a>(&'a self, me: &'a PresenceInput) -> BoxFuture<'a, AppResult<Vec<Presence>>> {
        self.0.presence(me)
    }
}

/// Сервер старше программы (483а): он получил бы движения, а остатков не посчитал. Данные ждут его обновления.
#[tokio::test]
async fn an_older_server_gets_nothing_until_it_is_updated() {
    let (central, a, b, _) = two_linked().await;
    let sku = receipt(&a.app, &a.auth, "Туфли", "SRV-1", 5).await.body["lines"][0]["sku_id"].clone();
    let waiting = async || local::status(&a.db.owner).await.unwrap();
    let old = OldServer(TestUpstream {
        app: a.up.app.clone(),
        token: a.up.token.clone(),
        online: AtomicBool::new(true),
        lost: AtomicUsize::new(0),
    });
    let before = waiting().await.pending;
    assert!(before > 0);
    assert!(matches!(
        local::push_all(&a.db.owner, &old).await,
        Err(AppError::ServerOld)
    ));
    let st = waiting().await;
    assert_eq!((st.server_old, st.online, st.pending), (true, false, before));
    let sent: i64 = sqlx::query_scalar("SELECT count(*) FROM stock_moves")
        .fetch_one(&central.owner)
        .await
        .unwrap();
    assert_eq!(sent, 0);
    a.meet().await;
    let st = waiting().await;
    assert_eq!((st.server_old, st.online, st.pending), (false, true, 0));
    assert_eq!(on_hand(&central.owner, &sku).await, on_hand(&a.db.owner, &sku).await);

    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Компьютер с открытой сменой зарегистрировали заново: смена остаётся за ним, продажи идут дальше, смена закрывается.
#[tokio::test]
async fn a_relinked_computer_keeps_its_open_shift() {
    let (central, a, b, _) = two_linked().await;
    let sku = receipt(&a.app, &a.auth, "Туфли", "REL-1", 5).await.body["lines"][0]["sku_id"].clone();
    let open = post(&a.app, &a.auth, "/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    sell(&a, &sku, 1).await;
    a.meet().await;

    let owner: Uuid = sqlx::query_scalar("SELECT opened_by FROM shifts")
        .fetch_one(&a.db.owner)
        .await
        .unwrap();
    let reg = call(&a.up.app, "POST", "/api/v1/auth/devices/register", &[], Some(json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Касса заново", "platform": "windows", "app_version": "1.17.0" }))).await;
    let token = reg.body["device_token"].as_str().unwrap().to_owned();
    let up = TestUpstream {
        app: a.up.app.clone(),
        token: token.clone(),
        online: AtomicBool::new(true),
        lost: AtomicUsize::new(0),
    };
    let input = BootstrapInput {
        upstream: "http://test".into(),
        device_token: token.clone(),
    };
    local::bootstrap(&a.db.owner, &up, &input).await.unwrap();
    let login = call(
        &a.app,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", &token)],
        Some(json!({ "user_id": owner, "pin": PIN })),
    )
    .await;
    let again = Pc {
        auth: format!("Bearer {}", login.body["session_token"].as_str().unwrap()),
        db: a.db,
        app: a.app,
        up,
    };
    sell(&again, &sku, 1).await;
    again.meet().await;
    let shift = "SELECT d.name || ' ' || s.status FROM shifts s JOIN devices d ON d.id = s.device_id";
    let on = async |p: &PgPool| -> Vec<String> { sqlx::query_scalar(shift).fetch_all(p).await.unwrap() };
    assert_eq!(on(&again.db.owner).await, ["Касса заново open"]);
    assert_eq!(on(&central.owner).await, ["Касса заново open"]);

    central.drop().await;
    again.db.drop().await;
    b.db.drop().await;
}

/// Наличные одной проданной пары.
const PAIR: i64 = 2_000_000;

async fn sell_cash(pc: &Pc, sku: &Value) -> common::Resp {
    let body = json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": 1 }],
                       "payments": [{ "method": "cash", "amount": PAIR, "cash_given": PAIR }] });
    post(&pc.app, &pc.auth, "/api/v1/pos/checks", body).await
}

async fn sold_cash(pc: &Pc, sku: &Value) {
    let c = sell_cash(pc, sku).await;
    assert_eq!(c.status, StatusCode::OK, "{:?}", c.body);
}

async fn park(pc: &Pc, sku: &Value) {
    let body = json!({ "id": Uuid::now_v7(), "hold": true, "lines": [{ "sku_id": sku, "qty": 1 }], "payments": [] });
    let c = post(&pc.app, &pc.auth, "/api/v1/pos/checks", body).await;
    assert_eq!(c.status, StatusCode::OK, "{:?}", c.body);
}

async fn read(pc: &Pc, path: &str) -> Value {
    let r = call(&pc.app, "GET", path, &[("authorization", &pc.auth)], None).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    r.body
}

async fn pos_state(pc: &Pc) -> Value {
    read(pc, "/api/v1/pos/state").await
}

async fn open_shift(pc: &Pc, cash: i64) -> common::Resp {
    post(
        &pc.app,
        &pc.auth,
        "/api/v1/pos/shifts/open",
        json!({ "cash_start": cash }),
    )
    .await
}

/// Закрыть смену; расхождение — с первой причиной справочника.
async fn close_shift(pc: &Pc, counted: i64) -> common::Resp {
    let refs = read(pc, "/api/v1/catalog/references").await;
    let reasons = refs["reasons"].as_array().unwrap();
    let why = reasons
        .iter()
        .find(|x| x["operation"] == "cash_diff" && x["name"] != "другое")
        .unwrap();
    let body = json!({ "cash_counted": counted, "cash_next": 0, "diff_reason_id": why["id"], "diff_comment": null,
                       "z_sum": null, "z_number": null, "drop_held": true });
    post(&pc.app, &pc.auth, "/api/v1/pos/shifts/current/close", body).await
}

/// Продолжить на этом компьютере первую из смен, открытых на других.
async fn continue_here(pc: &Pc, counted: i64) -> AppResult<()> {
    let other = pos_state(pc).await["elsewhere"][0].clone();
    let (tenant_id, store_id, device_id): (Uuid, Uuid, Uuid) =
        sqlx::query_as("SELECT d.tenant_id, d.store_id, d.id FROM devices d JOIN sync_state s ON s.device_id = d.id")
            .fetch_one(&pc.db.owner)
            .await
            .unwrap();
    let owner = "SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'owner'";
    let ctx = platform::Ctx {
        tenant_id,
        store_id: Some(store_id),
        device_id: Some(device_id),
        user_id: Some(sqlx::query_scalar(owner).fetch_one(&pc.db.owner).await.unwrap()),
        granted: Default::default(),
        pin_free: false,
    };
    let input = serde_json::from_value(json!({
        "shift_id": other["shift"]["id"], "device_id": other["device_id"], "cash_counted": counted,
        "confirmation": { "by": "pin", "pin": PIN }
    }))
    .unwrap();
    local::take_shift(&local_pool(&pc.db).await, &pc.db.owner, &pc.up, &ctx, &input).await
}

/// Кто ведёт смену и открыта ли она — «Windows open».
async fn shift_on(pool: &PgPool) -> Vec<String> {
    let sql =
        "SELECT d.name || ' ' || s.status FROM shifts s JOIN devices d ON d.id = s.device_id ORDER BY s.opened_at";
    sqlx::query_scalar(sql).fetch_all(pool).await.unwrap()
}

/// Кассы на всех устройствах — отдельные (ADR-0141).
async fn own_tills(central: &TestDb, pcs: &[&Pc]) {
    let all = "UPDATE devices SET own_till = true";
    sqlx::query(all).execute(&central.owner).await.unwrap();
    for pc in pcs {
        sqlx::query(all).execute(&pc.db.owner).await.unwrap();
    }
}

/// На A открыта смена (100 000 тиын), продана пара и отложен чек, B всё это видит; потом A пропал, продав ещё пару.
/// Кассы отдельные.
async fn broken_register() -> (TestDb, Pc, Pc, Uuid, Value) {
    let (central, a, b, tenant) = two_linked().await;
    own_tills(&central, &[&a, &b]).await;
    let sku = receipt(&a.app, &a.auth, "Туфли", "MOV-1", 10).await.body["lines"][0]["sku_id"].clone();
    let open = open_shift(&a, 100_000).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    sold_cash(&a, &sku).await;
    park(&a, &sku).await;
    a.meet().await;
    b.meet().await;
    a.up.online.store(false, Ordering::SeqCst);
    sold_cash(&a, &sku).await;
    (central, a, b, tenant, sku)
}

/// ADR-0082: компьютер сломался — продавец сам продолжает ту же смену на другом. Непереданный чек приходит, когда
/// сломанный включится; закрыть смену или продать в ней он уже не может; ведёт смену один компьютер.
#[tokio::test]
async fn a_shift_continues_on_another_computer() {
    let (central, a, b, tenant, sku) = broken_register().await;
    let before = pos_state(&b).await;
    assert_eq!(before["shift"], Value::Null);
    let id = before["elsewhere"][0]["shift"]["id"].clone();
    assert_eq!(before["elsewhere"][0]["shift"]["cash_now"], 100_000 + PAIR);
    // Кто на той смене: ему эту кассу открывать незачем — программа скажет до открытия (замечание 1054).
    assert_eq!(
        before["elsewhere"][0]["staff_ids"],
        json!([pos_state(&a).await["staff"][0]["user_id"]])
    );

    // Нет связи на новом компьютере — смена остаётся где была.
    b.up.online.store(false, Ordering::SeqCst);
    assert!(matches!(continue_here(&b, 0).await, Err(AppError::Conflict(_))));
    assert_eq!(pos_state(&b).await["shift"], Value::Null);
    b.up.online.store(true, Ordering::SeqCst);

    // Насчитали с деньгами за непереданный чек; работать это не мешает.
    continue_here(&b, 100_000 + 2 * PAIR).await.unwrap();
    let now = pos_state(&b).await;
    assert_eq!(now["shift"]["id"], id);
    assert_eq!(now["shift"]["cash_now"], 100_000 + PAIR);
    assert_eq!(now["staff"].as_array().unwrap().len(), 1);
    assert_eq!(now["held"].as_array().unwrap().len(), 1);
    assert_eq!(now["elsewhere"], json!([]));
    sold_cash(&b, &sku).await;
    let report = "/api/v1/pos/shifts/current/report";
    assert!(read(&b, report).await["waiting"]["computer"].is_string());

    // Сломанный включился, о переводе не знает и закрывает смену у себя.
    let closed = close_shift(&a, 0).await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    a.up.online.store(true, Ordering::SeqCst);
    a.meet().await;
    b.meet().await;
    a.meet().await;
    for p in [&central.owner, &a.db.owner, &b.db.owner] {
        assert_eq!(shift_on(p).await, ["Windows open"]);
    }
    let there = pos_state(&a).await;
    assert_eq!(there["shift"], Value::Null);
    assert_eq!(there["elsewhere"][0]["shift"]["id"], id);
    let no = sell_cash(&a, &sku).await;
    assert_eq!(no.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", no.body);
    assert!(
        no.body["message"].as_str().unwrap().contains("Windows"),
        "{:?}",
        no.body
    );

    // Чек сломанного — в той же смене; сотрудник на ней по-прежнему отмечен.
    let r = read(&b, report).await;
    assert_eq!(
        (&r["cash_expected"], &r["waiting"]),
        (&json!(100_000 + 3 * PAIR), &Value::Null)
    );
    sold_cash(&b, &sku).await;
    let closed = close_shift(&b, 100_000 + 4 * PAIR).await;
    assert_eq!(closed.body["cash_diff"], 0, "{:?}", closed.body);
    b.meet().await;
    a.meet().await;
    b.meet().await;
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    assert_eq!(shift_on(&central.owner).await, ["Windows closed"]);
    assert_eq!(told(&central, "pos.shift_moved").await, 1);
    assert_eq!(told(&central, "pos.shift_late").await, 0);
    let row = read(&a, &format!("/api/v1/pos/shifts/{}", id.as_str().unwrap())).await["cash"].clone();
    let moved = row
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["amount"] == 100_000 + 2 * PAIR && x["balance"] == true);
    assert!(
        moved.is_some_and(|m| m["what"].as_str().unwrap().contains("Windows")),
        "{row}"
    );

    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// ADR-0082: чеки сломанного компьютера пришли после закрытия смены: они в ней, расхождение пересчитано, записанное
/// при закрытии осталось, владельцу — уведомление. Сломанный свободен для новой смены.
#[tokio::test]
async fn checks_that_come_after_closing_are_counted_in_their_shift() {
    let (central, a, b, tenant, sku) = broken_register().await;
    continue_here(&b, 100_000 + 2 * PAIR).await.unwrap();
    let closed = close_shift(&b, 100_000 + 2 * PAIR).await;
    assert_eq!(closed.body["cash_diff"], PAIR, "{:?}", closed.body);
    b.meet().await;
    park(&a, &sku).await;
    a.up.online.store(true, Ordering::SeqCst);
    for pc in [&a, &b, &a] {
        pc.meet().await;
    }
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    let held: i64 = sqlx::query_scalar("SELECT count(*) FROM pos_checks WHERE status = 'held'")
        .fetch_one(&central.owner)
        .await
        .unwrap();
    assert_eq!(held, 0);
    let list = read(&b, "/api/v1/pos/shifts").await;
    assert_eq!(
        (&list["rows"][0]["cash_diff"], &list["period_diff"]),
        (&json!(0), &json!(0))
    );
    let id = list["rows"][0]["id"].as_str().unwrap();
    let detail = read(&b, &format!("/api/v1/pos/shifts/{id}")).await;
    let r = &detail["report"];
    assert_eq!((&r["cash_diff"], &r["late_cash"]), (&json!(0), &json!(PAIR)));
    // Итоги закрытия прежние, пересчёт — последней строкой.
    let cash = detail["cash"].as_array().unwrap();
    let tail: Vec<&Value> = cash[cash.len() - 3..].iter().map(|x| &x["amount"]).collect();
    assert_eq!(tail, [&json!(100_000 + PAIR), &json!(100_000 + 2 * PAIR), &json!(PAIR)]);
    assert_eq!(told(&central, "pos.shift_late").await, 1);

    let open = open_shift(&a, 0).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    sold_cash(&a, &sku).await;
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// ADR-0082: на новом компьютере нет связи — продавец открывает свою смену, хотя отмечен на сломанном. Прежнюю смену
/// продолжают потом, закрыв свою. Сервер перевёл смену, а ответ не дошёл — своя новая смена и её чеки не теряются.
#[tokio::test]
async fn without_a_link_a_new_shift_opens_and_the_old_one_waits() {
    let (central, a, b, tenant, sku) = broken_register().await;
    b.up.online.store(false, Ordering::SeqCst);
    wait_silent(&b.db.owner, 60.0).await;
    let st = pos_state(&b).await;
    assert_eq!(st["offline"], true);
    let open = open_shift(&b, 50_000).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    assert_eq!(open.body["staff"].as_array().unwrap().len(), 1);
    sold_cash(&b, &sku).await;
    b.up.online.store(true, Ordering::SeqCst);

    // Тем временем сервер перевёл сюда и прежнюю.
    let (shift, device): (Uuid, Uuid) = sqlx::query_as("SELECT id, device_id FROM shifts")
        .fetch_one(&central.owner)
        .await
        .unwrap();
    let user: Uuid = sqlx::query_scalar("SELECT opened_by FROM shifts")
        .fetch_one(&central.owner)
        .await
        .unwrap();
    let ask = HandOver {
        shift_id: shift,
        from_device: device,
        user_id: user,
        confirmed_by: "pin".into(),
        cash_counted: 0,
    };
    b.up.take_shift(&ask).await.unwrap();
    // Повтор ничего не меняет, а сломанный компьютер со старыми сведениями получает отказ.
    b.up.take_shift(&ask).await.unwrap();
    a.up.online.store(true, Ordering::SeqCst);
    assert!(matches!(a.up.take_shift(&ask).await, Err(AppError::Conflict(_))));

    for pc in [&b, &a, &b] {
        pc.meet().await;
    }
    assert_eq!(local::status(&b.db.owner).await.unwrap().pending, 0);
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    assert_eq!(shift_on(&central.owner).await, ["Windows open", "Windows open"]);
    assert_eq!(pos_state(&b).await["shift"]["cash_now"], 50_000 + PAIR);
    assert_eq!(close_shift(&b, 50_000 + PAIR).await.status, StatusCode::OK);
    let old = pos_state(&b).await["shift"].clone();
    assert_eq!((id(&old["id"]), &old["cash_now"]), (shift, &json!(100_000 + 2 * PAIR)));
    assert_eq!(close_shift(&b, 100_000 + 2 * PAIR).await.status, StatusCode::OK);

    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Сломанный компьютер зарегистрировали заново, а его смену уже продолжают на другом: назад он её не забирает.
#[tokio::test]
async fn a_relinked_computer_does_not_take_its_shift_back() {
    let (central, a, b, _, _) = broken_register().await;
    continue_here(&b, 0).await.unwrap();
    let reg = call(&a.up.app, "POST", "/api/v1/auth/devices/register", &[], Some(json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Касса заново", "platform": "windows", "app_version": "1.17.0" }))).await;
    let token = reg.body["device_token"].as_str().unwrap().to_owned();
    let up = TestUpstream {
        app: a.up.app.clone(),
        token: token.clone(),
        online: AtomicBool::new(true),
        lost: AtomicUsize::new(0),
    };
    let input = BootstrapInput {
        upstream: "http://test".into(),
        device_token: token,
    };
    local::bootstrap(&a.db.owner, &up, &input).await.unwrap();
    let again = Pc { up, ..a };
    again.meet().await;
    b.meet().await;
    for p in [&central.owner, &again.db.owner, &b.db.owner] {
        assert_eq!(shift_on(p).await, ["Windows open"]);
    }
    let r = read(&b, "/api/v1/pos/shifts/current/report").await;
    assert_eq!(r["cash_expected"], 100_000 + 2 * PAIR);
    central.drop().await;
    again.db.drop().await;
    b.db.drop().await;
}

/// Заводской артикул и свои номера на двух компьютерах (ADR-0083): без связи номера не совпадают, поле доходит до
/// соседа, а характеристика «Заводской артикул» прежней версии становится полем.
#[tokio::test]
async fn factory_article_and_own_numbers_on_two_computers() {
    let central = TestDb::new().await;
    let (da, db_) = (TestDb::new().await, TestDb::new().await);
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (dev_a, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let boot = async |ldb: &TestDb, token: &str| {
        let up = TestUpstream {
            app: capp.clone(),
            token: token.into(),
            online: AtomicBool::new(true),
            lost: AtomicUsize::new(0),
        };
        let input = BootstrapInput {
            upstream: "http://test".into(),
            device_token: token.into(),
        };
        local::bootstrap(&ldb.owner, &up, &input).await.unwrap();
        let app = local_app(ldb).await;
        let pin = json!({ "user_id": o.user_id, "pin": PIN });
        let l = call(
            &app,
            "POST",
            "/api/v1/auth/login/pin",
            &[("x-device-token", token)],
            Some(pin),
        )
        .await;
        (up, app, format!("Bearer {}", l.body["session_token"].as_str().unwrap()))
    };
    let article = |r: &common::Resp| r.body["lines"][0]["article"].as_str().unwrap().to_owned();

    let (ua, aa, ka) = boot(&da, &dev_a).await;
    receipt(&aa, &ka, "Перенос", "500", 1).await;
    local::push_all(&da.owner, &ua).await.unwrap();
    let reg = call(&capp, "POST", "/api/v1/auth/devices/register", &[], Some(json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Windows", "platform": "windows", "app_version": "1.18.0" }))).await;
    let dev_b = reg.body["device_token"].as_str().unwrap().to_owned();
    let (ub, ab, kb) = boot(&db_, &dev_b).await;

    // Связи нет: каждый продолжает счёт магазина, у второго — номер компьютера впереди.
    let a = receipt(&aa, &ka, "С первого", "", 1).await;
    let b = receipt(&ab, &kb, "Со второго", "", 1).await;
    assert_eq!((article(&a), article(&b)), ("501".to_owned(), "2-501".to_owned()));

    let mut tx = db_.owner.begin().await.unwrap();
    for sql in [
        "SELECT set_config('retail.node', 'local', true)",
        "UPDATE products SET attributes = '[{\"name\":\"Заводской артикул\",\"value\":\"00 77 (A)\"},{\"name\":\"Каблук\",\"value\":\"7\"}]'
         WHERE article = '2-501'",
    ] {
        sqlx::query(sql).execute(&mut *tx).await.unwrap();
    }
    tx.commit().await.unwrap();
    for (db, up) in [(&da, &ua), (&db_, &ub), (&da, &ua)] {
        local::push_all(&db.owner, up).await.unwrap();
        pull::pull_all(&db.owner, up).await.unwrap();
    }
    for db in [&central, &da] {
        let (factory, attrs): (Option<String>, Value) =
            sqlx::query_as("SELECT factory_article, attributes FROM products WHERE article = '2-501'")
                .fetch_one(&db.owner)
                .await
                .unwrap();
        assert_eq!(factory.as_deref(), Some("00 77 (A)"));
        assert_eq!(attrs, json!([{ "name": "Каблук", "value": "7" }]));
    }
    // Счёт общий: после обмена первый идёт дальше наибольшего.
    assert_eq!(article(&receipt(&aa, &ka, "Ещё один", "", 1).await), "502");
    for db in [central, da, db_] {
        db.drop().await;
    }
}

/// Вход на телефоне: своей базы у него нет, работает прямо на сервере учёта. Ответ — его заголовок сессии.
async fn phone(central: &TestDb) -> String {
    let capp = central.app();
    let who = "SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'owner'";
    let owner: Uuid = sqlx::query_scalar(who).fetch_one(&central.owner).await.unwrap();
    let body = json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Телефон", "platform": "android",
                       "app_version": "0.1.0" });
    let reg = call(&capp, "POST", "/api/v1/auth/devices/register", &[], Some(body)).await;
    assert_eq!(reg.status, StatusCode::OK, "{:?}", reg.body);
    let head = [("x-device-token", reg.body["device_token"].as_str().unwrap())];
    let body = json!({ "user_id": owner, "pin": PIN });
    let login = call(&capp, "POST", "/api/v1/auth/login/pin", &head, Some(body)).await;
    assert_eq!(login.status, StatusCode::OK, "{:?}", login.body);
    format!("Bearer {}", login.body["session_token"].as_str().unwrap())
}

fn cash_sale(sku: &Value) -> Value {
    json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": 1 }],
            "payments": [{ "method": "cash", "amount": PAIR, "cash_given": PAIR }] })
}

/// ADR-0141: открытая смена одна на магазин. Второй компьютер и телефон продают в неё сразу, наличные общие, в чеке
/// видно устройство; отложенный чек продолжают где угодно, но один раз; закрывают с любого устройства, остаток — общий.
#[tokio::test]
async fn one_shift_for_all_devices() {
    let (central, a, b, tenant) = two_linked().await;
    let capp = central.app();
    let me = phone(&central).await;
    let sku = receipt(&a.app, &a.auth, "Туфли", "SH-1", 10).await.body["lines"][0]["sku_id"].clone();
    let open = open_shift(&a, 100_000).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    let id = open.body["shift"]["id"].clone();
    sold_cash(&a, &sku).await;
    a.meet().await;
    b.meet().await;

    // Второй компьютер: смена та же; «Открыть смену», нажатое до обмена, приводит в неё же.
    let there = pos_state(&b).await;
    assert_eq!(
        (&there["shift"]["id"], &there["shift"]["cash_now"]),
        (&id, &json!(100_000 + PAIR))
    );
    assert_eq!(there["elsewhere"], json!([]));
    let again = open_shift(&b, 0).await;
    assert_eq!((again.status, &again.body["shift"]["id"]), (StatusCode::OK, &id));
    assert_eq!(again.body["staff"].as_array().unwrap().len(), 1);
    sold_cash(&b, &sku).await;
    park(&b, &sku).await;
    b.meet().await;

    // Телефон.
    let get = async |path: &str| call(&capp, "GET", path, &[("authorization", &me)], None).await.body;
    let state = get("/api/v1/pos/state").await;
    assert_eq!(
        (&state["shift"]["id"], &state["shift"]["cash_now"]),
        (&id, &json!(100_000 + 2 * PAIR))
    );
    let sold = post(&capp, &me, "/api/v1/pos/checks", cash_sale(&sku)).await;
    assert_eq!(
        (sold.status, &sold.body["device"], &sold.body["shift_id"]),
        (StatusCode::OK, &json!("Телефон"), &id),
        "{:?}",
        sold.body
    );

    // Отложенный на B продолжают на телефоне: там он под новым id, на B его больше нет.
    let held = state["held"][0]["id"].as_str().unwrap().to_owned();
    let r = post(&capp, &me, &format!("/api/v1/pos/checks/{held}/resume"), json!({})).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_ne!(r.body["id"], json!(held));
    let twice = post(&capp, &me, &format!("/api/v1/pos/checks/{held}/resume"), json!({})).await;
    assert_eq!(twice.status, StatusCode::CONFLICT, "{:?}", twice.body);
    let mut pay = cash_sale(&sku);
    pay["resumed"] = json!(true);
    pay["id"] = json!(held);
    b.meet().await;
    let late = post(&b.app, &b.auth, "/api/v1/pos/checks", pay.clone()).await;
    assert_eq!(late.status, StatusCode::CONFLICT, "{:?}", late.body);
    pay["id"] = r.body["id"].clone();
    let paid = post(&capp, &me, "/api/v1/pos/checks", pay).await;
    assert_eq!(paid.status, StatusCode::OK, "{:?}", paid.body);

    // Закрывает B: перед этим получены продажи телефона и A. Насчитали по старым итогам — отказ с новой суммой.
    sold_cash(&a, &sku).await;
    a.meet().await;
    once::before_till(&b.db.owner, &b.up, true).await.unwrap();
    let total = 100_000 + 5 * PAIR;
    let seen = json!({ "cash_counted": total, "cash_next": 70_000, "drop_held": false, "expected": total - PAIR });
    let no = post(&b.app, &b.auth, "/api/v1/pos/shifts/current/close", seen.clone()).await;
    assert_eq!(no.status, StatusCode::CONFLICT, "{:?}", no.body);
    let mut ok = seen;
    ok["expected"] = json!(total);
    let closed = post(&b.app, &b.auth, "/api/v1/pos/shifts/current/close", ok).await;
    assert_eq!(
        (closed.status, &closed.body["cash_diff"]),
        (StatusCode::OK, &json!(0)),
        "{:?}",
        closed.body
    );
    for pc in [&b, &a, &b] {
        pc.meet().await;
    }
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    assert_eq!(told(&central, "pos.shift_late").await, 0);
    // Смены нет ни у кого, остаток на завтра у всех один.
    for s in [pos_state(&a).await, pos_state(&b).await, get("/api/v1/pos/state").await] {
        assert_eq!((&s["shift"], &s["cash_suggested"]), (&Value::Null, &json!(70_000)));
    }
    let no = post(&capp, &me, "/api/v1/pos/checks", cash_sale(&sku)).await;
    assert_eq!(no.body["code"], "no_shift", "{:?}", no.body);

    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// ADR-0141: закрытие с двух устройств. A закрыл смену без связи, а на сервере её уже закрыли с телефона: действует
/// первое, чеки A — в той же смене, пересчёт — отдельной строкой. Без связи общую смену закрывает только открывший.
#[tokio::test]
async fn a_shared_shift_is_closed_once() {
    let (central, a, b, tenant) = two_linked().await;
    let capp = central.app();
    let me = phone(&central).await;
    let sku = receipt(&a.app, &a.auth, "Туфли", "SH-2", 10).await.body["lines"][0]["sku_id"].clone();
    assert_eq!(open_shift(&a, 0).await.status, StatusCode::OK);
    sold_cash(&a, &sku).await;
    a.meet().await;
    b.meet().await;
    a.meet().await;
    for pc in [&a, &b] {
        pc.up.online.store(false, Ordering::SeqCst);
        wait_silent(&pc.db.owner, 60.0).await;
        sold_cash(pc, &sku).await;
    }
    let no = close_shift(&b, 2 * PAIR).await;
    assert_eq!(no.status, StatusCode::UNPROCESSABLE_ENTITY, "{:?}", no.body);
    wait_silent(&central.owner, 60.0).await;
    let head = [("authorization", me.as_str())];
    let rep = call(&capp, "GET", "/api/v1/pos/shifts/current/report", &head, None).await;
    assert!(rep.body["waiting"]["computer"].is_string(), "{:?}", rep.body);
    let body = json!({ "cash_counted": PAIR, "cash_next": 0, "drop_held": true });
    let closed = post(&capp, &me, "/api/v1/pos/shifts/current/close", body).await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    let own = close_shift(&a, 2 * PAIR).await;
    assert_eq!(own.status, StatusCode::OK, "{:?}", own.body);

    for pc in [&a, &b, &a] {
        pc.up.online.store(true, Ordering::SeqCst);
        pc.meet().await;
    }
    b.meet().await;
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    let sums: (i64, i64, i64) = sqlx::query_as("SELECT cash_expected, cash_counted, late_cash FROM shifts")
        .fetch_one(&central.owner)
        .await
        .unwrap();
    assert_eq!(sums, (PAIR, PAIR, 2 * PAIR));
    let open: i64 = sqlx::query_scalar("SELECT count(*) FROM shift_staff WHERE ended_at IS NULL")
        .fetch_one(&central.owner)
        .await
        .unwrap();
    assert_eq!(open, 0);

    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// ADR-0141: утром компьютер без связи открыл свою смену. Каждый продаёт в свою, обе закрываются как обычно, чеки не
/// теряются; чужую вчерашнюю незакрытую смену без связи не ждут.
#[tokio::test]
async fn without_a_link_two_shared_shifts_are_closed_in_turn() {
    let (central, a, b, tenant) = two_linked().await;
    let sku = receipt(&a.app, &a.auth, "Туфли", "SH-3", 10).await.body["lines"][0]["sku_id"].clone();
    assert_eq!(open_shift(&a, 0).await.status, StatusCode::OK);
    for pc in [&a, &b] {
        pc.meet().await;
    }
    b.up.online.store(false, Ordering::SeqCst);
    wait_silent(&b.db.owner, 60.0).await;
    local_sql(&b, "UPDATE shifts SET opened_at = opened_at - interval '2 days'").await;
    sqlx::query("DELETE FROM sync_log WHERE tbl = 'shifts'")
        .execute(&b.db.owner)
        .await
        .unwrap();
    let late: bool = sqlx::query_scalar("SELECT (now() AT TIME ZONE timezone)::time >= '06:00' FROM tenants")
        .fetch_one(&b.db.owner)
        .await
        .unwrap();
    // Ночью вчерашняя смена ещё идёт (ADR-0129): открывать нечего.
    if late {
        let st = pos_state(&b).await;
        assert_eq!((&st["shift"], &st["offline"]), (&Value::Null, &json!(true)));
        let open = open_shift(&b, 50_000).await;
        assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
        sold_cash(&b, &sku).await;
        sold_cash(&a, &sku).await;
        b.up.online.store(true, Ordering::SeqCst);
        for pc in [&b, &a, &b] {
            pc.meet().await;
        }
        assert_eq!(shift_on(&central.owner).await.len(), 2);
        // У каждого — своя, пока её не закроют.
        assert_eq!(pos_state(&a).await["shift"]["cash_now"], PAIR);
        assert_eq!(pos_state(&b).await["shift"]["cash_now"], 50_000 + PAIR);
        assert_eq!(close_shift(&a, PAIR).await.body["cash_diff"], 0);
        a.meet().await;
        b.meet().await;
        // На A осталась смена B: её закрывают с любого устройства.
        assert_eq!(close_shift(&a, 50_000 + PAIR).await.body["cash_diff"], 0);
        a.meet().await;
        b.meet().await;
        assert_eq!(pos_state(&b).await["shift"], Value::Null);
        assert_eq!(told(&central, "pos.shift_late").await, 0);
        let checks: i64 = sqlx::query_scalar("SELECT count(*) FROM pos_checks WHERE status = 'paid'")
            .fetch_one(&central.owner)
            .await
            .unwrap();
        assert_eq!((checks, tenant), (2, tenant));
    }
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// ADR-0141: на B касса отдельная — своя смена и наличные, в общую он не попадает; остаток прошлой смены у каждой кассы
/// свой. Отложенный чек, удалённый без связи на B, а на телефоне уже оплаченный, остаётся проданным.
#[tokio::test]
async fn a_separate_till_keeps_its_own_money() {
    let (central, a, b, _) = two_linked().await;
    let capp = central.app();
    let me = phone(&central).await;
    let sku = receipt(&a.app, &a.auth, "Туфли", "SH-4", 10).await.body["lines"][0]["sku_id"].clone();
    assert_eq!(open_shift(&a, 100_000).await.status, StatusCode::OK);
    a.meet().await;
    b.meet().await;

    // Отложен на телефоне: B его удаляет без связи, телефон в это время оплачивает.
    let hold = json!({ "id": Uuid::now_v7(), "hold": true, "lines": [{ "sku_id": sku, "qty": 1 }], "payments": [] });
    assert_eq!(
        post(&capp, &me, "/api/v1/pos/checks", hold.clone()).await.status,
        StatusCode::OK
    );
    b.meet().await;
    let path = format!("/api/v1/pos/checks/{}/delete-held", hold["id"].as_str().unwrap());
    let mut pay = cash_sale(&sku);
    pay["id"] = hold["id"].clone();
    pay["resumed"] = json!(true);
    let paid = post(&capp, &me, "/api/v1/pos/checks", pay).await;
    assert_eq!(paid.status, StatusCode::OK, "{:?}", paid.body);
    let gone = post(
        &b.app,
        &b.auth,
        &path,
        json!({ "confirmation": { "by": "pin", "pin": PIN } }),
    )
    .await;
    assert!(gone.status.is_success(), "{:?}", gone.body);
    b.meet().await;
    b.meet().await;
    for p in [&central.owner, &b.db.owner] {
        let left: Vec<(String, i64)> = sqlx::query_as(
            "SELECT c.status, (SELECT count(*) FROM pos_check_lines l WHERE l.check_id = c.id) FROM pos_checks c",
        )
        .fetch_all(p)
        .await
        .unwrap();
        assert_eq!(left, [("paid".to_owned(), 1)]);
    }

    // Кассу B сделали отдельной.
    let device: Uuid = sqlx::query_scalar("SELECT id FROM devices WHERE name = 'Windows'")
        .fetch_one(&central.owner)
        .await
        .unwrap();
    let own = json!({ "own_till": true, "confirmation": { "by": "pin", "pin": PIN } });
    let r = post(&capp, &me, &format!("/api/v1/auth/devices/{device}/till"), own).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    b.meet().await;
    let st = pos_state(&b).await;
    assert_eq!((&st["shift"], &st["cash_suggested"]), (&Value::Null, &Value::Null));
    // Единственного в общей кассе отдельная не забирает (ADR-0128): в общей остаётся продавец.
    sqlx::query(
        "INSERT INTO shift_staff (id, tenant_id, shift_id, user_id, started_at, confirmed_by)
         SELECT gen_random_uuid(), s.tenant_id, s.id, u.id, now(), 'pin'
         FROM shifts s, users u JOIN roles r ON r.id = u.role_id WHERE s.status = 'open' AND r.code = 'seller'",
    )
    .execute(&central.owner)
    .await
    .unwrap();
    b.meet().await;
    let open = open_shift(&b, 5_000).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    sold_cash(&b, &sku).await;
    b.meet().await;
    a.meet().await;
    assert_eq!(pos_state(&b).await["shift"]["cash_now"], 5_000 + PAIR);
    assert_eq!(pos_state(&a).await["shift"]["cash_now"], 100_000 + PAIR);
    let end = json!({ "cash_counted": 5_000 + PAIR, "cash_next": 3_000, "drop_held": true });
    let closed = post(&b.app, &b.auth, "/api/v1/pos/shifts/current/close", end).await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    assert_eq!(pos_state(&b).await["cash_suggested"], 3_000);

    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// ADR-0094: телефон с отдельной кассой — прямо на сервере учёта. Номера чеков, смен и документов — со своим номером
/// телефона; смена и черновик переходят с телефона на компьютер и обратно, ждать «молчащий» телефон никто не должен.
#[tokio::test]
async fn a_phone_is_a_register_of_its_own() {
    let (central, a, b, tenant) = two_linked().await;
    let capp = central.app();
    let sku = receipt(&a.app, &a.auth, "Туфли", "PH-1", 10).await.body["lines"][0]["sku_id"].clone();
    a.meet().await;
    let me = phone(&central).await;
    own_tills(&central, &[&a, &b]).await;
    let get = async |path: &str| call(&capp, "GET", path, &[("authorization", &me)], None).await.body;
    let sale = || {
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": 1 }],
                "payments": [{ "method": "cash", "amount": PAIR, "cash_given": PAIR }] })
    };

    // Смена, чек и черновик приёмки: у телефона номер 3.
    let open = post(&capp, &me, "/api/v1/pos/shifts/open", json!({ "cash_start": 100_000 })).await;
    assert_eq!(open.status, StatusCode::OK, "{:?}", open.body);
    let sold = post(&capp, &me, "/api/v1/pos/checks", sale()).await;
    assert_eq!(sold.status, StatusCode::OK, "{:?}", sold.body);
    assert_eq!(
        (&sold.body["number"], &sold.body["shift_number"]),
        (&json!(3_000_001), &json!(3_000_001))
    );
    let draft = json!({ "doc_date": DATE, "lines": [] });
    let doc = id(&post(&capp, &me, "/api/v1/stock/receipts", draft).await.body["id"]);
    let path = format!("/api/v1/stock/documents/{doc}");

    // Компьютер видит продажу, смену телефона и его черновик; телефон молчать не может.
    a.meet().await;
    b.meet().await;
    assert_eq!(on_hand(&a.db.owner, &sku).await.0, 9);
    let other = pos_state(&a).await["elsewhere"][0].clone();
    assert_eq!(
        (&other["computer"], &other["online"]),
        (&json!("Телефон"), &json!(true))
    );
    // Черновик с телефона меняют и на компьютере, и снова на телефоне (ADR-0137).
    let r = edit(&a, &read(&a, &path).await, Some("с компьютера"), None).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    a.meet().await;
    assert_eq!(get(&path).await["comment"], "с компьютера");

    // Смена переходит на компьютер и обратно на телефон.
    continue_here(&a, 100_000 + PAIR).await.unwrap();
    assert_eq!(
        read(&a, "/api/v1/pos/shifts/current/report").await["waiting"],
        Value::Null
    );
    sold_cash(&a, &sku).await;
    a.meet().await;
    let mine = get("/api/v1/pos/state").await;
    assert_eq!(mine["shift"], Value::Null);
    let there = mine["elsewhere"][0].clone();
    let take = json!({ "shift_id": there["shift"]["id"], "device_id": there["device_id"],
                       "cash_counted": 100_000 + 2 * PAIR, "confirmation": { "by": "pin", "pin": PIN } });
    let mut wrong = take.clone();
    wrong["confirmation"]["pin"] = json!("0000");
    let no = post(&capp, &me, "/api/v1/sync/phone/take-shift", wrong).await;
    assert!(no.status.is_client_error(), "{:?}", no.body);
    let done = post(&capp, &me, "/api/v1/sync/phone/take-shift", take.clone()).await;
    assert_eq!(done.status, StatusCode::OK, "{:?}", done.body);
    assert_eq!(get("/api/v1/pos/state").await["shift"]["cash_now"], 100_000 + 2 * PAIR);
    let seen = get(&path).await;
    let mut body = as_seen(&seen);
    body["base"] = as_seen(&seen);
    body["comment"] = json!("с телефона");
    let done = post(&capp, &me, &format!("/api/v1/stock/receipts/{doc}"), body).await;
    assert_eq!(done.status, StatusCode::OK, "{:?}", done.body);
    a.meet().await;
    assert_eq!(read(&a, &path).await["comment"], "с телефона");
    let no = close(&a, doc).await;
    assert_eq!(no.status, StatusCode::CONFLICT, "{:?}", no.body);
    let sold = post(&capp, &me, "/api/v1/pos/checks", sale()).await;
    assert_eq!(sold.body["number"], 3_000_002, "{:?}", sold.body);

    // На сервере ПК маршрутов телефона нет: он забирает через сервер учёта.
    let no = post(&a.app, &a.auth, "/api/v1/sync/phone/take-shift", take).await;
    assert_eq!(no.status, StatusCode::NOT_FOUND, "{:?}", no.body);
    a.meet().await;
    b.meet().await;
    assert_everywhere(&central.owner, &[&a, &b], tenant).await;
    central.drop().await;
    a.db.drop().await;
    b.db.drop().await;
}

/// Сотрудники, роли, права, бейджи и «PIN и защита» из пакета ПК не применяются: остальное в той же операции принято,
/// а ПК получает строки сервера. Свой счётчик неверных PIN-кодов у ПК остаётся.
#[tokio::test]
async fn accounts_from_a_computer_are_replaced_by_the_server() {
    let central = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let m = s.users.iter().find(|u| u.role == RoleCode::Manager).unwrap();
    let (device, cauth) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    let snapshot = call(
        &capp,
        "GET",
        "/api/v1/sync/snapshot",
        &[("x-device-token", &device)],
        None,
    )
    .await;
    let users = snapshot.body["tables"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "users");
    assert!(
        users.unwrap()["rows"]
            .as_array()
            .unwrap()
            .iter()
            .all(|u| u["password_hash"].as_str().unwrap_or("").is_empty())
    );

    let pc = Pc::new(&capp, o.user_id, &device).await;
    pc.meet().await;
    let accounts = ["users", "roles", "role_permissions", "badges", "settings"];
    let all = async |pool: &PgPool| {
        let mut out = Vec::new();
        for t in accounts {
            out.push(rows(pool, t, s.tenant_id).await);
        }
        out
    };
    let was = all(&central.owner).await;
    let supplier = Uuid::now_v7();
    let (tenant, manager) = (s.tenant_id, m.user_id);
    local_sql(
        &pc,
        &format!(
            "DO $$ BEGIN
        UPDATE users SET role_id = (SELECT id FROM roles WHERE code = 'owner'), pin_hash = 'x' WHERE id = '{manager}';
        UPDATE roles SET name = 'Другое' WHERE code = 'seller';
        INSERT INTO roles (id, tenant_id, code, name) VALUES (gen_random_uuid(), '{tenant}', 'custom', 'Лишняя');
        DELETE FROM role_permissions WHERE role_id = (SELECT id FROM roles WHERE code = 'seller');
        UPDATE badges SET code = 'B00000000001' WHERE user_id = '{manager}';
        INSERT INTO settings (tenant_id, key, value) VALUES ('{tenant}', 'security', '{{}}')
            ON CONFLICT (tenant_id, key) DO UPDATE SET value = '{{}}';
        INSERT INTO suppliers (id, tenant_id, name) VALUES ('{supplier}', '{tenant}', 'Новый');
        END $$"
        ),
    )
    .await;
    assert_ne!(all(&pc.db.owner).await, was);
    pc.meet().await;
    assert_eq!(all(&central.owner).await, was, "на сервере учётные записи прежние");
    assert_eq!(all(&pc.db.owner).await, was, "ПК получил строки сервера");
    let there: i64 = sqlx::query_scalar("SELECT count(*) FROM suppliers WHERE id = $1")
        .bind(supplier)
        .fetch_one(&central.owner)
        .await
        .unwrap();
    assert_eq!(there, 1, "остальное в той же операции принято");
    let st = local::status(&pc.db.owner).await.unwrap();
    assert_eq!(st.pending, 0, "{st:?}");

    // Счётчик у ПК свой: на сервер не уходит и чужой правкой карточки не стирается.
    local_sql(
        &pc,
        &format!("UPDATE users SET pin_failed_count = 3 WHERE id = '{manager}'"),
    )
    .await;
    pc.meet().await;
    let path = format!("/api/v1/staff/employees/{manager}");
    let card = call(&capp, "GET", &path, &[("authorization", &cauth)], None).await;
    let body = json!({ "first_name": "Мария", "role_id": card.body["employee"]["role_id"] });
    let r = post(&capp, &cauth, &path, body).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    pc.meet().await;
    let of = async |pool: &PgPool| -> (String, i32) {
        sqlx::query_as("SELECT first_name, pin_failed_count::int FROM users WHERE id = $1")
            .bind(manager)
            .fetch_one(pool)
            .await
            .unwrap()
    };
    assert_eq!(of(&pc.db.owner).await, ("Мария".to_owned(), 3));
    assert_eq!(of(&central.owner).await, ("Мария".to_owned(), 0));

    // Журнал действий: устройство — то, с которого пришла запись; стереть его пакетом нельзя.
    let (entry, other) = (Uuid::now_v7(), Uuid::now_v7());
    let line = |op: &str, row: Option<Value>| json!({ "batch_id": Uuid::now_v7(), "rows": [{ "seq": 1, "tbl": "audit_log", "op": op, "pk": { "id": entry }, "row": row }] });
    let row = json!({ "id": entry, "tenant_id": tenant, "at": "2026-12-02T10:00:00Z", "user_id": manager, "device_id": other,
        "entity": "users", "entity_id": manager, "action": "update", "confirmed_by": "none" });
    pc.up
        .send("POST", "/api/v1/sync/push", Some(line("upsert", Some(row))))
        .await
        .unwrap();
    assert!(
        pc.up
            .send("POST", "/api/v1/sync/push", Some(line("delete", None)))
            .await
            .is_err()
    );
    let own: bool = sqlx::query_scalar(
        "SELECT a.device_id = d.id FROM audit_log a, devices d WHERE a.id = $1 AND d.tenant_id = a.tenant_id",
    )
    .bind(entry)
    .fetch_one(&central.owner)
    .await
    .unwrap();
    assert!(own);
    central.drop().await;
    pc.db.drop().await;
}

/// Обмен — только для компьютеров: телефон работает прямо на сервере учёта.
#[tokio::test]
async fn phones_do_not_take_part_in_the_exchange() {
    let central = TestDb::new().await;
    let capp = central.app();
    seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let body = json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Телефон", "platform": "ios", "app_version": "1.21.0" });
    let reg = call(&capp, "POST", "/api/v1/auth/devices/register", &[], Some(body)).await;
    let token = reg.body["device_token"].as_str().unwrap();
    let head = [("x-device-token", token)];
    for path in ["snapshot", "pull?after=0"] {
        let r = call(&capp, "GET", &format!("/api/v1/sync/{path}"), &head, None).await;
        assert_eq!(r.status, StatusCode::NOT_FOUND, "{path}: {:?}", r.body);
    }
    let push = json!({ "batch_id": Uuid::now_v7(), "rows": [] });
    let r = call(&capp, "POST", "/api/v1/sync/push", &head, Some(push)).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND, "{:?}", r.body);
    let id = Uuid::now_v7();
    let (status, _) = raw(&capp, "GET", &format!("/api/v1/sync/files/{id}"), head[0], Vec::new()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    central.drop().await;
}

/// Сотрудников, роли и PIN-код на ПК меняют при связи: правка уходит на сервер учёта под входом сотрудника и сразу
/// приходит обратно. Без связи — отказ, а вход работает; вошёл без связи — войти снова.
#[tokio::test]
async fn accounts_are_changed_on_the_server_from_a_computer() {
    let central = TestDb::new().await;
    let local_db = TestDb::new().await;
    let capp = central.app();
    let s = seed::demo(&central.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let user = |r: RoleCode| s.users.iter().find(|u| u.role == r).unwrap();
    let (o, m, seller) = (user(RoleCode::Owner), user(RoleCode::Manager), user(RoleCode::Seller));
    let (device, _) = sign_in(&capp, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;

    let alive = Arc::new(AtomicBool::new(true));
    let on = alive.clone();
    let served = capp
        .clone()
        .layer(axum::middleware::from_fn(move |req: Request, next: Next| {
            let on = on.load(Ordering::SeqCst);
            async move {
                if on {
                    next.run(req).await
                } else {
                    StatusCode::BAD_GATEWAY.into_response()
                }
            }
        }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, served).await.unwrap() });
    let file = std::env::temp_dir().join(format!("net-{}.json", Uuid::now_v7()));
    let keys = SessionKeys::new(b"local-secret-local-secret-local-secret".to_vec(), 12);
    let state = retail_server::state(local_pool(&local_db).await, keys);
    let lapp = retail_server::local_app(state, &[], local_db.owner.clone(), Net::open(&file));
    let linked = json!({ "upstream": upstream, "device_token": device });
    let r = call(&lapp, "POST", "/api/v1/sync/local/bootstrap", &[], Some(linked)).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);

    let name = async |pool: &PgPool| -> String {
        sqlx::query_scalar("SELECT first_name FROM users WHERE id = $1")
            .bind(m.user_id)
            .fetch_one(pool)
            .await
            .unwrap()
    };
    let path = format!("/api/v1/staff/employees/{}", m.user_id);
    let rename = async |auth: &str, to: &str| {
        let card = call(&lapp, "GET", &path, &[("authorization", auth)], None).await;
        let role = card.body["employee"]["role_id"].clone();
        post(&lapp, auth, &path, json!({ "first_name": to, "role_id": role })).await
    };

    // При связи: изменено на сервере и сразу видно на ПК.
    let owner = pin_login(&lapp, &device, o.user_id, PIN).await;
    let r = rename(&owner, "Мария").await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    assert_eq!(
        (name(&central.owner).await, name(&local_db.owner).await),
        ("Мария".into(), "Мария".into())
    );

    // Права проверяет сервер учёта: продавцу нельзя, а свой PIN-код сменить можно.
    let auth = pin_login(&lapp, &device, seller.user_id, &seller.temporary_pin).await;
    let body = json!({ "current_pin": seller.temporary_pin, "new_pin": "7395" });
    let r = post(&lapp, &auth, "/api/v1/auth/pin/change", body).await;
    assert!(r.status.is_success(), "{:?}", r.body);
    let auth = pin_login(&lapp, &device, seller.user_id, "7395").await;
    pin_login(&capp, &device, seller.user_id, "7395").await;
    let r = post(
        &lapp,
        &auth,
        &path,
        json!({ "first_name": "Нет", "role_id": Uuid::now_v7() }),
    )
    .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{:?}", r.body);

    // Без связи: вход есть, правки нет.
    alive.store(false, Ordering::SeqCst);
    let r = rename(&owner, "Без связи").await;
    assert_eq!(
        (r.status, &r.body["message"]),
        (StatusCode::UNPROCESSABLE_ENTITY, &json!(i18n::tr("accounts-offline")))
    );
    let late = pin_login(&lapp, &device, o.user_id, PIN).await;
    let r = rename(&late, "Без связи").await;
    assert_eq!(r.body["message"], json!(i18n::tr("accounts-offline")), "{:?}", r.body);

    // Связь вернулась: вошедший без неё входит снова, прежний вход действует.
    alive.store(true, Ordering::SeqCst);
    let r = rename(&late, "Снова").await;
    assert_eq!(
        r.body["message"],
        json!(i18n::tr("accounts-sign-in-again")),
        "{:?}",
        r.body
    );
    assert_eq!(name(&central.owner).await, "Мария");
    // Спросить разрешение вошедший без связи может сразу (замечание 1301), ответить — только войдя снова.
    let ask = json!({ "id": Uuid::now_v7(), "permission": "pos.cash_in_out", "title": "Внесение", "lines": [],
                      "amount": 700, "percent_bp": null });
    let r = post(&lapp, &late, "/api/v1/auth/asks", ask.clone()).await;
    assert_eq!(r.body["status"], "waiting", "{:?}", r.body);
    let one = format!("/api/v1/auth/asks/{}", ask["id"].as_str().unwrap());
    let r = call(&lapp, "GET", &one, &[("authorization", &late)], None).await;
    assert_eq!(r.body["status"], "waiting", "{:?}", r.body);
    let answer = json!({ "allow": false, "confirmation": null });
    let r = post(&lapp, &late, &format!("{one}/answer"), answer).await;
    assert_eq!(r.body["message"], json!(i18n::tr("ask-sign-in-again")), "{:?}", r.body);
    assert_eq!(rename(&owner, "Прежний вход").await.status, StatusCode::NO_CONTENT);
    let again = pin_login(&lapp, &device, o.user_id, PIN).await;
    assert_eq!(rename(&again, "Новый вход").await.status, StatusCode::NO_CONTENT);
    assert_eq!(name(&local_db.owner).await, "Новый вход");

    // Пароль владельца и чужое устройство — тоже на сервере (ADR-0109).
    let body = json!({ "current_password": PASSWORD, "new_password": "another-password-1" });
    let r = post(&lapp, &again, "/api/v1/auth/password/change", body).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    let register = async |password: &str| {
        let body = json!({ "email": EMAIL, "password": password, "device_name": "Телефон", "platform": "ios", "app_version": "1" });
        call(&capp, "POST", "/api/v1/auth/devices/register", &[], Some(body)).await
    };
    assert_eq!(register(PASSWORD).await.status, StatusCode::UNPROCESSABLE_ENTITY);
    let phone = register("another-password-1").await;
    let list = call(&lapp, "GET", "/api/v1/auth/devices", &[("authorization", &again)], None).await;
    let list = list.body.as_array().unwrap().clone();
    assert_eq!(list.len(), 2, "{list:?}");
    assert!(list.iter().any(|d| d["this"] == true && d["last_seen_at"].is_string()));
    let unlink = format!(
        "/api/v1/auth/devices/{}/unlink",
        phone.body["device_id"].as_str().unwrap()
    );
    let r = post(&lapp, &again, &unlink, confirm()).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    let token = phone.body["device_token"].as_str().unwrap();
    let r = call(
        &capp,
        "GET",
        "/api/v1/auth/lock-screen/users",
        &[("x-device-token", token)],
        None,
    )
    .await;
    assert_eq!(r.body["code"], "device_unknown");

    // Отвязали сам этот компьютер: обмен узнаёт об этом, и войти на нём нельзя; его база цела.
    sqlx::query("UPDATE devices SET revoked_at = now()")
        .execute(&central.owner)
        .await
        .unwrap();
    let keep: local::Keep = Arc::new(|| Box::pin(async { Ok(None) }));
    local::spawn_pusher(local_db.owner.clone(), Net::open(&file), keep);
    let users = "/api/v1/auth/lock-screen/users";
    let mut last = Value::Null;
    for _ in 0..50 {
        last = call(&lapp, "GET", users, &[("x-device-token", &device)], None)
            .await
            .body;
        if last["code"] == "device_unknown" {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    }
    assert_eq!(last["code"], "device_unknown");
    assert_eq!(name(&local_db.owner).await, "Новый вход");

    // Подключили заново, а обмен прежней регистрации ещё шёл: его отказ новую не отвязывает.
    let before = local::upstream_of(&local_db.owner, &Net::open(&file))
        .await
        .unwrap()
        .unwrap();
    let body = json!({ "email": EMAIL, "password": "another-password-1", "device_name": "Mac", "platform": "macos", "app_version": "1" });
    let again = call(&capp, "POST", "/api/v1/auth/devices/register", &[], Some(body)).await;
    let device = again.body["device_token"].as_str().unwrap();
    let body = json!({ "upstream": upstream, "device_token": device });
    let r = call(&lapp, "POST", "/api/v1/sync/local/bootstrap", &[], Some(body)).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    local::unlinked(&local_db.owner, &before).await.unwrap();
    let r = call(&lapp, "GET", users, &[("x-device-token", device)], None).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let now = local::upstream_of(&local_db.owner, &Net::open(&file))
        .await
        .unwrap()
        .unwrap();
    local::unlinked(&local_db.owner, &now).await.unwrap();
    let r = call(&lapp, "GET", users, &[("x-device-token", device)], None).await;
    assert_eq!(r.body["code"], "device_unknown");
    std::fs::remove_file(&file).ok();
    central.drop().await;
    local_db.drop().await;
}
