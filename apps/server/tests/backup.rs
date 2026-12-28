//! Резервные копии (ТЗ §4.2, §9.9; ADR-0068): магазин восстанавливается из копии ровно таким, каким был, — на отдельных
//! тестовых базах. Проверяется и то, что остаётся нынешним (номера, журнал, другой магазин), и что мешает
//! восстановлению, и как компьютер загружает данные заново.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::middleware::Next;
use axum::response::IntoResponse;
use common::{Resp, TestDb, bearer, call, call_raw};
use contracts::RoleCode;
use http_body_util::BodyExt;
use module_backup::{Backups, service};
use module_sync::{local, net::Net, tables};
use platform::files::FileStore;
use platform::session::SessionKeys;
use platform::{AppState, Db};
use retail_server::{demo_goods, seed};
use serde_json::{Value, json};
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower::ServiceExt;
use uuid::Uuid;

const EMAIL: &str = "owner@backup.test";
const PASSWORD: &str = "owner-password-123";

/// Сервер учёта с магазином, в котором есть товары и документы.
struct Shop {
    t: TestDb,
    dir: PathBuf,
    state: AppState,
    backups: Backups,
    app: Router,
    tenant: Uuid,
    owner: Uuid,
    seller: Uuid,
    pin: String,
    device: String,
    auth: String,
}

async fn shop() -> Shop {
    let t = TestDb::new().await;
    let dir = std::env::temp_dir().join(format!("retail-backup-{}", Uuid::now_v7()));
    let keys = SessionKeys::new(b"test-secret-test-secret-test-secret!".to_vec(), 12);
    let backups = Backups::new(dir.join("backups"), keys.derive("backup").unwrap());
    let state = retail_server::state_with_files(t.db.clone(), keys, FileStore::new(dir.join("files")));
    let app = retail_server::app_with_backups(state.clone(), &[], backups.clone());
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let who = |r: RoleCode| s.users.iter().find(|u| u.role == r).unwrap();
    let o = who(RoleCode::Owner);
    let filled = demo_goods::fill(app.clone(), EMAIL, PASSWORD, o, "2026-12-02")
        .await
        .unwrap();
    // Компьютер наполнения дальше не участвует: рабочий — «Касса».
    let reg = call(
        &app,
        "POST",
        "/api/v1/auth/devices/register",
        &[],
        Some(json!({ "email": EMAIL, "password": PASSWORD, "device_name": "Касса", "platform": "macos", "app_version": "1" })),
    )
    .await;
    let device = reg.body["device_token"].as_str().unwrap().to_owned();
    let (tenant, owner, seller) = (s.tenant_id, o.user_id, who(RoleCode::Seller).user_id);
    let pin = filled.owner_pin;
    let auth = login(&app, &device, owner, &pin).await;
    // Акция на один товар; начнётся нескоро, чтобы не менять цены в чеках.
    let product: Uuid = sqlx::query_scalar("SELECT id FROM products WHERE tenant_id = $1 ORDER BY article LIMIT 1")
        .bind(tenant)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    let promo = json!({ "name": "Весна", "kind": "percent", "percent_bp": 1250, "money": null, "check_from": null,
        "window_days": null, "signup_days": null, "starts_on": "2099-03-01", "ends_on": null, "all_products": false,
        "products": [product], "version": null });
    let made = post(&app, &auth, "sales/promos", promo).await;
    assert_eq!(made.status, StatusCode::OK, "{:?}", made.body);
    // Заказ онлайн покупателя Айжан.
    let sku: Uuid = sqlx::query_scalar("SELECT sku_id FROM stock_balances WHERE tenant_id = $1 AND qty > 0 LIMIT 1")
        .bind(tenant)
        .fetch_one(&t.owner)
        .await
        .unwrap();
    let order = json!({ "id": Uuid::now_v7(), "version": null, "channel": "phone", "contact_name": "Айжан", "contact_phone": "+77000000001", "delivery": "pickup",
        "address": null, "comment": "Позвонить вечером", "paid": false, "lines": [{ "sku_id": sku, "qty": 1 }] });
    let made = post(&app, &auth, "sales/orders", order).await;
    assert_eq!(made.status, StatusCode::OK, "{:?}", made.body);
    Shop {
        t,
        dir,
        state,
        backups,
        app,
        tenant,
        owner,
        seller,
        pin,
        device,
        auth,
    }
}

async fn login(app: &Router, device: &str, user: Uuid, pin: &str) -> String {
    let r = call(
        app,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", device)],
        Some(json!({ "user_id": user, "pin": pin })),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    bearer(r.body["session_token"].as_str().unwrap())
}

impl Shop {
    async fn post(&self, path: &str, body: Value) -> Resp {
        post(&self.app, &self.auth, path, body).await
    }
    fn confirm(&self) -> Value {
        json!({ "confirmation": { "by": "pin", "pin": self.pin } })
    }
    async fn create(&self) -> String {
        let r = self.post("backup/create", json!({})).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body["id"].as_str().unwrap().to_owned()
    }
    async fn list(&self) -> Vec<Value> {
        get(&self.app, &self.auth, "backup/list").await.body["items"]
            .as_array()
            .unwrap()
            .clone()
    }
    async fn finish(self) {
        self.t.drop().await;
        std::fs::remove_dir_all(self.dir).ok();
    }
}

async fn post(app: &Router, auth: &str, path: &str, body: Value) -> Resp {
    call(
        app,
        "POST",
        &format!("/api/v1/{path}"),
        &[("authorization", auth)],
        Some(body),
    )
    .await
}

async fn get(app: &Router, auth: &str, path: &str) -> Resp {
    call(app, "GET", &format!("/api/v1/{path}"), &[("authorization", auth)], None).await
}

/// Файл копии: (код ответа, содержимое).
async fn download(app: &Router, auth: &str, id: &str, confirm: Value) -> (StatusCode, Vec<u8>) {
    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/v1/backup/{id}/download"))
        .header("authorization", auth)
        .header("content-type", "application/json")
        .body(Body::from(confirm.to_string()))
        .unwrap();
    let r = app.clone().oneshot(req).await.unwrap();
    (r.status(), r.into_body().collect().await.unwrap().to_bytes().to_vec())
}

/// Все строки магазина по таблицам.
async fn all_rows(pool: &PgPool, tenant: Uuid) -> HashMap<String, Vec<String>> {
    let mut out = HashMap::new();
    for t in tables::PUSHED.iter().chain(tables::COUNTED) {
        let key = if *t == "tenants" { "id" } else { "tenant_id" };
        let rows: Vec<String> = sqlx::query_scalar(&format!(
            "SELECT to_jsonb(x)::text FROM {} x WHERE x.{key} = $1 ORDER BY 1",
            tables::quote(t)
        ))
        .bind(tenant)
        .fetch_all(pool)
        .await
        .unwrap();
        out.insert((*t).to_owned(), rows);
    }
    out
}

/// Строки таблицы одинаковы; пароль на компьютер не приходит.
fn assert_table(pc: &HashMap<String, Vec<String>>, server: &HashMap<String, Vec<String>>, t: &str) {
    let plain = |all: &HashMap<String, Vec<String>>| -> Vec<Value> {
        let mut rows: Vec<Value> = all[t].iter().map(|r| serde_json::from_str(r).unwrap()).collect();
        if t == "users" {
            for r in &mut rows {
                r.as_object_mut().unwrap().remove("password_hash");
            }
        }
        rows
    };
    assert_eq!(plain(pc), plain(server), "{t}");
}

/// Данные те же; журнал действий и счётчики номеров назад не идут.
fn assert_restored(was: &HashMap<String, Vec<String>>, now: &HashMap<String, Vec<String>>) {
    for (t, rows) in was {
        match t.as_str() {
            "audit_log" => assert!(rows.iter().all(|r| now[t].contains(r)), "журнал действий стёрт"),
            "doc_counters" | "pos_counters" | "notifications" => {}
            _ => assert_eq!(&now[t], rows, "{t}"),
        }
    }
}

async fn number(pool: &PgPool, sql: &str, tenant: Uuid) -> i64 {
    sqlx::query_scalar(sql).bind(tenant).fetch_one(pool).await.unwrap()
}

const LAST_DOC: &str = "SELECT sum(last_number)::bigint FROM doc_counters WHERE tenant_id = $1";
const LAST_CODE: &str =
    "SELECT max(code)::bigint FROM (SELECT code FROM barcodes WHERE kind = 'internal' AND tenant_id = $1
    UNION ALL SELECT code FROM barcode_used WHERE tenant_id = $1) x WHERE length(code) = 13";

/// Испортить всё, что можно: новые документы и товары, цены, сотрудники, роли, название магазина.
async fn spoil(s: &Shop) {
    let pool = &s.t.owner;
    for sql in [
        "UPDATE products SET sale_price = sale_price + 100, name = 'Испорчено' WHERE tenant_id = $1",
        "UPDATE stock_balances SET qty = 99 WHERE tenant_id = $1",
        "DELETE FROM price_history WHERE tenant_id = $1",
        "DELETE FROM batch_deliveries WHERE tenant_id = $1",
        "DELETE FROM payroll_entries WHERE tenant_id = $1",
        "DELETE FROM pay_schemes WHERE tenant_id = $1",
        "DELETE FROM timesheet_days WHERE tenant_id = $1",
        "DELETE FROM expenses WHERE tenant_id = $1",
        "UPDATE tenants SET name = 'Другое имя', status = 'suspended' WHERE id = $1",
        "INSERT INTO roles (id, tenant_id, code, name, home_blocks) SELECT gen_random_uuid(), $1, 'custom', 'Лишняя роль', '{}'",
    ] {
        sqlx::query(sql)
            .bind(s.tenant)
            .execute(pool)
            .await
            .unwrap_or_else(|e| panic!("{sql}: {e}"));
    }
    // Имя встроенной роли заняла другая: загрузка строк по очереди не должна об это споткнуться.
    let mut tx = pool.begin().await.unwrap();
    for sql in [
        "UPDATE roles SET name = CASE name WHEN 'Продавец' THEN 'x' ELSE name END WHERE tenant_id = $1",
        "UPDATE roles SET name = 'Продавец' WHERE tenant_id = $1 AND name = 'Управляющий'",
        "UPDATE roles SET name = 'Управляющий' WHERE tenant_id = $1 AND name = 'x'",
    ] {
        sqlx::query(sql).bind(s.tenant).execute(&mut *tx).await.unwrap();
    }
    tx.commit().await.unwrap();
}

#[tokio::test]
async fn shop_is_restored_exactly_and_numbers_do_not_go_back() {
    let s = shop().await;
    // Второй магазин на том же сервере восстановление не задевает.
    let other = seed::demo(&s.t.db, "Другой", "other@backup.test", PASSWORD)
        .await
        .unwrap()
        .tenant_id;
    let photo = call_raw(&s.app, "POST", "/api/v1/core/files", &s.auth, "image/png", PNG.to_vec()).await;
    assert_eq!(photo.status, StatusCode::OK, "{:?}", photo.body);

    // «Финансы»: доставка к приёмке — и расход, и его доля в партиях.
    let list = get(&s.app, &s.auth, "money/expenses").await.body;
    let delivery = list["categories"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == "Доставка");
    let (receipt, today): (Uuid, chrono::NaiveDate) = sqlx::query_as(
        "SELECT d.id, (now() AT TIME ZONE t.timezone)::date FROM documents d JOIN tenants t ON t.id = d.tenant_id
         WHERE d.tenant_id = $1 AND d.doc_type = 'receipt' AND d.status = 'posted' ORDER BY d.number LIMIT 1",
    )
    .bind(s.tenant)
    .fetch_one(&s.t.owner)
    .await
    .unwrap();
    let mut expense = s.confirm();
    for (k, v) in [
        ("id", json!(Uuid::now_v7())),
        ("category_id", delivery.unwrap()["id"].clone()),
        ("amount", json!(500_000)),
        ("date", json!(today)),
        ("method", json!("bank")),
        ("receipt_id", json!(receipt)),
    ] {
        expense[k] = v;
    }
    let e = s.post("money/expenses", expense).await;
    assert!(e.status.is_success(), "{:?}", e.body);

    // Зарплата: схема, исправленный день и выплата, связанная с расходом.
    let user: Uuid = sqlx::query_scalar(
        "SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.tenant_id = $1 AND r.code = 'seller' LIMIT 1",
    )
    .bind(s.tenant)
    .fetch_one(&s.t.owner)
    .await
    .unwrap();
    let mut pay = s.confirm();
    for (k, v) in [
        ("id", json!(Uuid::now_v7())),
        ("user_id", json!(user)),
        ("month", json!(today.format("%Y-%m").to_string())),
        ("kind", json!("pay")),
        ("amount", json!(100_000)),
        ("method", json!("bank")),
    ] {
        pay[k] = v;
    }
    let mut day = s.confirm();
    day["fix"] = json!({ "kind": "sick", "reason": "справка" });
    let scheme = json!({ "id": Uuid::now_v7(), "valid_from": today, "shift_rate": 500_000, "percent_base": "own",
                         "goods_categories": [] });
    for (path, body) in [
        (format!("staff/employees/{user}/schemes"), scheme),
        (format!("staff/timesheet/{user}/{today}"), day),
        ("staff/payroll/entries".to_owned(), pay),
    ] {
        let r = s.post(&path, body).await;
        assert!(r.status.is_success(), "{path}: {:?}", r.body);
    }

    let was = all_rows(&s.t.owner, s.tenant).await;
    let id = s.create().await;
    let other_was = all_rows(&s.t.owner, other).await;
    spoil(&s).await;
    sqlx::query("UPDATE doc_counters SET last_number = last_number + 7 WHERE tenant_id = $1")
        .bind(s.tenant)
        .execute(&s.t.owner)
        .await
        .unwrap();
    let (docs, code) = (number(&s.t.owner, LAST_DOC, s.tenant).await, {
        // Штрихкод, выданный после копии и уже наклеенный.
        sqlx::query("UPDATE barcodes SET code = '2000000999990' WHERE ctid = (SELECT ctid FROM barcodes WHERE tenant_id = $1 AND kind = 'internal' LIMIT 1)")
            .bind(s.tenant).execute(&s.t.owner).await.unwrap();
        number(&s.t.owner, LAST_CODE, s.tenant).await
    });
    std::fs::remove_dir_all(s.dir.join("files")).unwrap();

    // Без PIN-кода и с чужим — нельзя.
    assert_eq!(
        s.post(&format!("backup/{id}/restore"), json!({})).await.body["code"],
        "confirm_required"
    );
    let wrong = json!({ "confirmation": { "by": "pin", "pin": "0000" } });
    assert!(!s.post(&format!("backup/{id}/restore"), wrong).await.status.is_success());

    let r = s.post(&format!("backup/{id}/restore"), s.confirm()).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let mut now = all_rows(&s.t.owner, s.tenant).await;
    // Блокировку магазина ведёт сервис — она остаётся; остальное в карточке магазина прежнее.
    let tenant: Value = serde_json::from_str(&now["tenants"][0]).unwrap();
    assert_eq!(
        (&tenant["status"], &tenant["name"]),
        (&json!("suspended"), &json!("Демо"))
    );
    now.insert("tenants".into(), was["tenants"].clone());
    assert_restored(&was, &now);
    assert_eq!(all_rows(&s.t.owner, other).await, other_was, "задет другой магазин");
    assert_eq!(
        number(&s.t.owner, LAST_DOC, s.tenant).await,
        docs,
        "номера документов пошли назад"
    );
    assert_eq!(
        number(&s.t.owner, LAST_CODE, s.tenant).await,
        code,
        "штрихкоды выдаются второй раз"
    );
    let photo = get(
        &s.app,
        &s.auth,
        &format!("core/files/{}", photo.body["id"].as_str().unwrap()),
    )
    .await;
    assert_eq!(photo.status, StatusCode::OK, "фото не вернулось");

    // Нынешние данные перед этим сохранены — из них можно вернуться обратно.
    let kinds: Vec<Value> = s.list().await.iter().map(|b| b["kind"].clone()).collect();
    assert_eq!(kinds, [json!("before_restore"), json!("manual")]);
    let back = s.list().await[0]["id"].as_str().unwrap().to_owned();
    let r = s.post(&format!("backup/{back}/restore"), s.confirm()).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let spoiled = number(
        &s.t.owner,
        "SELECT count(*) FROM products WHERE tenant_id = $1 AND name = 'Испорчено'",
        s.tenant,
    );
    assert!(spoiled.await > 0);
    s.finish().await;
}

/// 1×1 PNG.
const PNG: &[u8] = &[
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8,
    6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89,
];

/// Восстановление из более старой копии не возвращает данные, удалённые по просьбе покупателя, и не теряет покупателя,
/// который зарегистрировался после копии (ADR-0066).
#[tokio::test]
async fn erased_customer_does_not_come_back_from_a_copy() {
    let s = shop().await;
    let id: Uuid = sqlx::query_scalar("SELECT id FROM customers WHERE tenant_id = $1 AND first_name = 'Айжан'")
        .bind(s.tenant)
        .fetch_one(&s.t.owner)
        .await
        .unwrap();
    let copy = s.create().await;
    // Заказ покупателя отменён после копии, затем данные стёрты: в заказ из копии они тоже не возвращаются.
    let order: Uuid = sqlx::query_scalar("SELECT id FROM orders WHERE customer_id = $1")
        .bind(id)
        .fetch_one(&s.t.owner)
        .await
        .unwrap();
    let reason: Uuid = sqlx::query_scalar(
        "SELECT id FROM reasons WHERE tenant_id = $1 AND operation = 'order_cancel' ORDER BY name = 'другое', id LIMIT 1",
    )
    .bind(s.tenant)
    .fetch_one(&s.t.owner)
    .await
    .unwrap();
    let cancel = json!({ "reason_id": reason, "text": null });
    let r = s.post(&format!("sales/orders/{order}/cancel"), cancel).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    sqlx::query("UPDATE order_counters SET last = last + 7 WHERE tenant_id = $1")
        .bind(s.tenant)
        .execute(&s.t.owner)
        .await
        .unwrap();
    let r = s.post(&format!("sales/customers/{id}/erase"), s.confirm()).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    sqlx::query(
        "INSERT INTO customers (id, tenant_id, phone, first_name, registered_at, source)
         VALUES ($1, $2, '+77000000005', 'Новая', now(), 'qr')",
    )
    .bind(Uuid::now_v7())
    .bind(s.tenant)
    .execute(&s.t.owner)
    .await
    .unwrap();
    let r = s.post(&format!("backup/{copy}/restore"), s.confirm()).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let row: (bool, Option<String>, Option<String>, i64) = sqlx::query_as(
        "SELECT anonymized_at IS NOT NULL, phone, first_name,
                (SELECT count(*) FROM customer_consents WHERE customer_id = c.id AND (ip IS NOT NULL OR user_agent IS NOT NULL))
         FROM customers c WHERE id = $1",
    )
    .bind(id)
    .fetch_one(&s.t.owner)
    .await
    .unwrap();
    assert_eq!(row, (true, None, None, 0));
    let kept: (Option<String>, Option<String>, Option<String>, i32) = sqlx::query_as(
        "SELECT o.contact_name, o.contact_phone, o.comment, c.last FROM orders o
         JOIN order_counters c ON c.store_id = o.store_id WHERE o.id = $1",
    )
    .bind(order)
    .fetch_one(&s.t.owner)
    .await
    .unwrap();
    assert_eq!(
        kept,
        (None, None, None, 8),
        "данные вернулись в заказ или номера пошли назад"
    );
    let others = "SELECT count(*) FROM customers WHERE tenant_id = $1 AND phone IS NOT NULL";
    assert_eq!(number(&s.t.owner, others, s.tenant).await, 4);
    s.finish().await;
}

#[tokio::test]
async fn downloaded_file_is_encrypted_and_only_own_file_is_accepted() {
    let s = shop().await;
    let id = s.create().await;
    // Продавцу копии недоступны.
    let temp: String = sqlx::query_scalar("SELECT pin_hash FROM users WHERE id = $1")
        .bind(s.seller)
        .fetch_one(&s.t.owner)
        .await
        .unwrap();
    assert_eq!(
        download(&s.app, &s.auth, &id, json!({})).await.0,
        StatusCode::PRECONDITION_REQUIRED
    );
    let (status, file) = download(&s.app, &s.auth, &id, s.confirm()).await;
    assert_eq!(status, StatusCode::OK);
    let has = |text: &[u8]| file.windows(text.len()).any(|w| w == text);
    assert!(!has(temp.as_bytes()) && !has(b"users.jsonl"), "копия не зашифрована");

    // Файл вернулся в список и годится для восстановления; повторная загрузка заменяет прежнюю.
    for _ in 0..2 {
        let up = call_raw(
            &s.app,
            "POST",
            "/api/v1/backup/upload",
            &s.auth,
            "application/octet-stream",
            file.clone(),
        )
        .await;
        assert_eq!(up.status, StatusCode::OK, "{:?}", up.body);
    }
    let uploaded: Vec<Value> = s.list().await.into_iter().filter(|b| b["kind"] == "uploaded").collect();
    assert_eq!(uploaded.len(), 1);
    let was = all_rows(&s.t.owner, s.tenant).await;
    spoil(&s).await;
    let r = s
        .post(
            &format!("backup/{}/restore", uploaded[0]["id"].as_str().unwrap()),
            s.confirm(),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let now = all_rows(&s.t.owner, s.tenant).await;
    assert_eq!(now["products"], was["products"]);

    // Не копия, испорченная копия, копия другого магазина — отказ.
    let send = async |body: Vec<u8>| call_raw(&s.app, "POST", "/api/v1/backup/upload", &s.auth, "", body).await;
    let mut bad = file.clone();
    let middle = bad.len() / 2;
    bad[middle] ^= 1;
    for body in [
        b"PK\x03\x04 hello".to_vec(),
        bad,
        file[..file.len() - 1].to_vec(),
        Vec::new(),
    ] {
        assert_eq!(send(body).await.status, StatusCode::UNPROCESSABLE_ENTITY);
    }
    let other = seed::demo(&s.t.db, "Другой", "other@backup.test", PASSWORD)
        .await
        .unwrap()
        .tenant_id;
    let foreign = service::create(&s.t.db, &s.backups, &s.state.files, other, "manual")
        .await
        .unwrap();
    let foreign = std::fs::read(s.dir.join(format!("backups/{other}/{}.bak", foreign.id))).unwrap();
    let r = send(foreign).await;
    assert!(
        r.body["message"].as_str().unwrap().contains("другого магазина"),
        "{:?}",
        r.body
    );
    s.finish().await;
}

#[tokio::test]
async fn nightly_copy_is_made_once_and_old_ones_are_removed() {
    let s = shop().await;
    let mut retry = HashMap::new();
    for _ in 0..2 {
        service::nightly(&s.t.db, &s.backups, &s.state.files, &mut retry)
            .await
            .unwrap();
    }
    assert_eq!(s.list().await.len(), 1);
    let id = s.list().await[0]["id"].as_str().unwrap().to_owned();
    let path = s.dir.join(format!("backups/{}/{id}.bak", s.tenant));
    assert!(path.exists());
    let age = async |days: i32| {
        sqlx::query("UPDATE backups SET created_at = now() - make_interval(days => $1)")
            .bind(days)
            .execute(&s.t.owner)
            .await
            .unwrap();
        service::expire(&s.t.db, &s.backups).await.unwrap();
    };
    age(29).await;
    assert!(path.exists());
    age(31).await;
    assert!(!path.exists() && s.list().await.is_empty());

    // Копию сделать не удалось — владельцу уведомление, следующая попытка не сразу.
    let broken = Backups::new("/dev/null/backups", vec![0; 32]);
    service::nightly(&s.t.db, &broken, &s.state.files, &mut retry)
        .await
        .unwrap();
    let told = "SELECT count(*) FROM notifications WHERE tenant_id = $1 AND event = 'system.backup_failed' AND user_id = (SELECT id FROM users WHERE tenant_id = $1 AND email IS NOT NULL LIMIT 1)";
    assert_eq!(number(&s.t.owner, told, s.tenant).await, 1);
    assert_eq!(retry.len(), 1);
    s.finish().await;
}

/// Компьютер магазина со своей базой: сервер ПК и отправка в фоне.
struct Pc {
    db: TestDb,
    app: Router,
    net: Net,
    /// Сколько неотправленных строк сохранено перед заменой данных.
    kept: Arc<Mutex<Vec<i64>>>,
}

async fn pc(upstream: &str, device: &str) -> Pc {
    let db = TestDb::new().await;
    let url = std::env::var("TEST_APP_DATABASE_URL").unwrap();
    let name: String = sqlx::query_scalar("SELECT current_database()")
        .fetch_one(&db.owner)
        .await
        .unwrap();
    let opts = url.parse::<PgConnectOptions>().unwrap().database(&name);
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect_with(opts.options([("retail.node", "local")]))
        .await
        .unwrap();
    let keys = SessionKeys::new(b"local-secret-local-secret-local-secret".to_vec(), 12);
    let state = retail_server::state(Db::from_pool(pool), keys);
    let net = Net::open(&std::env::temp_dir().join(format!("net-{}.json", Uuid::now_v7())));
    let app = retail_server::local_app(state, &[], db.owner.clone(), net.clone());
    let r = call(
        &app,
        "POST",
        "/api/v1/sync/local/bootstrap",
        &[],
        Some(json!({ "upstream": upstream, "device_token": device })),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let kept: Arc<Mutex<Vec<i64>>> = Arc::default();
    Pc { db, app, net, kept }
}

impl Pc {
    fn start(&self) {
        let (owner, kept) = (self.db.owner.clone(), self.kept.clone());
        let keep: local::Keep = Arc::new(move || {
            let (owner, kept) = (owner.clone(), kept.clone());
            Box::pin(async move {
                let n: i64 = sqlx::query_scalar("SELECT count(*) FROM sync_log")
                    .fetch_one(&owner)
                    .await?;
                kept.lock().unwrap().push(n);
                Ok((n > 0).then(|| local::Unsent {
                    rows: usize::try_from(n).unwrap(),
                    file: "unsent-test.json".into(),
                }))
            })
        });
        local::spawn_pusher(self.db.owner.clone(), self.net.clone(), keep);
    }
}

/// ADR-0079: компьютер с «Проверкой без PIN-кодов» просит копию без верного кода. Рабочий сервер отказывает, сервер
/// разработки отдаёт — но только сотруднику с правом.
#[tokio::test]
async fn device_backup_without_pin_only_on_dev_server() {
    let s = shop().await;
    let id = s.create().await;
    let ask = async |app: &Router, user: Uuid, pin_free: bool| {
        let body = json!({ "user_id": user, "pin_free": pin_free,
                           "input": { "confirmation": { "by": "pin", "pin": "0000", "user_id": null } } });
        let path = format!("/api/v1/backup/device/{id}/download");
        call(app, "POST", &path, &[("x-device-token", &s.device)], Some(body))
            .await
            .status
    };
    assert_ne!(ask(&s.app, s.owner, true).await, StatusCode::OK);
    let dev = retail_server::app_with_backups(s.state.clone(), &[], s.backups.clone().with_dev(true));
    assert_ne!(ask(&dev, s.owner, false).await, StatusCode::OK);
    assert_eq!(ask(&dev, s.seller, true).await, StatusCode::FORBIDDEN);
    assert_eq!(ask(&dev, s.owner, true).await, StatusCode::OK);
    std::fs::remove_dir_all(&s.dir).ok();
    s.t.drop().await;
}

async fn until(what: &str, mut ok: impl AsyncFnMut() -> bool) {
    for _ in 0..150 {
        if ok().await {
            return;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    panic!("не дождались: {what}");
}

#[tokio::test]
async fn computer_blocks_restore_until_ready_then_reloads_data() {
    let s = shop().await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream = format!("http://{}", listener.local_addr().unwrap());
    let online = Arc::new(AtomicBool::new(true));
    let on = online.clone();
    let served = s
        .app
        .clone()
        .layer(axum::middleware::from_fn(move |req: Request<Body>, next: Next| {
            let on = on.load(Ordering::SeqCst);
            async move {
                if on {
                    next.run(req).await
                } else {
                    StatusCode::BAD_GATEWAY.into_response()
                }
            }
        }));
    tokio::spawn(async move { axum::serve(listener, served).await.unwrap() });
    let p = pc(&upstream, &s.device).await;
    p.start();
    let auth = login(&p.app, &s.device, s.owner, &s.pin).await;

    // Копия создаётся и видна с компьютера: он передаёт запрос серверу учёта.
    let made = post(&p.app, &auth, "backup/create", json!({})).await;
    assert_eq!(made.status, StatusCode::OK, "{:?}", made.body);
    let id = made.body["id"].as_str().unwrap().to_owned();
    assert_eq!(
        get(&p.app, &auth, "backup/list").await.body["items"][0]["id"],
        json!(id)
    );
    let was = all_rows(&s.t.owner, s.tenant).await;

    // Смена открыта — восстановить нельзя, и владелец этого не обходит.
    let shift = post(&p.app, &auth, "pos/shifts/open", json!({ "cash_start": 1_000_000 })).await;
    assert_eq!(shift.status, StatusCode::OK, "{:?}", shift.body);
    let ready = async || get(&p.app, &auth, "backup/ready").await.body;
    until("смена видна серверу", async || {
        ready().await[0]["reason"] == "shift"
    })
    .await;
    let mut skip = s.confirm();
    skip["skip_silent"] = json!(true);
    let r = post(&p.app, &auth, &format!("backup/{id}/restore"), skip.clone()).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{:?}", r.body);

    // Компьютер замолчал: без согласия — отказ, с согласием владельца — можно.
    online.store(false, Ordering::SeqCst);
    let supplier = json!({ "name": "Без связи", "tax_id": null, "contact_name": null, "phone": null, "whatsapp": null,
                           "city": null, "address": null, "payment_delay_days": null, "delivery_terms": null });
    let r = post(&p.app, &auth, "catalog/suppliers", supplier).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    sqlx::query("UPDATE device_links SET seen_at = now() - interval '1 day'")
        .execute(&s.t.owner)
        .await
        .unwrap();
    let r = s.post(&format!("backup/{id}/restore"), s.confirm()).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{:?}", r.body);
    let r = s.post(&format!("backup/{id}/restore"), skip).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_restored(&was, &all_rows(&s.t.owner, s.tenant).await);

    // Прежние правки другим компьютерам больше не выдаются, а с прежними данными ничего и не выдаётся.
    let feed = "SELECT count(*) FROM sync_feed WHERE tenant_id = $1";
    assert_eq!(number(&s.t.owner, feed, s.tenant).await, 0);
    let device = [("x-device-token", s.device.as_str())];
    let old = call(&s.app, "GET", "/api/v1/sync/pull?after=0", &device, None).await;
    assert_eq!(old.status, StatusCode::CONFLICT, "{:?}", old.body);
    assert_eq!(old.body["code"], "data_restored");

    // Связь вернулась: старые изменения не ушли поверх восстановленных данных, база компьютера заменена.
    online.store(true, Ordering::SeqCst);
    until("данные загружены заново", async || {
        !p.kept.lock().unwrap().is_empty() && local::status(&p.db.owner).await.unwrap().epoch.is_some()
    })
    .await;
    assert!(p.kept.lock().unwrap()[0] > 0, "неотправленное не сохранено");
    let (mine, server) = (
        all_rows(&p.db.owner, s.tenant).await,
        all_rows(&s.t.owner, s.tenant).await,
    );
    for t in [
        "shifts",
        "products",
        "stock_balances",
        "documents",
        "users",
        "roles",
        "barcodes",
    ] {
        assert_table(&mine, &server, t);
    }
    // О том, что осталось в файле, сказано владельцу (замечание 631).
    module_core::outbox::run_once(&p.db.db, &retail_server::outbox_handlers(), 100)
        .await
        .unwrap();
    let told: Vec<(String, String)> =
        sqlx::query_as("SELECT title, sub FROM notifications WHERE event = 'system.sync_held'")
            .fetch_all(&p.db.owner)
            .await
            .unwrap();
    assert_eq!(told.len(), 1, "{told:?}");
    assert!(told[0].0.starts_with("Магазин восстановлен из копии") && told[0].1.contains("unsent-test.json"));
    assert!(mine["shifts"].is_empty() && !mine["suppliers"].iter().any(|x| x.contains("Без связи")));

    // Дальше обмен идёт как обычно.
    let auth = login(&p.app, &s.device, s.owner, &s.pin).await;
    let shift = post(&p.app, &auth, "pos/shifts/open", json!({ "cash_start": 500_000 })).await;
    assert_eq!(shift.status, StatusCode::OK, "{:?}", shift.body);
    until("новая смена на сервере", async || {
        number(&s.t.owner, "SELECT count(*) FROM shifts WHERE tenant_id = $1", s.tenant).await == 1
    })
    .await;
    // Изменённое после восстановления приходит на компьютер.
    sqlx::query(
        "UPDATE suppliers SET city = 'Тараз' WHERE id = (SELECT id FROM suppliers WHERE tenant_id = $1 LIMIT 1)",
    )
    .bind(s.tenant)
    .execute(&s.t.owner)
    .await
    .unwrap();
    until("правка с сервера на компьютере", async || {
        let seen = "SELECT count(*) FROM suppliers WHERE tenant_id = $1 AND city = 'Тараз'";
        number(&p.db.owner, seen, s.tenant).await == 1
    })
    .await;
    assert_eq!(p.kept.lock().unwrap().len(), 1);

    // Отвязать: сначала закрыть смену (замечание 624), нужна связь, и отключается он и на сервере учёта (замечание 623).
    let unlink = async || post(&p.app, &auth, "sync/local/unlink", s.confirm()).await;
    let revoked = "SELECT count(*) FROM devices WHERE tenant_id = $1 AND revoked_at IS NOT NULL";
    let r = unlink().await;
    assert!(r.body.to_string().contains("открыта смена"), "{:?}", r.body);
    let close = json!({ "cash_counted": 500_000, "cash_next": 0, "diff_reason_id": null, "diff_comment": null,
                        "z_sum": null, "z_number": null });
    let closed = post(&p.app, &auth, "pos/shifts/current/close", close).await;
    assert_eq!(closed.status, StatusCode::OK, "{:?}", closed.body);
    online.store(false, Ordering::SeqCst);
    let r = unlink().await;
    assert!(r.body.to_string().contains("при связи с сервером"), "{:?}", r.body);
    assert_eq!(number(&p.db.owner, revoked, s.tenant).await, 0);
    online.store(true, Ordering::SeqCst);
    let r = unlink().await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    assert_eq!(number(&s.t.owner, revoked, s.tenant).await, 1);
    assert_eq!(number(&p.db.owner, revoked, s.tenant).await, 1);
    // Последняя смена закрытой ушла на сервер до отключения.
    let open = "SELECT count(*) FROM shifts WHERE tenant_id = $1 AND status = 'open'";
    assert_eq!(number(&s.t.owner, open, s.tenant).await, 0);
    p.db.drop().await;
    s.finish().await;
}

/// Замечание 836: отвязанный компьютер подключается к другому магазину и обратно. Прежние данные в базе ПК не остаются,
/// а пока компьютер не отвязан или передал не всё, чужой магазин их не заменяет.
#[tokio::test]
async fn unlinked_computer_joins_another_shop() {
    const OTHER: &str = "other@example.test";
    let s = shop().await;
    let other = seed::demo(&s.t.db, "Второй", OTHER, PASSWORD).await.unwrap().tenant_id;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream = format!("http://{}", listener.local_addr().unwrap());
    let served = s.app.clone();
    tokio::spawn(async move { axum::serve(listener, served).await.unwrap() });
    let register = async |email: &str| {
        let body = json!({ "email": email, "password": PASSWORD, "device_name": "Mac", "platform": "macos", "app_version": "1" });
        let r = call(&s.app, "POST", "/api/v1/auth/devices/register", &[], Some(body)).await;
        r.body["device_token"].as_str().unwrap().to_owned()
    };
    let p = pc(&upstream, &s.device).await;
    let join = async |token: &str| {
        let body = json!({ "upstream": upstream, "device_token": token });
        call(&p.app, "POST", "/api/v1/sync/local/bootstrap", &[], Some(body)).await
    };
    let linked = async || local::status(&p.db.owner).await.unwrap().linked;
    let same = async |tenant: Uuid| {
        let (mine, server) = (all_rows(&p.db.owner, tenant).await, all_rows(&s.t.owner, tenant).await);
        for t in [
            "products",
            "stock_balances",
            "documents",
            "users",
            "roles",
            "pos_checks",
            "suppliers",
        ] {
            assert_table(&mine, &server, t);
        }
    };
    let tenants = async || -> Vec<Uuid> {
        sqlx::query_scalar("SELECT id FROM tenants")
            .fetch_all(&p.db.owner)
            .await
            .unwrap()
    };

    // Компьютер ещё работает в своём магазине.
    let token = register(OTHER).await;
    assert_eq!(join(&token).await.status, StatusCode::CONFLICT);
    assert!(linked().await);
    same(s.tenant).await;

    let auth = login(&p.app, &s.device, s.owner, &s.pin).await;
    let r = post(&p.app, &auth, "sync/local/unlink", s.confirm()).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{:?}", r.body);
    assert!(!linked().await);
    // Отвязка записана в журнал действий уже после обмена: передать эту запись некому, и подключению она не мешает.
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM sync_log")
        .fetch_one(&p.db.owner)
        .await
        .unwrap();
    assert!(left > 0);
    // А непереданное до отвязки — мешает: иначе оно пропало бы.
    sqlx::query("UPDATE sync_log SET at = at - interval '1 hour'")
        .execute(&p.db.owner)
        .await
        .unwrap();
    assert_eq!(join(&token).await.status, StatusCode::CONFLICT);
    sqlx::query("UPDATE sync_log SET at = at + interval '1 hour'")
        .execute(&p.db.owner)
        .await
        .unwrap();
    let r = join(&token).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert!(linked().await);
    assert_eq!(tenants().await, [other]);
    same(other).await;
    let currencies = "SELECT count(*) FROM currencies";
    let count = async |pool: &PgPool| sqlx::query_scalar::<_, i64>(currencies).fetch_one(pool).await.unwrap();
    assert_eq!(count(&p.db.owner).await, count(&s.t.owner).await);

    // Обратно — тем же путём; отвязка здесь только отмечена, как после «Отвязать».
    sqlx::query("UPDATE devices SET revoked_at = now()")
        .execute(&p.db.owner)
        .await
        .unwrap();
    let back = register(EMAIL).await;
    let r = join(&back).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(tenants().await, [s.tenant]);
    same(s.tenant).await;
    login(&p.app, &back, s.owner, &s.pin).await;
    p.db.drop().await;
    s.finish().await;
}

/// Одна ячейка файла Excel из выгрузки: строки листа по заголовкам.
fn sheet(zip: &[u8], name: &str) -> Vec<HashMap<String, calamine::Data>> {
    use calamine::Reader;
    use std::io::Read;
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(zip)).unwrap();
    let mut book = Vec::new();
    zip.by_name(name).unwrap().read_to_end(&mut book).unwrap();
    let mut book: calamine::Xlsx<_> = calamine::open_workbook_from_rs(std::io::Cursor::new(book)).unwrap();
    let range = book.worksheet_range_at(0).unwrap().unwrap();
    let mut rows = range.rows();
    let head: Vec<String> = rows.next().unwrap().iter().map(ToString::to_string).collect();
    rows.map(|r| head.iter().cloned().zip(r.iter().cloned()).collect())
        .collect()
}

#[tokio::test]
async fn everything_is_exported_to_excel() {
    let s = shop().await;
    let send = async |confirm: Value| {
        let req = Request::builder()
            .method("POST")
            .uri("/api/v1/backup/export")
            .header("authorization", &s.auth)
            .header("content-type", "application/json")
            .body(Body::from(confirm.to_string()))
            .unwrap();
        let r = s.app.clone().oneshot(req).await.unwrap();
        (r.status(), r.into_body().collect().await.unwrap().to_bytes().to_vec())
    };
    assert_eq!(send(json!({})).await.0, StatusCode::PRECONDITION_REQUIRED);
    let (status, zip) = send(s.confirm()).await;
    assert_eq!(status, StatusCode::OK);

    // Остатки и цены — как в базе; деньги — в тенге, числом.
    let goods = sheet(&zip, "Товары и остатки.xlsx");
    let skus = number(&s.t.owner, "SELECT count(*) FROM skus WHERE tenant_id = $1", s.tenant).await;
    assert_eq!(goods.len() as i64, skus);
    let sum = |rows: &[HashMap<String, calamine::Data>], col: &str| -> i64 {
        rows.iter()
            .map(|r| r[col].to_string().parse::<f64>().unwrap_or_default().round() as i64)
            .sum()
    };
    let qty = number(
        &s.t.owner,
        "SELECT sum(qty)::bigint FROM stock_balances WHERE tenant_id = $1",
        s.tenant,
    )
    .await;
    assert_eq!(sum(&goods, "Остаток"), qty);
    let price = number(&s.t.owner, "SELECT sum(p.sale_price)::bigint / 100 FROM products p JOIN skus s ON s.product_id = p.id WHERE p.tenant_id = $1", s.tenant).await;
    assert_eq!(sum(&goods, "Цена продажи"), price);

    let receipts = sheet(&zip, "Приёмки.xlsx");
    assert!(
        receipts
            .iter()
            .any(|r| r["Статус"] == calamine::Data::String("Проведён".into()))
    );
    assert!(
        matches!(receipts[0]["Дата"], calamine::Data::DateTime(_)),
        "{:?}",
        receipts[0]["Дата"]
    );
    let customers = sheet(&zip, "Покупатели.xlsx");
    let aizhan = customers
        .iter()
        .find(|r| r["Покупатель"] == calamine::Data::String("Тестова Айжан".into()))
        .unwrap();
    let text = |col: &str| aizhan[col].to_string();
    assert_eq!(
        (
            customers.len(),
            text("Телефон"),
            text("Размер"),
            text("Сообщения об акциях")
        ),
        (4, "+77000000001".to_owned(), "37".to_owned(), "Согласен".to_owned())
    );
    let promos = sheet(&zip, "Акции.xlsx");
    let text = |col: &str| promos[0][col].to_string();
    assert_eq!(
        (
            promos.len(),
            text("Акция"),
            text("Вид акции"),
            text("Скидка, %"),
            text("Товары")
        ),
        (
            1,
            "Весна".to_owned(),
            "Скидка в процентах".to_owned(),
            "12,5".to_owned(),
            "Выбранные".to_owned()
        )
    );
    assert!(!text("Артикулы").is_empty());
    let orders = sheet(&zip, "Заказы онлайн.xlsx");
    let text = |col: &str| orders[0][col].to_string();
    assert_eq!(
        (
            orders.len(),
            text("Канал"),
            text("Статус заказа"),
            text("Покупатель"),
            text("Получение")
        ),
        (
            1,
            "Телефон".to_owned(),
            "Новый".to_owned(),
            "Айжан".to_owned(),
            "Самовывоз".to_owned()
        )
    );
    let staff = sheet(&zip, "Сотрудники.xlsx");
    assert_eq!(staff.len(), 3);
    assert!(
        !staff
            .iter()
            .flat_map(HashMap::values)
            .any(|v| v.to_string().contains("argon2"))
    );
    let exported = "SELECT count(*) FROM audit_log WHERE tenant_id = $1 AND entity = 'backup' AND action = 'export'";
    assert_eq!(number(&s.t.owner, exported, s.tenant).await, 1);
    s.finish().await;
}
