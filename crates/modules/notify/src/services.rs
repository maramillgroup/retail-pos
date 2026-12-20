//! Создание уведомлений по событиям шины и выдача их сотруднику.

use std::sync::Arc;

use contracts::notify::{self as reg, EventDef, NotificationList, NotificationQuery, NotificationView, Recipients};
use module_core::outbox::Handler;
use platform::{AppError, AppResult, Ctx, Db};
use serde_json::Value;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

/// Событие шины: смена закрыта (модуль pos).
const SHIFT_CLOSED: &str = "pos.shift.closed";

/// Подписчики шины событий (outbox) модуля.
pub fn handlers() -> Vec<Handler> {
    vec![Arc::new(|conn, event, payload| {
        Box::pin(on_event(conn, event, payload))
    })]
}

async fn on_event(conn: &mut PgConnection, event: &str, payload: &Value) -> AppResult<()> {
    match event {
        SHIFT_CLOSED => shift_closed(conn, payload).await,
        _ => Ok(()),
    }
}

/// «24 000 ₸» — тенге без тиынов, с тиынами — «12 500,50 ₸».
pub fn money_text(v: i64) -> String {
    let whole = (v / 100).abs().to_string();
    let mut grouped = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i).is_multiple_of(3) {
            grouped.push('\u{a0}');
        }
        grouped.push(c);
    }
    let frac = v.abs() % 100;
    if frac == 0 {
        format!("{grouped}\u{a0}₸")
    } else {
        format!("{grouped},{frac:02}\u{a0}₸")
    }
}

/// Порог и уровень события в магазине: настройка или реестр. У закреплённого уровня — всегда реестр.
async fn config(conn: &mut PgConnection, tenant: Uuid, def: &EventDef) -> AppResult<(Option<i64>, &'static str)> {
    let row: Option<(Option<i64>, Option<String>)> =
        sqlx::query_as("SELECT threshold, level FROM notify_events WHERE tenant_id = $1 AND event = $2")
            .bind(tenant)
            .bind(def.code)
            .fetch_optional(&mut *conn)
            .await?;
    let threshold = row.as_ref().and_then(|r| r.0).or(def.threshold);
    let level = match row.and_then(|r| r.1) {
        Some(l) if !def.pinned => match l.as_str() {
            "error" => "error",
            "info" => "info",
            _ => "warning",
        },
        _ => def.level.code(),
    };
    Ok((threshold, level))
}

#[derive(FromRow)]
struct Recipient {
    user_id: Uuid,
    code: String,
    receive: Option<bool>,
}

/// Получатели события: роли по настройке магазина, без строки настройки — по реестру. Системные события получают
/// все роли — снять нельзя.
async fn recipients(conn: &mut PgConnection, def: &EventDef) -> AppResult<Vec<Uuid>> {
    let rows: Vec<Recipient> = sqlx::query_as(
        "SELECT u.id AS user_id, r.code, e.receive
         FROM users u JOIN roles r ON r.id = u.role_id
         LEFT JOIN notify_role_events e ON e.role_id = r.id AND e.event = $1
         WHERE u.access_closed_at IS NULL",
    )
    .bind(def.code)
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .filter(|r| match def.recipients {
            Recipients::All => true,
            Recipients::Requester => false,
            Recipients::Roles(roles) => r.receive.unwrap_or_else(|| roles.iter().any(|c| c.as_str() == r.code)),
        })
        .map(|r| r.user_id)
        .collect())
}

/// Новое уведомление о событии — каждому получателю. `source` — событие-источник: повторная обработка того же
/// события ничего не добавляет.
#[allow(clippy::too_many_arguments)]
pub async fn create(
    conn: &mut PgConnection,
    tenant: Uuid,
    store: Option<Uuid>,
    def: &EventDef,
    source: &str,
    title: &str,
    sub: &str,
    object_kind: &str,
    object_id: Option<Uuid>,
) -> AppResult<usize> {
    let (_, level) = config(conn, tenant, def).await?;
    let users = recipients(conn, def).await?;
    let mut n = 0;
    for u in users {
        let done = sqlx::query(
            "INSERT INTO notifications (id, tenant_id, store_id, user_id, event, section, level, title, sub, object_kind,
                                        object_id, source)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT (source, user_id) DO NOTHING",
        )
        .bind(Uuid::now_v7())
        .bind(tenant)
        .bind(store)
        .bind(u)
        .bind(def.code)
        .bind(def.section.code())
        .bind(level)
        .bind(title)
        .bind(sub)
        .bind(object_kind)
        .bind(object_id)
        .bind(source)
        .execute(&mut *conn)
        .await?;
        n += usize::try_from(done.rows_affected()).unwrap_or(0);
    }
    Ok(n)
}

#[derive(FromRow)]
struct ClosedShift {
    tenant_id: Uuid,
    store_id: Uuid,
    number: i32,
    cash_diff: Option<i64>,
    comment: Option<String>,
    reason: Option<String>,
    first_name: Option<String>,
}

/// «Смена № 4 закрыта с недостачей 12 000 ₸» — «Закрыла Айгерим · причина: «…»».
async fn shift_closed(conn: &mut PgConnection, payload: &Value) -> AppResult<()> {
    let Some(def) = reg::event("pos.shift_diff") else {
        return Ok(());
    };
    let id = payload
        .get("shift_id")
        .and_then(Value::as_str)
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| AppError::Internal("pos.shift.closed без shift_id".into()))?;
    let Some(s): Option<ClosedShift> = sqlx::query_as(
        "SELECT s.tenant_id, s.store_id, s.number, s.cash_diff, s.diff_comment AS comment, r.name AS reason,
                u.first_name
         FROM shifts s LEFT JOIN reasons r ON r.id = s.diff_reason_id LEFT JOIN users u ON u.id = s.closed_by
         WHERE s.id = $1",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?
    else {
        return Ok(());
    };
    let diff = s.cash_diff.unwrap_or(0);
    let (threshold, _) = config(conn, s.tenant_id, def).await?;
    if diff == 0 || diff.abs() <= threshold.unwrap_or(0) {
        return Ok(());
    }
    let kind = if diff < 0 {
        "недостачей"
    } else {
        "излишком"
    };
    let title = format!("Смена № {} закрыта с {kind} {}", s.number, money_text(diff));
    let mut sub = s.first_name.map(|n| format!("Закрыл(а) {n}")).unwrap_or_default();
    let why = match (s.reason, s.comment) {
        (_, Some(c)) if !c.trim().is_empty() => Some(c),
        (Some(r), _) => Some(r),
        _ => None,
    };
    if let Some(w) = why {
        if !sub.is_empty() {
            sub.push_str(" · ");
        }
        sub.push_str(&format!("причина: «{w}»"));
    }
    create(
        conn,
        s.tenant_id,
        Some(s.store_id),
        def,
        &format!("{}:{id}", def.code),
        &title,
        &sub,
        "shift",
        Some(id),
    )
    .await?;
    Ok(())
}

#[derive(FromRow)]
struct Row {
    id: Uuid,
    event: String,
    section: String,
    level: String,
    title: String,
    sub: String,
    at: chrono::DateTime<chrono::Utc>,
    read_at: Option<chrono::DateTime<chrono::Utc>>,
    object_kind: String,
    object_id: Option<Uuid>,
    store: Option<String>,
}

/// Уведомления вошедшего сотрудника — центр уведомлений и журнал.
pub async fn list(db: &Db, ctx: &Ctx, q: &NotificationQuery) -> AppResult<NotificationList> {
    let user = ctx.user()?;
    let limit = i64::from(q.limit.unwrap_or(50).clamp(1, 500));
    let days = i32::max(q.days.unwrap_or(90), 1);
    let text =
        q.q.as_deref()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(|t| format!("%{t}%"));
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT n.id, n.event, n.section, n.level, n.title, n.sub, n.at, n.read_at, n.object_kind, n.object_id,
                st.name AS store
         FROM notifications n LEFT JOIN stores st ON st.id = n.store_id
         WHERE n.user_id = $1 AND n.at > now() - make_interval(days => $2)
           AND (NOT $3 OR n.read_at IS NULL)
           AND ($4::text IS NULL OR n.section = $4)
           AND ($5::text IS NULL OR n.level = $5)
           AND ($6::text IS NULL OR n.title ILIKE $6 OR n.sub ILIKE $6)
           AND ($8::text IS NULL OR ($8 = 'unread') = (n.read_at IS NULL))
         ORDER BY n.at DESC LIMIT $7",
    )
    .bind(user)
    .bind(days)
    .bind(q.unread)
    .bind(q.section.as_deref())
    .bind(q.level.as_deref())
    .bind(text.as_deref())
    .bind(limit)
    .bind(q.status.as_deref())
    .fetch_all(&mut *tx)
    .await?;
    let unread: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL")
        .bind(user)
        .fetch_one(&mut *tx)
        .await?;
    let stores: i64 = sqlx::query_scalar("SELECT count(*) FROM stores")
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(NotificationList {
        items: rows
            .into_iter()
            .map(|r| NotificationView {
                id: r.id,
                event: r.event,
                section: r.section,
                level: r.level,
                title: r.title,
                sub: r.sub,
                at: r.at.to_rfc3339(),
                read: r.read_at.is_some(),
                object_kind: r.object_kind,
                object_id: r.object_id,
                store: r.store.unwrap_or_default(),
            })
            .collect(),
        unread,
        many_stores: stores > 1,
    })
}

/// Отметить прочитанным — своё уведомление.
pub async fn read(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<()> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let n = sqlx::query("UPDATE notifications SET read_at = coalesce(read_at, now()) WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    tx.commit().await?;
    if n == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}

/// «Прочитать все» — свои непрочитанные (раздел — если выбран).
pub async fn read_all(db: &Db, ctx: &Ctx, section: Option<&str>) -> AppResult<()> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    sqlx::query(
        "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND ($2::text IS NULL OR section = $2)",
    )
    .bind(user)
    .bind(section)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Хранение 90 дней (ADR-0046 п. 6): раз в час удаляются старые уведомления всех магазинов.
pub fn spawn_cleanup(db: Db) {
    tokio::spawn(async move {
        loop {
            match db.system_tx().await {
                Ok(mut tx) => {
                    let r = sqlx::query("SELECT notify_cleanup(90)").execute(&mut *tx).await;
                    if let Err(e) = r {
                        tracing::warn!(error = %e, "notify: старые уведомления не удалены");
                    }
                    let _ = tx.commit().await;
                }
                Err(e) => tracing::warn!(error = %e, "notify: нет подключения для очистки"),
            }
            tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        }
    });
}
