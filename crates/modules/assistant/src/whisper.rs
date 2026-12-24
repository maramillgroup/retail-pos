//! Whisper на своём сервере (решение 183): запись уходит на адрес из настроек сервера, ответ — текст. Запрос — тот, что
//! понимают серверы Whisper (`POST …/v1/audio/transcriptions`, как у OpenAI): свою модель подключают адресом и именем.

use std::time::Duration;

use platform::http::BoxFuture;
use reqwest::multipart::{Form, Part};
use serde::Deserialize;

use crate::config::TaskConfig;
use crate::llm::{ProviderError, ProviderResult, Speech};
use crate::speech::http_body;

pub struct Whisper;

impl Speech for Whisper {
    fn text<'a>(&'a self, cfg: &'a TaskConfig, key: &'a str, wav: &'a [u8]) -> BoxFuture<'a, ProviderResult<String>> {
        Box::pin(recognize(cfg, key, wav))
    }
}

#[derive(Deserialize)]
struct Transcript {
    text: String,
}

async fn recognize(cfg: &TaskConfig, key: &str, wav: &[u8]) -> ProviderResult<String> {
    let rejected = |e: reqwest::Error| ProviderError::Rejected(e.without_url().to_string());
    let base = cfg
        .base_url
        .as_deref()
        .ok_or_else(|| ProviderError::Rejected("не задан адрес сервера Whisper".into()))?
        .trim_end_matches('/');
    let file = Part::bytes(wav.to_vec())
        .file_name("speech.wav")
        .mime_str("audio/wav")
        .map_err(rejected)?;
    let mut form = Form::new()
        .text("model", cfg.model.clone())
        .text("response_format", "json")
        .part("file", file);
    // Без языка модель определяет его сама.
    if let Some(language) = cfg.options.get("language").and_then(|l| l.as_str()) {
        form = form.text("language", language.to_owned());
    }
    let mut req = reqwest::Client::builder()
        .timeout(Duration::from_secs(cfg.timeout_secs))
        .build()
        .map_err(rejected)?
        .post(format!("{base}/v1/audio/transcriptions"))
        .multipart(form);
    if !key.is_empty() {
        req = req.bearer_auth(key);
    }
    let r = req
        .send()
        .await
        .map_err(|e| ProviderError::Busy(e.without_url().to_string()))?;
    let t: Transcript =
        serde_json::from_str(&http_body(r).await?).map_err(|e| ProviderError::Rejected(e.to_string()))?;
    Ok(t.text.trim().to_owned())
}

#[cfg(test)]
mod tests {
    use axum::Router;
    use axum::http::StatusCode;
    use axum::routing::post;
    use serde_json::{Value, json};

    use super::*;

    /// Сервер Whisper: отвечает, только если пришли модель, язык и запись.
    async fn server(body: axum::body::Bytes) -> (StatusCode, String) {
        let body = String::from_utf8_lossy(&body);
        let whole = [
            "name=\"model\"",
            "своя-модель",
            "name=\"language\"",
            "speech.wav",
            "RIFF-запись",
        ]
        .iter()
        .all(|p| body.contains(p));
        if !whole {
            return (StatusCode::BAD_REQUEST, "не всё".into());
        }
        (
            StatusCode::OK,
            json!({ "text": " Сколько туфель 37 размера? " }).to_string(),
        )
    }

    fn cfg(base_url: Value) -> TaskConfig {
        serde_json::from_value(json!({
            "enabled": true, "provider": "whisper", "base_url": base_url, "model": "своя-модель", "key_env": "",
            "max_tokens": 0, "timeout_secs": 5, "options": { "language": "ru" }
        }))
        .unwrap()
    }

    #[tokio::test]
    async fn own_server_is_only_an_address_and_a_model() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let app = Router::new().route("/v1/audio/transcriptions", post(server));
        tokio::spawn(async move { axum::serve(listener, app).await });

        let said = recognize(&cfg(json!(url)), "", "RIFF-запись".as_bytes()).await.unwrap();
        assert_eq!(said, "Сколько туфель 37 размера?");
        let refused = recognize(&cfg(json!(url)), "", b"other").await;
        assert!(matches!(refused, Err(ProviderError::Rejected(_))));
        let no_address = recognize(&cfg(Value::Null), "", b"RIFF").await;
        assert!(matches!(no_address, Err(ProviderError::Rejected(_))));
    }
}
