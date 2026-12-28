//! Помощник (ТЗ §9.8; ADR-0069) на заглушке вместо ИИ: права и запреты, накладная → черновик, пределы, личные данные,
//! смена модели настройкой сервера, посредник ПК, база знаний, обращения и ответ поддержки в Telegram.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::http::StatusCode;
use common::{Resp, TestDb, call, call_raw, sign_in};
use contracts::RoleCode;
use module_assistant::Assistant;
use module_assistant::config::{self, TaskConfig};
use module_assistant::gate::Central;
use module_assistant::llm::{
    Ask, Part, Provider, ProviderError, ProviderResult, Providers, Reply, Speech, Stop, Usage,
};
use platform::Db;
use platform::http::BoxFuture;
use platform::session::SessionKeys;
use retail_server::seed::{self, Seeded};
use serde_json::{Value, json};
use uuid::Uuid;

const EMAIL: &str = "owner@assistant.test";
const PASSWORD: &str = "owner-password-123";
const PIN: &str = "4821";

/// Что служба получила от сервера учёта.
#[derive(Clone)]
struct Seen {
    model: String,
    base_url: Option<String>,
    system: String,
    ask: Ask,
}

/// Служба-заглушка: ответы по порядку; кончились — «Готово».
#[derive(Clone, Default)]
struct Script {
    replies: Arc<Mutex<VecDeque<ProviderResult<Reply>>>>,
    seen: Arc<Mutex<Vec<Seen>>>,
}

fn reply(parts: Vec<Part>, stop: Stop) -> Reply {
    Reply {
        parts,
        stop,
        usage: Usage {
            input: 1_000,
            output: 100,
            ..Usage::default()
        },
        model: "test-model".into(),
    }
}

impl Script {
    fn says(&self, text: &str) -> &Self {
        let part = Part::Text { text: text.into() };
        self.replies
            .lock()
            .unwrap()
            .push_back(Ok(reply(vec![part], Stop::Done)));
        self
    }

    fn calls(&self, name: &str, input: Value) -> &Self {
        let part = Part::Call {
            id: Uuid::now_v7().to_string(),
            name: name.into(),
            input,
        };
        self.replies
            .lock()
            .unwrap()
            .push_back(Ok(reply(vec![part], Stop::Tools)));
        self
    }

    fn fails(&self) -> &Self {
        let e = ProviderError::Busy("test".into());
        self.replies.lock().unwrap().push_back(Err(e));
        self
    }

    fn seen(&self) -> Vec<Seen> {
        self.seen.lock().unwrap().clone()
    }

    /// Итог последнего выполненного инструмента, как его увидел ИИ.
    fn outcome(&self) -> (String, bool) {
        let seen = self.seen();
        let turn = seen.last().unwrap().ask.turns.last().unwrap().clone();
        match turn.parts.last().unwrap() {
            Part::Outcome { output, error, .. } => (output.clone(), *error),
            p => panic!("не итог инструмента: {p:?}"),
        }
    }

    fn assistant(&self) -> Assistant {
        let mut p = Providers::default();
        p.chat.insert("test", Arc::new(self.clone()));
        p.speech.insert("test", Arc::new(self.clone()));
        Assistant {
            gate: Arc::new(Central::new(p)),
        }
    }

    fn app(&self, db: &Db) -> Router {
        let keys = SessionKeys::new(b"test-secret-test-secret-test-secret!".to_vec(), 12);
        retail_server::app_with_assistant(retail_server::state(db.clone(), keys), self.assistant())
    }
}

impl Provider for Script {
    fn ask<'a>(
        &'a self,
        cfg: &'a TaskConfig,
        _: &'a str,
        system: &'a str,
        ask: &'a Ask,
    ) -> BoxFuture<'a, ProviderResult<Reply>> {
        self.seen.lock().unwrap().push(Seen {
            model: cfg.model.clone(),
            base_url: cfg.base_url.clone(),
            system: system.into(),
            ask: ask.clone(),
        });
        let next = self.replies.lock().unwrap().pop_front();
        Box::pin(async move {
            next.unwrap_or_else(|| {
                let text = "Готово".into();
                Ok(reply(vec![Part::Text { text }], Stop::Done))
            })
        })
    }
}

impl Speech for Script {
    fn text<'a>(&'a self, _: &'a TaskConfig, _: &'a str, _: &'a [u8]) -> BoxFuture<'a, ProviderResult<String>> {
        Box::pin(async { Ok("сколько туфель".into()) })
    }
}

async fn set(db: &Db, key: &str, value: Value) {
    let mut tx = db.system_tx().await.unwrap();
    config::set(&mut tx, key, &value).await.unwrap();
    tx.commit().await.unwrap();
}

/// Все задачи — на заглушку: 1000 токенов на входе и 100 на выходе стоят 1 цент.
async fn connect(db: &Db) {
    let task = json!({
        "provider": "test", "model": "test-model", "key_env": "",
        "prices": { "test-model": { "input": 8000, "output": 20000, "cache_read": 0, "cache_write": 0 } }
    });
    set(db, "chat", task.clone()).await;
    set(db, "receipt", task).await;
    set(db, "speech", json!({ "enabled": true, "provider": "test" })).await;
}

struct World {
    t: TestDb,
    app: Router,
    ai: Script,
    s: Seeded,
    owner: String,
    device: String,
}

async fn world() -> World {
    let t = TestDb::new().await;
    let ai = Script::default();
    connect(&t.db).await;
    let app = ai.app(&t.db);
    let s = seed::demo(&t.db, "Демо", EMAIL, PASSWORD).await.unwrap();
    let o = s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap();
    let (device, owner) = sign_in(&app, EMAIL, PASSWORD, o.user_id, &o.temporary_pin, PIN).await;
    World {
        t,
        app,
        ai,
        s,
        owner,
        device,
    }
}

impl World {
    async fn login(&self, role: RoleCode) -> String {
        let u = self.s.users.iter().find(|u| u.role == role).unwrap();
        sign_in(&self.app, EMAIL, PASSWORD, u.user_id, &u.temporary_pin, "7319")
            .await
            .1
    }

    async fn dialog(&self, auth: &str, kind: &str) -> String {
        let r = post(&self.app, auth, "dialogs", json!({ "kind": kind })).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body["id"].as_str().unwrap().to_owned()
    }

    /// Вопрос и готовый ответ.
    async fn ask(&self, auth: &str, dialog: &str, text: &str) -> Value {
        let path = format!("dialogs/{dialog}/messages");
        let r = post(&self.app, auth, &path, json!({ "text": text, "files": [] })).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        answer(&self.app, auth, dialog).await
    }
}

async fn answer(app: &Router, auth: &str, dialog: &str) -> Value {
    for _ in 0..200 {
        let d = get(app, auth, &format!("dialogs/{dialog}")).await.body;
        let last = d["messages"].as_array().unwrap().last().unwrap().clone();
        if last["state"] != "pending" {
            return last;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    panic!("ответа нет");
}

async fn post(app: &Router, auth: &str, path: &str, body: Value) -> Resp {
    let path = if path.starts_with('/') {
        path.to_owned()
    } else {
        format!("/api/v1/assistant/{path}")
    };
    call(app, "POST", &path, &[("authorization", auth)], Some(body)).await
}

async fn get(app: &Router, auth: &str, path: &str) -> Resp {
    let path = if path.starts_with('/') {
        path.to_owned()
    } else {
        format!("/api/v1/assistant/{path}")
    };
    call(app, "GET", &path, &[("authorization", auth)], None).await
}

async fn count(t: &TestDb, sql: &str) -> i64 {
    sqlx::query_scalar(sql).fetch_one(&t.owner).await.unwrap()
}

fn line(article: &str, sizes: &str, doubt: &str) -> Value {
    json!({ "article": article, "name": format!("Туфли {article}"), "category": "Обувь", "product_type": "Туфли",
            "sizes": sizes, "cost": "10000", "doubt": doubt })
}

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n0000";

/// Фото накладной → черновик приёмки: цена новых товаров — закупочная с наценкой, сомнительная строка подсвечена и
/// снимается правкой или «проверено», ничего не проведено; дополнить можно только черновик этого диалога.
#[tokio::test]
async fn invoice_photo_becomes_a_receipt_draft_with_doubts() {
    let w = world().await;
    let d = w.dialog(&w.owner, "receipt").await;
    let f = call_raw(
        &w.app,
        "POST",
        "/api/v1/assistant/files?q=1.png",
        &w.owner,
        "image/png",
        PNG.to_vec(),
    )
    .await;
    assert_eq!(f.status, StatusCode::OK, "{:?}", f.body);

    let lines = json!([
        line("AB-1", "36, 37 ×2", ""),
        line("AB-2", "38", "размер неразборчив"),
        line("AB-3", "39", "цена смазана"),
    ]);
    w.ai.calls(
        "create_receipt_draft",
        json!({ "supplier": "ТОО Нет такого", "supplier_doc_no": "77", "markup_percent": 100, "lines": lines }),
    )
    .says("Черновик готов, проверьте две строки.\n[[Открыть список|Добавить страницу]]");
    let r = post(
        &w.app,
        &w.owner,
        &format!("dialogs/{d}/messages"),
        json!({ "text": "", "files": [f.body] }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let a = answer(&w.app, &w.owner, &d).await;
    assert_eq!(a["state"], "done", "{a}");
    assert_eq!(a["text"], "Черновик готов, проверьте две строки.");
    assert_eq!(a["options"], json!(["Открыть список", "Добавить страницу"]));
    let card = &a["cards"][0];
    assert_eq!(card["kind"], "receipt");

    // ИИ получил само фото и инструкцию для накладной.
    let first = w.ai.seen()[0].clone();
    assert!(matches!(&first.ask.turns[0].parts[0], Part::File { mime, .. } if mime == "image/png"));
    assert!(first.system.contains("Приёмка по фото накладной"));

    let path = format!("/api/v1/stock/documents/{}", card["id"].as_str().unwrap());
    let doc = get(&w.app, &w.owner, &path).await.body;
    assert_eq!(doc["status"], "draft");
    assert_eq!(doc["total_qty"], 5);
    assert_eq!(doc["supplier_doc_no"], "77");
    assert!(doc["comment"].as_str().unwrap().contains("ТОО Нет такого"));
    let lines = doc["lines"].as_array().unwrap().clone();
    assert!(
        lines.iter().all(|l| l["sale_price"] == 2_000_000),
        "наценка 100 %: {lines:?}"
    );
    let doubts = |doc: &Value| -> Vec<String> {
        doc["lines"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|l| l["doubt"].as_str().map(str::to_owned))
            .collect()
    };
    assert_eq!(doubts(&doc), ["размер неразборчив", "цена смазана"]);
    assert_eq!(count(&w.t, "SELECT count(*) FROM stock_moves").await, 0);
    let source: String = sqlx::query_scalar("SELECT source FROM documents")
        .fetch_one(&w.t.owner)
        .await
        .unwrap();
    assert_eq!(source, "photo_ai");

    // «Проверено» у одной строки, правка другой — подсветки больше нет.
    let of = |article: &str| lines.iter().find(|l| l["article"] == article).unwrap()["sku_id"].clone();
    let receipt = format!("/api/v1/stock/receipts/{}", card["id"].as_str().unwrap());
    let r = post(
        &w.app,
        &w.owner,
        &format!("{receipt}/checked"),
        json!({ "sku_ids": [of("AB-2")] }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(doubts(&r.body), ["цена смазана"]);
    let changed: Vec<Value> = lines
        .iter()
        .map(|l| {
            let cost = if l["article"] == "AB-3" {
                json!(1_100_000)
            } else {
                l["unit_cost"].clone()
            };
            json!({ "sku_id": l["sku_id"], "qty": l["qty"], "unit_cost": cost, "sale_price": l["sale_price"],
                    "photo_file_ids": [] })
        })
        .collect();
    let body = json!({ "version": r.body["version"], "doc_date": doc["doc_date"], "lines": changed });
    let r = post(&w.app, &w.owner, &receipt, body).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert!(doubts(&r.body).is_empty());

    // Чужой черновик (не из этого диалога) дополнить нельзя; в этом — можно.
    let other = post(
        &w.app,
        &w.owner,
        "/api/v1/stock/receipts",
        json!({ "doc_date": "2026-12-02", "lines": [] }),
    )
    .await;
    let add = json!([line("AB-4", "36", "")]);
    w.ai.calls(
        "create_receipt_draft",
        json!({ "document_id": other.body["id"], "markup_percent": 50, "lines": add }),
    );
    w.ask(&w.owner, &d, "Добавь туда").await;
    assert!(w.ai.outcome().1);
    w.ai.calls(
        "create_receipt_draft",
        json!({ "document_id": card["id"], "markup_percent": 50, "lines": add }),
    );
    let a = w.ask(&w.owner, &d, "Добавь в этот").await;
    assert_eq!(a["cards"][0]["id"], card["id"]);
    assert_eq!(get(&w.app, &w.owner, &path).await.body["total_qty"], 6);

    // Строка с ошибкой: ничего не создаётся, ИИ видит, что исправить.
    let mut bad = line("AB-5", "36", "");
    bad["category"] = json!("Нет такой");
    w.ai.calls("create_receipt_draft", json!({ "markup_percent": 50, "lines": [bad] }));
    let a = w.ask(&w.owner, &d, "Ещё одну").await;
    assert!(a["cards"].as_array().is_none_or(Vec::is_empty));
    let (out, _) = w.ai.outcome();
    assert!(out.contains("\"created\":false") && out.contains("AB-5"), "{out}");
    assert_eq!(count(&w.t, "SELECT count(*) FROM documents").await, 2);
    w.t.drop().await;
}

/// Помощник не выходит за права сотрудника: чего нет в правах, того нет среди инструментов, и названный всё равно
/// инструмент не выполняется; инструментов «провести», «удалить», «оплатить» нет ни у кого.
#[tokio::test]
async fn assistant_never_exceeds_the_role() {
    let w = world().await;
    let seller = w.login(RoleCode::Seller).await;
    let names = |w: &World| -> Vec<String> {
        w.ai.seen()
            .last()
            .unwrap()
            .ask
            .tools
            .iter()
            .map(|t| t.name.clone())
            .collect()
    };

    let d = w.dialog(&w.owner, "chat").await;
    w.ask(&w.owner, &d, "Что умеешь?").await;
    let all = names(&w);
    assert!(all.contains(&"create_receipt_draft".to_owned()) && all.contains(&"shifts".to_owned()));
    for word in ["post", "delete", "pay", "unpost", "update", "price"] {
        assert!(!all.iter().any(|n| n.contains(word)), "{all:?}");
    }

    let granted = get(&w.app, &seller, "/api/v1/auth/me").await.body.to_string();
    let d = w.dialog(&seller, "chat").await;
    let before = count(&w.t, "SELECT count(*) FROM documents").await;
    w.ai.calls("shifts", json!({}));
    w.ask(&seller, &d, "Сколько в кассе?").await;
    let mine = names(&w);
    for (tool, permission) in [
        ("create_receipt_draft", "stock.receipt.draft"),
        ("create_writeoff_draft", "stock.writeoff.draft"),
        ("shifts", "money.cash.view"),
        ("sales", "sales.receipts.view"),
    ] {
        assert_eq!(
            mine.iter().any(|n| n == tool),
            granted.contains(permission),
            "{tool}: {mine:?}"
        );
    }
    assert!(!mine.contains(&"shifts".to_owned()));
    let (text, error) = w.ai.outcome();
    assert!(error, "{text}");
    w.ai.calls("post_document", json!({ "id": Uuid::now_v7() }));
    w.ask(&seller, &d, "Проведи").await;
    assert!(w.ai.outcome().1);
    assert_eq!(count(&w.t, "SELECT count(*) FROM documents").await, before);
    // Диалог «Новая приёмка» — только с правом на черновик приёмки.
    sqlx::query("DELETE FROM role_permissions WHERE permission = 'stock.receipt.draft' AND role_id = (SELECT id FROM roles WHERE code = 'seller')")
        .execute(&w.t.owner)
        .await
        .unwrap();
    let r = post(&w.app, &seller, "dialogs", json!({ "kind": "receipt" })).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);

    // Чужой диалог: владелец читает, но не пишет; продавец чужого не видит.
    let theirs = get(&w.app, &w.owner, &format!("dialogs/{d}")).await;
    assert_eq!(theirs.body["mine"], false);
    let r = post(
        &w.app,
        &w.owner,
        &format!("dialogs/{d}/messages"),
        json!({ "text": "я" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    let o = w.dialog(&w.owner, "chat").await;
    assert_eq!(
        get(&w.app, &seller, &format!("dialogs/{o}")).await.status,
        StatusCode::NOT_FOUND
    );
    assert!(
        get(&w.app, &seller, "dialogs")
            .await
            .body
            .as_array()
            .unwrap()
            .iter()
            .all(|x| x["author"].is_null())
    );

    // Выключили черновики и вопросы о данных — остаются только инструкции.
    let mut s = get(&w.app, &w.owner, "settings").await.body["settings"].clone();
    assert_eq!(
        post(&w.app, &seller, "settings", s.clone()).await.status,
        StatusCode::FORBIDDEN
    );
    s["drafts_enabled"] = json!(false);
    s["data_enabled"] = json!(false);
    assert_eq!(
        post(&w.app, &w.owner, "settings", s).await.status,
        StatusCode::NO_CONTENT
    );
    w.ask(&w.owner, &o, "Остатки?").await;
    assert_eq!(names(&w), ["search_help"]);
    w.t.drop().await;
}

/// 546: валовая прибыль у «Помощника» — та же, что на «Главной»: доставка списанной пары входит в себестоимость.
/// 535: номера уходят так, как их видит сотрудник («2-1», а не 2000001).
#[tokio::test]
async fn assistant_profit_is_the_same_as_on_home() {
    let w = world().await;
    let ok = async |path: &str, body: Value| {
        let r = post(&w.app, &w.owner, path, body).await;
        assert!(r.status.is_success(), "{path}: {:?}", r.body);
        r.body
    };
    let pick = |list: &Value, key: &str, val: &str| -> Value {
        let found = list.as_array().unwrap().iter().find(|x| x[key] == val);
        found.unwrap().clone()
    };
    let refs = get(&w.app, &w.owner, "/api/v1/catalog/references").await.body;
    let home = async || get(&w.app, &w.owner, "/api/v1/home").await.body;
    let today = home().await["span"]["to"].clone();
    let size = pick(&pick(&refs["size_scales"], "name", "Обувь RU")["values"], "label", "37");
    let pin = json!({ "by": "pin", "pin": PIN });
    let doc = ok("/api/v1/stock/receipts", json!({ "doc_date": today, "lines": [] })).await;
    let path = format!("/api/v1/stock/receipts/{}", doc["id"].as_str().unwrap());
    let goods = ok(
        &format!("{path}/products"),
        json!({ "version": doc["version"], "name": "Туфли", "article": "T-1", "type_name": "Туфли",
            "category_id": pick(&refs["categories"], "name", "Обувь")["id"], "gender": "", "season": "",
            "unit_cost": 1_200_000, "sale_price": 2_400_000, "sizes": [{ "size_value_id": size["id"], "qty": 4 }] }),
    )
    .await;
    ok(&format!("{path}/post"), json!({ "confirmation": pin })).await;
    let sku = goods["lines"][0]["sku_id"].clone();
    ok("/api/v1/pos/shifts/open", json!({ "cash_start": 0 })).await;
    ok(
        "/api/v1/pos/checks",
        json!({ "id": Uuid::now_v7(), "lines": [{ "sku_id": sku, "qty": 1 }],
            "payments": [{ "method": "card", "amount": 2_400_000, "cash_given": null }] }),
    )
    .await;
    let reasons = refs["reasons"].as_array().unwrap();
    let reason = reasons
        .iter()
        .find(|r| r["operation"] == "writeoff" && r["name"] != "другое")
        .unwrap();
    let off = ok(
        "/api/v1/stock/writeoffs",
        json!({ "doc_date": today, "lines": [{ "sku_id": sku, "qty": 1, "reason_id": reason["id"] }] }),
    )
    .await;
    ok(
        &format!("/api/v1/stock/writeoffs/{}/post", off["id"].as_str().unwrap()),
        json!({ "confirmation": pin }),
    )
    .await;
    // Доставка 4 000 ₸ на 4 пары, когда одну уже продали, а другую списали.
    let money = get(&w.app, &w.owner, "/api/v1/money/expenses").await.body;
    ok(
        "/api/v1/money/expenses",
        json!({ "id": Uuid::now_v7(), "category_id": pick(&money["categories"], "name", "Доставка")["id"],
            "amount": 400_000, "date": today, "method": "bank", "receipt_id": doc["id"], "confirmation": null }),
    )
    .await;
    sqlx::query("UPDATE shifts SET number = 2000001")
        .execute(&w.t.owner)
        .await
        .unwrap();

    let d = w.dialog(&w.owner, "chat").await;
    w.ai.calls("sales", json!({ "days": 1 }));
    w.ask(&w.owner, &d, "Какая прибыль за сегодня?").await;
    let (text, error) = w.ai.outcome();
    assert!(!error, "{text}");
    let said: Value = serde_json::from_str(&text).unwrap();
    // 24 000 − 12 000 − по 1 000 доставки проданной и списанной пары.
    assert_eq!(
        (&said["gross_profit"], &said["delivery_in_cost"]),
        (&json!("10000"), &json!("2000")),
        "{said}"
    );
    let home = home().await;
    assert_eq!(home["profit"]["gross"]["value"], 1_000_000, "{home}");

    // Продавец видит только свои чеки — модели об этом сказано, иначе она отвечала бы «0 чеков» о других (замечание 636).
    assert_eq!(said["access"], "all receipts of the store");
    let seller = w.login(RoleCode::Seller).await;
    let own = w.dialog(&seller, "chat").await;
    w.ai.calls("sales", json!({ "days": 1 }));
    w.ask(&seller, &own, "Сколько продал владелец?").await;
    let (text, _) = w.ai.outcome();
    let said: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(said["sales_count"], 0, "{said}");
    assert!(
        said["access"].as_str().unwrap().starts_with("ONLY this employee"),
        "{said}"
    );

    w.ai.calls("shifts", json!({}));
    w.ask(&w.owner, &d, "Какая смена?").await;
    let (text, _) = w.ai.outcome();
    assert!(text.contains("\"2\u{2011}1\"") && !text.contains("2000001"), "{text}");
    w.t.drop().await;
}

/// Личные данные: телефон покупателя и имена людей к ИИ не уходят, в диалоге у сотрудника текст цел.
#[tokio::test]
async fn phones_and_names_do_not_leave_the_store() {
    let w = world().await;
    let d = w.dialog(&w.owner, "chat").await;
    w.ask(&w.owner, &d, "Покупатель +7 701 234-56-78 хочет вернуть").await;
    let sent = serde_json::to_string(&w.ai.seen().last().unwrap().ask).unwrap();
    assert!(!sent.contains("234") && sent.contains("•••"), "{sent}");
    let name: String =
        sqlx::query_scalar("SELECT first_name FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'owner'")
            .fetch_one(&w.t.owner)
            .await
            .unwrap();
    assert!(!sent.contains(&name), "{sent}");
    let shown = get(&w.app, &w.owner, &format!("dialogs/{d}")).await.body;
    assert!(shown["messages"][0]["text"].as_str().unwrap().contains("234-56-78"));
    assert_eq!(shown["title"], "Покупатель +7 701 234-56-78 хочет вернуть");
    w.t.drop().await;
}

/// Пределы: месячный — на сервере учёта, с одним уведомлением о пороге и одним об исчерпании; дневной — на сотрудника,
/// владельца не касается.
#[tokio::test]
async fn month_and_day_limits_stop_the_assistant() {
    let w = world().await;
    // Ответ заглушки стоит цент: порог 80 % — четвёртый ответ, предел — пятый.
    set(&w.t.db, "limits", json!({ "month_cents": 5 })).await;
    let d = w.dialog(&w.owner, "chat").await;
    for _ in 0..3 {
        assert_eq!(w.ask(&w.owner, &d, "?").await["state"], "done");
    }
    let budget = "SELECT count(*) FROM notifications WHERE event = 'assistant.budget'";
    assert_eq!(count(&w.t, budget).await, 0);
    w.ask(&w.owner, &d, "?").await;
    assert_eq!(count(&w.t, budget).await, 1);
    w.ask(&w.owner, &d, "?").await;
    assert_eq!(count(&w.t, budget).await, 2);
    let calls = w.ai.seen().len();
    let a = w.ask(&w.owner, &d, "?").await;
    assert_eq!(a["state"], "failed");
    assert!(a["text"].as_str().unwrap().contains("Месячный предел"), "{a}");
    assert_eq!(w.ai.seen().len(), calls, "после предела к ИИ не обращаемся");
    let st = get(&w.app, &w.owner, "state").await.body;
    assert_eq!((&st["month_over"], &st["limit_today"]), (&json!(true), &Value::Null));
    let v = get(&w.app, &w.owner, "settings").await.body;
    assert_eq!(
        (&v["budget"]["spent_cents"], &v["budget"]["limit_cents"]),
        (&json!(5), &json!(5))
    );

    // Свой предел магазина важнее общего.
    let own = json!({ "month_cents": 5, "stores": { w.s.tenant_id.to_string(): 1000 } });
    set(&w.t.db, "limits", own).await;
    assert_eq!(w.ask(&w.owner, &d, "?").await["state"], "done");

    let mut s = v["settings"].clone();
    s["limit_per_user_day"] = json!(1);
    s["on_limit"] = json!("ask_owner");
    post(&w.app, &w.owner, "settings", s).await;
    let seller = w.login(RoleCode::Seller).await;
    let d = w.dialog(&seller, "chat").await;
    assert_eq!(w.ask(&seller, &d, "Раз").await["state"], "done");
    for _ in 0..2 {
        let r = post(
            &w.app,
            &seller,
            &format!("dialogs/{d}/messages"),
            json!({ "text": "Два" }),
        )
        .await;
        assert_eq!(r.status, StatusCode::TOO_MANY_REQUESTS, "{:?}", r.body);
    }
    let asks = "SELECT count(*) FROM notifications WHERE event = 'assistant.asks_limit'";
    assert_eq!(count(&w.t, asks).await, 1, "владельцу — одно уведомление");
    w.t.drop().await;
}

/// Модель, адрес и инструкция меняются настройкой сервера и действуют со следующего вопроса; без ключа или без ответа
/// службы сотрудник видит понятный текст, негодная настройка не сохраняется.
#[tokio::test]
async fn model_is_changed_on_the_server_without_a_new_build() {
    let w = world().await;
    let d = w.dialog(&w.owner, "chat").await;
    w.ask(&w.owner, &d, "Раз").await;
    assert_eq!(w.ai.seen()[0].model, "test-model");
    set(
        &w.t.db,
        "chat",
        json!({ "provider": "test", "key_env": "", "model": "own-model", "base_url": "https://ai.example",
                "instructions": "Свои правила" }),
    )
    .await;
    w.ask(&w.owner, &d, "Два").await;
    let s = w.ai.seen()[1].clone();
    assert_eq!(
        (s.model.as_str(), s.base_url.as_deref(), s.system.as_str()),
        ("own-model", Some("https://ai.example"), "Свои правила")
    );
    // Прошлый вопрос и ответ — в новом запросе.
    assert_eq!(s.ask.turns.len(), 3);

    // Голос: по умолчанию выключен (решение 183), включается адресом своего сервера.
    assert_eq!(get(&w.app, &w.owner, "state").await.body["speech"], true);
    set(&w.t.db, "speech", json!({})).await;
    assert_eq!(get(&w.app, &w.owner, "state").await.body["speech"], false);
    let mut tx = w.t.db.system_tx().await.unwrap();
    let no_address = config::set(&mut tx, "speech", &json!({ "enabled": true })).await;
    assert!(no_address.is_err());
    tx.commit().await.unwrap();
    set(&w.t.db, "speech", json!({ "enabled": true, "base_url": "http://own" })).await;
    assert_eq!(get(&w.app, &w.owner, "state").await.body["speech"], true);

    w.ai.fails();
    let a = w.ask(&w.owner, &d, "Три").await;
    assert_eq!(a["state"], "failed");
    assert!(a["text"].as_str().unwrap().contains("перегружен"), "{a}");

    let mut tx = w.t.db.system_tx().await.unwrap();
    assert!(config::set(&mut tx, "chat", &json!({ "modle": "x" })).await.is_err());
    assert!(config::set(&mut tx, "нет", &json!({})).await.is_err());
    drop(tx);
    set(
        &w.t.db,
        "chat",
        json!({ "provider": "test", "key_env": "RETAIL_TEST_NO_SUCH_KEY" }),
    )
    .await;
    let st = get(&w.app, &w.owner, "state").await.body;
    assert_eq!(st["ready"], false);
    let a = w.ask(&w.owner, &d, "Четыре").await;
    assert!(a["text"].as_str().unwrap().contains("не подключён"), "{a}");
    w.t.drop().await;
}

fn wav(seconds: usize) -> Vec<u8> {
    let mut v = b"RIFF\0\0\0\0WAVEfmt ".to_vec();
    v.extend([16, 0, 0, 0, 1, 0, 1, 0]);
    v.extend(16_000_u32.to_le_bytes());
    v.extend(32_000_u32.to_le_bytes());
    v.extend([2, 0, 16, 0]);
    v.extend(b"data\0\0\0\0");
    v.resize(44 + seconds * 32_000, 0);
    v
}

/// Подключения сервера ПК: `retail.node = 'local'` — свой счёт номеров.
async fn local_pool(local: &TestDb) -> Db {
    let name: String = sqlx::query_scalar("SELECT current_database()")
        .fetch_one(&local.owner)
        .await
        .unwrap();
    let base: sqlx::postgres::PgConnectOptions = std::env::var("TEST_APP_DATABASE_URL").unwrap().parse().unwrap();
    let opts = base.database(&name).options([("retail.node", "local")]);
    Db::from_pool(sqlx::PgPool::connect_with(opts).await.unwrap())
}

/// ПК: ИИ, речь и ответы поддержки — через сервер учёта; документ создаётся на ПК; без связи — понятный отказ.
#[tokio::test]
async fn store_computer_reaches_the_ai_only_through_the_server() {
    let w = world().await;
    let served = w.app.clone();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, served).await.unwrap() });

    let local_db = TestDb::new().await;
    let file = std::env::temp_dir().join(format!("net-{}.json", Uuid::now_v7()));
    let net = module_sync::net::Net::open(&file);
    let keys = SessionKeys::new(b"local-secret-local-secret-local-secret".to_vec(), 12);
    let state = retail_server::state(local_pool(&local_db).await, keys);
    let pc = retail_server::local_app(state, &[], local_db.owner.clone(), net.clone());
    let r = call(
        &pc,
        "POST",
        "/api/v1/sync/local/bootstrap",
        &[],
        Some(json!({ "upstream": upstream, "device_token": w.device })),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let owner = w.s.users.iter().find(|u| u.role == RoleCode::Owner).unwrap().user_id;
    let l = call(
        &pc,
        "POST",
        "/api/v1/auth/login/pin",
        &[("x-device-token", &w.device)],
        Some(json!({ "user_id": owner, "pin": PIN })),
    )
    .await;
    let auth = common::bearer(l.body["session_token"].as_str().unwrap());

    let d = post(&pc, &auth, "dialogs", json!({ "kind": "receipt" })).await.body["id"]
        .as_str()
        .unwrap()
        .to_owned();
    w.ai.calls(
        "create_receipt_draft",
        json!({ "markup_percent": 100, "lines": [line("PC-1", "37", "")] }),
    );
    let r = post(
        &pc,
        &auth,
        &format!("dialogs/{d}/messages"),
        json!({ "text": "Наценка 100" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let a = answer(&pc, &auth, &d).await;
    assert_eq!(a["cards"][0]["kind"], "receipt", "{a}");
    assert_eq!(count(&local_db, "SELECT count(*) FROM documents").await, 1);
    assert_eq!(count(&w.t, "SELECT count(*) FROM documents").await, 0);
    assert_eq!(count(&w.t, "SELECT count(*) FROM ai_spend").await, 1);
    assert_eq!(count(&local_db, "SELECT count(*) FROM ai_spend").await, 0);

    let s = call_raw(&pc, "POST", "/api/v1/assistant/speech", &auth, "audio/wav", wav(2)).await;
    assert_eq!(s.body["text"], "сколько туфель", "{:?}", s.body);
    let s = call_raw(&pc, "POST", "/api/v1/assistant/speech", &auth, "audio/wav", vec![1; 99]).await;
    assert_eq!(s.status, StatusCode::UNPROCESSABLE_ENTITY);

    // Обращение, созданное на ПК; ответ поддержки на сервере — ПК забирает его один раз и уведомляет автора.
    let ticket = post(
        &pc,
        &auth,
        "tickets",
        json!({ "kind": "bug", "body": "Не печатает. Совсем" }),
    )
    .await
    .body;
    // Свой счёт номеров у каждого компьютера: «1‑1» (ADR-0063).
    assert_eq!(ticket["row"]["number"], 1_000_001, "{ticket}");
    for (q, found) in [("1-1", 1), ("1", 1), ("2-1", 0)] {
        let l = get(&pc, &auth, &format!("tickets?q={q}")).await.body;
        assert_eq!(l["count"], found, "{q}: {l}");
    }
    let up = module_sync::local::upstream_of(&local_db.owner, &net)
        .await
        .unwrap()
        .unwrap();
    // Обмен в этом тесте не запущен: обращение переносится на сервер напрямую.
    for table in ["tickets", "ticket_messages"] {
        let rows: Vec<Value> = sqlx::query_scalar(&format!("SELECT to_jsonb(x) FROM {table} x"))
            .fetch_all(&local_db.owner)
            .await
            .unwrap();
        for r in rows {
            sqlx::query(&format!(
                "INSERT INTO {table} SELECT * FROM jsonb_populate_record(NULL::{table}, $1)"
            ))
            .bind(r)
            .execute(&w.t.owner)
            .await
            .unwrap();
        }
    }
    drop(up);
    sqlx::query(
        "INSERT INTO ticket_messages (id, tenant_id, ticket_id, author, body, status)
         SELECT $1, tenant_id, id, 'support', 'Проверьте кабель', 'in_progress' FROM tickets",
    )
    .bind(Uuid::now_v7())
    .execute(&w.t.owner)
    .await
    .unwrap();
    let relay = retail_server::relay::Relay::assistant(local_db.owner.clone(), net.clone());
    let pull = || module_assistant::tickets::pull_support(&local_db.db, relay.gate.as_ref(), w.s.tenant_id);
    assert_eq!(pull().await.unwrap(), 1);
    assert_eq!(pull().await.unwrap(), 0);
    let v = get(
        &pc,
        &auth,
        &format!("tickets/{}", ticket["row"]["id"].as_str().unwrap()),
    )
    .await
    .body;
    assert_eq!(v["row"]["status"], "in_progress");
    assert_eq!(v["messages"][1]["body"], "Проверьте кабель");
    let note = "SELECT count(*) FROM notifications WHERE event = 'assistant.ticket_reply'";
    assert_eq!(count(&local_db, note).await, 1);
    // Ответ раньше принёс обмен между компьютерами: забирать нечего, а уведомить надо — и один раз (замечание 627).
    sqlx::query(
        "INSERT INTO ticket_messages (id, tenant_id, ticket_id, author, body)
         SELECT $1, tenant_id, id, 'support', 'Замените кабель' FROM tickets",
    )
    .bind(Uuid::now_v7())
    .execute(&local_db.owner)
    .await
    .unwrap();
    assert_eq!(pull().await.unwrap(), 0);
    assert_eq!(pull().await.unwrap(), 0);
    assert_eq!(count(&local_db, note).await, 2);

    // Связи нет: состояние «без связи», вопрос получает понятный отказ, инструкции открываются.
    server.abort();
    let _ = server.await;
    let st = get(&pc, &auth, "state").await.body;
    assert_eq!((&st["offline"], &st["ready"]), (&json!(true), &json!(false)));
    let r = post(
        &pc,
        &auth,
        &format!("dialogs/{d}/messages"),
        json!({ "text": "Есть кто?" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK);
    let a = answer(&pc, &auth, &d).await;
    assert!(a["text"].as_str().unwrap().contains("Нет связи"), "{a}");
    assert_eq!(get(&pc, &auth, "kb").await.status, StatusCode::OK);
    std::fs::remove_file(file).ok();
    local_db.drop().await;
    w.t.drop().await;
}

/// База знаний: поиск, своя версия статьи программы и возврат исходной, статья магазина, голоса, права.
#[tokio::test]
async fn knowledge_base_is_read_by_all_and_edited_by_permission() {
    let w = world().await;
    let seller = w.login(RoleCode::Seller).await;
    let kb = get(&w.app, &seller, "kb?q=%D0%B2%D0%BE%D0%B7%D0%B2%D1%80%D0%B0%D1%82")
        .await
        .body;
    assert_eq!(kb["articles"][0]["key"], "return", "{kb}");
    assert_eq!(kb["can_edit"], false);
    assert_eq!(kb["sections"].as_array().unwrap().len(), 8);
    let input = json!({ "section": "sales", "title": "Возврат у нас", "body_md": "Только со старшим продавцом.",
                        "video_url": null });
    assert_eq!(
        post(&w.app, &seller, "kb/return", input.clone()).await.status,
        StatusCode::FORBIDDEN
    );

    let a = post(&w.app, &w.owner, "kb/return", input.clone()).await;
    assert_eq!(
        (&a.body["title"], &a.body["restorable"]),
        (&json!("Возврат у нас"), &json!(true)),
        "{:?}",
        a.body
    );
    // Помощник отвечает уже по версии магазина.
    let d = w.dialog(&seller, "chat").await;
    w.ai.calls("search_help", json!({ "query": "возврат" }));
    let m = w.ask(&seller, &d, "Как вернуть?").await;
    assert!(w.ai.outcome().0.contains("старшим продавцом"));
    assert_eq!(m["sources"][0]["id"], "return");
    assert_eq!(
        post(&w.app, &w.owner, "kb/return/delete", json!({})).await.status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(get(&w.app, &seller, "kb/return").await.body["own"], false);

    let own = post(&w.app, &w.owner, "kb", input.clone()).await.body;
    let key = own["key"].as_str().unwrap();
    post(&w.app, &seller, &format!("kb/{key}/vote"), json!({ "helpful": true })).await;
    post(&w.app, &seller, &format!("kb/{key}/vote"), json!({ "helpful": false })).await;
    let a = get(&w.app, &seller, &format!("kb/{key}")).await.body;
    assert_eq!(
        (&a["helpful_yes"], &a["helpful_no"], &a["my_vote"]),
        (&json!(0), &json!(1), &json!(false))
    );
    let mut bad = input;
    bad["video_url"] = json!("javascript:alert(1)");
    assert_eq!(
        post(&w.app, &w.owner, "kb", bad).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        post(&w.app, &w.owner, &format!("kb/{key}/delete"), json!({}))
            .await
            .status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        get(&w.app, &seller, &format!("kb/{key}")).await.status,
        StatusCode::NOT_FOUND
    );
    w.t.drop().await;
}

type BotCalls = Arc<Mutex<Vec<(String, Value)>>>;

/// Bot API Telegram: запоминает вызовы, на `sendMessage` отвечает номером сообщения.
async fn bot() -> (String, BotCalls, Arc<Mutex<Vec<Value>>>) {
    let calls = BotCalls::default();
    let updates: Arc<Mutex<Vec<Value>>> = Arc::default();
    let (log, queue) = (calls.clone(), updates.clone());
    let app = Router::new().route(
        "/{bot}/{method}",
        axum::routing::post(
            async move |axum::extract::Path((_, method)): axum::extract::Path<(String, String)>,
                        axum::Json(b): axum::Json<Value>| {
                let mut log = log.lock().unwrap();
                log.push((method.clone(), b));
                let result = match method.as_str() {
                    "getUpdates" => Value::Array(std::mem::take(&mut *queue.lock().unwrap())),
                    "sendMessage" => json!({ "message_id": 1000 + log.len() }),
                    _ => json!(true),
                };
                axum::Json(json!({ "ok": true, "result": result }))
            },
        ),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (base, calls, updates)
}

/// Обращение сотрудника уходит в привязанный чат поддержки один раз; ответ на сообщение и кнопка статуса возвращаются
/// в обращение; посторонний чат ничего изменить не может.
#[tokio::test]
async fn support_answers_a_ticket_from_telegram() {
    let w = world().await;
    let seller = w.login(RoleCode::Seller).await;
    let (base, calls, updates) = bot().await;
    let tg = module_notify::telegram::Telegram::new(&base, "TEST-TOKEN").unwrap();
    let hook = module_assistant::support::hook();
    let mut offset = 0;
    let mut poll = async |u: Value| {
        updates.lock().unwrap().push(u);
        module_notify::telegram::poll_with(&w.t.db, &tg, &mut offset, 0, Some(&hook))
            .await
            .unwrap();
    };
    let deliver = || module_assistant::support::deliver_once(&w.t.db, &tg);

    let t = post(
        &w.app,
        &seller,
        "tickets",
        json!({ "kind": "bug", "body": "Не печатает этикетки покупателю 8 701 234 56 78. Покупатель 8 701 234 56 78 ждёт", "files": [],
                "app_version": "1.15", "screen": "Склад › Товары", "platform": "macOS" }),
    )
    .await
    .body;
    assert_eq!(
        (&t["row"]["number"], &t["row"]["subject"]),
        (&json!(1), &json!("Не печатает этикетки покупателю 8 701 234 56 78")),
        "{t}"
    );
    assert_eq!(deliver().await.unwrap(), 0, "чат поддержки ещё не привязан");

    let code = module_assistant::support::new_code(&w.t.db).await.unwrap();
    poll(json!({ "update_id": 1, "message": { "chat": { "id": 500 }, "text": code } })).await;
    poll(json!({ "update_id": 2, "message": { "chat": { "id": 666 }, "text": code } })).await;
    assert_eq!(deliver().await.unwrap(), 1);
    assert_eq!(deliver().await.unwrap(), 0);
    let sent = calls.lock().unwrap().last().unwrap().1.clone();
    let text = sent["text"].as_str().unwrap();
    assert_eq!(sent["chat_id"], "500");
    assert!(
        text.contains("№ 1") && text.contains("1.15") && !text.contains("234"),
        "{text}"
    );
    let message = 1000 + calls.lock().unwrap().len();

    // Чужой чат отвечает на сообщение с тем же номером.
    let to = |chat: i64, text: &str, n: i64| {
        json!({ "update_id": n, "message": { "chat": { "id": chat }, "text": text,
                "reply_to_message": { "message_id": message } } })
    };
    poll(to(666, "Взлом", 3)).await;
    poll(to(500, "Перезапустите принтер", 4)).await;
    poll(
        json!({ "update_id": 5, "callback_query": { "id": "q", "data": "ticket:resolved",
                 "message": { "chat": { "id": 500 }, "message_id": message } } }),
    )
    .await;
    let path = format!("tickets/{}", t["row"]["id"].as_str().unwrap());
    let v = get(&w.app, &seller, &path).await.body;
    let bodies: Vec<&str> = v["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["body"].as_str().unwrap())
        .collect();
    assert_eq!(bodies[1..], ["Перезапустите принтер", ""]);
    assert_eq!(v["row"]["status"], "resolved");

    // Ответ сотрудника уходит продолжением; чужие обращения продавцу не видны.
    post(
        &w.app,
        &seller,
        &format!("{path}/messages"),
        json!({ "body": "Помогло", "files": [] }),
    )
    .await;
    assert_eq!(deliver().await.unwrap(), 1);
    assert!(
        calls.lock().unwrap().last().unwrap().1["text"]
            .as_str()
            .unwrap()
            .contains("продолжение")
    );
    let o = post(
        &w.app,
        &w.owner,
        "tickets",
        json!({ "kind": "idea", "body": "Тёмная тема" }),
    )
    .await
    .body;
    assert_eq!(o["row"]["number"], 2);
    let other = format!("tickets/{}", o["row"]["id"].as_str().unwrap());
    assert_eq!(get(&w.app, &seller, &other).await.status, StatusCode::NOT_FOUND);
    assert_eq!(get(&w.app, &seller, "tickets").await.body["count"], 1);
    assert_eq!(get(&w.app, &w.owner, "tickets?status=resolved").await.body["count"], 1);
    assert_eq!(get(&w.app, &w.owner, "tickets").await.body["count"], 2);
    let kinds = get(&w.app, &w.owner, "tickets?status=resolved%3Bnew").await;
    assert_eq!(kinds.body["count"], 2, "{:?}", kinds.body);
    w.t.drop().await;
}

/// Артикул из накладной — заводской (ADR-0083): похожий товар Помощник не складывает сам, а спрашивает сотрудника.
#[tokio::test]
async fn invoice_with_a_known_factory_article_asks_the_employee() {
    let w = world().await;
    let d = w.dialog(&w.owner, "receipt").await;
    let goods = |color: &str, choice: &str| {
        json!({ "markup_percent": 100, "lines": [{ "factory_article": "ZX 5 (1)", "name": "Туфли", "category": "Обувь",
            "product_type": "Туфли", "color": color, "sizes": "37", "cost": "10000", "choice": choice }] })
    };
    w.ai.calls("create_receipt_draft", goods("чёрный", ""));
    let a = w.ask(&w.owner, &d, "Вот накладная").await;
    let doc = a["cards"][0]["id"].as_str().unwrap().to_owned();
    let r = post(
        &w.app,
        &w.owner,
        &format!("/api/v1/stock/receipts/{doc}/post"),
        json!({ "confirmation": { "by": "pin", "pin": PIN } }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let own = r.body["lines"][0]["article"].as_str().unwrap().to_owned();

    w.ai.calls("create_receipt_draft", goods("белый", ""));
    let a = w.ask(&w.owner, &d, "Ещё накладная").await;
    assert!(a["cards"].as_array().is_none_or(Vec::is_empty));
    let (out, _) = w.ai.outcome();
    let out: Value = serde_json::from_str(&out).unwrap();
    let near = &out["ask_employee"][0]["similar"][0];
    assert_eq!(
        (near["article"].as_str(), near["qty"].as_i64()),
        (Some(own.as_str()), Some(1)),
        "{out}"
    );
    assert_eq!(near["differs"][0]["in_invoice"], "белый");

    // Ответ — артикул карточки: пара складывается к ней по её цене, новой карточки нет.
    w.ai.calls("create_receipt_draft", goods("белый", &own));
    let a = w.ask(&w.owner, &d, "К этой").await;
    let doc = a["cards"][0]["id"].as_str().unwrap();
    let doc = get(&w.app, &w.owner, &format!("/api/v1/stock/documents/{doc}"))
        .await
        .body;
    assert_eq!(
        (
            doc["lines"][0]["article"].as_str(),
            doc["lines"][0]["sale_price"].as_i64()
        ),
        (Some(own.as_str()), Some(2_000_000))
    );
    assert_eq!(count(&w.t, "SELECT count(*) FROM products").await, 1);
    w.t.drop().await;
}

/// Фото таблицы остатков (ADR-0106): свой артикул и прочие столбцы сохраняются, закупочная от цены продажи — только по
/// просьбе, повтор артикула не прибавляется молча, об оборванном чтении сказано прямо.
#[tokio::test]
async fn stock_table_photo_keeps_own_article_and_traits() {
    let w = world().await;
    let d = w.dialog(&w.owner, "receipt").await;
    let row = |article: &str, price: &str, choice: &str| {
        json!({ "article": article, "factory_article": format!("F-{article}"), "name": "Туфли", "category": "Обувь",
                "sizes": "36, 37 ×2", "price": price, "choice": choice,
                "attributes": [{ "name": "Подошва", "value": "ТЭП" }] })
    };
    let doc = async |id: &Value| {
        let path = format!("/api/v1/stock/documents/{}", id.as_str().unwrap());
        get(&w.app, &w.owner, &path).await.body
    };
    let reply = |w: &World| serde_json::from_str::<Value>(&w.ai.outcome().0).unwrap();

    // Без просьбы закупочной цены нет.
    w.ai.calls(
        "create_receipt_draft",
        json!({ "lines": [row("7001", "21000", ""), row("7002", "22000", "")] }),
    );
    let a = w.ask(&w.owner, &d, "Вот таблица").await;
    let id = a["cards"][0]["id"].clone();
    let v = doc(&id).await;
    assert_eq!(v["total_qty"], 6);
    for l in v["lines"].as_array().unwrap() {
        assert!(["7001", "7002"].contains(&l["article"].as_str().unwrap()), "{l}");
        assert!(l["unit_cost"].is_null(), "{l}");
    }
    let traits: Vec<String> = sqlx::query_scalar("SELECT attributes::text FROM products")
        .fetch_all(&w.t.owner)
        .await
        .unwrap();
    assert!(
        traits.len() == 2 && traits.iter().all(|t| t.contains("Подошва") && t.contains("ТЭП")),
        "{traits:?}"
    );

    // Снимки перекрылись: строка уже в черновике — вопрос, а не лишние пары.
    w.ai.calls(
        "create_receipt_draft",
        json!({ "document_id": id, "lines": [row("7002", "22000", ""), row("7003", "9000", "")] }),
    );
    w.ask(&w.owner, &d, "Дальше").await;
    let out = reply(&w);
    assert_eq!(out["created"], false, "{out}");
    assert_eq!(out["already_in_store"].as_array().unwrap().len(), 1);
    assert_eq!(out["already_in_store"][0]["article"], "7002");
    assert_eq!(doc(&id).await["total_qty"], 6);

    // По просьбе: цена ÷ 2,1 до 100, мелкая — до 1; пометка — в комментарии.
    let lines = json!([
        row("7011", "21000", ""),
        row("7012", "22000", ""),
        row("7013", "900", "")
    ]);
    w.ai.calls(
        "create_receipt_draft",
        json!({ "cost_from_price_markup": 110, "lines": lines }),
    );
    let a = w.ask(&w.owner, &d, "Закупочную посчитай, наценка 110 %").await;
    let v = doc(&a["cards"][0]["id"]).await;
    for (article, cost) in [("7011", 1_000_000), ("7012", 1_050_000), ("7013", 42_900)] {
        let all = v["lines"].as_array().unwrap();
        assert!(
            all.iter()
                .filter(|l| l["article"] == article)
                .all(|l| l["unit_cost"] == cost),
            "{article}: {all:?}"
        );
    }
    assert!(v["comment"].as_str().unwrap().contains("110"));
    assert_eq!(reply(&w)["estimated_costs"], 3);

    // Помощник не остановился в отведённых шагах: черновик есть, в ответе — что прочитано не всё.
    for n in 0..12 {
        w.ai.calls(
            "create_receipt_draft",
            json!({ "document_id": id, "lines": [row(&format!("71{n:02}"), "5000", "")] }),
        );
    }
    let a = w.ask(&w.owner, &d, "Остальное").await;
    assert!(a["text"].as_str().unwrap().contains("Прочитано не всё"), "{a}");
    w.t.drop().await;
}
