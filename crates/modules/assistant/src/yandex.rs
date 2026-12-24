//! Yandex SpeechKit, API v3 (решение 183): запись отправляется целиком, текст забирается по номеру операции. Адрес —
//! регион Казахстан, если в настройках сервера не задан другой.

use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use platform::http::BoxFuture;
use serde_json::{Value, json};
use tokio::time::{Instant, sleep};

use crate::config::TaskConfig;
use crate::llm::{ProviderError, ProviderResult, Speech};

const BASE: &str = "https://stt.api.ml.yandexcloud.kz";
/// Как часто спрашивать, готов ли текст.
const POLL: Duration = Duration::from_millis(250);

pub struct Yandex;

impl Speech for Yandex {
    fn text<'a>(&'a self, cfg: &'a TaskConfig, key: &'a str, wav: &'a [u8]) -> BoxFuture<'a, ProviderResult<String>> {
        Box::pin(recognize(cfg, key, wav))
    }
}

async fn recognize(cfg: &TaskConfig, key: &str, wav: &[u8]) -> ProviderResult<String> {
    let limit = Duration::from_secs(cfg.timeout_secs);
    let http = reqwest::Client::builder()
        .timeout(limit)
        .build()
        .map_err(|e| ProviderError::Rejected(e.to_string()))?;
    let base = cfg.base_url.as_deref().unwrap_or(BASE).trim_end_matches('/');
    let auth = format!("Api-Key {key}");
    let started = Instant::now();
    let r = http
        .post(format!("{base}/stt/v3/recognizeFileAsync"))
        .header("Authorization", &auth)
        .json(&request(cfg, wav))
        .send()
        .await
        .map_err(|e| ProviderError::Busy(e.without_url().to_string()))?;
    let v: Value = serde_json::from_str(&body(r).await?).map_err(|e| ProviderError::Rejected(e.to_string()))?;
    let id = v
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| ProviderError::Rejected("в ответе нет номера операции".into()))?
        .to_owned();
    loop {
        sleep(POLL).await;
        let r = http
            .get(format!("{base}/stt/v3/getRecognition"))
            .query(&[("operationId", &id)])
            .header("Authorization", &auth)
            .send()
            .await
            .map_err(|e| ProviderError::Busy(e.without_url().to_string()))?;
        // Пока текст не готов, служба отвечает 404.
        if r.status() != reqwest::StatusCode::NOT_FOUND {
            return Ok(transcript(&body(r).await?));
        }
        if started.elapsed() > limit {
            return Err(ProviderError::Busy("текст не готов вовремя".into()));
        }
    }
}

async fn body(r: reqwest::Response) -> ProviderResult<String> {
    let status = r.status();
    let text = r
        .text()
        .await
        .map_err(|e| ProviderError::Busy(e.without_url().to_string()))?;
    if status.is_success() {
        return Ok(text);
    }
    let why = format!("{status}: {}", text.chars().take(300).collect::<String>());
    if status.is_server_error() || status.as_u16() == 429 {
        Err(ProviderError::Busy(why))
    } else {
        Err(ProviderError::Rejected(why))
    }
}

fn request(cfg: &TaskConfig, wav: &[u8]) -> Value {
    let languages = cfg
        .options
        .get("languages")
        .cloned()
        .unwrap_or_else(|| json!(["ru-RU"]));
    json!({
        "content": STANDARD.encode(wav),
        "recognitionModel": {
            "model": cfg.model,
            "audioFormat": { "containerAudio": { "containerAudioType": "WAV" } },
            "textNormalization": { "textNormalization": "TEXT_NORMALIZATION_ENABLED" },
            "languageRestriction": { "restrictionType": "WHITELIST", "languageCode": languages },
        }
    })
}

/// Ответ — объекты JSON один за другим. Фразы с пунктуацией и цифрами — `finalRefinement`; нет их — `final`.
fn transcript(raw: &str) -> String {
    let mut plain = Vec::new();
    let mut refined = Vec::new();
    for v in serde_json::Deserializer::from_str(raw)
        .into_iter::<Value>()
        .map_while(Result::ok)
    {
        let v = v.get("result").unwrap_or(&v);
        if let Some(t) = first(v, "/final/alternatives/0/text") {
            plain.push(t);
        }
        if let Some(t) = first(v, "/finalRefinement/normalizedText/alternatives/0/text") {
            refined.push(t);
        }
    }
    let phrases = if refined.is_empty() { plain } else { refined };
    phrases.join(" ")
}

fn first(v: &Value, path: &str) -> Option<String> {
    v.pointer(path)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refined_phrases_win_and_are_joined() {
        let raw = r#"{"result":{"final":{"alternatives":[{"text":"сколько туфель"}]}}}
{"result":{"finalRefinement":{"finalIndex":"0","normalizedText":{"alternatives":[{"text":"Сколько туфель"}]}}}}
{"result":{"finalRefinement":{"finalIndex":"1","normalizedText":{"alternatives":[{"text":"37 размера?"}]}}}}
{"result":{"eouUpdate":{}}}"#;
        assert_eq!(transcript(raw), "Сколько туфель 37 размера?");
        assert_eq!(transcript(r#"{"final":{"alternatives":[{"text":" да "}]}}"#), "да");
        assert_eq!(transcript(""), "");
    }
}
