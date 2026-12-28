//! ПК: получение чужих изменений (ADR-0063). Своё неотправленное новее полученного: такая строка пропускается, сервер
//! соединит изменения, когда получит здешние.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::time::Duration;

use contracts::sync::PulledRow;
use platform::{AppError, AppResult};
use serde_json::Value;
use sqlx::{Connection, PgConnection, PgPool, Row};
use uuid::Uuid;

use crate::data::{load_order, self_refs};
use crate::local::{self, Upstream, parents_first};
use crate::tables::{self, Shape};

/// Строк в одной транзакции при сверке со всей копией: дольше она держала бы кассу.
const CHUNK: usize = 300;
/// Попыток, если касса в этот момент проводит чек.
const TRIES: u32 = 20;

/// Описание таблиц этой версии программы: изменилось — в прежних выдачах могло не быть новых полей.
pub(crate) const SCHEMA: &str =
    "SELECT md5(string_agg(table_name || '.' || column_name, ',' ORDER BY table_name, column_name))
                      FROM information_schema.columns WHERE table_schema = 'public'";

/// Забрать все новые изменения; ответ — сколько строк пришло.
pub async fn pull_all(owner: &PgPool, up: &dyn Upstream) -> AppResult<usize> {
    let Some(state) = sqlx::query("SELECT pulled, pulled_schema FROM sync_state WHERE id = 1")
        .fetch_optional(owner)
        .await?
    else {
        return Ok(0);
    };
    let started = chrono::Utc::now();
    let mut before: HashMap<Uuid, i32> = HashMap::new();
    let mut moves: Vec<Uuid> = Vec::new();
    let schema: String = sqlx::query_scalar(SCHEMA).fetch_one(owner).await?;
    let epoch = local::epoch(owner).await?;
    let mut total = 0;
    let known: Option<i64> = state.get("pulled");
    let mut cursor = match known {
        Some(c) if state.get::<Option<String>, _>("pulled_schema").as_ref() == Some(&schema) => c,
        _ => {
            let Some((rows, top)) = whole(owner, up, epoch).await? else {
                // Прежний сервер учёта изменений не выдаёт.
                return Ok(0);
            };
            total += rows;
            // Прежнее место важнее: удаления, которых в полной копии не видно, придут журналом.
            let from = known.unwrap_or(top);
            sqlx::query("UPDATE sync_state SET pulled = $1, pulled_schema = $2 WHERE id = 1")
                .bind(from)
                .bind(&schema)
                .execute(owner)
                .await?;
            from
        }
    };
    loop {
        let p = up.pull(cursor, epoch).await?;
        total += p.rows.len();
        remember(owner, &p.rows, &mut before).await?;
        moves.extend(
            p.rows
                .iter()
                .filter(|r| r.tbl == "stock_moves")
                .filter_map(|r| id_of(r, "id")),
        );
        apply(owner, p.rows, Some(p.cursor)).await?;
        cursor = p.cursor;
        if !p.more {
            went_negative(owner, &before, &moves).await?;
            sqlx::query("UPDATE sync_state SET pulled_at = $1 WHERE id = 1")
                .bind(started)
                .execute(owner)
                .await?;
            return Ok(total);
        }
    }
}

fn id_of(r: &PulledRow, column: &str) -> Option<Uuid> {
    r.row.as_ref()?.get(column)?.as_str()?.parse().ok()
}

/// Остатки вариантов до приёма.
async fn remember(owner: &PgPool, rows: &[PulledRow], before: &mut HashMap<Uuid, i32>) -> AppResult<()> {
    let skus: Vec<Uuid> = rows
        .iter()
        .filter(|r| r.tbl == "stock_moves")
        .filter_map(|r| id_of(r, "sku_id"))
        .filter(|s| !before.contains_key(s))
        .collect();
    if skus.is_empty() {
        return Ok(());
    }
    let now: Vec<(Uuid, i32)> = sqlx::query_as("SELECT sku_id, qty FROM stock_balances WHERE sku_id = ANY($1)")
        .bind(&skus)
        .fetch_all(owner)
        .await?;
    before.extend(now);
    Ok(())
}

/// Остаток ушёл в минус от чужих продаж: последнюю пару продали на двух компьютерах (ТЗ §3.3). Продажа без остатка,
/// которую подтвердили PIN-кодом, не в счёт: о ней уже сообщил компьютер, где её провели (замечание 840).
async fn went_negative(owner: &PgPool, before: &HashMap<Uuid, i32>, moves: &[Uuid]) -> AppResult<()> {
    let skus: Vec<Uuid> = before.iter().filter(|(_, q)| **q >= 0).map(|(s, _)| *s).collect();
    if skus.is_empty() {
        return Ok(());
    }
    let gone: Vec<(Uuid, Uuid)> = sqlx::query_as(
        "SELECT b.tenant_id, b.sku_id FROM stock_balances b WHERE b.sku_id = ANY($1) AND b.qty - coalesce((
             SELECT sum(m.qty) FROM stock_moves m JOIN pos_check_lines l ON l.id = m.source_line_id
             WHERE m.id = ANY($2) AND m.sku_id = b.sku_id AND m.source_type = 'pos_sale'
               AND l.no_stock_approved_by IS NOT NULL), 0) < 0",
    )
    .bind(&skus)
    .bind(moves)
    .fetch_all(owner)
    .await?;
    let mut conn = owner.acquire().await?;
    for (tenant, sku) in gone {
        let about = serde_json::json!({ "sku_id": sku });
        module_core::outbox::publish(&mut conn, tenant, "stock.balance.negative", about).await?;
    }
    Ok(())
}

/// Сверка со всей копией магазина: компьютер связали раньше, чем появилась выдача, или обновилась программа.
async fn whole(owner: &PgPool, up: &dyn Upstream, epoch: Option<Uuid>) -> AppResult<Option<(usize, i64)>> {
    let snap = up.snapshot().await?;
    if snap.epoch != epoch {
        return Err(AppError::DataRestored);
    }
    let Some(top) = snap.cursor else {
        return Ok(None);
    };
    let mut rows: Vec<PulledRow> = Vec::new();
    {
        let mut conn = owner.acquire().await?;
        let names: Vec<String> = snap
            .tables
            .iter()
            .filter(|t| tables::known(&t.name) && !tables::COUNTED.contains(&t.name.as_str()))
            .map(|t| t.name.clone())
            .collect();
        for name in load_order(&mut conn, &names).await? {
            let Some(t) = snap.tables.iter().find(|x| x.name == name) else {
                continue;
            };
            let s = tables::shape(&mut conn, &name).await?;
            let refs = self_refs(&mut conn, &name).await?;
            rows.extend(parents_first(t.rows.iter().collect(), &refs).into_iter().map(|r| {
                let pk =
                    s.pk.iter()
                        .map(|c| (c.clone(), r.get(c).cloned().unwrap_or(Value::Null)));
                PulledRow {
                    tbl: name.clone(),
                    pk: Value::Object(pk.collect()),
                    row: Some(r.clone()),
                }
            }));
        }
    }
    let n = rows.len();
    while !rows.is_empty() {
        let rest = rows.split_off(rows.len().min(CHUNK));
        apply(owner, rows, None).await?;
        rows = rest;
    }
    Ok(Some((n, top)))
}

/// Ключ строки текстом, не зависящим от порядка колонок.
fn key(pk: &Value) -> String {
    pk.as_object()
        .into_iter()
        .flatten()
        .collect::<BTreeMap<_, _>>()
        .iter()
        .map(|(c, v)| format!("{c}={v}"))
        .collect::<Vec<_>>()
        .join("|")
}

fn busy(e: &AppError) -> bool {
    matches!(e, AppError::Db(sqlx::Error::Database(d)) if matches!(d.code().as_deref(), Some("55P03" | "40P01")))
}

/// Применить полученное одной транзакцией. Касса занята проведением — подождать и повторить: уступает обмен, а не чек.
pub async fn apply(owner: &PgPool, rows: Vec<PulledRow>, cursor: Option<i64>) -> AppResult<()> {
    let mut tries = 0;
    loop {
        match apply_once(owner, &rows, cursor).await {
            Err(e) if busy(&e) && tries < TRIES => {
                tries += 1;
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
            done => return done,
        }
    }
}

async fn apply_once(owner: &PgPool, rows: &[PulledRow], cursor: Option<i64>) -> AppResult<()> {
    let mut tx = owner.begin().await?;
    // Меньше, чем ждёт сама база до проверки на взаимную блокировку (1 с): первым отступит обмен.
    sqlx::query("SELECT set_config('lock_timeout', '500ms', true), set_config('retail.sync_quiet', 'on', true)")
        .execute(&mut *tx)
        .await?;
    // Строки, не лёгшие в прошлый раз, пробуются снова — при новых изменениях и не реже раза в минуту.
    let missed: Vec<PulledRow> = sqlx::query(
        "SELECT tbl, pk, row FROM sync_missed WHERE $1 OR tried_at < now() - interval '1 minute' ORDER BY tried_at",
    )
    .bind(!rows.is_empty())
    .fetch_all(&mut *tx)
    .await?
    .iter()
    .map(|r| PulledRow {
        tbl: r.get("tbl"),
        pk: r.get("pk"),
        row: r.get("row"),
    })
    .collect();
    let mut latest: HashMap<(String, String), &PulledRow> = HashMap::new();
    for r in missed.iter().chain(rows).filter(|r| tables::known(&r.tbl)) {
        latest.insert((r.tbl.clone(), key(&r.pk)), r);
    }
    if !latest.is_empty() {
        // Пока идёт приём, касса не записывает: иначе её правка той же строки затёрлась бы более старой.
        sqlx::query("LOCK TABLE sync_log IN SHARE MODE")
            .execute(&mut *tx)
            .await?;
        let pks: Vec<&Value> = latest.values().map(|r| &r.pk).collect();
        for r in sqlx::query("SELECT DISTINCT tbl, pk FROM sync_log WHERE pk = ANY($1)")
            .bind(&pks)
            .fetch_all(&mut *tx)
            .await?
        {
            let t: String = r.get("tbl");
            // Своих правок у этих таблиц нет, кроме счётчика PIN-кодов, а его сохранит `one`.
            if !tables::SERVER_ONLY.contains(&t.as_str()) {
                latest.remove(&(t, key(&r.get("pk"))));
            }
        }
        write(&mut tx, latest.into_values().collect()).await?;
    }
    if let Some(c) = cursor {
        sqlx::query("UPDATE sync_state SET pulled = $1 WHERE id = 1 AND pulled IS DISTINCT FROM $1")
            .bind(c)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(())
}

async fn one(conn: &mut PgConnection, shapes: &HashMap<String, Shape>, r: &PulledRow) -> AppResult<()> {
    let s = shapes
        .get(&r.tbl)
        .ok_or_else(|| AppError::Internal("нет описания таблицы".into()))?;
    match &r.row {
        Some(row) => {
            // Основной штрихкод размера на сервере другой — свой становится дополнительным.
            if r.tbl == "barcodes" && tables::other_primary(conn, row).await? {
                sqlx::query(
                    "UPDATE barcodes SET is_primary = false WHERE is_primary AND sku_id = ($1 ->> 'sku_id')::uuid",
                )
                .bind(row)
                .execute(&mut *conn)
                .await?;
            }
            // Счётчик неверных PIN-кодов у компьютера свой; новый PIN-код начинает его заново.
            let counter: Option<Value> = if r.tbl == "users" {
                sqlx::query_scalar(
                    "SELECT jsonb_build_object('pin_failed_count', pin_failed_count, 'pin_locked_until', pin_locked_until)
                     FROM users WHERE id = ($1 ->> 'id')::uuid AND pin_hash = $1 ->> 'pin_hash'",
                )
                .bind(row)
                .fetch_optional(&mut *conn)
                .await?
            } else {
                None
            };
            let Some(mut counter) = counter else {
                return tables::upsert(conn, &r.tbl, s, row).await;
            };
            let mut row = row.clone();
            for c in tables::PIN_COUNTER {
                row[*c] = counter[*c].take();
            }
            tables::upsert(conn, &r.tbl, s, &row).await
        }
        None => tables::delete(conn, &r.tbl, s, &r.pk).await,
    }
}

async fn write(conn: &mut PgConnection, rows: Vec<&PulledRow>) -> AppResult<()> {
    let names: Vec<String> = rows
        .iter()
        .map(|r| r.tbl.clone())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let order = load_order(conn, &names).await?;
    let mut shapes: HashMap<String, Shape> = HashMap::new();
    // Сначала строки, на которые ссылаются; удаления — в обратном порядке, после них.
    let mut queue: Vec<&PulledRow> = Vec::with_capacity(rows.len());
    for t in &order {
        shapes.insert(t.clone(), tables::shape(conn, t).await?);
        let refs = self_refs(conn, t).await?;
        let of: HashMap<String, &PulledRow> = rows.iter().filter(|r| &r.tbl == t).map(|r| (key(&r.pk), *r)).collect();
        let s = &shapes[t];
        let values: Vec<&Value> = of.values().filter_map(|r| r.row.as_ref()).collect();
        for v in parents_first(values, &refs) {
            let pk =
                s.pk.iter()
                    .map(|c| (c.clone(), v.get(c).cloned().unwrap_or(Value::Null)));
            if let Some(r) = of.get(&key(&Value::Object(pk.collect()))) {
                queue.push(r);
            }
        }
    }
    for t in order.iter().rev() {
        queue.extend(rows.iter().filter(|r| &r.tbl == t && r.row.is_none()));
    }
    let mut skus: HashSet<Uuid> = HashSet::new();
    for r in rows
        .iter()
        .filter(|r| matches!(r.tbl.as_str(), "stock_moves" | "batches"))
    {
        match &r.row {
            Some(row) => skus.extend(
                row.get("sku_id")
                    .and_then(Value::as_str)
                    .and_then(|v| v.parse::<Uuid>().ok()),
            ),
            None => skus.extend(
                sqlx::query_scalar::<_, Uuid>(&format!(
                    "SELECT sku_id FROM {} WHERE id = ($1 ->> 'id')::uuid",
                    tables::quote(&r.tbl)
                ))
                .bind(&r.pk)
                .fetch_all(&mut *conn)
                .await?,
            ),
        }
    }

    // Обычно ложится всё сразу; нет — по одной, пока что-то ложится: порядок мог зависеть от удаления или правки
    // соседней строки. Что не легло совсем, остаётся до следующего раза и не держит остальное.
    let mut part = conn.begin().await?;
    let mut whole = Ok(());
    for r in &queue {
        whole = one(&mut part, &shapes, r).await;
        if whole.is_err() {
            break;
        }
    }
    let mut left: Vec<(&PulledRow, String)> = Vec::new();
    match whole {
        Ok(()) => part.commit().await?,
        Err(e) if tables::is_data_error(&e) => {
            part.rollback().await?;
            loop {
                let before = queue.len();
                left.clear();
                for r in std::mem::take(&mut queue) {
                    let mut part = conn.begin().await?;
                    match one(&mut part, &shapes, r).await {
                        Ok(()) => part.commit().await?,
                        Err(e) if tables::is_data_error(&e) => {
                            part.rollback().await?;
                            left.push((r, tables::error_text(&e)));
                        }
                        Err(e) => return Err(e),
                    }
                }
                if left.is_empty() || left.len() == before {
                    break;
                }
                queue = left.iter().map(|(r, _)| *r).collect();
            }
        }
        Err(e) => return Err(e),
    }
    for r in &rows {
        sqlx::query("DELETE FROM sync_missed WHERE tbl = $1 AND pk = $2")
            .bind(&r.tbl)
            .bind(&r.pk)
            .execute(&mut *conn)
            .await?;
    }
    for (r, error) in &left {
        tracing::warn!(table = %r.tbl, %error, "sync: полученная строка пока не легла");
        sqlx::query("INSERT INTO sync_missed (tbl, pk, row, error) VALUES ($1, $2, $3, $4)")
            .bind(&r.tbl)
            .bind(&r.pk)
            .bind(&r.row)
            .bind(error)
            .execute(&mut *conn)
            .await?;
    }
    let delivered: Vec<Uuid> = rows
        .iter()
        .filter_map(|r| crate::central::delivered_batch(&r.tbl, &r.pk))
        .collect();
    module_stock::services::recount::recount_with(conn, skus.into_iter().collect(), &delivered).await
}
