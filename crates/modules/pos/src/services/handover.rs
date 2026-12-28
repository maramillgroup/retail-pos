//! Смена продолжается на другом компьютере (ADR-0082). Чья смена, решает только сервер учёта: [`hand_over`]. Чеки
//! прежнего компьютера, пришедшие позже, остаются в той же смене; закрыть её или снять с неё сотрудников он уже не
//! может ([`incoming`]). Смену успели закрыть — [`settle`].

use chrono::{DateTime, Utc};
use contracts::pos::{CashMove, OtherShift, WaitingComputer};
use module_core::audit::{self, Action, Confirmed};
use module_core::links;
use platform::{AppError, AppResult};
use serde_json::Value;
use sqlx::PgConnection;
use uuid::Uuid;

use super::{name, shift_view, tenge};
use crate::repo as r;

/// Событие шины: смену продолжили на другом компьютере.
const SHIFT_MOVED: &str = "pos.shift.moved";
/// Событие шины: в закрытую смену пришли чеки прежнего компьютера.
const SHIFT_LATE: &str = "pos.shift.late";

/// Наличные «по программе» в смене сейчас.
async fn cash_of(conn: &mut PgConnection, shift: &r::ShiftRow) -> AppResult<i64> {
    let s = r::shift_sums(conn, shift.id).await?;
    Ok(shift.cash_start + s.sales_cash - s.returns_cash + s.cash_in - s.cash_out)
}

/// Открытые смены других компьютеров магазина — на экран открытия смены. В программе ПК перевод идёт через сервер
/// учёта, телефон работает прямо на нём (ADR-0094).
pub async fn elsewhere(conn: &mut PgConnection, device: Uuid, store: Uuid) -> AppResult<Vec<OtherShift>> {
    #[derive(sqlx::FromRow)]
    struct Found {
        id: Uuid,
        device_id: Uuid,
        computer: String,
        seen_at: Option<DateTime<Utc>>,
        online: bool,
    }
    let found: Vec<Found> = sqlx::query_as(
        "SELECT s.id, s.device_id, d.name AS computer, l.seen_at,
                d.platform IN ('android', 'ios')
                    OR coalesce(l.seen_at > now() - make_interval(secs => $3), false) AS online
         FROM shifts s JOIN devices d ON d.id = s.device_id LEFT JOIN device_links l ON l.device_id = s.device_id
         WHERE s.store_id = $2 AND s.device_id <> $1 AND s.status = 'open'
           AND (current_setting('retail.node', true) = 'local'
                OR EXISTS (SELECT FROM devices me WHERE me.id = $1 AND me.platform IN ('android', 'ios')))
         ORDER BY s.opened_at DESC",
    )
    .bind(device)
    .bind(store)
    .bind(links::SILENT_SECS)
    .fetch_all(&mut *conn)
    .await?;
    let mut out = Vec::with_capacity(found.len());
    for f in found {
        let (staff_ids, staff) = r::staff(conn, f.id)
            .await?
            .into_iter()
            .map(|p| (p.user_id, name(Some(p.first_name), p.last_name)))
            .unzip();
        let row = r::shift(conn, f.id).await?.ok_or(AppError::NotFound)?;
        out.push(OtherShift {
            shift: shift_view(conn, row).await?,
            device_id: f.device_id,
            computer: f.computer,
            staff,
            staff_ids,
            seen_at: f.seen_at.map(|t| t.to_rfc3339()),
            online: f.online,
        });
    }
    Ok(out)
}

/// Смена этого компьютера, которую продолжают на другом: её номер и его название.
pub async fn moved_away(conn: &mut PgConnection, device: Uuid) -> AppResult<Option<(i32, String)>> {
    Ok(sqlx::query_as(
        "SELECT s.number, d.name FROM shift_moves m JOIN shifts s ON s.id = m.shift_id JOIN devices d ON d.id = s.device_id
         WHERE m.from_device_id = $1 AND s.device_id <> $1 AND s.status = 'open' ORDER BY m.at DESC LIMIT 1",
    )
    .bind(device)
    .fetch_optional(conn)
    .await?)
}

/// Компьютер, где смена была раньше и откуда могли прийти ещё не все чеки: после перевода он не был на связи или
/// передал не всё. За телефоном ждать нечего: его чеки пишутся сразу на сервер.
pub async fn waiting(conn: &mut PgConnection, shift: Uuid) -> AppResult<Option<WaitingComputer>> {
    let found: Option<(String, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT d.name, l.seen_at FROM shift_moves m JOIN shifts s ON s.id = m.shift_id
              JOIN devices d ON d.id = m.from_device_id LEFT JOIN device_links l ON l.device_id = m.from_device_id
         WHERE m.shift_id = $1 AND m.from_device_id <> s.device_id
           AND d.platform NOT IN ('android', 'ios')
           AND (l.device_id IS NULL OR l.pending > 0 OR l.seen_at < m.at)
         ORDER BY m.at DESC LIMIT 1",
    )
    .bind(shift)
    .fetch_optional(conn)
    .await?;
    Ok(found.map(|(computer, seen)| WaitingComputer {
        computer,
        seen_at: seen.map(|t| t.to_rfc3339()),
    }))
}

/// Можно ли продолжить смену на этом компьютере — до обращения к серверу учёта.
pub async fn check(conn: &mut PgConnection, device: Uuid, cash_counted: i64) -> AppResult<()> {
    if cash_counted < 0 {
        return Err(AppError::Validation(i18n::tr("sums-not-negative").into()));
    }
    if r::open_shift(conn, device).await?.is_some() {
        return Err(AppError::Validation(i18n::tr("shift-close-own-first").into()));
    }
    Ok(())
}

/// Кто, где и с какими деньгами продолжает смену.
pub struct Takes {
    pub tenant: Uuid,
    pub store: Uuid,
    pub shift: Uuid,
    /// У кого смену забирают: пока сотрудник вводил PIN-код, её могли продолжить на третьем компьютере.
    pub from: Uuid,
    pub to: Uuid,
    pub user: Uuid,
    pub confirmed: Confirmed,
    pub cash_counted: i64,
}

/// Сервер учёта: смена переходит к компьютеру `to`. Прежний может быть сломан, поэтому его ответа не ждут. Повтор
/// запроса (ответ не дошёл) ничего не меняет.
pub async fn hand_over(conn: &mut PgConnection, t: &Takes) -> AppResult<()> {
    let now = Utc::now();
    let (device, status, computer): (Uuid, String, String) = sqlx::query_as(
        "SELECT s.device_id, s.status, d.name FROM shifts s JOIN devices d ON d.id = s.device_id
         WHERE s.id = $1 AND s.store_id = $2 FOR UPDATE OF s",
    )
    .bind(t.shift)
    .bind(t.store)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or(AppError::NotFound)?;
    if status != "open" {
        return Err(AppError::Conflict(i18n::tr("shift-take-closed").into()));
    }
    if device == t.to {
        return Ok(());
    }
    if device != t.from {
        return Err(AppError::Conflict(i18n::t!("shift-take-other", name = computer)));
    }
    if r::person(conn, t.user).await?.is_none() {
        return Err(AppError::Forbidden);
    }
    check(conn, t.to, t.cash_counted).await?;
    let shift = r::shift(conn, t.shift).await?.ok_or(AppError::NotFound)?;
    let expected = cash_of(conn, &shift).await?;
    sqlx::query(
        "INSERT INTO shift_moves (id, tenant_id, shift_id, from_device_id, to_device_id, user_id, at, cash_expected,
                                  cash_counted)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(Uuid::now_v7())
    .bind(t.tenant)
    .bind(t.shift)
    .bind(t.from)
    .bind(t.to)
    .bind(t.user)
    .bind(now)
    .bind(expected)
    .bind(t.cash_counted)
    .execute(&mut *conn)
    .await?;
    sqlx::query("UPDATE shifts SET device_id = $2 WHERE id = $1")
        .bind(t.shift)
        .bind(t.to)
        .execute(&mut *conn)
        .await?;
    renew_held(conn, t.shift, t.to).await?;
    if !r::on_shift(conn, t.shift, t.user).await? {
        let by = if t.confirmed == Confirmed::Badge {
            "badge"
        } else {
            "pin"
        };
        r::start_staff(conn, t.tenant, t.shift, t.user, now, by).await?;
    }
    audit::record(
        conn,
        audit::Entry {
            tenant_id: t.tenant,
            user_id: Some(t.user),
            device_id: Some(t.to),
            entity: "shifts",
            entity_id: t.shift,
            action: Action::Update,
            confirmed_by: t.confirmed,
            diff: Some(
                serde_json::json!({ "moved": true, "number": shift.number, "from_device": t.from,
                "to_device": t.to, "expected": expected, "counted": t.cash_counted }),
            ),
            comment: None,
        },
    )
    .await?;
    let about = serde_json::json!({ "shift_id": t.shift });
    module_core::outbox::publish(conn, t.tenant, SHIFT_MOVED, about).await?;
    Ok(())
}

/// Отложенные чеки получают новые id: прежний компьютер без связи мог продать такой же чек, и две продажи под одним id
/// стёрли бы друг друга.
async fn renew_held(conn: &mut PgConnection, shift: Uuid, device: Uuid) -> AppResult<()> {
    let held: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM pos_checks WHERE shift_id = $1 AND status = 'held'")
        .bind(shift)
        .fetch_all(&mut *conn)
        .await?;
    for old in held {
        let new = Uuid::now_v7();
        for sql in [
            "INSERT INTO pos_checks SELECT (jsonb_populate_record(c, jsonb_build_object('id', $2, 'device_id', $3))).*
             FROM pos_checks c WHERE c.id = $1",
            "INSERT INTO pos_check_lines
             SELECT (jsonb_populate_record(l, jsonb_build_object('id', gen_random_uuid(), 'check_id', $2))).*
             FROM pos_check_lines l WHERE l.check_id = $1 AND $3::uuid IS NOT NULL",
            "UPDATE pos_approvals SET check_id = $2 WHERE check_id = $1 AND $3::uuid IS NOT NULL",
        ] {
            sqlx::query(sql)
                .bind(old)
                .bind(new)
                .bind(device)
                .execute(&mut *conn)
                .await?;
        }
        r::delete_held(conn, old).await?;
    }
    Ok(())
}

/// Что сделать со строкой смены или отметки, присланной компьютером.
pub enum Incoming {
    Apply,
    /// Не принимать: смена уже на другом компьютере. Прислать туда строку сервера.
    Skip,
    /// Принять с этим изменением и прислать обратно.
    Changed(Value),
}

/// Строка `shifts` или `shift_staff` от компьютера `device`; `new` — строка новая, `cols` — изменённые поля.
/// Прежний компьютер, не зная о переводе, мог закрыть смену и снять с неё всех — смена продолжается на новом.
pub async fn incoming(
    conn: &mut PgConnection,
    device: Uuid,
    tbl: &str,
    row: &Value,
    cols: Option<&[String]>,
) -> AppResult<Incoming> {
    let id = |k: &str| row.get(k).and_then(Value::as_str).and_then(|x| x.parse::<Uuid>().ok());
    let time = |k: &str| {
        row.get(k)
            .and_then(Value::as_str)
            .and_then(|x| x.parse::<DateTime<Utc>>().ok())
    };
    let shift = match tbl {
        "shifts" => id("id"),
        "shift_staff" => id("shift_id"),
        _ => return Ok(Incoming::Apply),
    };
    let found: Option<(Option<DateTime<Utc>>,)> = sqlx::query_as(
        "SELECT s.closed_at FROM shifts s WHERE s.id = $1 AND s.device_id <> $2
           AND EXISTS (SELECT FROM shift_moves m WHERE m.shift_id = s.id)",
    )
    .bind(shift)
    .bind(device)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((closed_at,)) = found else {
        return Ok(Incoming::Apply);
    };
    if tbl == "shifts" {
        // Остальное — Z-отчёт закрытой смены и повторная регистрация компьютера — принимается от любого.
        return Ok(match cols {
            Some(c) if !c.iter().any(|x| x == "status") => Incoming::Apply,
            _ => Incoming::Skip,
        });
    }
    if cols.is_some() {
        return Ok(Incoming::Skip);
    }
    let started = time("started_at").unwrap_or_else(Utc::now);
    if time("ended_at").is_some() {
        return Ok(Incoming::Apply);
    }
    let ended = match (closed_at, shift, id("user_id")) {
        // Смена закрыта: открытая отметка осталась бы в ней навсегда.
        (Some(closed), _, _) => closed.max(started),
        // На новом компьютере сотрудник уже отмечен: время не считается дважды.
        (None, Some(s), Some(u)) if r::on_shift(conn, s, u).await? => started,
        _ => return Ok(Incoming::Apply),
    };
    let mut row = row.clone();
    row["ended_at"] = ended.to_rfc3339().into();
    Ok(Incoming::Changed(row))
}

/// Сервер учёта, после приёма пакета: в закрытую смену, которую переводили, пришли чеки или кассовые операции. Итоги
/// закрытия не меняются, поправка хранится рядом (как исправленный расход, ADR-0067). `arrived` — смены и сколько в
/// каждую пришло новых чеков и операций.
pub async fn settle(conn: &mut PgConnection, tenant: Uuid, device: Uuid, arrived: &[(Uuid, i64)]) -> AppResult<()> {
    for (id, count) in arrived {
        let closed: Option<(Uuid, i64, i64)> = sqlx::query_as(
            "SELECT s.device_id, s.cash_expected, s.late_cash FROM shifts s
             WHERE s.id = $1 AND s.status = 'closed' AND s.cash_expected IS NOT NULL
               AND EXISTS (SELECT FROM shift_moves m WHERE m.shift_id = s.id)
             FOR UPDATE OF s",
        )
        .bind(id)
        .fetch_optional(&mut *conn)
        .await?;
        let (Some((owner, at_closing, before)), Some(shift)) = (closed, r::shift(conn, *id).await?) else {
            continue;
        };
        // Отложенный чек продолжить уже негде.
        r::delete_held_of_shift(conn, *id).await?;
        let late = cash_of(conn, &shift).await? - at_closing;
        if late != before {
            sqlx::query("UPDATE shifts SET late_cash = $2, late_at = now() WHERE id = $1")
                .bind(id)
                .bind(late)
                .execute(&mut *conn)
                .await?;
        }
        if late != before || (owner != device && *count > 0) {
            let about = serde_json::json!({ "shift_id": id, "event_id": Uuid::now_v7() });
            module_core::outbox::publish(conn, tenant, SHIFT_LATE, about).await?;
        }
    }
    Ok(())
}

/// Переводы смены — строками в «Наличные за смену».
pub(super) async fn move_rows(conn: &mut PgConnection, shift: Uuid) -> AppResult<Vec<CashMove>> {
    #[derive(sqlx::FromRow)]
    struct Moved {
        at: DateTime<Utc>,
        cash_expected: i64,
        cash_counted: i64,
        computer: String,
        first_name: String,
        last_name: Option<String>,
    }
    let moves: Vec<Moved> = sqlx::query_as(
        "SELECT m.at, m.cash_expected, m.cash_counted, d.name AS computer, u.first_name, u.last_name
         FROM shift_moves m JOIN devices d ON d.id = m.to_device_id JOIN users u ON u.id = m.user_id
         WHERE m.shift_id = $1 ORDER BY m.at",
    )
    .bind(shift)
    .fetch_all(conn)
    .await?;
    Ok(moves
        .into_iter()
        .map(|m| CashMove {
            at: m.at.to_rfc3339(),
            to: None,
            what: i18n::t!("shift-moved-to", name = m.computer),
            who: name(Some(m.first_name), m.last_name),
            reason: i18n::t!(
                "shift-moved-cash",
                sum = tenge(m.cash_expected),
                diff = diff_text(m.cash_counted - m.cash_expected)
            ),
            amount: m.cash_counted,
            balance: true,
        })
        .collect())
}

/// «сходится», «недостача 500 ₸», «излишек 500 ₸».
pub(super) fn diff_text(diff: i64) -> String {
    match diff {
        0 => i18n::tr("shift-move-match").into(),
        d if d < 0 => i18n::t!("shift-move-shortage", sum = tenge(-d)),
        d => i18n::t!("shift-move-surplus", sum = tenge(d)),
    }
}
