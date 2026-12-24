//! Выход к ИИ. Ключи, модели, адреса, инструкции и месячный предел — только на сервере учёта ([`Central`]); сервер на
//! ПК обращается к нему через маршруты-посредники и сам к службам ИИ не ходит.

use std::sync::Arc;

use contracts::assistant::{AssistantBudget, SupportMessage};
use platform::http::BoxFuture;
use platform::{AppError, AppResult, Db};
use serde::{Deserialize, Serialize};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::config::{self, TaskConfig};
use crate::llm::{Ask, ProviderError, Providers, Reply};

/// Нанодолларов в центе.
const NANO_PER_CENT: i64 = 10_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Why {
    /// На сервере нет ключа или задача выключена.
    NotReady,
    /// Месячный предел магазина исчерпан.
    MonthOver,
    /// Служба ИИ не ответила.
    Busy,
    /// Нет связи с сервером учёта.
    Offline,
}

/// Ответ посредника. `before_cents` — расход месяца до этого запроса: по нему видно, что порог пройден именно им.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum Answer<T> {
    Done {
        value: T,
        before_cents: i32,
        budget: AssistantBudget,
    },
    Refused {
        why: Why,
    },
}

pub trait Gate: Send + Sync {
    fn ask<'a>(&'a self, db: &'a Db, tenant: Uuid, ask: &'a Ask) -> BoxFuture<'a, AppResult<Answer<Reply>>>;
    fn speech<'a>(&'a self, db: &'a Db, tenant: Uuid, wav: &'a [u8]) -> BoxFuture<'a, AppResult<Answer<String>>>;
    /// `None` — нет связи с сервером учёта.
    fn budget<'a>(&'a self, db: &'a Db, tenant: Uuid) -> BoxFuture<'a, AppResult<Option<AssistantBudget>>>;
    /// Ответы поддержки после `since` (id последнего полученного). На сервере учёта они уже в базе.
    fn support<'a>(
        &'a self,
        db: &'a Db,
        tenant: Uuid,
        since: Option<Uuid>,
    ) -> BoxFuture<'a, AppResult<Vec<SupportMessage>>>;
}

/// Сервер учёта.
#[derive(Clone)]
pub struct Central {
    providers: Providers,
}

impl Central {
    pub fn new(providers: Providers) -> Central {
        Central { providers }
    }
}

/// Настройка задачи, если она включена и ключ на месте.
async fn ready(conn: &mut PgConnection, key: &str) -> AppResult<Option<(TaskConfig, String)>> {
    let cfg = config::task(conn, key).await?;
    if !cfg.enabled {
        return Ok(None);
    }
    Ok(cfg.key().map(|k| (cfg, k)))
}

async fn spent(conn: &mut PgConnection) -> AppResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT cost_nano FROM ai_spend WHERE month = date_trunc('month', now() AT TIME ZONE 'UTC')::date",
    )
    .fetch_optional(conn)
    .await?
    .unwrap_or(0))
}

fn cents(nano: i64) -> i32 {
    i32::try_from(nano / NANO_PER_CENT).unwrap_or(i32::MAX)
}

async fn budget_in(conn: &mut PgConnection, tenant: Uuid) -> AppResult<AssistantBudget> {
    Ok(AssistantBudget {
        ready: ready(conn, config::CHAT).await?.is_some(),
        speech: ready(conn, config::SPEECH).await?.is_some(),
        spent_cents: cents(spent(conn).await?),
        limit_cents: config::limits(conn).await?.of(tenant),
    })
}

/// Записать расход запроса; ответ — расход месяца до него и после.
async fn charge(db: &Db, tenant: Uuid, cost: i64, tokens: i64) -> AppResult<(i32, AssistantBudget)> {
    let mut tx = db.tenant_tx(tenant).await?;
    let after: i64 = sqlx::query_scalar(
        "INSERT INTO ai_spend (tenant_id, month, cost_nano, requests, tokens)
         VALUES ($1, date_trunc('month', now() AT TIME ZONE 'UTC')::date, $2, 1, $3)
         ON CONFLICT (tenant_id, month) DO UPDATE
         SET cost_nano = ai_spend.cost_nano + EXCLUDED.cost_nano, requests = ai_spend.requests + 1,
             tokens = ai_spend.tokens + EXCLUDED.tokens
         RETURNING cost_nano",
    )
    .bind(tenant)
    .bind(cost)
    .bind(tokens)
    .fetch_one(&mut *tx)
    .await?;
    let mut budget = budget_in(&mut tx, tenant).await?;
    tx.commit().await?;
    budget.spent_cents = cents(after);
    Ok((cents(after.saturating_sub(cost)), budget))
}

impl Central {
    /// Настройка задачи или отказ: выключено, нет ключа, месячный предел.
    async fn open(&self, db: &Db, tenant: Uuid, key: &str) -> AppResult<Result<(TaskConfig, String), Why>> {
        let mut tx = db.tenant_tx(tenant).await?;
        let Some(found) = ready(&mut tx, key).await? else {
            return Ok(Err(Why::NotReady));
        };
        let over = cents(spent(&mut tx).await?) >= config::limits(&mut tx).await?.of(tenant);
        tx.commit().await?;
        Ok(if over { Err(Why::MonthOver) } else { Ok(found) })
    }
}

fn failed(task: &str, e: &ProviderError) -> Why {
    tracing::warn!(task, error = %e, "assistant: служба не ответила");
    match e {
        ProviderError::Busy(_) => Why::Busy,
        ProviderError::Rejected(_) => Why::NotReady,
    }
}

impl Gate for Central {
    fn ask<'a>(&'a self, db: &'a Db, tenant: Uuid, ask: &'a Ask) -> BoxFuture<'a, AppResult<Answer<Reply>>> {
        Box::pin(async move {
            if ask.task != config::CHAT && ask.task != config::RECEIPT {
                return Err(AppError::NotFound);
            }
            let (cfg, key) = match self.open(db, tenant, &ask.task).await? {
                Ok(x) => x,
                Err(why) => return Ok(Answer::Refused { why }),
            };
            let Some(provider) = self.providers.chat.get(cfg.provider.as_str()) else {
                return Err(AppError::Config(format!("нет службы ИИ «{}»", cfg.provider)));
            };
            let system = cfg
                .instructions
                .as_deref()
                .unwrap_or_else(|| crate::prompt::builtin(&ask.task));
            match provider.ask(&cfg, &key, system, ask).await {
                Ok(value) => {
                    let cost = cfg.cost(&value.model, &value.usage);
                    let tokens = value.usage.tokens_in() + value.usage.output;
                    let (before_cents, budget) = charge(db, tenant, cost, tokens).await?;
                    Ok(Answer::Done {
                        value,
                        before_cents,
                        budget,
                    })
                }
                Err(e) => Ok(Answer::Refused {
                    why: failed(&ask.task, &e),
                }),
            }
        })
    }

    fn speech<'a>(&'a self, db: &'a Db, tenant: Uuid, wav: &'a [u8]) -> BoxFuture<'a, AppResult<Answer<String>>> {
        Box::pin(async move {
            let seconds = crate::speech::seconds(wav)?;
            let (cfg, key) = match self.open(db, tenant, config::SPEECH).await? {
                Ok(x) => x,
                Err(why) => return Ok(Answer::Refused { why }),
            };
            let Some(service) = self.providers.speech.get(cfg.provider.as_str()) else {
                return Err(AppError::Config(format!("нет службы речи «{}»", cfg.provider)));
            };
            let started = std::time::Instant::now();
            match service.text(&cfg, &key, wav).await {
                Ok(value) => {
                    let took = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
                    tracing::info!(provider = %cfg.provider, seconds, took_ms = took, "assistant: речь распознана");
                    let (before_cents, budget) = charge(db, tenant, cfg.speech_cost(seconds), 0).await?;
                    Ok(Answer::Done {
                        value,
                        before_cents,
                        budget,
                    })
                }
                Err(e) => Ok(Answer::Refused {
                    why: failed(config::SPEECH, &e),
                }),
            }
        })
    }

    fn budget<'a>(&'a self, db: &'a Db, tenant: Uuid) -> BoxFuture<'a, AppResult<Option<AssistantBudget>>> {
        Box::pin(async move {
            let mut tx = db.tenant_tx(tenant).await?;
            let b = budget_in(&mut tx, tenant).await?;
            tx.commit().await?;
            Ok(Some(b))
        })
    }

    fn support<'a>(
        &'a self,
        db: &'a Db,
        tenant: Uuid,
        since: Option<Uuid>,
    ) -> BoxFuture<'a, AppResult<Vec<SupportMessage>>> {
        Box::pin(crate::tickets::support_since(db, tenant, since))
    }
}

/// Помощник в приложении сервера: один [`Gate`] на все маршруты.
#[derive(Clone)]
pub struct Assistant {
    pub gate: Arc<dyn Gate>,
}

impl Assistant {
    /// Сервер учёта со службами, которые он умеет.
    pub fn central() -> Assistant {
        Assistant {
            gate: Arc::new(Central::new(Providers::standard())),
        }
    }
}
