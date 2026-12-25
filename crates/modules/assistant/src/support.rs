//! Поддержка программы в Telegram (решение 181): обращения приходят в привязанный чат, ответ на сообщение —
//! ответ сотруднику, кнопки под сообщением меняют статус. Бот — тот же, что у уведомлений; работает только сервер
//! учёта. Другой канал (административный блок сайта) добавится рядом: база о Telegram не знает.

use std::sync::Arc;
use std::time::Duration;

use contracts::numbering;
use module_notify::telegram::{Hook, Telegram, mask_phones};
use platform::{AppResult, Db};
use serde_json::{Value, json};
use sqlx::FromRow;
use uuid::Uuid;

const CHANNEL: &str = "telegram";
/// С этого начинается код привязки чата поддержки: `support-xxxxxxxx`.
const CODE_PREFIX: &str = "support-";
const STATUSES: [&str; 3] = ["in_progress", "planned", "resolved"];
/// Предел Telegram — 4096 знаков.
const MAX_MESSAGE: usize = 3_500;

/// Команда сервера `support-code`: одноразовый код на 10 минут; отправить боту из чата поддержки.
pub async fn new_code(db: &Db) -> AppResult<String> {
    let token = platform::secret::random_token();
    let code: String = token.chars().filter(char::is_ascii_alphanumeric).take(20).collect();
    let code = format!("{CODE_PREFIX}{code}");
    let mut tx = db.system_tx().await?;
    sqlx::query("SELECT support_code_new($1)")
        .bind(&code)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(code)
}

#[derive(FromRow)]
struct Pending {
    message_id: Uuid,
    peer: String,
    number: i32,
    kind: String,
    subject: String,
    body: String,
    files: i32,
    first: bool,
    store: String,
    author: String,
    app_version: String,
    device_info: Value,
}

fn text(p: &Pending) -> String {
    // Тема — первая фраза обращения: телефон покупателя бывает и в ней (замечание 629).
    let subject = mask_phones(&p.subject);
    let head = if p.first {
        i18n::t!(
            "support-new",
            number = numbering::text(p.number),
            kind = i18n::tr(&format!("ticket-kind-{}", p.kind)),
            subject = subject
        )
    } else {
        i18n::t!("support-more", number = numbering::text(p.number), subject = subject)
    };
    let mut lines = vec![head, format!("{} · {}", p.store, p.author)];
    if p.first {
        let info: Vec<&str> = [
            Some(p.app_version.as_str()),
            p.device_info["platform"].as_str(),
            p.device_info["screen"].as_str(),
        ]
        .into_iter()
        .flatten()
        .filter(|s| !s.is_empty())
        .collect();
        if !info.is_empty() {
            lines.push(info.join(" · "));
        }
    }
    lines.push(String::new());
    lines.push(mask_phones(&p.body).chars().take(MAX_MESSAGE).collect());
    if p.files > 0 {
        lines.push(i18n::t!("support-files", count = p.files));
    }
    lines.join("\n")
}

fn buttons() -> Value {
    let row: Vec<Value> = STATUSES
        .iter()
        .map(|s| {
            let title = i18n::tr(&format!("ticket-status-{}", s.replace('_', "-")));
            json!({ "text": title, "callback_data": format!("ticket:{s}") })
        })
        .collect();
    json!({ "inline_keyboard": [row] })
}

/// Отправить новые сообщения обращений в чаты поддержки; ответ — сколько ушло.
pub async fn deliver_once(db: &Db, tg: &Telegram) -> AppResult<usize> {
    let mut tx = db.system_tx().await?;
    let pending: Vec<Pending> = sqlx::query_as(
        "SELECT message_id, peer, number, kind, subject, body, files, first, store, author, app_version, device_info
         FROM support_pending($1, 50)",
    )
    .bind(CHANNEL)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let mut sent = 0;
    for p in pending {
        let r = tg
            .request(
                "sendMessage",
                &json!({ "chat_id": p.peer, "text": text(&p), "reply_markup": buttons() }),
            )
            .await?;
        let external = r.get("message_id").and_then(Value::as_i64).unwrap_or(0).to_string();
        let mut tx = db.system_tx().await?;
        sqlx::query("SELECT support_sent($1, $2, $3, $4)")
            .bind(p.message_id)
            .bind(CHANNEL)
            .bind(&p.peer)
            .bind(external)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        sent += 1;
    }
    Ok(sent)
}

async fn reply(db: &Db, chat: i64, to: i64, body: &str, status: Option<&str>) -> AppResult<Option<i32>> {
    let mut tx = db.system_tx().await?;
    let number: Option<i32> = sqlx::query_scalar("SELECT support_reply($1, $2, $3, $4, $5, $6)")
        .bind(Uuid::now_v7())
        .bind(CHANNEL)
        .bind(chat.to_string())
        .bind(to.to_string())
        .bind(body)
        .bind(status)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(number)
}

/// Сообщение или нажатие кнопки в Telegram. `true` — это про поддержку и уже обработано; иначе бот разбирает его
/// как код привязки уведомлений.
pub async fn on_update(db: &Db, tg: &Telegram, u: &Value) -> AppResult<bool> {
    if let Some(press) = u.get("callback_query") {
        let data = press.get("data").and_then(Value::as_str).unwrap_or_default();
        let status = data.strip_prefix("ticket:").filter(|s| STATUSES.contains(s));
        let at = (
            press.pointer("/message/chat/id").and_then(Value::as_i64),
            press.pointer("/message/message_id").and_then(Value::as_i64),
        );
        let (Some(status), (Some(chat), Some(message))) = (status, at) else {
            return Ok(true);
        };
        let done = reply(db, chat, message, "", Some(status)).await?;
        let note = done.map(|number| {
            let title = i18n::tr(&format!("ticket-status-{}", status.replace('_', "-")));
            i18n::t!("notify-ticket-status", number = numbering::text(number), status = title)
        });
        let id = press.get("id").cloned().unwrap_or(Value::Null);
        tg.request("answerCallbackQuery", &json!({ "callback_query_id": id, "text": note }))
            .await?;
        return Ok(true);
    }
    let Some(chat) = u.pointer("/message/chat/id").and_then(Value::as_i64) else {
        return Ok(false);
    };
    let text = u
        .pointer("/message/text")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim();
    let say = |text: String| async move {
        tg.request("sendMessage", &json!({ "chat_id": chat, "text": text }))
            .await
    };
    if let Some(code) = text.split_whitespace().find(|w| w.starts_with(CODE_PREFIX)) {
        let mut tx = db.system_tx().await?;
        let linked: bool = sqlx::query_scalar("SELECT support_bind($1, $2, $3)")
            .bind(code)
            .bind(CHANNEL)
            .bind(chat.to_string())
            .fetch_one(&mut *tx)
            .await?;
        tx.commit().await?;
        let answer = if linked {
            i18n::tr("support-linked")
        } else {
            i18n::tr("telegram-code-invalid")
        };
        say(answer.to_owned()).await?;
        return Ok(true);
    }
    let Some(to) = u
        .pointer("/message/reply_to_message/message_id")
        .and_then(Value::as_i64)
    else {
        return Ok(false);
    };
    if text.is_empty() {
        return Ok(false);
    }
    match reply(db, chat, to, text, None).await? {
        Some(number) => {
            say(i18n::t!("support-reply-sent", number = numbering::text(number))).await?;
            Ok(true)
        }
        None => Ok(false),
    }
}

/// Обработчик сообщений бота для модуля уведомлений: опрашивает Telegram он один.
pub fn hook() -> Hook {
    Arc::new(|db, tg, update| Box::pin(on_update(db, tg, update)))
}

/// Сервер учёта: отправлять обращения в Telegram раз в 10 секунд.
pub fn spawn(db: Db, tg: Telegram) {
    tokio::spawn(async move {
        loop {
            if let Err(e) = deliver_once(&db, &tg).await {
                tracing::warn!(error = %e, "assistant: обращения не отправлены поддержке");
            }
            tokio::time::sleep(Duration::from_secs(10)).await;
        }
    });
}
