//! Claude (Anthropic) — первый поставщик ИИ (решение 180). Адрес, модель, ключ и пределы — из настроек сервера.

use std::time::Duration;

use anthropic::Client;
use anthropic::types::beta::messages::{BetaMessage, MessageCreateParams};
use platform::http::BoxFuture;
use serde_json::{Value, json};

use crate::config::TaskConfig;
use crate::llm::{Ask, Part, Provider, ProviderError, ProviderResult, Reply, Role, Stop, Usage};

const NAME: &str = "claude";
/// Если сработала защита модели, запрос повторяет запасная модель Anthropic — на стороне её сервера.
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";

pub struct Claude;

impl Provider for Claude {
    fn ask<'a>(
        &'a self,
        cfg: &'a TaskConfig,
        key: &'a str,
        system: &'a str,
        ask: &'a Ask,
    ) -> BoxFuture<'a, ProviderResult<Reply>> {
        Box::pin(async move {
            let timeout = Duration::from_secs(cfg.timeout_secs);
            // Своей модели в своей сети ключ не нужен, а библиотека запрос без ключа не отправляет.
            let key = if key.is_empty() { "none" } else { key };
            let mut builder = Client::builder().api_key(key).total_timeout(timeout).max_retries(1);
            if let Some(url) = &cfg.base_url {
                builder = builder.base_url(url);
            }
            let client = builder.build().map_err(|e| ProviderError::Rejected(e.to_string()))?;
            send(&client, cfg, system, ask).await
        })
    }
}

async fn send(client: &Client, cfg: &TaskConfig, system: &str, ask: &Ask) -> ProviderResult<Reply> {
    let params: MessageCreateParams =
        serde_json::from_value(request(cfg, system, ask)).map_err(|e| ProviderError::Rejected(e.to_string()))?;
    let params = params.add_beta(FALLBACK_BETA);
    let message = client.beta().messages().create(params).await.map_err(|e| {
        if e.is_retryable() {
            ProviderError::Busy(e.to_string())
        } else {
            ProviderError::Rejected(e.to_string())
        }
    })?;
    reply(&message)
}

/// Неизменная часть (инструменты и инструкция) идёт первой и кэшируется: повторные шаги диалога дешевле.
fn request(cfg: &TaskConfig, system: &str, ask: &Ask) -> Value {
    let mut blocks = vec![json!({ "type": "text", "text": system, "cache_control": { "type": "ephemeral" } })];
    if !ask.facts.is_empty() {
        blocks.push(json!({ "type": "text", "text": ask.facts.join("\n") }));
    }
    let messages: Vec<Value> = ask
        .turns
        .iter()
        .map(|t| {
            json!({
                "role": match t.role { Role::User => "user", Role::Assistant => "assistant" },
                "content": t.parts.iter().filter_map(block).collect::<Vec<_>>(),
            })
        })
        .collect();
    let mut body = json!({
        "model": cfg.model,
        "max_tokens": cfg.max_tokens,
        "system": blocks,
        "messages": messages,
        "cache_control": { "type": "ephemeral" },
        "thinking": { "type": "adaptive" },
        "fallbacks": "default",
    });
    if let Some(effort) = &cfg.effort {
        body["output_config"] = json!({ "effort": effort });
    }
    if !ask.tools.is_empty() {
        body["tools"] = ask
            .tools
            .iter()
            .map(|t| json!({ "name": t.name, "description": t.description, "input_schema": t.schema }))
            .collect();
    }
    body
}

fn block(p: &Part) -> Option<Value> {
    Some(match p {
        // Пустой текст API не принимает.
        Part::Text { text } if text.trim().is_empty() => return None,
        Part::Text { text } => json!({ "type": "text", "text": text }),
        Part::File { mime, data } => json!({
            "type": if mime == "application/pdf" { "document" } else { "image" },
            "source": { "type": "base64", "media_type": mime, "data": data },
        }),
        Part::Call { id, name, input } => json!({ "type": "tool_use", "id": id, "name": name, "input": input }),
        Part::Outcome { id, output, error } => {
            json!({ "type": "tool_result", "tool_use_id": id, "content": output, "is_error": error })
        }
        // Служебную часть другой службы Claude не поймёт.
        Part::Opaque { provider, data } if provider == NAME => data.clone(),
        Part::Opaque { .. } => return None,
    })
}

fn reply(m: &BetaMessage) -> ProviderResult<Reply> {
    let v = serde_json::to_value(m).map_err(|e| ProviderError::Rejected(e.to_string()))?;
    parse(&v)
}

fn parse(v: &Value) -> ProviderResult<Reply> {
    let blocks = v.get("content").and_then(Value::as_array).cloned().unwrap_or_default();
    // Ответила запасная модель: размышления и вызовы прежней, что были до границы, обратно не отправляются.
    let boundary = blocks.iter().rposition(|b| kind(b) == "fallback");
    let mut parts = Vec::new();
    for (i, b) in blocks.iter().enumerate() {
        let before = boundary.is_some_and(|n| i < n);
        match kind(b) {
            "text" => parts.push(Part::Text { text: text(b, "text") }),
            "tool_use" if !before => parts.push(Part::Call {
                id: text(b, "id"),
                name: text(b, "name"),
                input: b.get("input").cloned().unwrap_or(Value::Null),
            }),
            "thinking" | "redacted_thinking" if !before => parts.push(opaque(b)),
            "fallback" => parts.push(opaque(b)),
            _ => {}
        }
    }
    let stop = match v.get("stop_reason").and_then(Value::as_str) {
        Some("end_turn" | "stop_sequence") => Stop::Done,
        Some("tool_use") => Stop::Tools,
        Some("refusal") => Stop::Refused,
        // Ответ не по схеме инструмента: его вызовы выполнять нельзя, но повтор может удаться.
        Some("schema_enforcement_failed") => {
            return Err(ProviderError::Busy("ответ не по схеме инструмента".into()));
        }
        _ => Stop::Cut,
    };
    let n = |k: &str| v.pointer(&format!("/usage/{k}")).and_then(Value::as_i64).unwrap_or(0);
    Ok(Reply {
        parts,
        stop,
        usage: Usage {
            input: n("input_tokens"),
            output: n("output_tokens"),
            cache_read: n("cache_read_input_tokens"),
            cache_write: n("cache_creation_input_tokens"),
        },
        model: text(v, "model"),
    })
}

fn kind(b: &Value) -> &str {
    b.get("type").and_then(Value::as_str).unwrap_or_default()
}

fn text(b: &Value, key: &str) -> String {
    b.get(key).and_then(Value::as_str).unwrap_or_default().to_owned()
}

fn opaque(b: &Value) -> Part {
    Part::Opaque {
        provider: NAME.into(),
        data: b.clone(),
    }
}

#[cfg(test)]
mod tests {
    use anthropic::transport::mock::{InstantSleep, MockHttpClient};

    use super::*;
    use crate::llm::{Tool, Turn};

    fn cfg() -> TaskConfig {
        serde_json::from_value(json!({
            "enabled": true, "provider": "claude", "model": "claude-opus-5-6", "key_env": "", "effort": "medium",
            "max_tokens": 1000, "timeout_secs": 5
        }))
        .unwrap()
    }

    fn client(mock: &MockHttpClient) -> Client {
        Client::builder()
            .api_key("test")
            .max_retries(0)
            .http_client(mock.clone())
            .async_sleep(InstantSleep::new())
            .build()
            .unwrap()
    }

    fn message(content: Value, stop: &str) -> Value {
        json!({
            "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-opus-5-6", "content": content,
            "stop_reason": stop, "stop_sequence": null,
            "usage": { "input_tokens": 10, "output_tokens": 5, "cache_read_input_tokens": 100,
                       "cache_creation_input_tokens": 0 }
        })
    }

    #[tokio::test]
    async fn thinking_and_tool_call_go_back_unchanged() {
        let mock = MockHttpClient::new();
        let thinking = json!({ "type": "thinking", "thinking": "", "signature": "sig" });
        mock.push_json(
            200,
            message(
                json!([thinking, { "type": "tool_use", "id": "t1", "name": "find_products", "input": { "q": "туфли" } }]),
                "tool_use",
            )
            .to_string(),
        );
        mock.push_json(
            200,
            message(json!([{ "type": "text", "text": "Готово" }]), "end_turn").to_string(),
        );
        let c = client(&mock);
        let mut ask = Ask {
            task: "chat".into(),
            facts: vec!["Язык: русский".into()],
            turns: vec![Turn {
                role: Role::User,
                parts: vec![Part::Text {
                    text: "Что есть?".into(),
                }],
            }],
            tools: vec![Tool {
                name: "find_products".into(),
                description: "Поиск".into(),
                schema: json!({ "type": "object", "properties": { "q": { "type": "string" } } }),
            }],
        };
        let r = send(&c, &cfg(), "Ты помощник", &ask).await.unwrap();
        assert_eq!(r.stop, Stop::Tools);
        assert_eq!(r.usage.tokens_in(), 110);
        ask.turns.push(Turn {
            role: Role::Assistant,
            parts: r.parts,
        });
        ask.turns.push(Turn {
            role: Role::User,
            parts: vec![Part::Outcome {
                id: "t1".into(),
                output: "[]".into(),
                error: false,
            }],
        });
        let r = send(&c, &cfg(), "Ты помощник", &ask).await.unwrap();
        assert_eq!(r.stop, Stop::Done);
        let sent = request(&cfg(), "Ты помощник", &ask);
        assert_eq!(sent["messages"][1]["content"][0], thinking);
        assert_eq!(sent["messages"][1]["content"][1]["id"], "t1");
        assert_eq!(sent["system"][0]["text"], "Ты помощник");
        assert_eq!(mock.requests().len(), 2);
    }

    #[tokio::test]
    async fn overload_can_be_retried_and_a_wrong_key_cannot() {
        let mock = MockHttpClient::new();
        mock.push_json(
            529,
            r#"{"type":"error","error":{"type":"overloaded_error","message":"busy"}}"#,
        )
        .push_json(
            401,
            r#"{"type":"error","error":{"type":"authentication_error","message":"bad key"}}"#,
        );
        let c = client(&mock);
        let ask = Ask {
            task: "chat".into(),
            facts: vec![],
            turns: vec![Turn {
                role: Role::User,
                parts: vec![Part::Text { text: "?".into() }],
            }],
            tools: vec![],
        };
        assert!(matches!(send(&c, &cfg(), "s", &ask).await, Err(ProviderError::Busy(_))));
        assert!(matches!(
            send(&c, &cfg(), "s", &ask).await,
            Err(ProviderError::Rejected(_))
        ));
    }

    /// Запасная модель: вызов инструмента отказавшей модели не выполняется.
    #[test]
    fn call_before_the_fallback_is_dropped() {
        let r = parse(&message(
            json!([
                { "type": "tool_use", "id": "old", "name": "x", "input": {} },
                { "type": "fallback", "from": { "model": "a" }, "to": { "model": "b" } },
                { "type": "text", "text": "Ответ" }
            ]),
            "end_turn",
        ))
        .unwrap();
        assert_eq!(r.parts.len(), 2);
        assert!(matches!(&r.parts[0], Part::Opaque { data, .. } if data["type"] == "fallback"));
        assert_eq!(
            r.parts[1],
            Part::Text {
                text: "Ответ".into()
            }
        );
    }
}
