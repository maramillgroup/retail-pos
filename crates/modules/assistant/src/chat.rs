//! Диалоги с Помощником: вопрос сохраняется сразу, ответ готовится в фоне (ИИ думает и вызывает инструменты), экран
//! спрашивает диалог, пока ответ в состоянии `pending`.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use chrono::{DateTime, Utc};
use contracts::Permission;
use contracts::assistant::{
    AiCard, AiDialogEdit, AiDialogRow, AiDialogView, AiFile, AiMessageInput, AiMessageView, AiSource, AssistantBudget,
    AssistantSettings, AssistantState,
};
use platform::{AppError, AppResult, AppState, Ctx, Db};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use crate::gate::{Answer, Assistant, Why};
use crate::llm::{Ask, Part, Role, Stop, Turn};
use crate::tools::{self, Found};
use crate::{config, mask, settings};

/// Обращений к ИИ на один вопрос: инструменты вызываются по шагам.
const MAX_STEPS: usize = 12;
/// Ответа нет столько минут — программа закрылась или упала посреди него.
const STALE_MINUTES: i32 = 15;
const MAX_TEXT: usize = 4_000;
const MAX_FILES: usize = 10;
/// Прошлых сообщений диалога в запросе и сколько последних вопросов — с фото.
const HISTORY: i64 = 40;
const TURNS_WITH_FILES: usize = 3;

/// `ai_messages.content`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Content {
    text: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    files: Vec<AiFile>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    cards: Vec<AiCard>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    sources: Vec<AiSource>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    options: Vec<String>,
}

#[derive(FromRow)]
struct MessageRow {
    id: Uuid,
    role: String,
    state: String,
    content: sqlx::types::Json<Content>,
    rating: Option<i16>,
    created_at: DateTime<Utc>,
    stale: bool,
}

const MESSAGES: &str = "SELECT id, role, state, content, rating, created_at,
           (state = 'pending' AND created_at < now() - make_interval(mins => $2)) AS stale
    FROM ai_messages WHERE dialog_id = $1 ORDER BY created_at, id";

fn view_message(m: MessageRow) -> AiMessageView {
    let c = m.content.0;
    AiMessageView {
        id: m.id,
        role: m.role,
        state: if m.stale { "failed".into() } else { m.state },
        text: if m.stale {
            i18n::tr("ai-interrupted").into()
        } else {
            c.text
        },
        files: c.files,
        cards: c.cards,
        sources: c.sources,
        options: c.options,
        rating: m.rating,
        at: m.created_at.to_rfc3339(),
    }
}

/// Вопросов сотрудника сегодня (по дню магазина).
async fn used_today(conn: &mut PgConnection, user: Uuid) -> AppResult<i32> {
    let n: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM ai_messages m JOIN ai_dialogs d ON d.id = m.dialog_id
         WHERE d.user_id = $1 AND m.role = 'user' AND m.created_at >=
               date_trunc('day', now() AT TIME ZONE (SELECT timezone FROM tenants WHERE id = app_tenant()))
               AT TIME ZONE (SELECT timezone FROM tenants WHERE id = app_tenant())",
    )
    .bind(user)
    .fetch_one(conn)
    .await?;
    Ok(i32::try_from(n).unwrap_or(i32::MAX))
}

fn month_over(b: &AssistantBudget) -> bool {
    b.spent_cents >= b.limit_cents
}

pub async fn state(s: &AppState, a: &Assistant, ctx: &Ctx) -> AppResult<AssistantState> {
    let budget = a.gate.budget(&s.db, ctx.tenant_id).await?;
    let user = ctx.user()?;
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    let set = settings::load(&mut tx).await?;
    let first_name: String = sqlx::query_scalar("SELECT first_name FROM users WHERE id = $1")
        .bind(user)
        .fetch_one(&mut *tx)
        .await?;
    let owner = module_auth::is_owner(&mut tx, user).await?;
    let used_today = used_today(&mut tx, user).await?;
    tx.commit().await?;
    Ok(AssistantState {
        ready: budget.is_some_and(|b| b.ready),
        offline: budget.is_none(),
        speech: budget.is_some_and(|b| b.speech),
        first_name,
        used_today,
        limit_today: (!owner).then_some(set.limit_per_user_day),
        month_over: budget.as_ref().is_some_and(month_over),
        can_receipt: set.drafts_enabled && ctx.granted.has(Permission::StockReceiptDraft),
    })
}

#[derive(FromRow)]
struct DialogRow {
    id: Uuid,
    title: String,
    kind: String,
    pinned: bool,
    user_id: Uuid,
    author: String,
    at: DateTime<Utc>,
}

const DIALOGS: &str = "SELECT d.id, d.title, d.kind, d.pinned, d.user_id, u.first_name AS author,
           coalesce((SELECT max(m.created_at) FROM ai_messages m WHERE m.dialog_id = d.id), d.created_at) AS at
    FROM ai_dialogs d JOIN users u ON u.id = d.user_id WHERE d.archived_at IS NULL";

/// Свои диалоги; с правом видеть диалоги сотрудников — все. Пустые (ничего не написано) чужие не видны.
pub async fn list(db: &Db, ctx: &Ctx, q: Option<&str>) -> AppResult<Vec<AiDialogRow>> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows: Vec<DialogRow> = sqlx::query_as(&format!(
        "{DIALOGS} AND (d.user_id = $1 OR ($2 AND EXISTS (SELECT 1 FROM ai_messages m WHERE m.dialog_id = d.id)))
         ORDER BY d.pinned DESC, at DESC LIMIT 500"
    ))
    .bind(user)
    .bind(ctx.granted.has(Permission::AiDialogsAll))
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let q = q.unwrap_or_default();
    Ok(rows
        .into_iter()
        .filter(|d| platform::text::matches_words([d.title.as_str(), d.author.as_str()], q))
        .map(|d| AiDialogRow {
            id: d.id,
            title: d.title,
            kind: d.kind,
            pinned: d.pinned,
            at: d.at.to_rfc3339(),
            author: (d.user_id != user).then_some(d.author),
        })
        .collect())
}

async fn dialog(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<DialogRow> {
    let d: Option<DialogRow> = sqlx::query_as(&format!("{DIALOGS} AND d.id = $1"))
        .bind(id)
        .fetch_optional(conn)
        .await?;
    let user = ctx.user()?;
    d.filter(|d| d.user_id == user || ctx.granted.has(Permission::AiDialogsAll))
        .ok_or(AppError::NotFound)
}

/// Свой диалог: чужой можно только читать.
async fn own(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<DialogRow> {
    let d = dialog(conn, ctx, id).await?;
    if d.user_id != ctx.user()? {
        return Err(AppError::Forbidden);
    }
    Ok(d)
}

async fn view_in(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<AiDialogView> {
    let d = dialog(&mut *conn, ctx, id).await?;
    let messages: Vec<MessageRow> = sqlx::query_as(MESSAGES)
        .bind(id)
        .bind(STALE_MINUTES)
        .fetch_all(conn)
        .await?;
    Ok(AiDialogView {
        id: d.id,
        title: d.title,
        kind: d.kind,
        pinned: d.pinned,
        mine: ctx.user_id == Some(d.user_id),
        author: d.author,
        messages: messages.into_iter().map(view_message).collect(),
    })
}

pub async fn view(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<AiDialogView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    view_in(&mut tx, ctx, id).await
}

pub async fn create(db: &Db, ctx: &Ctx, kind: &str) -> AppResult<AiDialogView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let title = match kind {
        "chat" => String::new(),
        "receipt" => {
            if !ctx.granted.has(Permission::StockReceiptDraft) || !settings::load(&mut tx).await?.drafts_enabled {
                return Err(AppError::Forbidden);
            }
            let offset = module_core::settings::tenant_offset(&mut tx).await?;
            let at = module_core::settings::local_text(Utc::now(), offset);
            i18n::t!("ai-receipt-title", at = at)
        }
        _ => return Err(AppError::NotFound),
    };
    let id = Uuid::now_v7();
    sqlx::query("INSERT INTO ai_dialogs (id, tenant_id, user_id, title, kind) VALUES ($1, $2, $3, $4, $5)")
        .bind(id)
        .bind(ctx.tenant_id)
        .bind(ctx.user()?)
        .bind(title)
        .bind(kind)
        .execute(&mut *tx)
        .await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

pub async fn edit(db: &Db, ctx: &Ctx, id: Uuid, e: &AiDialogEdit) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    own(&mut tx, ctx, id).await?;
    let title = e.title.as_deref().map(str::trim);
    if title.is_some_and(|t| t.is_empty() || t.chars().count() > 120) {
        return Err(AppError::Validation(i18n::tr("ai-title-length").into()));
    }
    sqlx::query("UPDATE ai_dialogs SET title = coalesce($2, title), pinned = coalesce($3, pinned) WHERE id = $1")
        .bind(id)
        .bind(title)
        .bind(e.pinned)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn delete(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    own(&mut tx, ctx, id).await?;
    // Строки остаются до конца срока хранения: по ним считается дневной предел.
    sqlx::query("UPDATE ai_dialogs SET archived_at = now(), pinned = false WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn rate(db: &Db, ctx: &Ctx, message: Uuid, rating: Option<i16>) -> AppResult<()> {
    if rating.is_some_and(|r| r != 1 && r != -1) {
        return Err(AppError::NotFound);
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let done = sqlx::query(
        "UPDATE ai_messages m SET rating = $2 FROM ai_dialogs d
         WHERE m.id = $1 AND d.id = m.dialog_id AND d.user_id = $3 AND m.role = 'assistant' AND m.state = 'done'",
    )
    .bind(message)
    .bind(rating)
    .bind(ctx.user()?)
    .execute(&mut *tx)
    .await?;
    if done.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    tx.commit().await?;
    Ok(())
}

async fn insert(
    conn: &mut PgConnection,
    ctx: &Ctx,
    dialog: Uuid,
    role: &str,
    state: &str,
    content: &Content,
) -> AppResult<Uuid> {
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO ai_messages (id, tenant_id, dialog_id, role, state, content, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp())",
    )
    .bind(id)
    .bind(ctx.tenant_id)
    .bind(dialog)
    .bind(role)
    .bind(state)
    .bind(sqlx::types::Json(content))
    .execute(conn)
    .await?;
    Ok(id)
}

/// Первая фраза — название диалога.
fn title_of(text: &str) -> String {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or_default();
    if line.chars().count() <= 60 {
        return line.to_owned();
    }
    let cut: String = line.chars().take(60).collect();
    let cut = cut.rsplit_once(' ').map_or(cut.as_str(), |(head, _)| head).to_owned();
    format!("{cut}…")
}

/// Вопрос сотрудника. Ответ — диалог с сообщением «думает»; сам ответ появится в нём.
pub async fn send(s: &AppState, a: &Assistant, ctx: &Ctx, id: Uuid, m: &AiMessageInput) -> AppResult<AiDialogView> {
    let text = m.text.trim();
    if (text.is_empty() && m.files.is_empty()) || text.chars().count() > MAX_TEXT || m.files.len() > MAX_FILES {
        return Err(AppError::Validation(i18n::tr("ai-message-size").into()));
    }
    let user = ctx.user()?;
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    let d = own(&mut tx, ctx, id).await?;
    // Два нажатия «Отправить» подряд — одно сообщение: вопросы одного диалога идут по очереди.
    sqlx::query("SELECT 1 FROM ai_dialogs WHERE id = $1 FOR UPDATE")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let busy: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM ai_messages WHERE dialog_id = $1 AND state = 'pending'
                        AND created_at >= now() - make_interval(mins => $2))",
    )
    .bind(id)
    .bind(STALE_MINUTES)
    .fetch_one(&mut *tx)
    .await?;
    if busy {
        return Err(AppError::Conflict(i18n::tr("ai-still-answering").into()));
    }
    for f in &m.files {
        if !module_core::files::exists(&mut tx, f.id).await? {
            return Err(AppError::NotFound);
        }
    }
    let set = settings::load(&mut tx).await?;
    if !module_auth::is_owner(&mut tx, user).await? && used_today(&mut tx, user).await? >= set.limit_per_user_day {
        if set.on_limit == "ask_owner" {
            crate::alerts::limit_reached(&mut tx, ctx, set.limit_per_user_day).await?;
            tx.commit().await?;
        }
        return Err(AppError::TooMany(i18n::t!(
            "ai-day-limit",
            limit = set.limit_per_user_day
        )));
    }
    let question = Content {
        text: text.into(),
        files: m.files.clone(),
        ..Content::default()
    };
    insert(&mut tx, ctx, id, "user", "done", &question).await?;
    let answer = insert(&mut tx, ctx, id, "assistant", "pending", &Content::default()).await?;
    if d.title.is_empty() {
        let title = if text.is_empty() {
            i18n::tr("ai-photo-title").to_owned()
        } else {
            title_of(text)
        };
        sqlx::query("UPDATE ai_dialogs SET title = $2 WHERE id = $1")
            .bind(id)
            .bind(title)
            .execute(&mut *tx)
            .await?;
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;

    let (s, a, ctx, lang) = (s.clone(), a.clone(), ctx.clone(), i18n::current());
    tokio::spawn(i18n::scope(lang, async move {
        let done = answer_to(&s, &a, &ctx, id, answer, &d.kind, &set).await;
        let (state, content, usage) = match done {
            Ok(Outcome { content, tokens, ok }) => (if ok { "done" } else { "failed" }, content, tokens),
            Err(e) => {
                tracing::error!(error = ?e, "assistant: ответ не готов");
                let content = Content {
                    text: i18n::tr("ai-failed").into(),
                    ..Content::default()
                };
                ("failed", content, (0, 0))
            }
        };
        if let Err(e) = finish(&s.db, &ctx, answer, state, &content, usage).await {
            tracing::error!(error = ?e, "assistant: ответ не сохранён");
        }
    }));
    Ok(v)
}

async fn finish(
    db: &Db,
    ctx: &Ctx,
    id: Uuid,
    state: &str,
    content: &Content,
    (tokens_in, tokens_out): (i64, i64),
) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let int = |n: i64| i32::try_from(n).unwrap_or(i32::MAX);
    sqlx::query("UPDATE ai_messages SET state = $2, content = $3, tokens_in = $4, tokens_out = $5 WHERE id = $1")
        .bind(id)
        .bind(state)
        .bind(sqlx::types::Json(content))
        .bind(int(tokens_in))
        .bind(int(tokens_out))
        .execute(&mut *tx)
        .await?;
    for c in &content.cards {
        sqlx::query(
            "INSERT INTO ai_drafts (id, tenant_id, message_id, entity, entity_id) VALUES ($1, $2, $3, 'document', $4)",
        )
        .bind(Uuid::now_v7())
        .bind(ctx.tenant_id)
        .bind(id)
        .bind(c.id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

struct Outcome {
    content: Content,
    tokens: (i64, i64),
    ok: bool,
}

pub(crate) fn why_text(why: Why) -> &'static str {
    match why {
        Why::NotReady => i18n::tr("ai-not-ready"),
        Why::MonthOver => i18n::tr("ai-month-over"),
        Why::Busy => i18n::tr("ai-busy"),
        Why::Offline => i18n::tr("ai-offline"),
    }
}

async fn answer_to(
    s: &AppState,
    a: &Assistant,
    ctx: &Ctx,
    dialog: Uuid,
    answer: Uuid,
    kind: &str,
    set: &AssistantSettings,
) -> AppResult<Outcome> {
    let task = if kind == "receipt" {
        config::RECEIPT
    } else {
        config::CHAT
    };
    let mut ask = Ask {
        task: task.into(),
        facts: facts(&s.db, ctx, set).await?,
        turns: history(s, ctx, dialog, answer).await?,
        tools: tools::list(ctx, set),
    };
    let mut found = Found::default();
    let mut tokens = (0_i64, 0_i64);
    let end = |text: &str, ok: bool, found: Found, tokens: (i64, i64)| {
        let (text, options) = split_options(text);
        Ok(Outcome {
            content: Content {
                text,
                options,
                files: vec![],
                cards: found.cards,
                sources: found.sources,
            },
            tokens,
            ok,
        })
    };
    for _ in 0..MAX_STEPS {
        let reply = match a.gate.ask(&s.db, ctx.tenant_id, &ask).await? {
            Answer::Done {
                value,
                before_cents,
                budget,
            } => {
                crate::alerts::budget(&s.db, ctx, set.notify_at_pct, before_cents, &budget).await;
                value
            }
            Answer::Refused { why } => return end(why_text(why), false, found, tokens),
        };
        tokens.0 += reply.usage.tokens_in();
        tokens.1 += reply.usage.output;
        let text = reply
            .parts
            .iter()
            .filter_map(|p| match p {
                Part::Text { text } => Some(text.trim()),
                _ => None,
            })
            .filter(|t| !t.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n");
        match reply.stop {
            Stop::Done if text.is_empty() => return end(i18n::tr("ai-failed"), false, found, tokens),
            Stop::Done => return end(&text, true, found, tokens),
            Stop::Refused => return end(i18n::tr("ai-refused"), false, found, tokens),
            Stop::Cut => {
                let text = format!("{text}\n\n{}", unfinished(&found, i18n::tr("ai-cut")));
                return end(text.trim(), true, found, tokens);
            }
            Stop::Tools => {}
        }
        let mut results = Vec::new();
        for p in &reply.parts {
            if let Part::Call { id, name, input } = p {
                let done = tools::run(&s.db, ctx, set, tools::By::Dialog(dialog), (name, input), &mut found).await;
                let (output, error) = match done {
                    Ok(o) => (o, false),
                    Err(e) => (e, true),
                };
                results.push(Part::Outcome {
                    id: id.clone(),
                    output: mask::phones(&output),
                    error,
                });
            }
        }
        ask.turns.push(Turn {
            role: Role::Assistant,
            parts: reply.parts,
        });
        ask.turns.push(Turn {
            role: Role::User,
            parts: results,
        });
    }
    let text = unfinished(&found, i18n::tr("ai-too-many-steps"));
    end(text, !found.cards.is_empty(), found, tokens)
}

/// Ответ оборвался, а черновик приёмки уже есть: в нём может быть только часть строк — сказать об этом прямо.
fn unfinished(found: &Found, otherwise: &'static str) -> &'static str {
    if found.cards.iter().any(|c| c.kind == "receipt") {
        i18n::tr("ai-partly-read")
    } else {
        otherwise
    }
}

/// Что ИИ нужно знать о магазине и сотруднике. Имён и названия магазина среди сведений нет.
pub(crate) async fn facts(db: &Db, ctx: &Ctx, set: &AssistantSettings) -> AppResult<Vec<String>> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let offset = module_core::settings::tenant_offset(&mut tx).await?;
    let currency = module_core::tenants::currency(&mut tx, ctx.tenant_id).await?;
    let role = module_auth::role_name(&mut tx, user).await?.unwrap_or_default();
    tx.commit().await?;
    let kk = match set.answer_lang.as_str() {
        "kk" => true,
        "ru" => false,
        _ => i18n::current() == i18n::Lang::Kk,
    };
    let mut f = vec![
        format!("Язык ответа: {}.", if kk { "казахский" } else { "русский" }),
        format!("Сегодня {}.", Utc::now().with_timezone(&offset).format("%Y-%m-%d")),
        format!(
            "Валюта магазина: {currency}{}.",
            if currency == "KZT" { ", знак ₸" } else { "" }
        ),
        format!("Роль сотрудника: {role}."),
    ];
    if !set.data_enabled {
        f.push("Владелец выключил ответы о данных магазина: отвечай только о работе в программе.".into());
    }
    if !set.drafts_enabled {
        f.push("Владелец выключил подготовку черновиков.".into());
    }
    if !ctx.granted.has(Permission::StockProductsViewCost) {
        f.push("Закупочные цены и прибыль этому сотруднику не видны.".into());
    }
    Ok(f)
}

/// Прошлые сообщения: только тексты и отметки о созданных черновиках; фото — у последних вопросов.
async fn history(s: &AppState, ctx: &Ctx, dialog: Uuid, answer: Uuid) -> AppResult<Vec<Turn>> {
    let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
    let mut rows: Vec<MessageRow> = sqlx::query_as(
        "SELECT id, role, state, content, rating, created_at, false AS stale FROM ai_messages
         WHERE dialog_id = $1 AND id <> $2 AND state = 'done' ORDER BY created_at DESC, id DESC LIMIT $3",
    )
    .bind(dialog)
    .bind(answer)
    .bind(HISTORY)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let mut with_files = TURNS_WITH_FILES;
    let mut turns: Vec<Turn> = Vec::new();
    for m in rows.drain(..) {
        let c = m.content.0;
        let role = if m.role == "user" { Role::User } else { Role::Assistant };
        let mut parts = Vec::new();
        if !c.files.is_empty() {
            if with_files > 0 {
                with_files -= 1;
                for f in &c.files {
                    let (mime, bytes) = module_core::files::download(&s.db, &s.files, ctx, f.id).await?;
                    parts.push(Part::File {
                        mime,
                        data: STANDARD.encode(bytes),
                    });
                }
            } else {
                parts.push(Part::Text {
                    text: format!("[Раньше приложено файлов: {}]", c.files.len()),
                });
            }
        }
        let mut text = mask::phones(&c.text);
        for card in &c.cards {
            text.push_str(&format!("\n[Создан черновик: {}, document_id {}]", card.title, card.id));
        }
        if !text.trim().is_empty() {
            parts.push(Part::Text { text });
        }
        // Вопросы, на которые ответа не было, идут подряд — объединяются в одно сообщение.
        match turns.last_mut() {
            Some(t) if t.role == role => {
                parts.append(&mut t.parts);
                t.parts = parts;
            }
            _ => turns.push(Turn { role, parts }),
        }
    }
    turns.reverse();
    // Диалог для ИИ начинается с сотрудника.
    if turns.first().is_some_and(|t| t.role == Role::Assistant) {
        turns.remove(0);
    }
    Ok(turns)
}

/// Последняя строка `[[Да|Нет]]` — варианты ответа кнопками.
fn split_options(text: &str) -> (String, Vec<String>) {
    let text = text.trim();
    let (head, last) = text.rsplit_once('\n').unwrap_or(("", text));
    let Some(inner) = last.trim().strip_prefix("[[").and_then(|l| l.strip_suffix("]]")) else {
        return (text.to_owned(), vec![]);
    };
    let options = inner
        .split('|')
        .map(str::trim)
        .filter(|o| !o.is_empty())
        .take(4)
        .map(str::to_owned)
        .collect();
    (head.trim().to_owned(), options)
}

/// Голос → текст для поля ввода.
pub async fn speech(s: &AppState, a: &Assistant, ctx: &Ctx, wav: &[u8]) -> AppResult<String> {
    crate::speech::seconds(wav)?;
    match a.gate.speech(&s.db, ctx.tenant_id, wav).await? {
        Answer::Done {
            value,
            before_cents,
            budget,
        } => {
            let mut tx = s.db.tenant_tx(ctx.tenant_id).await?;
            let pct = settings::load(&mut tx).await?.notify_at_pct;
            tx.commit().await?;
            crate::alerts::budget(&s.db, ctx, pct, before_cents, &budget).await;
            if value.trim().is_empty() {
                return Err(AppError::Validation(i18n::tr("speech-empty").into()));
            }
            Ok(value)
        }
        Answer::Refused { why } => Err(AppError::Validation(why_text(why).into())),
    }
}

/// Программа запустилась заново: ответы, которые готовились до этого, уже не придут.
pub async fn interrupted(db: &Db, tenant: Uuid) -> AppResult<()> {
    let content = Content {
        text: i18n::tr("ai-interrupted").into(),
        ..Content::default()
    };
    let mut tx = db.tenant_tx(tenant).await?;
    sqlx::query("UPDATE ai_messages SET state = 'failed', content = $1 WHERE state = 'pending'")
        .bind(sqlx::types::Json(content))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Удаление старых диалогов по сроку хранения магазина — раз в сутки.
pub fn spawn_cleanup(db: Db) {
    tokio::spawn(async move {
        loop {
            let done: AppResult<()> = async {
                let mut tx = db.system_tx().await?;
                sqlx::query("SELECT assistant_cleanup()").execute(&mut *tx).await?;
                tx.commit().await?;
                Ok(())
            }
            .await;
            if let Err(e) = done {
                tracing::warn!(error = %e, "assistant: старые диалоги не удалены");
            }
            tokio::time::sleep(std::time::Duration::from_secs(24 * 3600)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_are_buttons_only_on_the_last_line() {
        assert_eq!(
            split_options("Какую наценку поставить?\n[[80 %|100 %]]"),
            (
                "Какую наценку поставить?".to_owned(),
                vec!["80 %".to_owned(), "100 %".to_owned()]
            )
        );
        assert_eq!(split_options("[[а|б]]\nТекст").1, Vec::<String>::new());
    }

    #[test]
    fn title_is_the_first_phrase() {
        assert_eq!(title_of("\n Что заканчивается?\nРазмер 37"), "Что заканчивается?");
        let long = title_of(&"слово ".repeat(30));
        assert!(long.chars().count() <= 61 && long.ends_with("слово…"));
    }
}
