use chrono::{DateTime, NaiveDate, Utc};
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

/// Следующий номер документа вида в магазине (сквозная нумерация, ТЗ 7.7).
pub async fn next_number(conn: &mut PgConnection, tenant_id: Uuid, store_id: Uuid, doc_type: &str) -> AppResult<i32> {
    Ok(sqlx::query_scalar!(
        r#"INSERT INTO doc_counters (tenant_id, store_id, doc_type, last_number) VALUES ($1, $2, $3, 1)
           ON CONFLICT (store_id, doc_type) DO UPDATE SET last_number = doc_counters.last_number + 1
           RETURNING last_number"#,
        tenant_id,
        store_id,
        doc_type
    )
    .fetch_one(conn)
    .await?)
}

pub struct DocInsert<'a> {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub store_id: Uuid,
    pub doc_type: &'a str,
    pub number: i32,
    pub doc_date: NaiveDate,
    pub currency: &'a str,
    pub by: Uuid,
}

pub async fn insert(conn: &mut PgConnection, d: DocInsert<'_>) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO documents (id, tenant_id, store_id, doc_type, number, doc_date, status, currency, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, 'draft', $7, $8, $8)"#,
        d.id,
        d.tenant_id,
        d.store_id,
        d.doc_type,
        d.number,
        d.doc_date,
        d.currency,
        d.by
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub struct Header {
    pub store_id: Uuid,
    pub doc_type: String,
    pub number: i32,
    pub status: String,
    pub currency: String,
    pub supplier_id: Option<Uuid>,
    pub reason_id: Option<Uuid>,
    pub version: i32,
}

/// Шапка документа с блокировкой до конца транзакции: проведение и правка идут по одному.
pub async fn lock(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<Header>> {
    Ok(sqlx::query_as!(
        Header,
        r#"SELECT store_id, doc_type, number, status, currency AS "currency!", supplier_id, reason_id, version
           FROM documents WHERE id = $1 FOR UPDATE"#,
        id
    )
    .fetch_optional(conn)
    .await?)
}

pub struct HeaderUpdate<'a> {
    pub id: Uuid,
    pub doc_date: NaiveDate,
    pub supplier_id: Option<Uuid>,
    pub supplier_doc_no: Option<&'a str>,
    pub supplier_doc_date: Option<NaiveDate>,
    pub reason_id: Option<Uuid>,
    pub comment: Option<&'a str>,
    pub by: Uuid,
}

pub async fn update_header(conn: &mut PgConnection, h: HeaderUpdate<'_>) -> AppResult<()> {
    sqlx::query!(
        r#"UPDATE documents SET doc_date = $2, supplier_id = $3, supplier_doc_no = $4, supplier_doc_date = $5,
                  reason_id = $6, comment = $7, updated_at = now(), updated_by = $8, version = version + 1
           WHERE id = $1"#,
        h.id,
        h.doc_date,
        h.supplier_id,
        h.supplier_doc_no,
        h.supplier_doc_date,
        h.reason_id,
        h.comment,
        h.by
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Новая версия документа после изменения строк.
pub async fn touch(conn: &mut PgConnection, id: Uuid, by: Uuid) -> AppResult<()> {
    sqlx::query!(
        "UPDATE documents SET updated_at = now(), updated_by = $2, version = version + 1 WHERE id = $1",
        id,
        by
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Пересчёт итогов по строкам (ТЗ 6.4: пересчитываются при изменении строк).
/// До проведения себестоимость — по закупочной цене строк, после — по `cost_amount`.
pub async fn recalc_totals(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    sqlx::query!(
        r#"UPDATE documents d SET
               total_qty = t.qty, total_cost = t.cost, total_sale = t.sale,
               total_sale_new = CASE WHEN d.doc_type = 'revalue' THEN t.sale_new END
           FROM (SELECT COALESCE(sum(qty), 0)::int AS qty,
                        COALESCE(sum(COALESCE(cost_amount, qty::bigint * unit_cost, 0)), 0)::bigint AS cost,
                        COALESCE(sum(qty::bigint * sale_price), 0)::bigint AS sale,
                        COALESCE(sum(qty::bigint * COALESCE(new_price, sale_price)), 0)::bigint AS sale_new
                 FROM document_lines WHERE document_id = $1) t
           WHERE d.id = $1"#,
        id
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn set_posted(conn: &mut PgConnection, id: Uuid, by: Uuid, at: DateTime<Utc>) -> AppResult<()> {
    sqlx::query!(
        r#"UPDATE documents SET status = 'posted', posted_at = $3, posted_by = $2,
                  updated_at = $3, updated_by = $2, version = version + 1
           WHERE id = $1"#,
        id,
        by,
        at
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn set_unposted(
    conn: &mut PgConnection,
    id: Uuid,
    by: Uuid,
    reason: &str,
    at: DateTime<Utc>,
) -> AppResult<()> {
    sqlx::query!(
        r#"UPDATE documents SET status = 'draft', unposted_at = $4, unposted_by = $2, unpost_reason = $3,
                  updated_at = $4, updated_by = $2, version = version + 1
           WHERE id = $1"#,
        id,
        by,
        reason,
        at
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn posted_at(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<DateTime<Utc>>> {
    Ok(sqlx::query_scalar!("SELECT posted_at FROM documents WHERE id = $1", id)
        .fetch_one(conn)
        .await?)
}

pub async fn delete(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    sqlx::query!("DELETE FROM documents WHERE id = $1", id)
        .execute(conn)
        .await?;
    Ok(())
}

pub struct LineInsert<'a> {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub document_id: Uuid,
    pub line_no: i16,
    pub sku_id: Uuid,
    pub qty: i32,
    pub unit_cost: Option<i64>,
    pub sale_price: i64,
    pub new_price: Option<i64>,
    pub location_id: Option<Uuid>,
    pub reason_id: Option<Uuid>,
    pub reason_text: Option<&'a str>,
    pub comment: Option<&'a str>,
}

pub async fn delete_lines(conn: &mut PgConnection, document_id: Uuid) -> AppResult<()> {
    sqlx::query!("DELETE FROM document_lines WHERE document_id = $1", document_id)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn max_line_no(conn: &mut PgConnection, document_id: Uuid) -> AppResult<i16> {
    Ok(sqlx::query_scalar!(
        r#"SELECT COALESCE(max(line_no), 0)::smallint AS "n!" FROM document_lines WHERE document_id = $1"#,
        document_id
    )
    .fetch_one(conn)
    .await?)
}

pub async fn insert_line(conn: &mut PgConnection, l: LineInsert<'_>) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO document_lines (id, tenant_id, document_id, line_no, sku_id, qty, unit_cost, sale_price, new_price,
                                       location_id, reason_id, reason_text, comment)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)"#,
        l.id,
        l.tenant_id,
        l.document_id,
        l.line_no,
        l.sku_id,
        l.qty,
        l.unit_cost,
        l.sale_price,
        l.new_price,
        l.location_id,
        l.reason_id,
        l.reason_text,
        l.comment
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub struct LineRow {
    pub id: Uuid,
    pub line_no: i16,
    pub sku_id: Uuid,
    pub qty: i32,
    pub unit_cost: Option<i64>,
    pub sale_price: i64,
    pub new_price: Option<i64>,
    pub location_id: Option<Uuid>,
    pub reason_id: Option<Uuid>,
    pub reason_text: Option<String>,
    pub cost_amount: Option<i64>,
    pub comment: Option<String>,
}

pub async fn lines(conn: &mut PgConnection, document_id: Uuid) -> AppResult<Vec<LineRow>> {
    Ok(sqlx::query_as!(
        LineRow,
        r#"SELECT id, line_no, sku_id, qty, unit_cost, sale_price, new_price, location_id, reason_id, reason_text,
                  cost_amount, comment
           FROM document_lines WHERE document_id = $1 ORDER BY line_no"#,
        document_id
    )
    .fetch_all(conn)
    .await?)
}

/// Себестоимость строки и партия после проведения; `None` — сброс при отмене проведения.
pub async fn set_line_cost(
    conn: &mut PgConnection,
    line_id: Uuid,
    batch_id: Option<Uuid>,
    cost_amount: Option<i64>,
) -> AppResult<()> {
    sqlx::query!(
        "UPDATE document_lines SET batch_id = $2, cost_amount = $3 WHERE id = $1",
        line_id,
        batch_id,
        cost_amount
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub struct ViewRow {
    pub id: Uuid,
    pub store_id: Uuid,
    pub doc_type: String,
    pub number: i32,
    pub doc_date: NaiveDate,
    pub status: String,
    pub supplier_id: Option<Uuid>,
    pub supplier_name: Option<String>,
    pub supplier_doc_no: Option<String>,
    pub supplier_doc_date: Option<NaiveDate>,
    pub reason_id: Option<Uuid>,
    pub comment: Option<String>,
    pub total_qty: i32,
    pub total_cost: i64,
    pub total_sale: i64,
    pub total_sale_new: Option<i64>,
    pub posted_at: Option<DateTime<Utc>>,
    pub unposted_at: Option<DateTime<Utc>>,
    pub unpost_reason: Option<String>,
    pub labels_printed_at: Option<DateTime<Utc>>,
    pub author_first: Option<String>,
    pub author_last: Option<String>,
    pub version: i32,
}

pub async fn view(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<ViewRow>> {
    Ok(sqlx::query_as!(
        ViewRow,
        r#"SELECT d.id, d.store_id, d.doc_type, d.number, d.doc_date, d.status, d.supplier_id, s.name AS "supplier_name?",
                  d.supplier_doc_no, d.supplier_doc_date, d.reason_id, d.comment, d.total_qty, d.total_cost,
                  d.total_sale, d.total_sale_new, d.posted_at, d.unposted_at, d.unpost_reason, d.labels_printed_at,
                  u.first_name AS "author_first?", u.last_name AS "author_last?", d.version
           FROM documents d
           LEFT JOIN suppliers s ON s.id = d.supplier_id
           LEFT JOIN users u ON u.id = d.created_by
           WHERE d.id = $1"#,
        id
    )
    .fetch_optional(conn)
    .await?)
}

pub struct SummaryRow {
    pub id: Uuid,
    pub doc_type: String,
    pub number: i32,
    pub doc_date: NaiveDate,
    pub status: String,
    pub supplier_name: Option<String>,
    pub types: String,
    pub products: String,
    pub reasons: String,
    pub total_qty: i32,
    pub total_cost: i64,
    pub total_sale: i64,
    pub total_sale_new: Option<i64>,
    pub labels_printed: bool,
    pub source: String,
    pub author_first: Option<String>,
    pub author_last: Option<String>,
}

pub async fn list(conn: &mut PgConnection, store_id: Uuid, doc_type: &str) -> AppResult<Vec<SummaryRow>> {
    Ok(sqlx::query_as!(
        SummaryRow,
        r#"SELECT d.id, d.doc_type, d.number, d.doc_date, d.status, s.name AS "supplier_name?",
                  COALESCE((SELECT string_agg(DISTINCT t.name, ', ') FROM document_lines l JOIN skus k ON k.id = l.sku_id
                            JOIN products p ON p.id = k.product_id JOIN product_types t ON t.id = p.type_id
                            WHERE l.document_id = d.id), '') AS "types!",
                  COALESCE((SELECT string_agg(DISTINCT p.name, ', ') FROM document_lines l JOIN skus k ON k.id = l.sku_id
                            JOIN products p ON p.id = k.product_id WHERE l.document_id = d.id), '') AS "products!",
                  COALESCE((SELECT string_agg(DISTINCT r.name, ', ') FROM document_lines l JOIN reasons r ON r.id = l.reason_id
                            WHERE l.document_id = d.id), '') AS "reasons!",
                  d.total_qty, d.total_cost, d.total_sale, d.total_sale_new,
                  d.labels_printed_at IS NOT NULL AS "labels_printed!", d.source,
                  u.first_name AS "author_first?", u.last_name AS "author_last?"
           FROM documents d
           LEFT JOIN suppliers s ON s.id = d.supplier_id
           LEFT JOIN users u ON u.id = d.created_by
           WHERE d.store_id = $1 AND d.doc_type = $2
           ORDER BY d.doc_date DESC, d.number DESC
           LIMIT 500"#,
        store_id,
        doc_type
    )
    .fetch_all(conn)
    .await?)
}

pub async fn set_labels_printed(conn: &mut PgConnection, id: Uuid, at: DateTime<Utc>) -> AppResult<()> {
    sqlx::query!("UPDATE documents SET labels_printed_at = $2 WHERE id = $1", id, at)
        .execute(conn)
        .await?;
    Ok(())
}

pub struct HistoryRow {
    pub at: DateTime<Utc>,
    pub action: String,
    pub confirmed_by: String,
    pub comment: Option<String>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
}

/// «История» документа: журнал аудита без автосохранений черновика.
pub async fn history(conn: &mut PgConnection, id: Uuid) -> AppResult<Vec<HistoryRow>> {
    Ok(sqlx::query_as!(
        HistoryRow,
        r#"SELECT a.at, a.action, a.confirmed_by, a.comment, u.first_name AS "first_name?", u.last_name AS "last_name?"
           FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
           WHERE a.entity = 'documents' AND a.entity_id = $1 AND a.action <> 'update'
           ORDER BY a.at DESC"#,
        id
    )
    .fetch_all(conn)
    .await?)
}
