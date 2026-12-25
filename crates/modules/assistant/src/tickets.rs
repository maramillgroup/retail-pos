//! Обращения разработчику программы (решение 181): хранятся у магазина и на сервере учёта. Сотрудник пишет на своём
//! компьютере, обмен доставляет обращение на сервер, сервер — в канал поддержки (сейчас Telegram, `support.rs`).
//! Ответ поддержки компьютер забирает у сервера сам ([`pull_support`]).

use std::collections::HashMap;

use chrono::{DateTime, Utc};
use contracts::assistant::{
    AiFile, NewTicket, SupportMessage, TicketFilter, TicketList, TicketMessageView, TicketReply, TicketRow, TicketView,
};
use contracts::stock::PersonRef;
use contracts::{Permission, numbering};
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::{Value, json};
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use crate::gate::Gate;

const MAX_TEXT: usize = 5_000;
const MAX_FILES: usize = 10;

#[derive(FromRow)]
struct Row {
    id: Uuid,
    number: i32,
    kind: String,
    subject: String,
    user_id: Uuid,
    author: String,
    app_version: String,
    device_info: Value,
    status: String,
    updated_at: DateTime<Utc>,
    answered: bool,
    bodies: String,
}

/// Статус — последний, который указала поддержка.
const TICKETS: &str = "SELECT t.id, t.number, t.kind, t.subject, t.user_id, u.first_name AS author, t.app_version,
           t.device_info,
           coalesce((SELECT m.status FROM ticket_messages m WHERE m.ticket_id = t.id AND m.status IS NOT NULL
                     ORDER BY m.created_at DESC, m.id DESC LIMIT 1), 'new') AS status,
           coalesce((SELECT max(m.created_at) FROM ticket_messages m WHERE m.ticket_id = t.id), t.created_at)
               AS updated_at,
           coalesce((SELECT m.author = 'support' FROM ticket_messages m WHERE m.ticket_id = t.id
                     ORDER BY m.created_at DESC, m.id DESC LIMIT 1), false) AS answered,
           coalesce((SELECT string_agg(m.body, ' ') FROM ticket_messages m WHERE m.ticket_id = t.id), '') AS bodies
    FROM tickets t JOIN users u ON u.id = t.user_id";

impl Row {
    fn view(&self) -> TicketRow {
        TicketRow {
            id: self.id,
            number: self.number,
            kind: self.kind.clone(),
            status: self.status.clone(),
            subject: self.subject.clone(),
            author: self.author.clone(),
            updated_at: self.updated_at.to_rfc3339(),
            answered: self.answered,
        }
    }

    fn visible(&self, ctx: &Ctx) -> bool {
        ctx.granted.all(Permission::AiTicketsAll) || Some(self.user_id) == ctx.user_id
    }
}

pub async fn list(db: &Db, ctx: &Ctx, f: &TicketFilter) -> AppResult<TicketList> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let all: Vec<Row> = sqlx::query_as(&format!("{TICKETS} ORDER BY updated_at DESC, t.id"))
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let visible: Vec<Row> = all.into_iter().filter(|r| r.visible(ctx)).collect();
    let mut authors: Vec<PersonRef> = Vec::new();
    for r in &visible {
        if !authors.iter().any(|a| a.id == r.user_id) {
            authors.push(PersonRef {
                id: r.user_id,
                name: r.author.clone(),
            });
        }
    }
    authors.sort_by(|a, b| a.name.cmp(&b.name));
    let q = f.q.as_deref().unwrap_or_default().trim().trim_start_matches('№').trim();
    let rows: Vec<TicketRow> = visible
        .iter()
        .filter(|r| f.kind.as_ref().is_none_or(|k| *k == r.kind))
        .filter(|r| f.status.as_ref().is_none_or(|s| *s == r.status))
        .filter(|r| f.author_id.is_none_or(|a| a == r.user_id))
        .filter(|r| {
            let number = numbering::text(r.number);
            numbering::parse(q).is_some_and(|n| numbering::matches(r.number, n))
                || platform::text::matches_words([number.as_str(), r.subject.as_str(), r.bodies.as_str()], q)
        })
        .map(Row::view)
        .collect();
    Ok(TicketList {
        count: i32::try_from(rows.len()).unwrap_or(i32::MAX),
        rows,
        authors,
        all: ctx.granted.all(Permission::AiTicketsAll),
    })
}

#[derive(FromRow)]
struct MessageRow {
    id: Uuid,
    author: String,
    name: Option<String>,
    body: String,
    files: Vec<Uuid>,
    status: Option<String>,
    created_at: DateTime<Utc>,
}

async fn view_in(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<TicketView> {
    let row: Option<Row> = sqlx::query_as(&format!("{TICKETS} WHERE t.id = $1"))
        .bind(id)
        .fetch_optional(&mut *conn)
        .await?;
    let row = row.filter(|r| r.visible(ctx)).ok_or(AppError::NotFound)?;
    let messages: Vec<MessageRow> = sqlx::query_as(
        "SELECT m.id, m.author, u.first_name AS name, m.body, m.files, m.status, m.created_at
         FROM ticket_messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.ticket_id = $1
         ORDER BY m.created_at, m.id",
    )
    .bind(id)
    .fetch_all(&mut *conn)
    .await?;
    let ids: Vec<Uuid> = messages.iter().flat_map(|m| m.files.iter().copied()).collect();
    let mimes: HashMap<Uuid, String> = sqlx::query_as("SELECT id, mime FROM files WHERE id = ANY($1)")
        .bind(ids)
        .fetch_all(conn)
        .await?
        .into_iter()
        .collect();
    let files = |ids: &[Uuid]| -> Vec<AiFile> {
        (1_i32..)
            .zip(ids)
            .map(|(n, id)| AiFile {
                id: *id,
                name: i18n::t!("ticket-file", number = n),
                mime: mimes.get(id).cloned().unwrap_or_default(),
            })
            .collect()
    };
    let info = |k: &str, label: &str| {
        row.device_info
            .get(k)
            .and_then(Value::as_str)
            .map(|v| format!("{label}: {v}"))
    };
    Ok(TicketView {
        app_version: row.app_version.clone(),
        device_info: [
            info("screen", i18n::tr("ticket-screen")),
            info("platform", i18n::tr("ticket-platform")),
        ]
        .into_iter()
        .flatten()
        .collect(),
        messages: messages
            .into_iter()
            .map(|m| TicketMessageView {
                id: m.id,
                name: m.name.unwrap_or_else(|| i18n::tr("ticket-support").into()),
                author: m.author,
                body: m.body,
                files: files(&m.files),
                status: m.status,
                at: m.created_at.to_rfc3339(),
            })
            .collect(),
        row: row.view(),
    })
}

pub async fn view(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<TicketView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    view_in(&mut tx, ctx, id).await
}

async fn check(conn: &mut PgConnection, body: &str, files: &[Uuid]) -> AppResult<String> {
    let body = body.trim();
    if body.is_empty() || body.chars().count() > MAX_TEXT || files.len() > MAX_FILES {
        return Err(AppError::Validation(i18n::tr("ticket-body-length").into()));
    }
    for f in files {
        if !module_core::files::exists(conn, *f).await? {
            return Err(AppError::NotFound);
        }
    }
    Ok(body.to_owned())
}

async fn add_message(conn: &mut PgConnection, ctx: &Ctx, ticket: Uuid, body: &str, files: &[Uuid]) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO ticket_messages (id, tenant_id, ticket_id, author, user_id, body, files, created_at)
         VALUES ($1, $2, $3, 'user', $4, $5, $6, clock_timestamp())",
    )
    .bind(Uuid::now_v7())
    .bind(ctx.tenant_id)
    .bind(ticket)
    .bind(ctx.user()?)
    .bind(body)
    .bind(files)
    .execute(conn)
    .await?;
    Ok(())
}

/// Тема — первая фраза обращения, до 80 знаков.
fn subject(body: &str) -> String {
    let line = body.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or_default();
    let phrase = line.split_inclusive(['.', '!', '?']).next().unwrap_or(line);
    let phrase = phrase.trim().trim_end_matches('.');
    if phrase.chars().count() <= 80 {
        return phrase.to_owned();
    }
    format!("{}…", phrase.chars().take(79).collect::<String>().trim_end())
}

fn short(v: Option<&str>) -> Option<String> {
    v.map(|s| s.trim().chars().take(120).collect::<String>())
        .filter(|s| !s.is_empty())
}

pub async fn create(db: &Db, ctx: &Ctx, t: &NewTicket) -> AppResult<TicketView> {
    if !["question", "bug", "idea"].contains(&t.kind.as_str()) {
        return Err(AppError::NotFound);
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let body = check(&mut tx, &t.body, &t.files).await?;
    let id = Uuid::now_v7();
    let mut info = serde_json::Map::new();
    for (k, v) in [("screen", &t.screen), ("platform", &t.platform)] {
        if let Some(v) = short(v.as_deref()) {
            info.insert(k.into(), json!(v));
        }
    }
    // Номер — свой счёт у каждого компьютера (ADR-0063); два обращения одновременно — по очереди.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('tickets' || $1))")
        .bind(ctx.tenant_id.to_string())
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO tickets (id, tenant_id, number, kind, subject, user_id, app_version, device_info)
         VALUES ($1, $2, (SELECT coalesce(max(number), node_no() * $8) + 1 FROM tickets WHERE number / $8 = node_no()), $3, $4, $5, $6, $7)",
    )
    .bind(id)
    .bind(ctx.tenant_id)
    .bind(&t.kind)
    .bind(subject(&body))
    .bind(ctx.user()?)
    .bind(short(t.app_version.as_deref()).unwrap_or_default())
    .bind(Value::Object(info))
    .bind(numbering::PER_NODE)
    .execute(&mut *tx)
    .await?;
    add_message(&mut tx, ctx, id, &body, &t.files).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

pub async fn reply(db: &Db, ctx: &Ctx, id: Uuid, r: &TicketReply) -> AppResult<TicketView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    view_in(&mut tx, ctx, id).await?;
    let body = check(&mut tx, &r.body, &r.files).await?;
    add_message(&mut tx, ctx, id, &body, &r.files).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

#[derive(FromRow)]
struct SupportRow {
    id: Uuid,
    ticket_id: Uuid,
    body: String,
    status: Option<String>,
    created_at: DateTime<Utc>,
}

/// Сервер учёта: ответы поддержки магазину новее `since`.
pub async fn support_since(db: &Db, tenant: Uuid, since: Option<Uuid>) -> AppResult<Vec<SupportMessage>> {
    let mut tx = db.tenant_tx(tenant).await?;
    let rows: Vec<SupportRow> = sqlx::query_as(
        "SELECT id, ticket_id, body, status, created_at FROM ticket_messages
         WHERE author = 'support' AND ($1::uuid IS NULL OR id > $1) ORDER BY id LIMIT 200",
    )
    .bind(since)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|r| SupportMessage {
            id: r.id,
            ticket_id: r.ticket_id,
            body: r.body,
            status: r.status,
            created_at: r.created_at.to_rfc3339(),
        })
        .collect())
}

/// ПК: забрать новые ответы поддержки, записать у себя и уведомить автора обращения. Ответ — сколько пришло.
pub async fn pull_support(db: &Db, gate: &dyn Gate, tenant: Uuid) -> AppResult<usize> {
    let mut tx = db.tenant_tx(tenant).await?;
    let tickets: i64 = sqlx::query_scalar("SELECT count(*) FROM tickets")
        .fetch_one(&mut *tx)
        .await?;
    // Id ответов — UUID v7 одного сервера: растут со временем.
    let last: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM ticket_messages WHERE author = 'support' ORDER BY id DESC LIMIT 1")
            .fetch_optional(&mut *tx)
            .await?;
    tx.commit().await?;
    if tickets == 0 {
        return Ok(0);
    }
    // Без связи новых ответов нет, но об уже пришедших обменом сообщить надо.
    let fresh = gate.support(db, tenant, last).await;
    let mut tx = db.tenant_tx(tenant).await?;
    let mut n = 0;
    for m in fresh.iter().flatten() {
        let at = DateTime::parse_from_rfc3339(&m.created_at).map_err(|e| AppError::Internal(e.to_string()))?;
        let done = sqlx::query(
            "INSERT INTO ticket_messages (id, tenant_id, ticket_id, author, body, status, created_at)
             SELECT $1, $2, t.id, 'support', $4, $5, $6 FROM tickets t WHERE t.id = $3 ON CONFLICT (id) DO NOTHING",
        )
        .bind(m.id)
        .bind(tenant)
        .bind(m.ticket_id)
        .bind(&m.body)
        .bind(&m.status)
        .bind(at)
        .execute(&mut *tx)
        .await?;
        n += usize::try_from(done.rows_affected()).unwrap_or(0);
    }
    tell_replies(&mut tx, tenant).await?;
    tx.commit().await?;
    fresh.map(|_| n)
}

/// Ответ поддержки, о котором ещё не сообщали.
#[derive(FromRow)]
struct Untold {
    id: Uuid,
    ticket_id: Uuid,
    number: i32,
    user_id: Uuid,
    subject: String,
    body: String,
    status: Option<String>,
}

/// Уведомить авторов обращений об ответах. Ответ приходит и обменом между компьютерами, и отсюда: важно не кто его
/// записал, а сообщали ли о нём (замечание 627).
async fn tell_replies(conn: &mut PgConnection, tenant: Uuid) -> AppResult<()> {
    let Some(def) = contracts::notify::event("assistant.ticket_reply") else {
        return Ok(());
    };
    let replies: Vec<Untold> = sqlx::query_as(
        "SELECT m.id, m.ticket_id, t.number, t.user_id, t.subject, m.body, m.status
         FROM ticket_messages m JOIN tickets t ON t.id = m.ticket_id
         WHERE m.author = 'support' AND m.created_at > now() - interval '7 days'
           AND NOT EXISTS (SELECT FROM notifications n WHERE n.source = 'assistant.ticket_reply:' || m.id)
         ORDER BY m.created_at, m.id",
    )
    .fetch_all(&mut *conn)
    .await?;
    for m in replies {
        let number = numbering::text(m.number);
        let title = match &m.status {
            Some(s) if m.body.is_empty() => {
                let status = i18n::tr(&format!("ticket-status-{}", s.replace('_', "-")));
                i18n::t!("notify-ticket-status", number = number, status = status)
            }
            _ => i18n::t!("notify-ticket-reply", number = number),
        };
        module_notify::services::create_for(
            conn,
            tenant,
            None,
            def,
            &format!("assistant.ticket_reply:{}", m.id),
            (&title, &m.subject),
            ("ticket", Some(m.ticket_id)),
            Some(m.user_id),
        )
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subject_is_the_first_phrase() {
        assert_eq!(subject("Не печатает этикетки. Вчера работало."), "Не печатает этикетки");
        assert_eq!(subject("\nКак вернуть чек?\nНе нашёл"), "Как вернуть чек?");
        assert_eq!(subject(&"а".repeat(200)).chars().count(), 80);
    }
}
