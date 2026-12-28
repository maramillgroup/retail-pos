//! Сводки «раз в день» и «раз в неделю», дни рождения и сроки ежемесячных расходов (ADR-0084).

use chrono::{DateTime, Datelike, Duration, FixedOffset, NaiveDate, Utc};
use contracts::notify::{self as reg, Freq, NotifyDigest};
use platform::{AppResult, Db};
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use crate::operations::names;
use crate::recipients;
use crate::services::{New, add, money_text};

/// Сводку собирает сервер. Сервер на ПК ждёт столько минут: при связи сводка успевает прийти готовой.
pub const PC_LAG: i32 = 10;

/// Время сводок магазина.
pub(crate) struct Clock {
    at: NotifyDigest,
    offset: FixedOffset,
}

pub(crate) async fn saved(conn: &mut PgConnection) -> AppResult<NotifyDigest> {
    let row: Option<(i32, i32)> =
        sqlx::query_as("SELECT minute, weekday FROM notify_digest WHERE tenant_id = app_tenant()")
            .fetch_optional(conn)
            .await?;
    Ok(
        row.map_or_else(NotifyDigest::default, |(minute, weekday)| NotifyDigest {
            minute,
            weekday,
        }),
    )
}

pub(crate) async fn clock(conn: &mut PgConnection) -> AppResult<Clock> {
    Ok(Clock {
        at: saved(&mut *conn).await?,
        offset: module_core::settings::tenant_offset(conn).await?,
    })
}

/// Время сводок сменили — накопленное придёт уже в новое время (замечание 578).
pub(crate) async fn reschedule(conn: &mut PgConnection) -> AppResult<()> {
    let clock = clock(&mut *conn).await?;
    let setups = recipients::load(&mut *conn).await?;
    let weekly: Vec<&str> = reg::EVENTS
        .iter()
        .filter(|def| setups.of(def).freq == Freq::Week)
        .map(|def| def.code)
        .collect();
    sqlx::query("UPDATE notifications SET due = CASE WHEN event = ANY($3) THEN $2 ELSE $1 END WHERE due > now()")
        .bind(clock.next(false))
        .bind(clock.next(true))
        .bind(weekly)
        .execute(conn)
        .await?;
    Ok(())
}

impl Clock {
    /// Ближайшая сводка после текущего момента.
    pub(crate) fn next(&self, weekly: bool) -> DateTime<Utc> {
        next(Utc::now(), self.at, self.offset, weekly)
    }
}

fn next(now: DateTime<Utc>, at: NotifyDigest, offset: FixedOffset, weekly: bool) -> DateTime<Utc> {
    let local = now.with_timezone(&offset).naive_local();
    let time = Duration::minutes(i64::from(at.minute));
    (0..=7)
        .map(|d| local.date() + Duration::days(d))
        .filter(|d| !weekly || i64::from(d.weekday().number_from_monday()) == i64::from(at.weekday))
        .map(|d| d.and_time(chrono::NaiveTime::MIN) + time)
        .find(|t| *t > local)
        .map_or(now, |t| {
            (t - Duration::seconds(i64::from(offset.local_minus_utc()))).and_utc()
        })
}

#[derive(FromRow)]
struct Held {
    id: Uuid,
    store_id: Option<Uuid>,
    user_id: Uuid,
    event: String,
    section: String,
    level: String,
    title: String,
    in_app: bool,
    till: bool,
    desktop: bool,
    telegram: bool,
    read: bool,
}

/// Собрать сводки, срок которых наступил `lag` минут назад.
pub async fn send(db: &Db, lag: i32) -> AppResult<usize> {
    let mut tx = db.system_tx().await?;
    let tenants: Vec<Uuid> = sqlx::query_scalar("SELECT * FROM notify_due_tenants($1)")
        .bind(lag)
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let mut n = 0;
    for tenant in tenants {
        let mut tx = db.tenant_tx(tenant).await?;
        n += send_tenant(&mut tx, tenant, lag).await?;
        tx.commit().await?;
    }
    Ok(n)
}

async fn send_tenant(conn: &mut PgConnection, tenant: Uuid, lag: i32) -> AppResult<usize> {
    let held: Vec<Held> = sqlx::query_as(
        "SELECT id, store_id, user_id, event, section, level, title, in_app, till, desktop, telegram, read_at IS NOT NULL AS read
         FROM notifications WHERE due <= now() - make_interval(mins => $1)
         ORDER BY user_id, event, at, id FOR UPDATE SKIP LOCKED",
    )
    .bind(lag)
    .fetch_all(&mut *conn)
    .await?;
    let mut n = 0;
    for group in held.chunk_by(|a, b| a.user_id == b.user_id && a.event == b.event) {
        let ids: Vec<Uuid> = group.iter().map(|h| h.id).collect();
        let fresh: Vec<&Held> = group.iter().filter(|h| !h.read).collect();
        let Some(first) = fresh.first() else {
            sqlx::query("UPDATE notifications SET due = NULL WHERE id = ANY($1)")
                .bind(&ids)
                .execute(&mut *conn)
                .await?;
            continue;
        };
        n += 1;
        if fresh.len() == 1 {
            sqlx::query("UPDATE notifications SET due = NULL, at = now() WHERE id = ANY($1)")
                .bind(&ids)
                .execute(&mut *conn)
                .await?;
            continue;
        }
        // Сами события остаются в журнале прочитанными: непрочитанной приходит одна сводка.
        sqlx::query(
            "UPDATE notifications SET due = NULL, read_at = coalesce(read_at, now()), desktop = false, telegram = false
             WHERE id = ANY($1)",
        )
        .bind(&ids)
        .execute(&mut *conn)
        .await?;
        let event = reg::event(&first.event).map_or(first.event.as_str(), |d| d.name());
        let fresh_ids: Vec<Uuid> = fresh.iter().map(|h| h.id).collect();
        let mut about: Vec<String> = Vec::new();
        for h in &fresh {
            let text = h.title.split_once(": ").map_or(h.title.as_str(), |(_, t)| t);
            if !about.iter().any(|a| a == text) {
                about.push(text.to_owned());
            }
        }
        let sub = match first.event.as_str() {
            "pos.cash" => cash_totals(conn, &fresh_ids).await?,
            _ => None,
        };
        sqlx::query(
            "INSERT INTO notifications (id, tenant_id, store_id, user_id, event, section, level, title, sub, object_kind,
                                        source, in_app, till, desktop, telegram)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'digest', $10, $11, $12, $13, $14)
             ON CONFLICT (source, user_id) DO NOTHING",
        )
        .bind(Uuid::now_v7())
        .bind(tenant)
        .bind(first.store_id)
        .bind(first.user_id)
        .bind(&first.event)
        .bind(&first.section)
        .bind(&first.level)
        .bind(i18n::t!("notify-digest", event = event, n = fresh.len()))
        .bind(sub.unwrap_or_else(|| names(&about)))
        .bind(format!("digest:{}:{}", first.event, ids.iter().min().unwrap_or(&first.id)))
        .bind(first.in_app)
        .bind(first.till)
        .bind(first.desktop)
        .bind(first.telegram)
        .execute(&mut *conn)
        .await?;
    }
    Ok(n)
}

/// «Внесено 20 000 ₸, изъято 45 000 ₸» — одни суммы не говорят, куда ушли деньги (замечание 1056).
async fn cash_totals(conn: &mut PgConnection, ids: &[Uuid]) -> AppResult<Option<String>> {
    let (put, taken): (i64, i64) = sqlx::query_as(
        "SELECT coalesce(sum(o.amount) FILTER (WHERE o.kind = 'in'), 0)::bigint,
                coalesce(sum(o.amount) FILTER (WHERE o.kind = 'out'), 0)::bigint
         FROM notifications n JOIN cash_operations o ON n.source = 'pos.cash:' || o.id WHERE n.id = ANY($1)",
    )
    .bind(ids)
    .fetch_one(conn)
    .await?;
    Ok(match (put > 0, taken > 0) {
        (true, true) => Some(i18n::t!(
            "notify-cash-both",
            put = money_text(put),
            taken = money_text(taken)
        )),
        (true, false) => Some(i18n::t!("notify-cash-put", sum = money_text(put))),
        (false, true) => Some(i18n::t!("notify-cash-taken", sum = money_text(taken))),
        (false, false) => None,
    })
}

#[derive(FromRow)]
struct Birthday {
    tenant_id: Uuid,
    user_id: Uuid,
    name: String,
    days: i32,
    birthday: NaiveDate,
    local_minute: i32,
}

#[derive(FromRow)]
struct PlanDue {
    tenant_id: Uuid,
    store_id: Uuid,
    plan_id: Uuid,
    category: String,
    amount: i64,
    month: NaiveDate,
    due_day: NaiveDate,
    local_minute: i32,
}

/// Дни рождения и сроки ежемесячных расходов — со времени сводки магазина.
pub async fn check_dates(db: &Db) -> AppResult<usize> {
    let mut tx = db.system_tx().await?;
    let birthdays: Vec<Birthday> = sqlx::query_as("SELECT * FROM staff_birthdays_near()")
        .fetch_all(&mut *tx)
        .await?;
    let plans: Vec<PlanDue> = sqlx::query_as("SELECT * FROM money_plans_due()")
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let mut n = 0;
    for b in birthdays {
        let Some(def) = reg::event("staff.birthday") else { break };
        let mut tx = db.tenant_tx(b.tenant_id).await?;
        if b.local_minute >= saved(&mut tx).await?.minute {
            let sub = if b.days == 0 {
                i18n::tr("notify-birthday-today").to_owned()
            } else {
                i18n::t!("notify-birthday-soon", day = b.birthday.format("%d.%m").to_string())
            };
            let new = New {
                tenant: b.tenant_id,
                store: None,
                def,
                source: &format!("{}:{}:{}:{}", def.code, b.user_id, b.birthday, b.days),
                title: &i18n::t!("notify-birthday", name = b.name),
                sub: &sub,
                object: ("user", Some(b.user_id)),
                requester: None,
                skip: Some(b.user_id),
                ahead: b.days > 0,
                near: None,
            };
            n += add(&mut tx, &new).await?;
        }
        tx.commit().await?;
    }
    for p in plans {
        let Some(def) = reg::event("money.expense_due") else {
            break;
        };
        let mut tx = db.tenant_tx(p.tenant_id).await?;
        if p.local_minute >= saved(&mut tx).await?.minute {
            let day = p.due_day.format("%d.%m").to_string();
            let new = New {
                tenant: p.tenant_id,
                store: Some(p.store_id),
                def,
                source: &format!("{}:{}:{}", def.code, p.plan_id, p.month),
                title: &i18n::t!("notify-expense-due", name = p.category),
                sub: &i18n::t!("notify-expense-due-text", sum = money_text(p.amount), day = day),
                object: ("expenses", None),
                requester: None,
                skip: None,
                ahead: false,
                near: None,
            };
            n += add(&mut tx, &new).await?;
        }
        tx.commit().await?;
    }
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> DateTime<Utc> {
        text.parse().unwrap()
    }

    #[test]
    fn a_digest_waits_for_the_next_day_or_week_by_the_shop_clock() {
        let almaty = FixedOffset::east_opt(5 * 3600).unwrap();
        let nine = NotifyDigest::default();
        // Пятница 25.12.2026, 08:59 и 09:00 в Алматы.
        let day = |t| next(at(t), nine, almaty, false);
        assert_eq!(day("2026-12-25T03:59:00Z"), at("2026-12-25T04:00:00Z"));
        assert_eq!(day("2026-12-25T04:00:00Z"), at("2026-12-26T04:00:00Z"));
        let week = |t| next(at(t), nine, almaty, true);
        assert_eq!(week("2026-12-25T04:00:00Z"), at("2026-12-28T04:00:00Z"));
        assert_eq!(week("2026-12-28T04:00:00Z"), at("2027-01-04T04:00:00Z"));
    }
}
