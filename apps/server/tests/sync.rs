//! Работа ПК без связи (ТЗ §3.3; ADR-0044 п. 1): база ПК связывается с сервером учёта начальной копией; без связи на
//! ПК проходят приход, списание, продажи и возврат; связь вернулась — журнал уходит на сервер, и на сервере всё
//! сошлось с ПК до штуки и тиына, без дублей (повтор пакета и повтор строк ничего не меняют). Операция, прерванная
//! посредине, не оставляет записи в журнале.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use axum::extract::Request;
use axum::http::StatusCode;
use axum::middleware::Next;
use axum::response::IntoResponse;
use axum::{Json, Router};
use common::{TestDb, call, sign_in};
use contracts::RoleCode;
use contracts::sync::{BootstrapInput, Presence, PresenceInput, PushInput, PushResult, Snapshot};
use module_sync::local::{self, Upstream};
use module_sync::net::Net;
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
}

impl TestUpstream {
    async fn send(&self, method: &str, path: &str, body: Option<Value>) -> AppResult<Value> {
        if !self.online.load(Ordering::SeqCst) {
            return Err(AppError::Internal("нет связи с сервером".into()));
        }
        let r = call(&self.app, method, path, &[("x-device-token", &self.token)], body).await;
        if r.status != StatusCode::OK {
            return Err(AppError::Internal(format!("сервер ответил {}: {}", r.status, r.body)));
        }
        Ok(r.body)
    }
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
    fn ping(&self) -> BoxFuture<'_, AppResult<()>> {
        Box::pin(async move { self.send("GET", "/api/v1/core/health", None).await.map(|_| ()) })
    }
    fn presence<'a>(&'a self, me: &'a PresenceInput) -> BoxFuture<'a, AppResult<Vec<Presence>>> {
        Box::pin(async move {
            let body = serde_json::to_value(me).unwrap();
            Ok(serde_json::from_value(self.send("POST", "/api/v1/sync/presence", Some(body)).await?).unwrap())
        })
    }
}

/// Сервер ПК: тот же Router поверх базы ПК; его подключения пишут журнал изменений (`retail.node = 'local'`).
async fn local_app(local: &TestDb) -> Router {
    let url = std::env::var("TEST_APP_DATABASE_URL").unwrap();
    let base: PgConnectOptions = url.parse().unwrap();
    let db_name: String = sqlx::query_scalar("SELECT current_database()")
        .fetch_one(&local.owner)
        .await
        .unwrap();
    let opts = base.database(&db_name).options([("retail.node", "local")]);
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect_with(opts)
        .await
        .unwrap();
    let keys = SessionKeys::new(b"local-secret-local-secret-local-secret".to_vec(), 12);
    retail_server::app(retail_server::state(Db::from_pool(pool), keys))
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

/// Все строки магазина в копируемой таблице — по ключу, для сравнения ПК и сервера.
async fn rows(pool: &PgPool, t: &str, tenant: Uuid) -> Vec<String> {
    let tq = tables::quote(t);
    let filter = if t == "tenants" { "x.id" } else { "x.tenant_id" };
    let mut out: Vec<String> = sqlx::query(&format!(
        "SELECT to_jsonb(x)::text AS r FROM {tq} x WHERE {filter} = $1"
    ))
    .bind(tenant)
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
        batch_id: Uuid::now_v7(),
        rows: again,
    };
    let first = up.push(&dup).await.unwrap();
    let second = up.push(&dup).await.unwrap();
    assert!(!first.duplicate && second.duplicate);
    let snapshot_rows = up.snapshot().await.unwrap();
    let replay = PushInput {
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
                })
            })
            .take(module_sync::central::MAX_ROWS)
            .collect(),
    };
    assert!(!up.push(&replay).await.unwrap().duplicate);
    assert_same(&local_db.owner, &central.owner, s.tenant_id).await;

    // Чужой магазин в пакете — отказ, ничего не применено.
    let foreign = PushInput {
        batch_id: Uuid::now_v7(),
        rows: vec![contracts::sync::SyncRow {
            seq: 0,
            tbl: "suppliers".into(),
            op: "upsert".into(),
            pk: json!({}),
            row: Some(json!({ "id": Uuid::now_v7(), "tenant_id": Uuid::now_v7(), "name": "Чужой" })),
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
                    return Json(json!({ "status": "ok", "version": "0", "dev": dev })).into_response();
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
    assert_eq!(test_of(&lapp).await, json!({ "available": false, "on": false }));
    assert_eq!(
        post(&lapp, &owner, start, json!({})).await.status,
        StatusCode::FORBIDDEN
    );

    // Сервер разработки: включает владелец, а управляющий и продавец — нет.
    dev.store(true, Ordering::SeqCst);
    send(&net).await.unwrap();
    assert_eq!(test_of(&lapp).await, json!({ "available": true, "on": false }));
    for role in [RoleCode::Manager, RoleCode::Seller] {
        let u = user(role);
        let auth = login(&lapp, u, &u.temporary_pin).await;
        assert_eq!(post(&lapp, &auth, start, json!({})).await.status, StatusCode::FORBIDDEN);
    }
    let on = post(&lapp, &owner, start, json!({})).await;
    assert_eq!(on.body, json!({ "available": true, "on": true }), "{:?}", on.status);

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
    assert_eq!(test_of(&lapp).await, json!({ "available": true, "on": true }));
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
    local::spawn_pusher(local_db.owner.clone(), net.clone());
    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    assert_eq!(hits.load(Ordering::SeqCst), before, "запрос ушёл на сервер");
    let st = local::status(&local_db.owner).await.unwrap();
    assert!(!st.online && st.offline_since.is_some() && st.pending > 0, "{st:?}");

    // Выключили — отправка в фоне сразу досылает всё сама.
    let off = post(&lapp, "", "/api/v1/sync/local/offline-test/stop", json!({})).await;
    assert_eq!(off.body, json!({ "available": true, "on": false }));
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

/// Ручная скидка сотрудника (ADR-0055) приходит на ПК начальной копией, меняется без связи и уходит на сервер. Строка с
/// ПК прежней версии, где колонки ещё нет, скидку на сервере не стирает.
#[tokio::test]
async fn employee_discount_reaches_pc_and_old_pc_does_not_erase_it() {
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
    assert_eq!(max(&central.owner).await, Some(1_500));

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
    assert_eq!((name.as_str(), max(&central.owner).await), ("Марина К.", Some(1_500)));
    central.drop().await;
    local_db.drop().await;
}

/// «Деньги» без связи (ADR-0067): расход из кассы, доставка к приёмке, исправление, удаление и повтор — на ПК; после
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
    sqlx::query("UPDATE sync_state SET last_ok_at = now(), offline_since = NULL")
        .execute(&local_db.owner)
        .await
        .unwrap();
    let r = post(&lapp, &auth, close, confirm()).await;
    assert!(
        !r.body["message"].as_str().unwrap().contains("при связи"),
        "{:?}",
        r.body
    );
    central.drop().await;
    local_db.drop().await;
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

/// Полная инвентаризация и кассы без связи (ADR-0062): одна касса — связь не нужна; касса с открытой сменой пропала —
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
    assert_eq!(b.stopped().await, json!(3));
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
