//! Сервер учёта: выдача чужих изменений компьютеру (ADR-0063). Журнал `sync_feed` хранит ключи строк, их содержимое
//! читается при выдаче.

use std::collections::{HashMap, HashSet};

use contracts::sync::{Pull, PulledRow};
use platform::{AppResult, Ctx, Db};
use serde_json::Value;
use sqlx::{PgConnection, Row};
use uuid::Uuid;

use crate::{data, tables};

/// Изменений в одной выдаче; сверх этого — строки, на которые они ссылаются.
pub const PAGE: i64 = 500;

/// Пронумеровать завершённые изменения и вернуть последний номер. Номера ставятся по очереди и видны другим только
/// вместе: больший номер не появится раньше меньшего.
pub async fn number(db: &Db, tenant: Uuid) -> AppResult<i64> {
    let mut tx = db.tenant_tx(tenant).await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('sync-feed:' || $1, 0))")
        .bind(tenant.to_string())
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "WITH fresh AS (SELECT tbl, pk, n FROM sync_feed WHERE tenant_id = $1 AND seq IS NULL
                        ORDER BY n FOR UPDATE SKIP LOCKED),
              numbered AS (SELECT tbl, pk, nextval('sync_feed_order') AS seq FROM (SELECT * FROM fresh ORDER BY n) x)
         UPDATE sync_feed f SET seq = x.seq FROM numbered x WHERE f.tenant_id = $1 AND f.tbl = x.tbl AND f.pk = x.pk",
    )
    .bind(tenant)
    .execute(&mut *tx)
    .await?;
    let top: Option<i64> = sqlx::query_scalar("SELECT max(seq) FROM sync_feed WHERE tenant_id = $1")
        .bind(tenant)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(top.unwrap_or(0))
}

/// Ссылка таблицы на строку другой таблицы.
struct Parent {
    column: String,
    table: String,
}

async fn parents(conn: &mut PgConnection) -> AppResult<HashMap<String, Vec<Parent>>> {
    let mut out: HashMap<String, Vec<Parent>> = HashMap::new();
    for r in sqlx::query(
        "SELECT c.conrelid::regclass::text AS child, a.attname::text AS col, c.confrelid::regclass::text AS parent
         FROM pg_constraint c
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         JOIN pg_attribute p ON p.attrelid = c.confrelid AND p.attnum = c.confkey[1] AND p.attname = 'id'
         WHERE c.contype = 'f' AND cardinality(c.conkey) = 1",
    )
    .fetch_all(conn)
    .await?
    {
        let table: String = r.get("parent");
        if tables::known(&table) {
            out.entry(r.get("child")).or_default().push(Parent {
                column: r.get("col"),
                table,
            });
        }
    }
    Ok(out)
}

/// Строки таблицы по ключам; строки нет — её удалили.
async fn read(conn: &mut PgConnection, t: &str, keys: &[Value]) -> AppResult<Vec<PulledRow>> {
    let s = tables::shape(conn, t).await?;
    let tq = tables::quote(t);
    let cond =
        s.pk.iter()
            .map(|c| format!("x.{0} = r.{0}", tables::quote(c)))
            .collect::<Vec<_>>()
            .join(" AND ");
    let sql = format!(
        "SELECT p.pk, (SELECT to_jsonb(x) FROM {tq} x WHERE {cond}) AS row
         FROM unnest($1::jsonb[]) p(pk), LATERAL jsonb_populate_record(NULL::{tq}, p.pk) r"
    );
    Ok(sqlx::query(&sql)
        .bind(keys)
        .fetch_all(conn)
        .await?
        .iter()
        .map(|r| {
            let mut row: Option<Value> = r.get("row");
            if let Some(row) = &mut row {
                tables::hide_password(t, row);
            }
            PulledRow {
                tbl: t.to_owned(),
                pk: r.get("pk"),
                row,
            }
        })
        .collect())
}

/// Изменения после `after`, сделанные не на этом компьютере. Вместе со строкой уходят строки, на которые она ссылается,
/// если компьютер их ещё не получал: без них строка не ляжет в его базу.
pub async fn pull(db: &Db, ctx: &Ctx, after: i64, epoch: Option<Uuid>) -> AppResult<Pull> {
    let d = ctx.device()?;
    let top = number(db, d.tenant_id).await?;
    let mut tx = db.tenant_snapshot(d.tenant_id).await?;
    data::check_epoch(&mut tx, d.tenant_id, epoch).await?;
    let page = sqlx::query(
        "SELECT tbl, pk, seq FROM sync_feed
         WHERE tenant_id = $1 AND seq > $2 AND seq <= $3 AND device_id IS DISTINCT FROM $4 ORDER BY seq LIMIT $5",
    )
    .bind(d.tenant_id)
    .bind(after)
    .bind(top)
    .bind(d.device_id)
    .bind(PAGE)
    .fetch_all(&mut *tx)
    .await?;
    let more = i64::try_from(page.len()).is_ok_and(|n| n == PAGE);
    let cursor = match page.last() {
        Some(r) if more => r.get("seq"),
        _ => top.max(after),
    };
    let mut wanted: HashMap<String, Vec<Value>> = HashMap::new();
    for r in &page {
        let t: String = r.get("tbl");
        if tables::known(&t) {
            wanted.entry(t).or_default().push(r.get("pk"));
        }
    }
    let links = if page.is_empty() {
        HashMap::new()
    } else {
        parents(&mut tx).await?
    };
    let mut rows: Vec<PulledRow> = Vec::new();
    let mut have: HashSet<(String, String)> = HashSet::new();
    while !wanted.is_empty() {
        let mut refs: HashMap<&str, HashSet<String>> = HashMap::new();
        let from = rows.len();
        for (t, keys) in &wanted {
            have.extend(keys.iter().map(|k| (t.clone(), k.to_string())));
            rows.extend(read(&mut tx, t, keys).await?);
        }
        for r in &rows[from..] {
            for p in links.get(&r.tbl).into_iter().flatten() {
                if let Some(id) = r.row.as_ref().and_then(|x| x.get(&p.column)).and_then(Value::as_str) {
                    refs.entry(&p.table).or_default().insert(id.to_owned());
                }
            }
        }
        wanted = HashMap::new();
        for (t, ids) in refs {
            let keys: Vec<Value> = ids
                .into_iter()
                .map(|id| serde_json::json!({ "id": id }))
                .filter(|k| !have.contains(&(t.to_owned(), k.to_string())))
                .collect();
            let unseen: Vec<Value> = sqlx::query_scalar(
                "SELECT pk FROM sync_feed WHERE tenant_id = $1 AND tbl = $2 AND pk = ANY($3)
                   AND (seq IS NULL OR seq > $4) AND device_id IS DISTINCT FROM $5",
            )
            .bind(d.tenant_id)
            .bind(t)
            .bind(&keys)
            .bind(after)
            .bind(d.device_id)
            .fetch_all(&mut *tx)
            .await?;
            if !unseen.is_empty() {
                wanted.insert(t.to_owned(), unseen);
            }
        }
    }
    tx.commit().await?;
    Ok(Pull { rows, cursor, more })
}
