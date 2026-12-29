//! Настройки ИИ на сервере учёта (таблица `ai_server_config`): какой службе и модели, по какому адресу и с какой
//! инструкцией отправлять каждую задачу. В базе — только отличия от значений по умолчанию отсюда; меняются без новой
//! сборки, действуют со следующего запроса.

use std::collections::BTreeMap;

use platform::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::llm::Usage;

/// Вопросы и поручения в чате.
pub const CHAT: &str = "chat";
/// Приход по фото накладной.
pub const RECEIPT: &str = "receipt";
/// Речь в текст.
pub const SPEECH: &str = "speech";
/// Пределы расхода.
pub const LIMITS: &str = "limits";
/// Свой ИИ магазина (ADR-0130): каким службам можно подключаться.
pub const LINKS: &str = "links";
pub const KEYS: [&str; 5] = [CHAT, RECEIPT, SPEECH, LIMITS, LINKS];

/// Цена модели в миллиардных долях доллара за токен (4 $ за миллион — 4000).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Price {
    pub input: i64,
    pub output: i64,
    pub cache_read: i64,
    pub cache_write: i64,
}

impl Price {
    pub fn cost(&self, u: &Usage) -> i64 {
        [
            (self.input, u.input),
            (self.output, u.output),
            (self.cache_read, u.cache_read),
            (self.cache_write, u.cache_write),
        ]
        .iter()
        .fold(0_i64, |sum, (p, n)| sum.saturating_add(p.saturating_mul(*n)))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TaskConfig {
    pub enabled: bool,
    /// Служба из [`crate::llm::Providers`].
    pub provider: String,
    /// Адрес службы; пусто — её обычный.
    #[serde(default)]
    pub base_url: Option<String>,
    pub model: String,
    /// Имя переменной окружения сервера с ключом; пусто — ключ не нужен (своя модель в своей сети).
    pub key_env: String,
    /// Инструкция ИИ вместо встроенной.
    #[serde(default)]
    pub instructions: Option<String>,
    /// Насколько подробно модель обдумывает ответ: `low`, `medium`, `high`…
    #[serde(default)]
    pub effort: Option<String>,
    pub max_tokens: u32,
    pub timeout_secs: u64,
    /// Цены по моделям; у модели без цены — самая высокая из указанных.
    #[serde(default)]
    pub prices: BTreeMap<String, Price>,
    /// Речь: цена секунды и наименьшая оплачиваемая длина.
    #[serde(default)]
    pub second_nano: i64,
    #[serde(default)]
    pub min_seconds: i64,
    /// Свои настройки службы.
    #[serde(default)]
    pub options: BTreeMap<String, Value>,
}

impl TaskConfig {
    pub fn key(&self) -> Option<String> {
        if self.key_env.is_empty() {
            return Some(String::new());
        }
        std::env::var(&self.key_env)
            .ok()
            .map(|k| k.trim().to_owned())
            .filter(|k| !k.is_empty())
    }

    pub fn cost(&self, model: &str, usage: &Usage) -> i64 {
        match self.prices.get(model) {
            Some(p) => p.cost(usage),
            None => self.prices.values().map(|p| p.cost(usage)).max().unwrap_or(0),
        }
    }

    pub fn speech_cost(&self, seconds: i64) -> i64 {
        seconds.max(self.min_seconds).saturating_mul(self.second_nano)
    }
}

/// Пределы расхода в центах за календарный месяц.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Limits {
    pub month_cents: i32,
    /// Свой предел магазина.
    #[serde(default)]
    pub stores: BTreeMap<Uuid, i32>,
}

impl Limits {
    pub fn of(&self, tenant: Uuid) -> i32 {
        self.stores.get(&tenant).copied().unwrap_or(self.month_cents)
    }
}

/// Кому владелец может открыть свой магазин.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Links {
    pub enabled: bool,
    /// Адрес, на который служба ждёт ответ после входа, и её название. Других адресов вход не принимает: иначе доступ к
    /// магазину можно было бы выманить ссылкой на наш же экран входа.
    pub services: BTreeMap<String, String>,
}

/// Цены — platform.claude.com, 24.12.2026. Речь выключена, пока нет своего сервера Whisper (решение 183): микрофона в
/// программе не видно; включается адресом.
fn default(key: &str) -> Option<Value> {
    let claude = json!({
        "enabled": true,
        "provider": "claude",
        "model": "claude-opus-5-6",
        "key_env": "ANTHROPIC_API_KEY",
        "effort": "medium",
        "max_tokens": 16000,
        "timeout_secs": 280,
        "prices": {
            "claude-opus-5-6": { "input": 4000, "output": 20000, "cache_read": 200, "cache_write": 5000 },
            "claude-opus-4-8": { "input": 5000, "output": 25000, "cache_read": 500, "cache_write": 6250 },
            "claude-sonnet-5-6": { "input": 2000, "output": 10000, "cache_read": 100, "cache_write": 2500 }
        }
    });
    match key {
        CHAT | RECEIPT => Some(claude),
        SPEECH => Some(json!({
            "enabled": false,
            "provider": "whisper",
            "model": "large-v3-turbo",
            "key_env": "",
            "max_tokens": 0,
            "timeout_secs": 60
        })),
        LIMITS => Some(json!({ "month_cents": 2000 })),
        LINKS => Some(json!({
            "enabled": true,
            "services": { "claude.ai": "Claude", "claude.com": "Claude", "chatgpt.com": "ChatGPT" }
        })),
        _ => None,
    }
}

/// Значения из базы поверх значений по умолчанию.
async fn merged(conn: &mut PgConnection, key: &str) -> AppResult<Value> {
    let mut v = default(key).ok_or_else(|| AppError::Config(format!("нет настройки ИИ «{key}»")))?;
    let saved: Option<Value> = sqlx::query_scalar("SELECT value FROM ai_server_config WHERE key = $1")
        .bind(key)
        .fetch_optional(conn)
        .await?;
    overlay(&mut v, saved);
    Ok(v)
}

fn overlay(base: &mut Value, saved: Option<Value>) {
    if let (Some(b), Some(Value::Object(s))) = (base.as_object_mut(), saved) {
        b.extend(s);
    }
}

fn parse<T: serde::de::DeserializeOwned>(key: &str, v: Value) -> AppResult<T> {
    serde_json::from_value(v).map_err(|e| AppError::Config(format!("настройка ИИ «{key}»: {e}")))
}

pub async fn task(conn: &mut PgConnection, key: &str) -> AppResult<TaskConfig> {
    let v = merged(conn, key).await?;
    parse(key, v)
}

pub async fn limits(conn: &mut PgConnection) -> AppResult<Limits> {
    let v = merged(conn, LIMITS).await?;
    parse(LIMITS, v)
}

pub async fn links(conn: &mut PgConnection) -> AppResult<Links> {
    let v = merged(conn, LINKS).await?;
    parse(LINKS, v)
}

/// Команда сервера `ai-config`: действующие настройки. Ключей служб в них нет.
pub async fn show(conn: &mut PgConnection) -> AppResult<Value> {
    let mut out = serde_json::Map::new();
    for key in KEYS {
        out.insert(key.into(), merged(conn, key).await?);
    }
    Ok(Value::Object(out))
}

/// `ai-config set <ключ> <json>`: отличия от значений по умолчанию; негодная настройка не сохраняется.
pub async fn set(conn: &mut PgConnection, key: &str, value: &Value) -> AppResult<()> {
    let mut v = default(key).ok_or_else(|| AppError::Config(format!("нет настройки ИИ «{key}»")))?;
    if !value.is_object() {
        return Err(AppError::Config("настройка ИИ — объект JSON".into()));
    }
    overlay(&mut v, Some(value.clone()));
    if key == LIMITS {
        parse::<Limits>(key, v)?;
    } else if key == LINKS {
        parse::<Links>(key, v)?;
    } else {
        let t: TaskConfig = parse(key, v)?;
        if t.enabled && t.provider == "whisper" && t.base_url.is_none() {
            return Err(AppError::Config("для своего сервера речи нужен адрес: base_url".into()));
        }
    }
    sqlx::query(
        "INSERT INTO ai_server_config (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
    )
    .bind(key)
    .bind(value)
    .execute(conn)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(key: &str) -> TaskConfig {
        parse(key, default(key).unwrap()).unwrap()
    }

    #[test]
    fn defaults_are_valid() {
        for k in [CHAT, RECEIPT] {
            assert!(task(k).enabled);
        }
        assert!(!task(SPEECH).enabled);
        let l: Limits = parse(LIMITS, default(LIMITS).unwrap()).unwrap();
        assert_eq!(l.of(Uuid::nil()), 2000);
        assert!(parse::<Links>(LINKS, default(LINKS).unwrap()).unwrap().enabled);
    }

    /// 1 млн токенов на входе Opus 5.6 — 4 $, на выходе — 20 $ (прайс Anthropic).
    #[test]
    fn cost_follows_the_price_list() {
        let u = Usage {
            input: 1_000_000,
            output: 1_000_000,
            ..Usage::default()
        };
        assert_eq!(task(CHAT).cost("claude-opus-5-6", &u), 24_000_000_000);
        // Неизвестная модель — по самой высокой цене: предел не занижается.
        assert_eq!(task(CHAT).cost("другая", &u), 30_000_000_000);
    }

    #[test]
    fn short_phrase_is_billed_as_minimum() {
        // Свой сервер — бесплатно, у службы — цена секунды и наименьшая длина.
        assert_eq!(task(SPEECH).speech_cost(60), 0);
        let paid = TaskConfig {
            second_nano: 100,
            min_seconds: 15,
            ..task(SPEECH)
        };
        assert_eq!(paid.speech_cost(3), 1500);
        assert_eq!(paid.speech_cost(16), 1600);
    }
}
