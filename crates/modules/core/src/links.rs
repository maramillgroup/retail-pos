//! Связь компьютеров магазина (ADR-0062): кто на связи, у кого открыта смена и где идёт полная инвентаризация. Строки
//! пишет модуль `sync` — при обмене с сервером учёта; здесь — их чтение и запись.

use chrono::{DateTime, Utc};
use platform::AppResult;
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
/// всегда на связи и всё передал; сообщать о нём нужно, пока на нём открыта смена или идёт полная инвентаризация.
pub async fn others(conn: &mut PgConnection, store: Uuid, device: Uuid) -> AppResult<Vec<Other>> {
    Ok(sqlx::query_as(
        "SELECT l.device_id, l.name, EXTRACT(EPOCH FROM now() - l.seen_at)::float8 AS silent_secs, l.shift_open,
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

/// Номер полной инвентаризации, которая идёт на другом компьютере.
pub async fn full_elsewhere(conn: &mut PgConnection, store: Uuid) -> AppResult<Option<i32>> {
    Ok(sqlx::query_scalar(
        "SELECT full_number FROM device_links
         WHERE store_id = $1 AND NOT own AND full_number IS NOT NULL AND seen_at > now() - make_interval(hours => $2)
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
        "SELECT l.name, l.seen_at < now() - make_interval(secs => $1) AS silent, l.shift_open, l.pending
         FROM device_links l JOIN devices d ON d.id = l.device_id AND d.revoked_at IS NULL
         WHERE l.seen_at > now() - make_interval(days => $2) ORDER BY l.name, l.device_id",
    )
    .bind(SILENT_SECS)
    .bind(GONE_DAYS)
    .fetch_all(conn)
    .await?)
}
