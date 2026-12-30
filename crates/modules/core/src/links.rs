//! Связь компьютеров магазина (ADR-0062): кто на связи, у кого открыта смена и где идёт полная инвентаризация. Строки
//! пишет модуль `sync` — при обмене с сервером учёта; здесь — их чтение и запись.

use chrono::{DateTime, Utc};
use platform::{AppError, AppResult};
use sqlx::PgConnection;
use uuid::Uuid;

/// Связь пропала, если компьютер молчит дольше: как у индикатора «Нет связи».
pub const SILENT_SECS: f64 = 30.0;
/// Компьютер, которого нет столько дней, — уже не касса магазина: программу переустановили или ПК убрали.
const GONE_DAYS: i32 = 30;
/// Полная на другом компьютере держит кассу, пока он молчит не дольше: сломанный ПК не остановит продажи навсегда.
const STOP_HOURS: i32 = 24;

pub struct Link<'a> {
    pub device_id: Uuid,
    pub tenant_id: Uuid,
    pub store_id: Uuid,
    pub name: &'a str,
    pub own: bool,
    /// Сколько секунд назад компьютер выходил на связь: часы у компьютеров свои.
    pub silent_secs: f64,
    pub shift_open: bool,
    pub full_number: Option<i32>,
    /// Записей ещё не передано на сервер.
    pub pending: i64,
}

pub async fn save(conn: &mut PgConnection, l: &Link<'_>) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO device_links (device_id, tenant_id, store_id, name, own, seen_at, shift_open, full_number,
                                   pending)
         VALUES ($1, $2, $3, $4, $5, now() - make_interval(secs => $6), $7, $8, $9)
         ON CONFLICT (device_id) DO UPDATE SET store_id = EXCLUDED.store_id, name = EXCLUDED.name, own = EXCLUDED.own,
             seen_at = EXCLUDED.seen_at, shift_open = EXCLUDED.shift_open, full_number = EXCLUDED.full_number,
             pending = EXCLUDED.pending",
    )
    .bind(l.device_id)
    .bind(l.tenant_id)
    .bind(l.store_id)
    .bind(l.name)
    .bind(l.own)
    .bind(l.silent_secs)
    .bind(l.shift_open)
    .bind(l.full_number)
    .bind(l.pending)
    .execute(conn)
    .await?;
    Ok(())
}

#[derive(sqlx::FromRow)]
pub struct Other {
    pub device_id: Uuid,
    pub name: String,
    pub silent_secs: f64,
    pub shift_open: bool,
    pub full_number: Option<i32>,
    /// Записей ещё не передано на сервер.
    pub pending: i64,
}

/// Остальные действующие компьютеры магазина — на сервере учёта. Телефон (ADR-0094) работает прямо на нём, поэтому
/// всегда на связи и всё передал; смену компьютера, который пропал, могли закрыть на другом устройстве (ADR-0141); сообщать о нём нужно, пока на нём открыта смена или идёт полная инвентаризация.
pub async fn others(conn: &mut PgConnection, store: Uuid, device: Uuid) -> AppResult<Vec<Other>> {
    Ok(sqlx::query_as(
        "SELECT l.device_id, l.name, EXTRACT(EPOCH FROM now() - l.seen_at)::float8 AS silent_secs,
                l.shift_open AND EXISTS (SELECT FROM shifts x WHERE x.store_id = l.store_id AND x.status = 'open') AS shift_open,
                l.full_number, l.pending
         FROM device_links l JOIN devices d ON d.id = l.device_id AND d.revoked_at IS NULL
         WHERE l.store_id = $1 AND l.device_id <> $2
         UNION ALL
         SELECT * FROM (
             SELECT d.id AS device_id, d.name, 0::float8 AS silent_secs,
                    EXISTS (SELECT FROM shifts x WHERE x.device_id = d.id AND x.closed_at IS NULL) AS shift_open,
                    (SELECT max(x.number) FROM documents x
                     WHERE x.store_id = d.store_id AND x.node = d.number AND x.doc_type = 'inventory'
                       AND x.inventory_kind = 'full' AND x.status IN ('counting', 'review')) AS full_number,
                    0::bigint AS pending
             FROM devices d
             WHERE d.store_id = $1 AND d.id <> $2 AND d.platform IN ('android', 'ios') AND d.revoked_at IS NULL
         ) phone
         WHERE phone.shift_open OR phone.full_number IS NOT NULL
         ORDER BY device_id",
    )
    .bind(store)
    .bind(device)
    .fetch_all(conn)
    .await?)
}

/// Номер полной инвентаризации, которая идёт на другом компьютере. Он молчит, а здесь её уже провели или отменили —
/// последнее слово за документом (ADR-0147).
pub async fn full_elsewhere(conn: &mut PgConnection, store: Uuid) -> AppResult<Option<i32>> {
    Ok(sqlx::query_scalar(
        "SELECT full_number FROM device_links l
         WHERE store_id = $1 AND NOT own AND full_number IS NOT NULL AND seen_at > now() - make_interval(hours => $2)
           AND NOT EXISTS (SELECT FROM documents x
                           WHERE x.store_id = l.store_id AND x.doc_type = 'inventory' AND x.number = l.full_number
                             AND x.status IN ('draft', 'posted'))
         ORDER BY seen_at DESC LIMIT 1",
    )
    .bind(store)
    .bind(STOP_HOURS)
    .fetch_optional(conn)
    .await?)
}

/// Кассы с открытой сменой, которые пропали со связи: название и когда были на связи.
pub async fn silent_registers(conn: &mut PgConnection, store: Uuid) -> AppResult<Vec<(String, DateTime<Utc>)>> {
    Ok(sqlx::query_as(
        "SELECT name, seen_at FROM device_links
         WHERE store_id = $1 AND NOT own AND shift_open AND seen_at < now() - make_interval(secs => $2)
           AND seen_at > now() - make_interval(days => $3)
         ORDER BY seen_at DESC, name",
    )
    .bind(store)
    .bind(SILENT_SECS)
    .bind(GONE_DAYS)
    .fetch_all(conn)
    .await?)
}

/// Этот компьютер сам без связи, а в магазине есть другие: о них ничего не известно. Компьютер один — связь не нужна.
pub async fn cut_off(conn: &mut PgConnection, store: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT FROM device_links WHERE store_id = $1 AND own
                          AND seen_at < now() - make_interval(secs => $2))
            AND EXISTS (SELECT FROM device_links WHERE store_id = $1 AND NOT own
                          AND seen_at > now() - make_interval(days => $3))",
    )
    .bind(store)
    .bind(SILENT_SECS)
    .bind(GONE_DAYS)
    .fetch_one(conn)
    .await?)
}

/// Компьютеры, продажи которых до `since` могли ещё не дойти (ADR-0147): передали не всё или пропали раньше с открытой
/// сменой.
pub async fn unsent_registers(conn: &mut PgConnection, store: Uuid, since: DateTime<Utc>) -> AppResult<Vec<String>> {
    Ok(sqlx::query_scalar(
        "SELECT l.name FROM device_links l LEFT JOIN devices d ON d.id = l.device_id
         WHERE l.store_id = $1 AND NOT l.own AND d.revoked_at IS NULL AND l.seen_at > now() - make_interval(days => $3)
           AND (l.pending > 0 OR l.shift_open AND l.seen_at < $2)
         ORDER BY l.name",
    )
    .bind(store)
    .bind(since)
    .bind(GONE_DAYS)
    .fetch_all(conn)
    .await?)
}

/// Другой действующий компьютер магазина, который после `since` не был на связи или передал ещё не всё.
pub async fn not_settled(conn: &mut PgConnection, store: Uuid, since: DateTime<Utc>) -> AppResult<Option<String>> {
    Ok(sqlx::query_scalar(
        "SELECT l.name FROM device_links l LEFT JOIN devices d ON d.id = l.device_id
         WHERE l.store_id = $1 AND NOT l.own AND d.revoked_at IS NULL AND l.seen_at > now() - make_interval(days => $3)
           AND (l.pending > 0 OR l.seen_at < $2)
         ORDER BY l.seen_at, l.name LIMIT 1",
    )
    .bind(store)
    .bind(since)
    .bind(GONE_DAYS)
    .fetch_optional(conn)
    .await?)
}

/// Компьютер магазина перед восстановлением из копии (ADR-0068) — на сервере учёта.
#[derive(sqlx::FromRow)]
pub struct Computer {
    pub name: String,
    pub silent: bool,
    pub shift_open: bool,
    pub pending: i64,
}

/// Действующие компьютеры компании, которые выходили на связь за последние 30 дней.
pub async fn computers(conn: &mut PgConnection) -> AppResult<Vec<Computer>> {
    Ok(sqlx::query_as(
        "SELECT l.name, l.seen_at < now() - make_interval(secs => $1) AS silent,
                l.shift_open AND EXISTS (SELECT FROM shifts x WHERE x.store_id = l.store_id AND x.status = 'open') AS shift_open,
                l.pending
         FROM device_links l JOIN devices d ON d.id = l.device_id AND d.revoked_at IS NULL
         WHERE l.seen_at > now() - make_interval(days => $2) ORDER BY l.name, l.device_id",
    )
    .bind(SILENT_SECS)
    .bind(GONE_DAYS)
    .fetch_all(conn)
    .await?)
}

/// Пока отметка не старше, проводящее устройство — в работе: другое ждёт несколько секунд.
pub const CLAIM_SECS: f64 = 30.0;
/// После отметки компьютер выходил на связь и всё передал, а документ прежний — проведение не состоялось.
const CLAIM_SETTLED_SECS: f64 = 3.0;

#[derive(sqlx::FromRow)]
struct Holder {
    name: String,
    /// Последняя связь по часам магазина: «14:20» или «29.12 14:20».
    seen: String,
    /// Отметка этого устройства младше `CLAIM_SECS`.
    fresh: bool,
    /// С отметки компьютер был на связи и всё передал.
    settled: bool,
    silent: bool,
    pending: bool,
    /// Был на связи после отметки того, кто просит документ сейчас.
    after: bool,
}

const HOLDER: &str = "SELECT v.name,
        to_char(coalesce(l.seen_at, v.created_at) AT TIME ZONE t.timezone,
                CASE WHEN (coalesce(l.seen_at, v.created_at) AT TIME ZONE t.timezone)::date = (now() AT TIME ZONE t.timezone)::date
                     THEN 'HH24:MI' ELSE 'DD.MM HH24:MI' END) AS seen,
        coalesce(c.at > now() - make_interval(secs => $2), false) AS fresh,
        coalesce(l.seen_at > c.at + make_interval(secs => $3) AND l.pending = 0, false) AS settled,
        coalesce(l.seen_at < now() - make_interval(secs => $4), true) AS silent,
        coalesce(l.pending > 0, false) AS pending,
        coalesce(l.seen_at > $5, false) AS after
    FROM documents d JOIN tenants t ON t.id = d.tenant_id
    LEFT JOIN document_claims c ON c.document_id = d.id
    JOIN devices v ON v.store_id = d.store_id AND v.revoked_at IS NULL AND v.platform NOT IN ('android', 'ios')
    LEFT JOIN device_links l ON l.device_id = v.id
    WHERE d.id = $1";

/// Операция на самом сервере учёта закончена: отметка больше никого не задерживает.
pub async fn unclaim(conn: &mut PgConnection, document: Uuid) -> AppResult<()> {
    sqlx::query("DELETE FROM document_claims WHERE document_id = $1")
        .bind(document)
        .execute(conn)
        .await?;
    Ok(())
}

/// Документ сейчас проведут, отменят или удалят на устройстве `device` (ADR-0137) — только на сервере учёта. Второе
/// устройство в это время получает отказ на несколько секунд. Компьютер, где документ меняли последним, пропал, не
/// передав всего, — вопрос сотруднику; `anyway` — продолжать без него и не ждать. Ответ: `true` — компьютер на связи, но его последние
/// правки ещё в пути: подождать и спросить снова.
pub async fn claim(
    conn: &mut PgConnection,
    store: Uuid,
    device: Uuid,
    document: Uuid,
    anyway: bool,
) -> AppResult<bool> {
    let tenant: Uuid = sqlx::query_scalar("SELECT tenant_id FROM documents WHERE id = $1 AND store_id = $2 FOR UPDATE")
        .bind(document)
        .bind(store)
        .fetch_optional(&mut *conn)
        .await?
        .ok_or(AppError::NotFound)?;
    // Повторный вопрос того же устройства время отметки не сдвигает: оно ждёт связи после первого.
    let asked: DateTime<Utc> = sqlx::query_scalar(
        "SELECT coalesce((SELECT at FROM document_claims
                          WHERE document_id = $1 AND device_id = $2 AND at > now() - interval '10 seconds'), now())",
    )
    .bind(document)
    .bind(device)
    .fetch_one(&mut *conn)
    .await?;
    let find = async |conn: &mut PgConnection, which: &str| -> AppResult<Option<Holder>> {
        Ok(sqlx::query_as(&format!("{HOLDER} AND {which} AND v.id <> $6"))
            .bind(document)
            .bind(CLAIM_SECS)
            .bind(CLAIM_SETTLED_SECS)
            .bind(SILENT_SECS)
            .bind(asked)
            .bind(device)
            .fetch_optional(conn)
            .await?)
    };
    let unsent = |h: &Holder| AppError::Unsent(i18n::t!("document-unsent", name = h.name, at = h.seen));
    if let Some(h) = find(&mut *conn, "v.id = c.device_id").await?
        && !h.settled
    {
        if h.fresh {
            return Err(AppError::Conflict(i18n::t!("document-busy", name = h.name)));
        }
        if !anyway {
            return Err(unsent(&h));
        }
    }
    let mut wait = false;
    if let Some(h) = find(&mut *conn, "v.number = d.node").await? {
        if h.silent && h.pending && !anyway {
            return Err(unsent(&h));
        }
        wait = !anyway && !h.silent && (h.pending || !h.after);
    }
    sqlx::query(
        "INSERT INTO document_claims (document_id, tenant_id, device_id, at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (document_id) DO UPDATE SET device_id = EXCLUDED.device_id, at = EXCLUDED.at",
    )
    .bind(document)
    .bind(tenant)
    .bind(device)
    .bind(asked)
    .execute(&mut *conn)
    .await?;
    if !wait {
        sqlx::query(
            "UPDATE documents SET node = v.number FROM devices v
             WHERE documents.id = $1 AND v.id = $2 AND documents.node <> v.number",
        )
        .bind(document)
        .bind(device)
        .execute(conn)
        .await?;
    }
    Ok(wait)
}

/// Работает ли эта база на сервере учёта (иначе — на компьютере магазина).
pub async fn on_server(conn: &mut PgConnection) -> AppResult<bool> {
    Ok(
        sqlx::query_scalar("SELECT current_setting('retail.node', true) IS DISTINCT FROM 'local'")
            .fetch_one(conn)
            .await?,
    )
}

/// Кто ещё сейчас работает с документом (ADR-0137): сотрудники, которые меняли его на других устройствах за последние
/// минуты, — «Татьяна А. («Windows»)».
pub async fn also_here(conn: &mut PgConnection, document: Uuid, device: Uuid) -> AppResult<Vec<String>> {
    let rows: Vec<(String, Option<String>, String)> = sqlx::query_as(
        "SELECT u.first_name, u.last_name, v.name FROM audit_log a
         JOIN users u ON u.id = a.user_id JOIN devices v ON v.id = a.device_id
         WHERE a.entity_id = $1 AND a.entity = 'documents' AND a.device_id <> $2
           AND a.at > now() - make_interval(mins => $3)
         GROUP BY u.id, u.first_name, u.last_name, v.id, v.name ORDER BY max(a.at) DESC",
    )
    .bind(document)
    .bind(device)
    .bind(HERE_MINUTES)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(first, last, device)| {
            let last = last.and_then(|l| l.chars().next()).map(|c| format!(" {c}."));
            format!("{first}{} («{device}»)", last.unwrap_or_default())
        })
        .collect())
}

const HERE_MINUTES: i32 = 5;
