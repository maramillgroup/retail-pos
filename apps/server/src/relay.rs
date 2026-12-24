//! Помощник на ПК (ADR-0069): сервер ПК обращается к ИИ, распознаванию речи и ответам поддержки только через сервер
//! учёта, с которым он связан. Ни адресов служб, ни ключей, ни названий моделей на ПК нет.

use std::time::Duration;

use contracts::assistant::{AssistantBudget, SupportMessage};
use module_assistant::gate::{Answer, Assistant, Gate, Why};
use module_assistant::llm::{Ask, Reply};
use module_sync::local::{HttpUpstream, upstream_of};
use module_sync::net::Net;
use platform::http::BoxFuture;
use platform::{AppResult, Db};
use sqlx::PgPool;
use uuid::Uuid;

/// Ответ ИИ ждём дольше, чем сервер учёта ждёт саму службу.
const ASK_TIMEOUT: Duration = Duration::from_secs(300);
const SPEECH_TIMEOUT: Duration = Duration::from_secs(75);
const SHORT_TIMEOUT: Duration = Duration::from_secs(8);

pub struct Relay {
    owner: PgPool,
    net: Net,
}

impl Relay {
    pub fn assistant(owner: PgPool, net: Net) -> Assistant {
        Assistant {
            gate: std::sync::Arc::new(Relay { owner, net }),
        }
    }

    async fn upstream(&self) -> AppResult<Option<HttpUpstream>> {
        upstream_of(&self.owner, &self.net).await
    }
}

fn answer<T>(got: Option<Answer<T>>) -> Answer<T> {
    got.unwrap_or(Answer::Refused { why: Why::Offline })
}

impl Gate for Relay {
    fn ask<'a>(&'a self, _: &'a Db, _: Uuid, ask: &'a Ask) -> BoxFuture<'a, AppResult<Answer<Reply>>> {
        Box::pin(async move {
            let Some(up) = self.upstream().await? else {
                return Ok(answer(None));
            };
            let req = up.post("assistant/relay/ask").json(ask).timeout(ASK_TIMEOUT);
            Ok(answer(up.fetch(req).await?))
        })
    }

    fn speech<'a>(&'a self, _: &'a Db, _: Uuid, wav: &'a [u8]) -> BoxFuture<'a, AppResult<Answer<String>>> {
        Box::pin(async move {
            let Some(up) = self.upstream().await? else {
                return Ok(answer(None));
            };
            let req = up
                .post("assistant/relay/speech")
                .header("content-type", "audio/wav")
                .body(wav.to_vec())
                .timeout(SPEECH_TIMEOUT);
            Ok(answer(up.fetch(req).await?))
        })
    }

    fn budget<'a>(&'a self, _: &'a Db, _: Uuid) -> BoxFuture<'a, AppResult<Option<AssistantBudget>>> {
        Box::pin(async move {
            let Some(up) = self.upstream().await? else {
                return Ok(None);
            };
            let req = up.get("assistant/relay/budget").timeout(SHORT_TIMEOUT);
            Ok(up.fetch::<Option<AssistantBudget>>(req).await?.flatten())
        })
    }

    fn support<'a>(&'a self, _: &'a Db, _: Uuid, since: Option<Uuid>) -> BoxFuture<'a, AppResult<Vec<SupportMessage>>> {
        Box::pin(async move {
            let Some(up) = self.upstream().await? else {
                return Ok(vec![]);
            };
            let mut req = up.get("assistant/relay/support").timeout(SHORT_TIMEOUT);
            if let Some(id) = since {
                req = req.query(&[("since", id.to_string())]);
            }
            Ok(up.fetch(req).await?.unwrap_or_default())
        })
    }
}
