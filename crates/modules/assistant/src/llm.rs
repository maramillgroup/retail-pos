//! Обмен с ИИ без привязки к поставщику (ТЗ §13.1 «провайдер LLM»; ADR-0069): диалог, инструменты и ответ. Как это
//! выглядит у конкретной службы, знает только её [`Provider`].

use std::collections::HashMap;
use std::sync::Arc;

use platform::http::BoxFuture;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config::TaskConfig;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    User,
    Assistant,
}

/// Часть сообщения.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Part {
    Text {
        text: String,
    },
    /// Фото или PDF, `data` — base64.
    File {
        mime: String,
        data: String,
    },
    /// ИИ просит выполнить инструмент.
    Call {
        id: String,
        name: String,
        input: Value,
    },
    /// Итог инструмента.
    Outcome {
        id: String,
        output: String,
        error: bool,
    },
    /// Служебная часть ответа службы: возвращается ей в следующем запросе без изменений.
    Opaque {
        provider: String,
        data: Value,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Turn {
    pub role: Role,
    pub parts: Vec<Part>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Tool {
    pub name: String,
    pub description: String,
    /// JSON Schema входа.
    pub schema: Value,
}

/// Запрос к ИИ: какая задача (`chat`, `receipt`), что о магазине и сотруднике нужно знать, диалог и инструменты.
/// Инструкцию, модель и адрес добавляет сервер учёта.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ask {
    pub task: String,
    /// Сведения для инструкции, по строке: язык ответа, дата, роль, валюта.
    pub facts: Vec<String>,
    pub turns: Vec<Turn>,
    pub tools: Vec<Tool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stop {
    Done,
    /// Ждёт итогов инструментов.
    Tools,
    /// Ответ не поместился в предел длины.
    Cut,
    /// Служба отказалась отвечать.
    Refused,
}

/// Расход одного запроса, токены.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Usage {
    pub input: i64,
    pub output: i64,
    pub cache_read: i64,
    pub cache_write: i64,
}

impl Usage {
    pub fn tokens_in(&self) -> i64 {
        self.input + self.cache_read + self.cache_write
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Reply {
    pub parts: Vec<Part>,
    pub stop: Stop,
    pub usage: Usage,
    /// Модель, которая ответила: запасная может отличаться от заданной.
    pub model: String,
}

/// Служба ИИ или речи не ответила.
#[derive(Debug, thiserror::Error)]
pub enum ProviderError {
    /// Перегружена, не отвечает, нет сети — можно повторить позже.
    #[error("служба занята: {0}")]
    Busy(String),
    /// Ключ, адрес, модель или формат — нужна правка настроек сервера.
    #[error("служба отклонила запрос: {0}")]
    Rejected(String),
}

pub type ProviderResult<T> = Result<T, ProviderError>;

pub trait Provider: Send + Sync {
    /// `system` — готовая инструкция; `key` — ключ службы.
    fn ask<'a>(
        &'a self,
        cfg: &'a TaskConfig,
        key: &'a str,
        system: &'a str,
        ask: &'a Ask,
    ) -> BoxFuture<'a, ProviderResult<Reply>>;
}

pub trait Speech: Send + Sync {
    /// Речь WAV (16 бит, моно) — в текст.
    fn text<'a>(&'a self, cfg: &'a TaskConfig, key: &'a str, wav: &'a [u8]) -> BoxFuture<'a, ProviderResult<String>>;
}

/// Службы, которые умеет сервер, по имени из настроек (`provider`).
#[derive(Clone, Default)]
pub struct Providers {
    pub chat: HashMap<&'static str, Arc<dyn Provider>>,
    pub speech: HashMap<&'static str, Arc<dyn Speech>>,
}

impl Providers {
    pub fn standard() -> Providers {
        let mut p = Providers::default();
        p.chat.insert("claude", Arc::new(crate::claude::Claude));
        p.speech.insert("whisper", Arc::new(crate::whisper::Whisper));
        p.speech.insert("yandex", Arc::new(crate::yandex::Yandex));
        p
    }
}
