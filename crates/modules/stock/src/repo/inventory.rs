//! Запросы инвентаризации (ТЗ §6.4, §7.1; ADR-0052). Последний завершённый счёт места — действующий; отправленный на
//! пересчёт (`voided`) не считается.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, NaiveDate, Utc};
use platform::AppResult;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use crate::services::inventory::TillMove;

/// Действующий счёт каждого места документов `$1`.
const LATEST: &str = "SELECT x.* FROM (
        SELECT DISTINCT ON (c.document_id, c.location_id) c.* FROM inventory_counts c
        WHERE c.document_id = ANY($1) AND c.finished_at IS NOT NULL
        ORDER BY c.document_id, c.location_id, c.attempt DESC) x WHERE NOT x.voided";

#[derive(Clone, Debug, FromRow)]
pub struct Doc {
    pub id: Uuid,
    pub store_id: Uuid,
    pub number: i32,
    pub kind: String,
    pub status: String,
    pub currency: String,
    pub created_by: Option<Uuid>,
    pub comment: Option<String>,
    pub created_at: DateTime<Utc>,
    pub posted_at: Option<DateTime<Utc>>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
}

const DOC: &str =
    "SELECT d.id, d.store_id, COALESCE(d.number, 0) AS number, COALESCE(d.inventory_kind, 'partial') AS kind,
        d.status, d.currency::text AS currency, d.created_by, d.comment, d.created_at, d.posted_at, u.first_name, u.last_name
    FROM documents d LEFT JOIN users u ON u.id = d.created_by WHERE d.doc_type = 'inventory'";

/// `lock` — строка документа блокируется до конца транзакции.
pub async fn doc(conn: &mut PgConnection, id: Uuid, lock: bool) -> AppResult<Option<Doc>> {
    let tail = if lock { " FOR UPDATE OF d" } else { "" };
    Ok(sqlx::query_as(&format!("{DOC} AND d.id = $1{tail}"))
        .bind(id)
        .fetch_optional(conn)
        .await?)
}

#[derive(Default)]
pub struct Filter<'a> {
    pub from: Option<NaiveDate>,
    pub to: Option<NaiveDate>,
    /// Пусто — любые.
    pub kinds: &'a [String],
    pub users: &'a [Uuid],
}

pub async fn list(conn: &mut PgConnection, store: Uuid, f: &Filter<'_>) -> AppResult<Vec<Doc>> {
    Ok(sqlx::query_as(&format!(
        "{DOC} AND d.store_id = $1 AND ($2::date IS NULL OR d.doc_date >= $2) AND ($3::date IS NULL OR d.doc_date <= $3)
           AND (cardinality($4::text[]) = 0 OR d.inventory_kind = ANY($4))
           AND (cardinality($5::uuid[]) = 0 OR d.created_by = ANY($5)
                OR EXISTS (SELECT 1 FROM inventory_counts c WHERE c.document_id = d.id AND c.counted_by = ANY($5)))
         ORDER BY d.created_at DESC, d.number DESC"
    ))
    .bind(store)
    .bind(f.from)
    .bind(f.to)
    .bind(f.kinds)
    .bind(f.users)
    .fetch_all(conn)
    .await?)
}

/// Кто начинал и считал — для фильтра списка.
pub async fn people(conn: &mut PgConnection, store: Uuid) -> AppResult<Vec<(Uuid, String, Option<String>)>> {
    Ok(sqlx::query_as(
        "SELECT u.id, u.first_name, u.last_name FROM users u
         WHERE u.id IN (SELECT d.created_by FROM documents d WHERE d.store_id = $1 AND d.doc_type = 'inventory'
                        UNION SELECT c.counted_by FROM inventory_counts c JOIN documents d ON d.id = c.document_id
                              WHERE d.store_id = $1)
         ORDER BY u.first_name, u.last_name",
    )
    .bind(store)
    .fetch_all(conn)
    .await?)
}

/// Дата документа — сегодня по часам магазина.
pub async fn today(conn: &mut PgConnection, tenant: Uuid) -> AppResult<NaiveDate> {
    Ok(
        sqlx::query_scalar("SELECT (now() AT TIME ZONE t.timezone)::date FROM tenants t WHERE t.id = $1")
            .bind(tenant)
            .fetch_one(conn)
            .await?,
    )
}

pub async fn set_kind(conn: &mut PgConnection, id: Uuid, kind: &str) -> AppResult<()> {
    sqlx::query("UPDATE documents SET inventory_kind = $2 WHERE id = $1")
        .bind(id)
        .bind(kind)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn set_status(conn: &mut PgConnection, id: Uuid, status: &str, by: Uuid) -> AppResult<()> {
    sqlx::query(
        "UPDATE documents SET status = $2, updated_at = now(), updated_by = $3, version = version + 1 WHERE id = $1",
    )
    .bind(id)
    .bind(status)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(())
}

/// Начатые инвентаризации магазина, кроме `except`: документ, номер и вид.
pub async fn running(
    conn: &mut PgConnection,
    store: Uuid,
    except: Option<Uuid>,
) -> AppResult<Vec<(Uuid, i32, Option<String>)>> {
    Ok(sqlx::query_as(
        "SELECT id, COALESCE(number, 0), inventory_kind FROM documents
         WHERE store_id = $1 AND doc_type = 'inventory' AND status IN ('counting', 'review')
           AND ($2::uuid IS NULL OR id <> $2)
         ORDER BY number",
    )
    .bind(store)
    .bind(except)
    .fetch_all(conn)
    .await?)
}

/// Начатая инвентаризация, где уже что-то посчитано: место готово или есть сканирование. Начатая и забытая без счёта
/// решениям «На проверке» не мешает (замечание 540).
pub async fn counting(conn: &mut PgConnection, store: Uuid) -> AppResult<Option<(Uuid, i32)>> {
    Ok(sqlx::query_as(
        "SELECT d.id, COALESCE(d.number, 0) FROM documents d
         WHERE d.store_id = $1 AND d.doc_type = 'inventory' AND d.status IN ('counting', 'review')
           AND EXISTS (SELECT 1 FROM inventory_counts c
                       WHERE c.document_id = d.id AND NOT c.voided
                         AND (c.finished_at IS NOT NULL OR EXISTS (SELECT 1 FROM inventory_scans s WHERE s.count_id = c.id)))
         ORDER BY d.number LIMIT 1",
    )
    .bind(store)
    .fetch_optional(conn)
    .await?)
}

/// Номер другой незаконченной инвентаризации, где место уже посчитано.
pub async fn counted_elsewhere(conn: &mut PgConnection, doc: Uuid, location: Uuid) -> AppResult<Option<i32>> {
    Ok(sqlx::query_scalar(
        "SELECT COALESCE(d.number, 0) FROM inventory_counts c JOIN documents d ON d.id = c.document_id
         WHERE c.location_id = $2 AND c.document_id <> $1 AND c.finished_at IS NOT NULL AND NOT c.voided
           AND d.status IN ('counting', 'review')
         ORDER BY d.number LIMIT 1",
    )
    .bind(doc)
    .bind(location)
    .fetch_optional(conn)
    .await?)
}

/// Инвентаризации магазина начинаются по одной: иначе полная и частичная могли бы начаться одновременно.
pub async fn lock_store(conn: &mut PgConnection, store: Uuid) -> AppResult<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('inventory:' || $1::text, 0))")
        .bind(store)
        .execute(conn)
        .await?;
    Ok(())
}

/// `session` — кто вошёл в программу: при смене вошедшего считающего спрашивают снова (замечание 471).
#[allow(clippy::too_many_arguments)]
pub async fn set_counter(
    conn: &mut PgConnection,
    tenant: Uuid,
    doc: Uuid,
    device: Uuid,
    session: Uuid,
    user: Uuid,
    by: &str,
    at: DateTime<Utc>,
) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO inventory_counters (document_id, device_id, tenant_id, user_id, confirmed_by, at, session_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (document_id, device_id) DO UPDATE
         SET user_id = EXCLUDED.user_id, confirmed_by = EXCLUDED.confirmed_by, at = EXCLUDED.at,
             session_user_id = EXCLUDED.session_user_id",
    )
    .bind(doc)
    .bind(device)
    .bind(tenant)
    .bind(user)
    .bind(by)
    .bind(at)
    .bind(session)
    .execute(conn)
    .await?;
    Ok(())
}

#[derive(Clone, Debug, FromRow)]
pub struct Counter {
    pub user_id: Uuid,
    pub confirmed_by: String,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
}

/// Кто считает на компьютере. Вошёл другой сотрудник — считающего нет, пока его не назовут снова (замечание 471).
pub async fn counter(conn: &mut PgConnection, doc: Uuid, device: Uuid, session: Uuid) -> AppResult<Option<Counter>> {
    Ok(sqlx::query_as(
        "SELECT c.user_id, c.confirmed_by, u.first_name, u.last_name
         FROM inventory_counters c LEFT JOIN users u ON u.id = c.user_id
         WHERE c.document_id = $1 AND c.device_id = $2 AND $3 IN (c.session_user_id, c.user_id)",
    )
    .bind(doc)
    .bind(device)
    .bind(session)
    .fetch_optional(conn)
    .await?)
}

/// Кого последним назвали считающим на компьютере, кто бы ни вошёл, — для журнала действий.
pub async fn last_counter(conn: &mut PgConnection, doc: Uuid, device: Uuid) -> AppResult<Option<Counter>> {
    Ok(sqlx::query_as(
        "SELECT c.user_id, c.confirmed_by, u.first_name, u.last_name
         FROM inventory_counters c LEFT JOIN users u ON u.id = c.user_id
         WHERE c.document_id = $1 AND c.device_id = $2",
    )
    .bind(doc)
    .bind(device)
    .fetch_optional(conn)
    .await?)
}

/// Счёт места: незавершённый или действующий.
#[derive(Clone, Debug, FromRow)]
pub struct Count {
    pub id: Uuid,
    pub document_id: Uuid,
    pub location_id: Uuid,
    pub code: String,
    pub counted_by: Uuid,
    pub started_at: DateTime<Utc>,
    pub finished_at: Option<DateTime<Utc>>,
    pub released_by: Option<Uuid>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
}

const COUNT: &str = "SELECT c.id, c.document_id, c.location_id, l.code, c.counted_by, c.started_at, c.finished_at,
        c.released_by, u.first_name, u.last_name
    FROM inventory_counts c JOIN locations l ON l.id = c.location_id LEFT JOIN users u ON u.id = c.counted_by";

/// Действующие счёты мест документов.
pub async fn latest(conn: &mut PgConnection, docs: &[Uuid]) -> AppResult<Vec<Count>> {
    Ok(sqlx::query_as(&format!(
        "{COUNT} WHERE c.id IN (SELECT y.id FROM ({LATEST}) y) ORDER BY c.finished_at, c.id"
    ))
    .bind(docs)
    .fetch_all(conn)
    .await?)
}

pub async fn open_counts(conn: &mut PgConnection, docs: &[Uuid]) -> AppResult<Vec<Count>> {
    Ok(sqlx::query_as(&format!(
        "{COUNT} WHERE c.document_id = ANY($1) AND c.finished_at IS NULL ORDER BY c.started_at"
    ))
    .bind(docs)
    .fetch_all(conn)
    .await?)
}

/// Место считают прямо сейчас — в любой инвентаризации.
pub async fn open_at(conn: &mut PgConnection, location: Uuid) -> AppResult<Option<Count>> {
    Ok(
        sqlx::query_as(&format!("{COUNT} WHERE c.location_id = $1 AND c.finished_at IS NULL"))
            .bind(location)
            .fetch_optional(conn)
            .await?,
    )
}

pub struct CountInsert<'a> {
    pub tenant_id: Uuid,
    pub document_id: Uuid,
    pub location_id: Uuid,
    pub counted_by: Uuid,
    pub confirmed_by: &'a str,
    pub at: DateTime<Utc>,
    /// Пустая попытка: место снова «не начато».
    pub voided: bool,
}

/// `false` — место в этот же момент начал считать другой сотрудник.
pub async fn insert_count(conn: &mut PgConnection, c: CountInsert<'_>) -> AppResult<bool> {
    let done = sqlx::query(
        "INSERT INTO inventory_counts (id, tenant_id, document_id, location_id, counted_by, confirmed_by, started_at,
                                       finished_at, attempt, voided)
         SELECT $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::text, $7::timestamptz, CASE WHEN $8::boolean THEN $7 END,
                COALESCE((SELECT max(attempt) FROM inventory_counts WHERE document_id = $3 AND location_id = $4), 0) + 1, $8
         ON CONFLICT DO NOTHING",
    )
    .bind(Uuid::now_v7())
    .bind(c.tenant_id)
    .bind(c.document_id)
    .bind(c.location_id)
    .bind(c.counted_by)
    .bind(c.confirmed_by)
    .bind(c.at)
    .bind(c.voided)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

pub async fn void_counts(conn: &mut PgConnection, ids: &[Uuid]) -> AppResult<()> {
    sqlx::query("UPDATE inventory_counts SET voided = true WHERE id = ANY($1)")
        .bind(ids)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn finish_count(conn: &mut PgConnection, id: Uuid, at: DateTime<Utc>) -> AppResult<()> {
    sqlx::query("UPDATE inventory_counts SET finished_at = $2 WHERE id = $1")
        .bind(id)
        .bind(at)
        .execute(conn)
        .await?;
    Ok(())
}

/// Место освобождено: попытка кончается последним сканированием и не учитывается.
pub async fn release_count(conn: &mut PgConnection, id: Uuid, by: Uuid, at: DateTime<Utc>) -> AppResult<()> {
    sqlx::query(
        "UPDATE inventory_counts SET voided = true, released_at = $2, released_by = $3,
             finished_at = COALESCE((SELECT max(scanned_at) FROM inventory_scans WHERE count_id = $1), $2)
         WHERE id = $1",
    )
    .bind(id)
    .bind(at)
    .bind(by)
    .execute(conn)
    .await?;
    Ok(())
}

/// Освобождённые попытки документа — по порядку.
pub async fn released(conn: &mut PgConnection, doc: Uuid) -> AppResult<Vec<Count>> {
    Ok(sqlx::query_as(&format!(
        "{COUNT} WHERE c.document_id = $1 AND c.released_at IS NOT NULL ORDER BY c.attempt"
    ))
    .bind(doc)
    .fetch_all(conn)
    .await?)
}

/// Имена сотрудников по id.
pub async fn names(
    conn: &mut PgConnection,
    ids: &[Uuid],
) -> AppResult<HashMap<Uuid, (Option<String>, Option<String>)>> {
    let rows: Vec<(Uuid, Option<String>, Option<String>)> =
        sqlx::query_as("SELECT id, first_name, last_name FROM users WHERE id = ANY($1)")
            .bind(ids)
            .fetch_all(conn)
            .await?;
    Ok(rows.into_iter().map(|(id, first, last)| (id, (first, last))).collect())
}

pub async fn delete_count(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    sqlx::query("DELETE FROM inventory_counts WHERE id = $1")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(())
}

/// «Отменить счёт»: всё посчитанное стирается.
pub async fn clear(conn: &mut PgConnection, doc: Uuid) -> AppResult<()> {
    for t in ["inventory_counts", "inventory_counters", "inventory_regrade_off"] {
        sqlx::query(&format!("DELETE FROM {t} WHERE document_id = $1"))
            .bind(doc)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

/// Посчитанное прежним счётом — в новый. Новый считается начатым тогда же: что продали между ними, видно как
/// проданное во время счёта, а по одинаковому началу виден исправленный счёт.
pub async fn copy_scans(conn: &mut PgConnection, from: Uuid, to: Uuid) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO inventory_scans (id, tenant_id, count_id, sku_id, qty, manual, scanned_at)
         SELECT gen_random_uuid(), tenant_id, $2, sku_id, qty, manual,
                (SELECT started_at FROM inventory_counts WHERE id = $2)
         FROM inventory_scans WHERE count_id = $1",
    )
    .bind(from)
    .bind(to)
    .execute(&mut *conn)
    .await?;
    sqlx::query(
        "UPDATE inventory_counts SET started_at = (SELECT started_at FROM inventory_counts WHERE id = $1) WHERE id = $2",
    )
    .bind(from)
    .bind(to)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn insert_scan(
    conn: &mut PgConnection,
    tenant: Uuid,
    count: Uuid,
    sku: Uuid,
    qty: i32,
    manual: bool,
    at: DateTime<Utc>,
) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO inventory_scans (id, tenant_id, count_id, sku_id, qty, manual, scanned_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(Uuid::now_v7())
    .bind(tenant)
    .bind(count)
    .bind(sku)
    .bind(qty)
    .bind(manual)
    .bind(at)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn remove_sku(conn: &mut PgConnection, count: Uuid, sku: Uuid) -> AppResult<()> {
    sqlx::query("DELETE FROM inventory_scans WHERE count_id = $1 AND sku_id = $2")
        .bind(count)
        .bind(sku)
        .execute(conn)
        .await?;
    Ok(())
}

/// Последнее сканирование места; `false` — отменять нечего.
pub async fn undo_scan(conn: &mut PgConnection, count: Uuid) -> AppResult<bool> {
    let done = sqlx::query(
        "DELETE FROM inventory_scans WHERE id = (
             SELECT id FROM inventory_scans WHERE count_id = $1 ORDER BY scanned_at DESC, id DESC LIMIT 1)",
    )
    .bind(count)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() > 0)
}

/// Посчитанный размер на месте.
#[derive(Clone, Debug, FromRow)]
pub struct Found {
    pub count_id: Uuid,
    pub sku_id: Uuid,
    pub qty: i32,
    pub manual: bool,
}

/// Последний отсканированный — первым.
pub async fn found(conn: &mut PgConnection, counts: &[Uuid]) -> AppResult<Vec<Found>> {
    Ok(sqlx::query_as(
        "SELECT count_id, sku_id, sum(qty)::int AS qty, bool_or(manual) AS manual
         FROM inventory_scans WHERE count_id = ANY($1)
         GROUP BY count_id, sku_id ORDER BY max(scanned_at) DESC, sku_id",
    )
    .bind(counts)
    .fetch_all(conn)
    .await?)
}

/// Посчитано по местам и единицам — без перечня товаров.
pub async fn count_qty(conn: &mut PgConnection, counts: &[Uuid]) -> AppResult<Vec<(Uuid, String, i32)>> {
    Ok(sqlx::query_as(
        "SELECT s.count_id, p.unit_code::text, sum(s.qty)::int
         FROM inventory_scans s JOIN skus k ON k.id = s.sku_id JOIN products p ON p.id = k.product_id
         WHERE s.count_id = ANY($1) GROUP BY s.count_id, p.unit_code ORDER BY s.count_id, p.unit_code",
    )
    .bind(counts)
    .fetch_all(conn)
    .await?)
}

#[derive(Clone, Debug, FromRow)]
pub struct Sku {
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub size_label: Option<String>,
    pub sort: i32,
    pub unit_code: String,
    pub sale_price: i64,
    pub main_id: Option<Uuid>,
    pub main_code: Option<String>,
    pub qty: i32,
}

const SKU: &str = "SELECT k.id AS sku_id, p.id AS product_id, p.name, p.article, v.label AS size_label,
        COALESCE(v.sort_order, 0)::int AS sort, p.unit_code::text AS unit_code, p.sale_price,
        l.id AS main_id, l.code AS main_code, COALESCE(b.qty, 0) AS qty
    FROM skus k JOIN products p ON p.id = k.product_id
    LEFT JOIN size_values v ON v.id = k.size_value_id
    LEFT JOIN locations l ON l.id = COALESCE(k.location_id, p.location_id) AND l.store_id = $1
    LEFT JOIN stock_balances b ON b.sku_id = k.id AND b.store_id = $1";

const SKU_ORDER: &str = "ORDER BY p.name, p.article, p.id, v.sort_order NULLS FIRST, k.id";

pub async fn skus(conn: &mut PgConnection, store: Uuid, ids: &[Uuid]) -> AppResult<Vec<Sku>> {
    Ok(sqlx::query_as(&format!("{SKU} WHERE k.id = ANY($2) {SKU_ORDER}"))
        .bind(store)
        .bind(ids)
        .fetch_all(conn)
        .await?)
}

/// Размеры с остатком: все (`places` — пусто) или те, у кого основное место — одно из `places`.
pub async fn stocked(conn: &mut PgConnection, store: Uuid, places: Option<&[Uuid]>) -> AppResult<Vec<Sku>> {
    Ok(sqlx::query_as(&format!(
        "{SKU} WHERE COALESCE(b.qty, 0) <> 0 AND ($2::uuid[] IS NULL OR l.id = ANY($2)) {SKU_ORDER}"
    ))
    .bind(store)
    .bind(places)
    .fetch_all(conn)
    .await?)
}

/// Остаток размера на свой момент времени — по движениям.
pub async fn book_at(
    conn: &mut PgConnection,
    store: Uuid,
    at: &[(Uuid, DateTime<Utc>)],
) -> AppResult<HashMap<Uuid, i32>> {
    let (skus, times): (Vec<Uuid>, Vec<DateTime<Utc>>) = at.iter().copied().unzip();
    let rows: Vec<(Uuid, i32)> = sqlx::query_as(
        "SELECT x.sku, COALESCE(sum(m.qty), 0)::int
         FROM unnest($2::uuid[], $3::timestamptz[]) AS x(sku, at)
         LEFT JOIN stock_moves m ON m.store_id = $1 AND m.sku_id = x.sku AND m.at <= x.at
         GROUP BY x.sku",
    )
    .bind(store)
    .bind(skus)
    .bind(times)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().collect())
}

/// Продажи и возвраты кассы после `since` — по размерам.
pub async fn till_moves(
    conn: &mut PgConnection,
    store: Uuid,
    since: DateTime<Utc>,
) -> AppResult<HashMap<Uuid, Vec<TillMove>>> {
    let rows: Vec<(Uuid, DateTime<Utc>, bool)> = sqlx::query_as(
        "SELECT sku_id, at, qty < 0 FROM stock_moves
         WHERE store_id = $1 AND at > $2 AND source_type IN ('pos_sale', 'pos_return')",
    )
    .bind(store)
    .bind(since)
    .fetch_all(conn)
    .await?;
    let mut out: HashMap<Uuid, Vec<TillMove>> = HashMap::new();
    for (sku, at, sale) in rows {
        out.entry(sku).or_default().push(TillMove { at, sale });
    }
    Ok(out)
}

/// Другая полная магазина: идёт сейчас или проведена (`true`) после начала этого счёта. Без связи две полные могли
/// начать на разных устройствах, а остатки исправляет одна.
pub async fn other_full(
    conn: &mut PgConnection,
    store: Uuid,
    doc: Uuid,
    since: Option<DateTime<Utc>>,
) -> AppResult<Option<(i32, bool)>> {
    Ok(sqlx::query_as(
        "SELECT COALESCE(number, 0), status = 'posted' FROM documents
         WHERE store_id = $1 AND id <> $2 AND doc_type = 'inventory' AND inventory_kind = 'full'
           AND (status IN ('counting', 'review') OR status = 'posted' AND posted_at > $3)
         ORDER BY status = 'posted' DESC, number LIMIT 1",
    )
    .bind(store)
    .bind(doc)
    .bind(since)
    .fetch_optional(conn)
    .await?)
}

pub async fn regrade_off(conn: &mut PgConnection, doc: Uuid) -> AppResult<HashSet<(Uuid, Uuid)>> {
    let rows: Vec<(Uuid, Uuid)> =
        sqlx::query_as("SELECT sku_from, sku_to FROM inventory_regrade_off WHERE document_id = $1")
            .bind(doc)
            .fetch_all(conn)
            .await?;
    Ok(rows.into_iter().collect())
}

pub async fn set_regrade_off(
    conn: &mut PgConnection,
    tenant: Uuid,
    doc: Uuid,
    from: Uuid,
    to: Uuid,
    off: bool,
) -> AppResult<()> {
    let sql = if off {
        "INSERT INTO inventory_regrade_off (tenant_id, document_id, sku_from, sku_to) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING"
    } else {
        "DELETE FROM inventory_regrade_off WHERE tenant_id = $1 AND document_id = $2 AND sku_from = $3 AND sku_to = $4"
    };
    sqlx::query(sql)
        .bind(tenant)
        .bind(doc)
        .bind(from)
        .bind(to)
        .execute(conn)
        .await?;
    Ok(())
}

/// Известна ли закупочная цена партий размеров.
pub async fn cost_known(conn: &mut PgConnection, store: Uuid, skus: &[Uuid]) -> AppResult<HashMap<Uuid, bool>> {
    let rows: Vec<(Uuid, bool)> =
        sqlx::query_as("SELECT id, cost_known FROM batches WHERE store_id = $1 AND sku_id = ANY($2)")
            .bind(store)
            .bind(skus)
            .fetch_all(conn)
            .await?;
    Ok(rows.into_iter().collect())
}

/// Списание недостачи: к какой инвентаризации относится.
pub async fn set_parent(conn: &mut PgConnection, id: Uuid, parent: Uuid) -> AppResult<()> {
    sqlx::query("UPDATE documents SET parent_doc_id = $2, source = 'inventory' WHERE id = $1")
        .bind(id)
        .bind(parent)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn has_parent(conn: &mut PgConnection, id: Uuid) -> AppResult<bool> {
    Ok(
        sqlx::query_scalar("SELECT parent_doc_id IS NOT NULL FROM documents WHERE id = $1")
            .bind(id)
            .fetch_one(conn)
            .await?,
    )
}

pub async fn children(conn: &mut PgConnection, parent: Uuid) -> AppResult<Vec<(Uuid, i32)>> {
    Ok(sqlx::query_as(
        "SELECT id, COALESCE(number, 0) FROM documents WHERE parent_doc_id = $1 AND doc_type = 'writeoff' ORDER BY number",
    )
    .bind(parent)
    .fetch_all(conn)
    .await?)
}

/// Системная причина списания; у старых магазинов её может не быть.
pub async fn writeoff_reason(conn: &mut PgConnection, tenant: Uuid, name: &str) -> AppResult<Uuid> {
    sqlx::query(
        "INSERT INTO reasons (id, tenant_id, operation, name, is_system) VALUES ($1, $2, 'writeoff', $3, true)
         ON CONFLICT (tenant_id, operation, name) DO NOTHING",
    )
    .bind(Uuid::now_v7())
    .bind(tenant)
    .bind(name)
    .execute(&mut *conn)
    .await?;
    Ok(
        sqlx::query_scalar("SELECT id FROM reasons WHERE tenant_id = $1 AND operation = 'writeoff' AND name = $2")
            .bind(tenant)
            .bind(name)
            .fetch_one(conn)
            .await?,
    )
}

pub async fn next_line_no(conn: &mut PgConnection, doc: Uuid) -> AppResult<i16> {
    Ok(sqlx::query_scalar(
        "SELECT (COALESCE(max(line_no), 0) + 1)::smallint FROM document_lines WHERE document_id = $1",
    )
    .bind(doc)
    .fetch_one(conn)
    .await?)
}

#[derive(Clone, Debug, FromRow)]
pub struct ResultRow {
    pub document_id: Uuid,
    pub sku_id: Uuid,
    pub pair_sku_id: Option<Uuid>,
    pub kind: String,
    pub qty_book: i32,
    pub qty_fact: i32,
    pub qty_diff: i32,
    pub cost_diff: i64,
    pub location_book: Option<Uuid>,
    pub location_fact: Option<Uuid>,
    #[sqlx(default)]
    pub unit_code: String,
    /// Строку «На проверке» отклонили: остаток прежний, в суммы расхождений она не входит (ADR-0085).
    #[sqlx(default)]
    pub rejected: bool,
}

pub async fn insert_result(conn: &mut PgConnection, tenant: Uuid, r: &ResultRow) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO inventory_results (id, tenant_id, document_id, sku_id, pair_sku_id, kind, qty_book, qty_fact, qty_diff,
                                        cost_diff, location_book, location_fact)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
    )
    .bind(Uuid::now_v7())
    .bind(tenant)
    .bind(r.document_id)
    .bind(r.sku_id)
    .bind(r.pair_sku_id)
    .bind(&r.kind)
    .bind(r.qty_book)
    .bind(r.qty_fact)
    .bind(r.qty_diff)
    .bind(r.cost_diff)
    .bind(r.location_book)
    .bind(r.location_fact)
    .execute(conn)
    .await?;
    Ok(())
}

/// Итог проведённых. Пересортица «На проверке» — одна строка, здесь — две: отклонены обе стороны зачёта.
pub async fn results(conn: &mut PgConnection, docs: &[Uuid]) -> AppResult<Vec<ResultRow>> {
    Ok(sqlx::query_as(
        "SELECT r.document_id, r.sku_id, r.pair_sku_id, r.kind, r.qty_book, r.qty_fact, r.qty_diff, r.cost_diff,
                r.location_book, r.location_fact, p.unit_code::text AS unit_code,
                EXISTS (SELECT 1 FROM inventory_reviews v
                         WHERE v.document_id = r.document_id AND v.kind = r.kind AND v.closed_how = 'rejected'
                           AND ((v.sku_id = r.sku_id AND v.pair_sku_id IS NOT DISTINCT FROM r.pair_sku_id)
                             OR (v.sku_id = r.pair_sku_id AND v.pair_sku_id = r.sku_id))) AS rejected
         FROM inventory_results r JOIN skus k ON k.id = r.sku_id JOIN products p ON p.id = k.product_id
         WHERE r.document_id = ANY($1) ORDER BY r.id",
    )
    .bind(docs)
    .fetch_all(conn)
    .await?)
}

#[derive(Clone, Debug, FromRow)]
pub struct Review {
    pub id: Uuid,
    pub document_id: Uuid,
    /// Кто начал инвентаризацию.
    pub created_by: Option<Uuid>,
    pub number: i32,
    pub sku_id: Uuid,
    pub pair_sku_id: Option<Uuid>,
    pub location_id: Option<Uuid>,
    pub place_code: Option<String>,
    pub kind: String,
    pub qty_book: i32,
    pub qty_fact: i32,
    pub qty_diff: i32,
    pub cost_diff: i64,
    pub due_at: DateTime<Utc>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
}

/// Открытые строки «На проверке»: сначала те, у которых срок раньше. `product` — только одного товара.
pub async fn open_reviews(conn: &mut PgConnection, store: Uuid, product: Option<Uuid>) -> AppResult<Vec<Review>> {
    Ok(sqlx::query_as(
        "SELECT r.id, r.document_id, d.created_by, COALESCE(d.number, 0) AS number, r.sku_id, r.pair_sku_id, r.location_id,
                l.code AS place_code, r.kind, r.qty_book, r.qty_fact, r.qty_diff, r.cost_diff, r.due_at,
                u.first_name, u.last_name
         FROM inventory_reviews r JOIN documents d ON d.id = r.document_id
         LEFT JOIN locations l ON l.id = r.location_id LEFT JOIN users u ON u.id = r.counted_by
         WHERE r.store_id = $1 AND r.closed_at IS NULL
           AND ($2::uuid IS NULL OR r.sku_id IN (SELECT id FROM skus WHERE product_id = $2))
         ORDER BY r.due_at, r.id",
    )
    .bind(store)
    .bind(product)
    .fetch_all(conn)
    .await?)
}

/// Те же строки под блокировкой: два руководителя не подтвердят одно и то же.
pub async fn lock_reviews(conn: &mut PgConnection, store: Uuid) -> AppResult<()> {
    sqlx::query("SELECT id FROM inventory_reviews WHERE store_id = $1 AND closed_at IS NULL ORDER BY id FOR UPDATE")
        .bind(store)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn insert_review(
    conn: &mut PgConnection,
    tenant: Uuid,
    store: Uuid,
    r: &ResultRow,
    counted_by: Option<Uuid>,
    at: DateTime<Utc>,
    due: DateTime<Utc>,
) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO inventory_reviews (id, tenant_id, store_id, document_id, sku_id, pair_sku_id, location_id, kind,
                                        qty_book, qty_fact, qty_diff, cost_diff, counted_by, created_at, due_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)",
    )
    .bind(Uuid::now_v7())
    .bind(tenant)
    .bind(store)
    .bind(r.document_id)
    .bind(r.sku_id)
    .bind(r.pair_sku_id)
    .bind(r.location_fact.or(r.location_book))
    .bind(&r.kind)
    .bind(r.qty_book)
    .bind(r.qty_fact)
    .bind(r.qty_diff)
    .bind(r.cost_diff)
    .bind(counted_by)
    .bind(at)
    .bind(due)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn close_reviews(
    conn: &mut PgConnection,
    ids: &[Uuid],
    how: &str,
    by: Uuid,
    at: DateTime<Utc>,
    doc: Option<Uuid>,
) -> AppResult<()> {
    sqlx::query(
        "UPDATE inventory_reviews SET closed_at = $2, closed_how = $3, closed_by = $4, close_doc_id = $5
         WHERE id = ANY($1) AND closed_at IS NULL",
    )
    .bind(ids)
    .bind(at)
    .bind(how)
    .bind(by)
    .bind(doc)
    .execute(conn)
    .await?;
    Ok(())
}

/// Открытых строк «На проверке» документа и ближайший срок.
pub async fn reviews_of(conn: &mut PgConnection, doc: Uuid) -> AppResult<(i32, Option<DateTime<Utc>>)> {
    Ok(sqlx::query_as(
        "SELECT count(*)::int, min(due_at) FROM inventory_reviews WHERE document_id = $1 AND closed_at IS NULL",
    )
    .bind(doc)
    .fetch_one(conn)
    .await?)
}
