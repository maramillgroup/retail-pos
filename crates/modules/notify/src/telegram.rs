//! Telegram-бот (ADR-0046 п. 10). Токен бота — только в файле переменных окружения сервера учёта
//! (`TELEGRAM_BOT_TOKEN`, права 600); в репозитории, установщиках и программах на компьютере и телефоне его нет, сервер
//! на ПК в Telegram не пишет. Тестовый и рабочий боты — разные токены на разных серверах: уведомления сервера
//! разработки рабочему боту не уходят. Привязка — одноразовым кодом из «Настройки › Уведомления»; отправка — по
//! каналам роли и тихим часам сотрудника. В тексте — только заголовок и строка уведомления, телефоны маскируются.

use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use contracts::notify::TelegramCode;
use platform::http::BoxFuture;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::{Value, json};
use sqlx::FromRow;
use uuid::Uuid;

/// Код привязки действует столько минут.
const CODE_MINUTES: i32 = 10;
/// Уведомлений в одном сообщении не больше.
const PER_MESSAGE: usize = 20;

static BOT: OnceLock<String> = OnceLock::new();

/// «@имя_бота» сервера; `None` — Telegram на сервере не настроен.
pub fn bot_name() -> Option<String> {
    BOT.get().map(|n| format!("@{n}"))
}

/// Имя бота — после `getMe` при запуске (и в тестах).
pub fn set_bot_name(name: &str) {
    let _ = BOT.set(name.trim_start_matches('@').to_owned());
}

/// Bot API Telegram: адрес и токен из переменных окружения сервера.
#[derive(Clone)]
pub struct Telegram {
    base: String,
    token: String,
    http: reqwest::Client,
}

impl Telegram {
    pub fn new(base: &str, token: &str) -> AppResult<Self> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(40))
            .build()
            .map_err(|e| AppError::Internal(format!("telegram: {}", e.without_url())))?;
        Ok(Self {
            base: base.trim_end_matches('/').to_owned(),
            token: token.to_owned(),
            http,
        })
    }

    /// `TELEGRAM_BOT_TOKEN` (и для тестов — `TELEGRAM_API_BASE`); нет токена — Telegram выключен.
    pub fn from_env() -> Option<Self> {
        let token = std::env::var("TELEGRAM_BOT_TOKEN")
            .ok()
            .filter(|t| !t.trim().is_empty())?;
        let base = std::env::var("TELEGRAM_API_BASE").unwrap_or_else(|_| "https://api.telegram.org".into());
        Self::new(&base, token.trim()).ok()
    }

    /// Вызов Bot API. В ошибке нет адреса — в нём токен.
    async fn call(&self, method: &str, body: &Value) -> Result<Value, CallError> {
        let r = self
            .http
            .post(format!("{}/bot{}/{method}", self.base, self.token))
            .json(body)
            .send()
            .await
            .map_err(|e| CallError::Network(e.without_url().to_string()))?;
        let status = r.status();
        let v: Value = r
            .json()
            .await
            .map_err(|e| CallError::Network(e.without_url().to_string()))?;
        if v.get("ok").and_then(Value::as_bool) == Some(true) {
            Ok(v.get("result").cloned().unwrap_or(Value::Null))
        } else if status.is_client_error() && status.as_u16() != 429 {
            Err(CallError::Rejected(status.as_u16()))
        } else {
            Err(CallError::Network(format!("ответ {status}")))
        }
    }

    /// Вызов Bot API для других модулей (обращения в поддержку, ADR-0069).
    pub async fn request(&self, method: &str, body: &Value) -> AppResult<Value> {
        self.call(method, body)
            .await
            .map_err(|e| AppError::Internal(format!("telegram {method}: {e:?}")))
    }

    async fn send(&self, chat: i64, text: &str) -> Result<(), CallError> {
        self.call("sendMessage", &json!({ "chat_id": chat, "text": text }))
            .await
            .map(|_| ())
    }
}

#[derive(Debug)]
enum CallError {
    /// Нет связи или Telegram занят — попробовать позже.
    Network(String),
    /// Telegram отказал (чат не найден, бот заблокирован) — повторять бессмысленно.
    Rejected(u16),
}

/// Кто ещё разбирает сообщения бота, раньше кодов привязки: `true` — сообщение его. Опрашивать Telegram может только
/// один получатель, поэтому другие модули подключаются сюда.
pub type Hook = Arc<dyn for<'a> Fn(&'a Db, &'a Telegram, &'a Value) -> BoxFuture<'a, AppResult<bool>> + Send + Sync>;

/// Запуск на сервере учёта: имя бота, приём кодов привязки, отправка уведомлений.
pub fn start(db: Db, tg: Telegram, hook: Option<Hook>) {
    tokio::spawn(async move {
        match tg.call("getMe", &json!({})).await {
            Ok(me) => {
                if let Some(name) = me.get("username").and_then(Value::as_str) {
                    set_bot_name(name);
                }
            }
            Err(e) => tracing::warn!(error = ?e, "telegram: бот не ответил на getMe"),
        }
        let (poll_db, poll_tg) = (db.clone(), tg.clone());
        tokio::spawn(async move {
            let mut offset = 0_i64;
            loop {
                if let Err(e) = poll_with(&poll_db, &poll_tg, &mut offset, 25, hook.as_ref()).await {
                    tracing::warn!(error = %e, "telegram: сообщения боту не получены");
                    tokio::time::sleep(Duration::from_secs(10)).await;
                }
            }
        });
        loop {
            if let Err(e) = deliver_once(&db, &tg).await {
                tracing::warn!(error = %e, "telegram: уведомления не отправлены");
            }
            tokio::time::sleep(Duration::from_secs(10)).await;
        }
    });
}

/// «Подключить»: одноразовый код на 10 минут для вошедшего сотрудника.
pub async fn new_code(db: &Db, ctx: &Ctx) -> AppResult<TelegramCode> {
    let user = ctx.user()?;
    let bot = bot_name().ok_or_else(|| AppError::Validation(i18n::tr("telegram-not-configured").into()))?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    sqlx::query("DELETE FROM notify_telegram_codes WHERE user_id = $1 OR expires_at < now()")
        .bind(user)
        .execute(&mut *tx)
        .await?;
    let mut code = String::new();
    for _ in 0..5 {
        let c = format!("{:06}", platform::secret::random_below(1_000_000));
        let done = sqlx::query(
            "INSERT INTO notify_telegram_codes (code, tenant_id, user_id, expires_at)
             VALUES ($1, $2, $3, now() + make_interval(mins => $4)) ON CONFLICT (code) DO NOTHING",
        )
        .bind(&c)
        .bind(ctx.tenant_id)
        .bind(user)
        .bind(CODE_MINUTES)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if done == 1 {
            code = c;
            break;
        }
    }
    if code.is_empty() {
        return Err(AppError::Internal("telegram: код привязки не создан".into()));
    }
    tx.commit().await?;
    Ok(TelegramCode {
        code,
        bot,
        minutes: CODE_MINUTES,
    })
}

/// «Отвязать»: уведомления в Telegram этому сотруднику больше не уходят.
pub async fn unlink(db: &Db, ctx: &Ctx) -> AppResult<()> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let had = sqlx::query("DELETE FROM notify_telegram WHERE user_id = $1")
        .bind(user)
        .execute(&mut *tx)
        .await?
        .rows_affected()
        > 0;
    if had {
        crate::services::log(&mut tx, ctx, serde_json::json!({ "event": "telegram", "on": false })).await?;
    }
    sqlx::query("DELETE FROM notify_telegram_codes WHERE user_id = $1")
        .bind(user)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Бот получил код: привязать чат. Имя сотрудника или `None` — кода нет или он устарел.
pub async fn bind(db: &Db, code: &str, chat: i64, name: &str) -> AppResult<Option<String>> {
    let mut tx = db.system_tx().await?;
    let who: Option<String> = sqlx::query_scalar("SELECT notify_telegram_bind($1, $2, $3)")
        .bind(code)
        .bind(chat)
        .bind(name)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(who)
}

/// Сообщения боту: код привязки (`/start 482913` или просто `482913`) — привязка и ответ.
pub async fn poll_once(db: &Db, tg: &Telegram, offset: &mut i64, wait: u64) -> AppResult<()> {
    poll_with(db, tg, offset, wait, None).await
}

pub async fn poll_with(db: &Db, tg: &Telegram, offset: &mut i64, wait: u64, hook: Option<&Hook>) -> AppResult<()> {
    let updates = tg
        .call(
            "getUpdates",
            &json!({ "offset": *offset, "timeout": wait, "allowed_updates": ["message", "callback_query"] }),
        )
        .await
        .map_err(|e| AppError::Internal(format!("telegram getUpdates: {e:?}")))?;
    for u in updates.as_array().into_iter().flatten() {
        if let Some(id) = u.get("update_id").and_then(Value::as_i64) {
            *offset = (*offset).max(id + 1);
        }
        if let Some(hook) = hook {
            match hook(db, tg, u).await {
                Ok(true) => continue,
                Ok(false) => {}
                Err(e) => {
                    tracing::warn!(error = %e, "telegram: сообщение не обработано");
                    continue;
                }
            }
        }
        let Some(msg) = u.get("message") else { continue };
        let Some(chat) = msg.pointer("/chat/id").and_then(Value::as_i64) else {
            continue;
        };
        let text = msg.get("text").and_then(Value::as_str).unwrap_or_default();
        let code: String = text.chars().filter(char::is_ascii_digit).collect();
        let reply = if code.len() == 6 {
            let name = msg
                .pointer("/from/first_name")
                .and_then(Value::as_str)
                .unwrap_or_default();
            match bind(db, &code, chat, name).await? {
                Some(who) => i18n::t!("telegram-linked", who = who),
                None => i18n::tr("telegram-code-invalid").into(),
            }
        } else {
            i18n::tr("telegram-send-code").into()
        };
        if let Err(e) = tg.send(chat, &reply).await {
            tracing::warn!(error = ?e, "telegram: ответ боту не отправлен");
        }
    }
    Ok(())
}

#[derive(FromRow)]
struct Pending {
    id: Uuid,
    chat_id: i64,
    level: String,
    title: String,
    sub: String,
    quiet: bool,
}

/// Отправить накопившееся: по одному сообщению на чат. В тихие часы — только ошибки, остальное — одним сообщением
/// после окончания. Возвращает число отправленных уведомлений.
pub async fn deliver_once(db: &Db, tg: &Telegram) -> AppResult<usize> {
    let mut tx = db.system_tx().await?;
    let pending: Vec<Pending> = sqlx::query_as("SELECT * FROM notify_telegram_pending(500)")
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let mut by_chat: BTreeMap<i64, Vec<Pending>> = BTreeMap::new();
    for p in pending.into_iter().filter(|p| !p.quiet || p.level == "error") {
        by_chat.entry(p.chat_id).or_default().push(p);
    }
    let mut sent = 0;
    for (chat, items) in by_chat {
        let ids: Vec<Uuid> = items.iter().map(|p| p.id).collect();
        let lines: Vec<(&str, &str)> = items.iter().map(|p| (p.title.as_str(), p.sub.as_str())).collect();
        let done = match tg.send(chat, &message(&lines)).await {
            Ok(()) => true,
            // Сотрудник заблокировал бота или удалил чат: программа снова предлагает «Подключить» (замечание 628).
            Err(CallError::Rejected(403)) => {
                tracing::warn!("telegram: бот заблокирован — чат отключён");
                let mut tx = db.system_tx().await?;
                sqlx::query("SELECT notify_telegram_drop($1)")
                    .bind(chat)
                    .execute(&mut *tx)
                    .await?;
                tx.commit().await?;
                continue;
            }
            Err(CallError::Rejected(code)) => {
                tracing::warn!(code, "telegram: чат не принял сообщение");
                true
            }
            Err(CallError::Network(e)) => {
                tracing::warn!(error = %e, "telegram: нет связи, повтор позже");
                false
            }
        };
        if done {
            let mut tx = db.system_tx().await?;
            sqlx::query("SELECT notify_telegram_mark($1)")
                .bind(&ids)
                .execute(&mut *tx)
                .await?;
            tx.commit().await?;
            sent += ids.len();
        }
    }
    Ok(sent)
}

/// Текст сообщения: одно уведомление — заголовок и строка; несколько — списком (не больше 20, «и ещё N»).
pub fn message(items: &[(&str, &str)]) -> String {
    let one = |(t, s): &(&str, &str)| {
        if s.is_empty() {
            mask_phones(t)
        } else {
            format!("{}\n{}", mask_phones(t), mask_phones(s))
        }
    };
    match items {
        [single] => one(single),
        _ => {
            let mut out = i18n::t!("telegram-digest", count = items.len());
            for it in items.iter().take(PER_MESSAGE) {
                out.push_str("\n\n• ");
                out.push_str(&one(it));
            }
            if items.len() > PER_MESSAGE {
                out.push_str("\n\n");
                out.push_str(&i18n::t!("telegram-more", count = items.len() - PER_MESSAGE));
            }
            out
        }
    }
}

/// Номер телефона в тексте (10 цифр и больше подряд, с пробелами, скобками, дефисами) — «•••» (ADR-0002: без
/// персональных данных покупателей).
pub fn mask_phones(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c.is_ascii_digit() || (c == '+' && chars.get(i + 1).is_some_and(char::is_ascii_digit)) {
            let mut j = i;
            let mut digits = 0;
            let mut last_digit = i;
            while j < chars.len() && (chars[j].is_ascii_digit() || " +-()\u{a0}".contains(chars[j])) {
                if chars[j].is_ascii_digit() {
                    digits += 1;
                    last_digit = j;
                }
                j += 1;
            }
            if digits >= 10 {
                out.push_str("•••");
                i = last_digit + 1;
                continue;
            }
            out.extend(&chars[i..=last_digit]);
            i = last_digit + 1;
            continue;
        }
        out.push(c);
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phones_are_masked_money_is_not() {
        assert_eq!(
            mask_phones("Покупатель +7 (701) 234-56-78 вернул"),
            "Покупатель ••• вернул"
        );
        assert_eq!(mask_phones("87012345678"), "•••");
        assert_eq!(
            mask_phones("Возврат № 12‑В на 24\u{a0}000\u{a0}₸"),
            "Возврат № 12‑В на 24\u{a0}000\u{a0}₸"
        );
        assert_eq!(
            mask_phones("Смена № 4 закрыта с недостачей 100 000 000 ₸"),
            "Смена № 4 закрыта с недостачей 100 000 000 ₸"
        );
    }

    #[test]
    fn several_notifications_go_in_one_message() {
        assert_eq!(
            message(&[("Смена № 1 не закрыта к 23:00", "")]),
            "Смена № 1 не закрыта к 23:00"
        );
        let many: Vec<(&str, &str)> = (0..22).map(|_| ("Возврат", "причина")).collect();
        let m = message(&many);
        assert!(m.starts_with("Уведомлений: 22"));
        assert!(m.ends_with("и ещё 2 — в программе"));
    }
}
