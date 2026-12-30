use chrono::{DateTime, NaiveDate, Utc};
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

/// Следующий номер документа вида: у каждого компьютера свой счёт (ТЗ 7.7, ADR-0063; `contracts::numbering`).
pub async fn next_number(conn: &mut PgConnection, tenant_id: Uuid, store_id: Uuid, doc_type: &str) -> AppResult<i32> {
    Ok(sqlx::query_scalar!(
        r#"INSERT INTO doc_counters (tenant_id, store_id, doc_type, node, last_number) VALUES ($1, $2, $3, node_no(), 1)
           ON CONFLICT (store_id, doc_type, node) DO UPDATE SET last_number = doc_counters.last_number + 1
           RETURNING node * 1000000 + last_number AS "number!""#,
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
    pub number: Option<i32>,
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
    pub number: Option<i32>,
    pub status: String,
    pub currency: String,
    pub supplier_id: Option<Uuid>,
    pub version: i32,
    pub created_by: Option<Uuid>,
}

/// Шапка документа с блокировкой до конца транзакции: проведение и правка идут по одному.
pub async fn lock(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<Header>> {
    Ok(sqlx::query_as!(
        Header,
        r#"SELECT store_id, doc_type, number, status, currency AS "currency!", supplier_id, version, created_by
           FROM documents WHERE id = $1 FOR UPDATE"#,
        id
    )
    .fetch_optional(conn)
    .await?)
}

/// Название устройства, на котором документ меняли последним, если это не этот компьютер (ADR-0137). На сервере учёта и
/// у документов без номера устройства — пусто.
pub async fn elsewhere(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<String>> {
    Ok(sqlx::query_scalar(
        "SELECT v.name FROM documents d JOIN devices v ON v.store_id = d.store_id AND v.number = d.node
         WHERE d.id = $1 AND d.node <> 0 AND node_no() NOT IN (0, d.node)",
    )
    .bind(id)
    .fetch_optional(conn)
    .await?)
}

/// Документ — за устройством, от которого пришёл запрос; у самого сервера номера нет.
pub async fn set_node(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    sqlx::query("UPDATE documents SET node = node_no() WHERE id = $1 AND node_no() NOT IN (0, node)")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(())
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
/// Итоги документа после изменения строк. Здесь же выдаётся номер — при первом сохранении с товаром
/// (замечание 34 к b1.2): пустой черновик номер не тратит, выданный номер не меняется.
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
    .execute(&mut *conn)
    .await?;
    let unnumbered = sqlx::query!(
        r#"SELECT tenant_id, store_id, doc_type FROM documents d
           WHERE id = $1 AND number IS NULL AND EXISTS (SELECT 1 FROM document_lines l WHERE l.document_id = d.id)"#,
        id
    )
    .fetch_optional(&mut *conn)
    .await?;
    if let Some(d) = unnumbered {
        let number = next_number(conn, d.tenant_id, d.store_id, &d.doc_type).await?;
        sqlx::query!("UPDATE documents SET number = $2 WHERE id = $1", id, number)
            .execute(conn)
            .await?;
    }
    Ok(())
}

/// Черновики переоценки — по текущему остатку (ADR-0022 п. 2): новые размеры товаров с остатком — строками,
/// количество — остаток, «Было» — цена товара сейчас; итоги пересчитываются, версия документа не меняется.
/// `doc` — один документ, иначе все черновики магазина. Возвращает число изменённых строк.
pub async fn revalue_sync(conn: &mut PgConnection, store_id: Uuid, doc: Option<Uuid>) -> AppResult<i32> {
    Ok(
        sqlx::query_scalar!(r#"SELECT stock_revalue_sync($1, $2) AS "n!""#, store_id, doc)
            .fetch_one(conn)
            .await?,
    )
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

/// Какие из размеров есть в строках других документов (черновой размер одного документа мог взять другой).
pub async fn skus_in_other_docs(conn: &mut PgConnection, skus: &[Uuid], doc_id: Uuid) -> AppResult<Vec<Uuid>> {
    Ok(sqlx::query_scalar!(
        r#"SELECT DISTINCT sku_id AS "sku_id!" FROM document_lines WHERE sku_id = ANY($1) AND document_id <> $2"#,
        skus,
        doc_id
    )
    .fetch_all(conn)
    .await?)
}

/// Строка документа. Её номер в базе считается от документа, размера и причины (`document_line_id`): тот же размер,
/// добавленный на двух компьютерах, — одна строка (ADR-0137).
pub struct LineInsert<'a> {
    /// Готовый номер — у строк, которые пишет само проведение инвентаризации.
    pub id: Option<Uuid>,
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
    pub photo_file_ids: &'a [Uuid],
}

pub async fn delete_lines(conn: &mut PgConnection, ids: &[Uuid]) -> AppResult<()> {
    if !ids.is_empty() {
        sqlx::query("DELETE FROM document_lines WHERE id = ANY($1)")
            .bind(ids)
            .execute(conn)
            .await?;
    }
    Ok(())
}

/// Строки документа по всем размерам одного товара («Изменить товар» заменяет их целиком).
pub async fn delete_product_lines(conn: &mut PgConnection, document_id: Uuid, product_id: Uuid) -> AppResult<()> {
    sqlx::query!(
        "DELETE FROM document_lines WHERE document_id = $1 AND sku_id IN (SELECT id FROM skus WHERE product_id = $2)",
        document_id,
        product_id
    )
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

pub async fn insert_line(conn: &mut PgConnection, l: LineInsert<'_>) -> AppResult<Uuid> {
    let words = l.reason_text.filter(|_| l.reason_id.is_some());
    Ok(sqlx::query_scalar(
        "INSERT INTO document_lines (id, tenant_id, document_id, line_no, sku_id, qty, unit_cost, sale_price, new_price,
                                     location_id, reason_id, reason_text, comment, photo_file_ids)
         SELECT coalesce($15, CASE WHEN d.doc_type = 'writeoff' THEN document_line_id(d.id, $4, $10, $14)
                                   ELSE document_line_id(d.id, $4) END),
                $1, d.id, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
         FROM documents d WHERE d.id = $2 RETURNING id",
    )
    .bind(l.tenant_id)
    .bind(l.document_id)
    .bind(l.line_no)
    .bind(l.sku_id)
    .bind(l.qty)
    .bind(l.unit_cost)
    .bind(l.sale_price)
    .bind(l.new_price)
    .bind(l.location_id)
    .bind(l.reason_id)
    .bind(l.reason_text)
    .bind(l.comment)
    .bind(l.photo_file_ids)
    .bind(words)
    .bind(l.id)
    .fetch_one(conn)
    .await?)
}

/// Строка прежняя, значения новые. Ничего не изменилось — в обмен она не уходит.
pub async fn update_line(conn: &mut PgConnection, id: Uuid, l: LineInsert<'_>) -> AppResult<()> {
    sqlx::query(
        "UPDATE document_lines SET line_no = $2, qty = $3, unit_cost = $4, sale_price = $5, new_price = $6,
                                   location_id = $7, comment = $8, photo_file_ids = $9, reason_id = $10, reason_text = $11
         WHERE id = $1",
    )
    .bind(id)
    .bind(l.line_no)
    .bind(l.qty)
    .bind(l.unit_cost)
    .bind(l.sale_price)
    .bind(l.new_price)
    .bind(l.location_id)
    .bind(l.comment)
    .bind(l.photo_file_ids)
    .bind(l.reason_id)
    .bind(l.reason_text)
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
    pub photo_file_ids: Vec<Uuid>,
}

pub async fn lines(conn: &mut PgConnection, document_id: Uuid) -> AppResult<Vec<LineRow>> {
    Ok(sqlx::query_as!(
        LineRow,
        r#"SELECT id, line_no, sku_id, qty, unit_cost, sale_price, new_price, location_id, reason_id, reason_text,
                  cost_amount, comment, photo_file_ids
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
    pub number: Option<i32>,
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
    pub updated_at: DateTime<Utc>,
    pub author_first: Option<String>,
    pub author_last: Option<String>,
    pub version: i32,
    pub created_by: Option<Uuid>,
}

pub async fn view(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<ViewRow>> {
    Ok(sqlx::query_as!(
        ViewRow,
        r#"SELECT d.id, d.store_id, d.doc_type, d.number, d.doc_date, d.status, d.supplier_id, s.name AS "supplier_name?",
                  d.supplier_doc_no, d.supplier_doc_date, d.reason_id, d.comment, d.total_qty, d.total_cost,
                  d.total_sale, d.total_sale_new, d.posted_at, d.unposted_at, d.unpost_reason, d.labels_printed_at, d.updated_at,
                  u.first_name AS "author_first?", u.last_name AS "author_last?", d.version, d.created_by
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
    pub created_by: Option<Uuid>,
    pub doc_type: String,
    pub number: Option<i32>,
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
    pub created_at: DateTime<Utc>,
    pub product_count: i64,
    /// `[{"name","unit_code","qty"}]`.
    pub type_qty: serde_json::Value,
    /// `[{"unit_code","qty"}]`.
    pub qty_units: serde_json::Value,
    /// `[{"name","sizes":[{"label","qty","pos"}]}]` — текст ячейки собирает `drafts::item_text`.
    pub items: serde_json::Value,
    pub photo_count: i64,
    /// Списание, переоценка: поставщик партий или «Разные».
    pub batch_suppliers: Option<String>,
    pub reason_count: i64,
    pub supplier_doc_no: Option<String>,
    pub posted_at: Option<DateTime<Utc>>,
    pub comment: Option<String>,
}

/// Фильтры списка; `None` и пустой список — без фильтра.
pub struct ListFilter<'a> {
    pub store_id: Uuid,
    pub doc_type: &'a str,
    pub from: Option<NaiveDate>,
    pub to: Option<NaiveDate>,
    pub status: &'a [String],
    pub supplier_id: &'a [Uuid],
    pub labels: Option<bool>,
    pub source: &'a [String],
    pub author_id: &'a [Uuid],
    pub reason_id: &'a [Uuid],
    /// Шаблон ILIKE (`%текст%`) и номер, если ввели число.
    pub pattern: Option<String>,
    pub number: Option<i32>,
    /// Списание: `true` — хотя бы у одной строки фото, `false` — ни у одной.
    pub photos: Option<bool>,
    /// Сколько строк уже получено (замечание 1012).
    pub offset: i64,
}

/// Документы по фильтру — новые сверху, порцией до 500 строк. У черновика списания `total_cost` — расчётная
/// себестоимость по FIFO (ADR-0018 п. 5).
pub async fn list(conn: &mut PgConnection, f: &ListFilter<'_>) -> AppResult<Vec<SummaryRow>> {
    Ok(sqlx::query_as!(
        SummaryRow,
        r#"SELECT d.id, d.created_by, d.doc_type, d.number, d.doc_date, d.status, s.name AS "supplier_name?",
                  COALESCE((SELECT string_agg(DISTINCT COALESCE(t.name, $14::text), ', ') FROM document_lines l JOIN skus k ON k.id = l.sku_id
                            JOIN products p ON p.id = k.product_id LEFT JOIN product_types t ON t.id = p.type_id
                            WHERE l.document_id = d.id), '') AS "types!",
                  COALESCE((SELECT string_agg(DISTINCT p.name, ', ') FROM document_lines l JOIN skus k ON k.id = l.sku_id
                            JOIN products p ON p.id = k.product_id WHERE l.document_id = d.id), '') AS "products!",
                  COALESCE((SELECT string_agg(DISTINCT r.name, ', ') FROM document_lines l JOIN reasons r ON r.id = l.reason_id
                            WHERE l.document_id = d.id), '') AS "reasons!",
                  (SELECT count(DISTINCT l.reason_id) FROM document_lines l WHERE l.document_id = d.id) AS "reason_count!",
                  d.total_qty, CASE WHEN d.doc_type = 'writeoff' AND d.status = 'draft' THEN stock_writeoff_estimate(d.id) ELSE d.total_cost END AS "total_cost!", d.total_sale, d.total_sale_new,
                  d.labels_printed_at IS NOT NULL AS "labels_printed!", d.source,
                  u.first_name AS "author_first?", u.last_name AS "author_last?", d.created_at,
                  d.supplier_doc_no, d.posted_at, d.comment,
                  (SELECT count(DISTINCT k.product_id) FROM document_lines l JOIN skus k ON k.id = l.sku_id
                   WHERE l.document_id = d.id) AS "product_count!",
                  COALESCE((SELECT jsonb_agg(jsonb_build_object('name', x.name, 'unit_code', x.unit_code, 'qty', x.qty)
                                             ORDER BY x.qty DESC, x.name)
                            FROM (SELECT COALESCE(t.name, $14::text) AS name, p.unit_code, sum(l.qty)::int AS qty
                                  FROM document_lines l JOIN skus k ON k.id = l.sku_id
                                  JOIN products p ON p.id = k.product_id LEFT JOIN product_types t ON t.id = p.type_id
                                  WHERE l.document_id = d.id GROUP BY COALESCE(t.name, $14::text), p.unit_code) x), '[]'::jsonb) AS "type_qty!",
                  COALESCE((SELECT jsonb_agg(jsonb_build_object('unit_code', x.unit_code, 'qty', x.qty) ORDER BY x.unit_code)
                            FROM (SELECT p.unit_code, sum(l.qty)::int AS qty
                                  FROM document_lines l JOIN skus k ON k.id = l.sku_id JOIN products p ON p.id = k.product_id
                                  WHERE l.document_id = d.id GROUP BY p.unit_code) x), '[]'::jsonb) AS "qty_units!",
                  COALESCE((SELECT jsonb_agg(jsonb_build_object('name', x.name, 'sizes', x.sizes) ORDER BY x.first_line)
                            FROM (SELECT min(y.first_line) AS first_line, y.name,
                                         COALESCE(jsonb_agg(jsonb_build_object('label', y.label, 'qty', y.qty, 'pos', y.pos)
                                                            ORDER BY y.pos) FILTER (WHERE y.label IS NOT NULL), '[]'::jsonb) AS sizes
                                  FROM (SELECT p.id AS product_id, p.name, v.label, sum(l.qty) AS qty, min(l.line_no) AS first_line,
                                               -- Место размера в сетке; полуразмер («38,5») считается, только если он есть у товара.
                                               (SELECT count(*) FROM size_values w
                                                WHERE w.scale_id = v.scale_id AND w.sort_order < v.sort_order
                                                  AND (position(',' IN w.label) = 0
                                                       OR EXISTS (SELECT 1 FROM skus k2
                                                                  WHERE k2.product_id = p.id AND k2.size_value_id = w.id))) AS pos
                                        FROM document_lines l JOIN skus k ON k.id = l.sku_id
                                        JOIN products p ON p.id = k.product_id
                                        LEFT JOIN size_values v ON v.id = k.size_value_id
                                        WHERE l.document_id = d.id
                                        GROUP BY p.id, p.name, v.id, v.label, v.scale_id, v.sort_order) y
                                  GROUP BY y.product_id, y.name) x), '[]'::jsonb) AS "items!",
                  (SELECT count(DISTINCT f) FROM document_lines l, unnest(l.photo_file_ids) f
                   WHERE l.document_id = d.id) AS "photo_count!",
                  -- Поставщики партий: проведённое списание — из движений; черновик и переоценка, у которой движений
                  -- нет, — старейшая партия с остатком;
                  -- несколько — «Разные» (ADR-0018, замечание 63 к b1.2).
                  (SELECT CASE WHEN count(DISTINCT x.sid) > 1 THEN $15::text ELSE max(x.name) END FROM (
                       SELECT r.supplier_id AS sid, s2.name FROM stock_moves m
                       JOIN batches b ON b.id = m.batch_id
                       JOIN documents r ON r.id = b.receipt_doc_id
                       LEFT JOIN suppliers s2 ON s2.id = r.supplier_id
                       WHERE m.source_id = d.id AND NOT m.is_reversal
                       UNION ALL
                       SELECT r.supplier_id, s2.name FROM document_lines l
                       CROSS JOIN LATERAL (SELECT b.receipt_doc_id FROM batches b
                                           WHERE b.sku_id = l.sku_id AND b.store_id = d.store_id AND b.qty_left > 0
                                           ORDER BY b.received_at, b.seq LIMIT 1) bb
                       JOIN documents r ON r.id = bb.receipt_doc_id
                       LEFT JOIN suppliers s2 ON s2.id = r.supplier_id
                       WHERE l.document_id = d.id AND (d.status = 'draft' OR d.doc_type = 'revalue')) x
                   WHERE d.doc_type IN ('writeoff', 'revalue')) AS batch_suppliers
           FROM documents d
           LEFT JOIN suppliers s ON s.id = d.supplier_id
           LEFT JOIN users u ON u.id = d.created_by
           WHERE d.id IN (SELECT id FROM stock_list_match($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13))
           ORDER BY d.doc_date DESC, d.number DESC, d.id
           LIMIT 500 OFFSET $16"#,
        f.store_id,
        f.doc_type,
        f.from,
        f.to,
        f.status,
        f.supplier_id,
        f.labels,
        f.source,
        f.author_id,
        f.reason_id,
        f.pattern.as_deref(),
        f.number,
        f.photos,
        i18n::tr("type-none"),
        i18n::tr("mixed"),
        f.offset
    )
    .fetch_all(conn)
    .await?)
}

pub struct ListTotals {
    pub count: i64,
    pub total_cost: i64,
    pub total_sale: i64,
    pub total_sale_new: i64,
    pub draft_count: i64,
    pub draft_cost: i64,
}

/// Итоги по всем найденным (не только по полученной порции строк): суммы — только проведённых; черновики — отдельной
/// цифрой, списания — по расчёту (замечание 121 к b1.6).
pub async fn list_totals(conn: &mut PgConnection, f: &ListFilter<'_>) -> AppResult<ListTotals> {
    Ok(sqlx::query_as!(
        ListTotals,
        r#"SELECT count(*) AS "count!",
                  COALESCE(sum(d.total_cost) FILTER (WHERE d.status = 'posted'), 0)::bigint AS "total_cost!",
                  COALESCE(sum(d.total_sale) FILTER (WHERE d.status = 'posted'), 0)::bigint AS "total_sale!",
                  COALESCE(sum(COALESCE(d.total_sale_new, d.total_sale)) FILTER (WHERE d.status = 'posted'), 0)::bigint AS "total_sale_new!",
                  count(*) FILTER (WHERE d.status = 'draft') AS "draft_count!",
                  COALESCE(sum(CASE WHEN d.doc_type = 'writeoff' THEN stock_writeoff_estimate(d.id) ELSE d.total_cost END)
                           FILTER (WHERE d.status = 'draft'), 0)::bigint AS "draft_cost!"
           FROM documents d
           WHERE d.id IN (SELECT id FROM stock_list_match($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13))"#,
        f.store_id,
        f.doc_type,
        f.from,
        f.to,
        f.status,
        f.supplier_id,
        f.labels,
        f.source,
        f.author_id,
        f.reason_id,
        f.pattern.as_deref(),
        f.number,
        f.photos
    )
    .fetch_one(conn)
    .await?)
}

/// Итоги выбранных документов магазина (замечание 227): как итог списка — суммы проведённых, черновики отдельно.
pub async fn selection_totals(
    conn: &mut PgConnection,
    store_id: Uuid,
    doc_type: &str,
    ids: &[Uuid],
) -> AppResult<ListTotals> {
    Ok(sqlx::query_as!(
        ListTotals,
        r#"SELECT count(*) AS "count!",
                  COALESCE(sum(d.total_cost) FILTER (WHERE d.status = 'posted'), 0)::bigint AS "total_cost!",
                  COALESCE(sum(d.total_sale) FILTER (WHERE d.status = 'posted'), 0)::bigint AS "total_sale!",
                  COALESCE(sum(COALESCE(d.total_sale_new, d.total_sale)) FILTER (WHERE d.status = 'posted'), 0)::bigint AS "total_sale_new!",
                  count(*) FILTER (WHERE d.status = 'draft') AS "draft_count!",
                  COALESCE(sum(CASE WHEN d.doc_type = 'writeoff' THEN stock_writeoff_estimate(d.id) ELSE d.total_cost END)
                           FILTER (WHERE d.status = 'draft'), 0)::bigint AS "draft_cost!"
           FROM documents d
           WHERE d.id = ANY($1) AND d.store_id = $2 AND d.doc_type = $3"#,
        ids,
        store_id,
        doc_type
    )
    .fetch_one(conn)
    .await?)
}

pub struct SelectionAll {
    pub cost: i64,
    pub change: i64,
}

/// Выбранные документы целиком, с черновиками (строка «Выбрано»): себестоимость — по расчёту у черновика списания.
pub async fn selection_all(
    conn: &mut PgConnection,
    store_id: Uuid,
    doc_type: &str,
    ids: &[Uuid],
) -> AppResult<SelectionAll> {
    Ok(sqlx::query_as!(
        SelectionAll,
        r#"SELECT COALESCE(sum(CASE WHEN d.doc_type = 'writeoff' AND d.status = 'draft' THEN stock_writeoff_estimate(d.id)
                                    ELSE d.total_cost END), 0)::bigint AS "cost!",
                  COALESCE(sum(COALESCE(d.total_sale_new, d.total_sale) - d.total_sale), 0)::bigint AS "change!"
           FROM documents d
           WHERE d.id = ANY($1) AND d.store_id = $2 AND d.doc_type = $3"#,
        ids,
        store_id,
        doc_type
    )
    .fetch_one(conn)
    .await?)
}

/// Количество выбранных: `posted_only` — для «Итого» листа (только проведённые), иначе — все выбранные.
pub async fn selection_qty(
    conn: &mut PgConnection,
    store_id: Uuid,
    doc_type: &str,
    ids: &[Uuid],
    posted_only: bool,
) -> AppResult<Vec<UnitQty>> {
    Ok(sqlx::query_as!(
        UnitQty,
        r#"SELECT p.unit_code, COALESCE(sum(l.qty), 0)::bigint AS "qty!"
           FROM document_lines l
           JOIN skus k ON k.id = l.sku_id
           JOIN products p ON p.id = k.product_id
           JOIN documents d ON d.id = l.document_id AND (d.status = 'posted' OR NOT $4)
           WHERE d.id = ANY($1) AND d.store_id = $2 AND d.doc_type = $3
           GROUP BY p.unit_code
           ORDER BY p.unit_code"#,
        ids,
        store_id,
        doc_type,
        posted_only
    )
    .fetch_all(conn)
    .await?)
}

pub struct UnitQty {
    pub unit_code: String,
    pub qty: i64,
}

/// Количество найденного по единицам: пары отдельно от штук (ТЗ 7.7); только проведённые (замечание 121 к b1.6).
pub async fn list_qty(conn: &mut PgConnection, f: &ListFilter<'_>) -> AppResult<Vec<UnitQty>> {
    Ok(sqlx::query_as!(
        UnitQty,
        r#"SELECT p.unit_code, COALESCE(sum(l.qty), 0)::bigint AS "qty!"
           FROM document_lines l
           JOIN skus k ON k.id = l.sku_id
           JOIN products p ON p.id = k.product_id
           JOIN documents d ON d.id = l.document_id AND d.status = 'posted'
           WHERE l.document_id IN (SELECT id FROM stock_list_match($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13))
           GROUP BY p.unit_code
           ORDER BY p.unit_code"#,
        f.store_id,
        f.doc_type,
        f.from,
        f.to,
        f.status,
        f.supplier_id,
        f.labels,
        f.source,
        f.author_id,
        f.reason_id,
        f.pattern.as_deref(),
        f.number,
        f.photos
    )
    .fetch_all(conn)
    .await?)
}

pub struct AuthorRow {
    pub id: Uuid,
    pub first_name: String,
    pub last_name: Option<String>,
}

pub async fn authors(conn: &mut PgConnection, store_id: Uuid, doc_type: &str) -> AppResult<Vec<AuthorRow>> {
    Ok(sqlx::query_as!(
        AuthorRow,
        r#"SELECT u.id, u.first_name, u.last_name FROM users u
           WHERE u.id IN (SELECT created_by FROM documents WHERE store_id = $1 AND doc_type = $2)
           ORDER BY u.first_name, u.last_name"#,
        store_id,
        doc_type
    )
    .fetch_all(conn)
    .await?)
}

/// Диапазон размеров товаров этого типа в последнем приходе, где они были (ТЗ 9.4).
pub async fn last_size_range(
    conn: &mut PgConnection,
    store_id: Uuid,
    category_id: Uuid,
    type_name: &str,
) -> AppResult<Option<(Uuid, Uuid)>> {
    let row = sqlx::query!(
        r#"WITH last_doc AS (
               SELECT d.id FROM documents d
               JOIN document_lines l ON l.document_id = d.id
               JOIN skus k ON k.id = l.sku_id
               JOIN products p ON p.id = k.product_id
               JOIN product_types t ON t.id = p.type_id
               WHERE d.store_id = $1 AND d.doc_type = 'receipt' AND p.category_id = $2 AND app_lower(t.name) = app_lower($3)
                 AND k.size_value_id IS NOT NULL
               ORDER BY d.doc_date DESC, d.number DESC
               LIMIT 1)
           SELECT (array_agg(v.id ORDER BY v.sort_order))[1] AS "from_id?",
                  (array_agg(v.id ORDER BY v.sort_order DESC))[1] AS "to_id?"
           FROM document_lines l
           JOIN skus k ON k.id = l.sku_id
           JOIN products p ON p.id = k.product_id
           JOIN product_types t ON t.id = p.type_id
           JOIN size_values v ON v.id = k.size_value_id
           WHERE l.document_id = (SELECT id FROM last_doc) AND app_lower(t.name) = app_lower($3)"#,
        store_id,
        category_id,
        type_name
    )
    .fetch_one(conn)
    .await?;
    Ok(row.from_id.zip(row.to_id))
}

pub async fn set_labels_printed(conn: &mut PgConnection, id: Uuid, at: DateTime<Utc>) -> AppResult<()> {
    sqlx::query!("UPDATE documents SET labels_printed_at = $2 WHERE id = $1", id, at)
        .execute(conn)
        .await?;
    Ok(())
}

/// Сколько этикеток документа напечатано с этого времени — по журналу аудита.
pub async fn labels_count(conn: &mut PgConnection, id: Uuid, since: DateTime<Utc>) -> AppResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT COALESCE(sum((diff->>'labels')::bigint), 0)::bigint FROM audit_log
         WHERE entity = 'documents' AND entity_id = $1 AND action = 'print' AND at >= $2",
    )
    .bind(id)
    .bind(since)
    .fetch_one(conn)
    .await?)
}

pub struct HistoryRow {
    pub at: DateTime<Utc>,
    pub action: String,
    pub confirmed_by: String,
    pub comment: Option<String>,
    pub labels: Option<i32>,
    pub user_id: Option<Uuid>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
    /// Изменения черновика: строки `added`, `removed`, `qty` (замечание 237), шапка `header` (замечание 295).
    pub changes: Option<serde_json::Value>,
}

/// «История» документа: журнал аудита без хода подсчёта (он — в «Склад › История», ADR-0135); автосохранения черновика сворачивает `lookup::history`.
pub async fn history(conn: &mut PgConnection, id: Uuid) -> AppResult<Vec<HistoryRow>> {
    let mut rows = sqlx::query_as!(
        HistoryRow,
        r#"SELECT a.at, a.action, CASE WHEN a.diff->>'face' = 'true' THEN 'face' ELSE a.confirmed_by END AS "confirmed_by!",
                  a.comment, (a.diff->>'labels')::int AS labels,
                  a.user_id, u.first_name AS "first_name?", u.last_name AS "last_name?",
                  a.diff AS changes
           FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
           WHERE a.entity = 'documents' AND a.entity_id = $1
           ORDER BY a.at DESC"#,
        id
    )
    .fetch_all(conn)
    .await?;
    let steps = ["place", "place_done", "manual", "regrade", "counter"];
    rows.retain(|r| {
        let event = r.changes.as_ref().and_then(|c| c["event"].as_str());
        !event.is_some_and(|e| steps.contains(&e))
    });
    Ok(rows)
}

/// Поставщик строки проведённого списания — по партиям, из которых списано (движения без сторно); партии разных
/// поставщиков — «Разные» (ADR-0019 п. 4, ADR-0020). Черновик считается в `writeoff_draft_lines`.
pub async fn writeoff_suppliers(conn: &mut PgConnection, document_id: Uuid) -> AppResult<Vec<(Uuid, String)>> {
    let rows = sqlx::query!(
        r#"SELECT l.id AS "line_id!", count(DISTINCT r.supplier_id) AS "suppliers!",
                  (array_agg(s.name ORDER BY b.received_at, b.seq) FILTER (WHERE s.name IS NOT NULL))[1] AS name
           FROM document_lines l
           JOIN stock_moves m ON m.source_id = l.document_id AND m.source_line_id = l.id AND NOT m.is_reversal
           JOIN batches b ON b.id = m.batch_id
           JOIN documents r ON r.id = b.receipt_doc_id
           LEFT JOIN suppliers s ON s.id = r.supplier_id
           WHERE l.document_id = $1
           GROUP BY l.id"#,
        document_id
    )
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|r| match r.suppliers {
            0 => None,
            1 => r.name.map(|n| (r.line_id, n)),
            _ => Some((r.line_id, i18n::tr("mixed").to_owned())),
        })
        .collect())
}

pub struct WriteoffDraftLine {
    pub line_id: Uuid,
    pub cost: i64,
    pub available: i32,
    pub suppliers: i64,
    pub supplier_name: Option<String>,
}

/// Черновик списания по строкам (ADR-0018 п. 5, ADR-0019): расчётная себестоимость по самым старым партиям
/// с остатком (строки одного размера берут партии по очереди), остаток размера на складе и поставщики
/// партий, из которых спишется. Не хватает остатка — считается то, что есть.
pub async fn writeoff_draft_lines(conn: &mut PgConnection, document_id: Uuid) -> AppResult<Vec<WriteoffDraftLine>> {
    Ok(sqlx::query_as!(
        WriteoffDraftLine,
        r#"SELECT l.id AS "line_id!",
                  COALESCE(sum(GREATEST(0, LEAST(x.before + x.qty_left, l.prev + l.qty) - GREATEST(x.before, l.prev))
                               * x.unit_cost_total), 0)::bigint AS "cost!",
                  COALESCE(sum(x.qty_left), 0)::int AS "available!",
                  count(DISTINCT x.supplier_id)
                      FILTER (WHERE LEAST(x.before + x.qty_left, l.prev + l.qty) > GREATEST(x.before, l.prev)) AS "suppliers!",
                  (array_agg(x.supplier_name ORDER BY x.received_at, x.seq)
                      FILTER (WHERE LEAST(x.before + x.qty_left, l.prev + l.qty) > GREATEST(x.before, l.prev)))[1] AS supplier_name
           FROM (SELECT dl.id, dl.sku_id, dl.qty, d.store_id,
                        COALESCE(sum(dl.qty) OVER (PARTITION BY dl.sku_id ORDER BY dl.line_no
                                                   ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS prev
                 FROM document_lines dl JOIN documents d ON d.id = dl.document_id
                 WHERE dl.document_id = $1) l
           LEFT JOIN LATERAL (
               SELECT b.qty_left, b.unit_cost_total, b.received_at, b.seq, r.supplier_id, s.name AS supplier_name,
                      COALESCE(sum(b.qty_left) OVER (ORDER BY b.received_at, b.seq
                                                     ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
               FROM batches b
               JOIN documents r ON r.id = b.receipt_doc_id
               LEFT JOIN suppliers s ON s.id = r.supplier_id
               WHERE b.sku_id = l.sku_id AND b.store_id = l.store_id AND b.qty_left > 0) x ON true
           GROUP BY l.id"#,
        document_id
    )
    .fetch_all(conn)
    .await?)
}

/// Сколько штук варианта отложено для заказов онлайн и номера этих заказов.
#[derive(sqlx::FromRow)]
pub struct Hold {
    pub sku_id: Uuid,
    pub qty: i32,
    pub orders: Vec<i32>,
}

pub async fn holds(conn: &mut PgConnection, document_id: Uuid) -> AppResult<Vec<Hold>> {
    Ok(sqlx::query_as(
        "SELECT r.sku_id, sum(r.qty)::integer AS qty, array_agg(o.number ORDER BY o.created_at, o.id) AS orders
         FROM documents d JOIN stock_reserves r ON r.store_id = d.store_id JOIN orders o ON o.id = r.order_id
         WHERE d.id = $1 AND r.sku_id IN (SELECT l.sku_id FROM document_lines l WHERE l.document_id = d.id)
         GROUP BY r.sku_id",
    )
    .bind(document_id)
    .fetch_all(conn)
    .await?)
}

pub struct SupplierStatRow {
    pub supplier_id: Uuid,
    pub receipts: i64,
    pub year_cost: i64,
    pub last_date: Option<NaiveDate>,
}

/// Проведённые приходы магазина по поставщикам: всего, закуп за 12 месяцев, последний.
pub async fn supplier_stats(conn: &mut PgConnection, store_id: Uuid) -> AppResult<Vec<SupplierStatRow>> {
    Ok(sqlx::query_as!(
        SupplierStatRow,
        r#"SELECT supplier_id AS "supplier_id!", count(*) AS "receipts!",
                  COALESCE(sum(total_cost) FILTER (WHERE doc_date > current_date - interval '12 months'), 0)::bigint AS "year_cost!",
                  max(doc_date) AS last_date
           FROM documents
           WHERE store_id = $1 AND doc_type = 'receipt' AND status = 'posted' AND supplier_id IS NOT NULL
           GROUP BY supplier_id"#,
        store_id
    )
    .fetch_all(conn)
    .await?)
}

#[derive(sqlx::FromRow)]
pub struct SupplierGoodsRow {
    pub supplier_id: Uuid,
    pub qty_in: i64,
    pub qty_left: i64,
    pub sold: i64,
}

/// Товар поставщиков по партиям их проведённых приходов: поступило, осталось, продано за вычетом возвратов.
pub async fn supplier_goods(conn: &mut PgConnection, store_id: Uuid) -> AppResult<Vec<SupplierGoodsRow>> {
    Ok(sqlx::query_as(
        "SELECT d.supplier_id, sum(b.qty_in)::bigint AS qty_in, sum(b.qty_left)::bigint AS qty_left,
                COALESCE(sum(m.sold), 0)::bigint AS sold
         FROM batches b
         JOIN documents d ON d.id = b.receipt_doc_id
         LEFT JOIN (SELECT batch_id, -sum(qty) AS sold FROM stock_moves
                    WHERE store_id = $1 AND source_type IN ('pos_sale', 'pos_return') AND batch_id IS NOT NULL
                    GROUP BY batch_id) m ON m.batch_id = b.id
         WHERE b.store_id = $1 AND d.status = 'posted' AND d.supplier_id IS NOT NULL
         GROUP BY d.supplier_id",
    )
    .bind(store_id)
    .fetch_all(conn)
    .await?)
}

pub struct PlaceStockRow {
    pub location_id: Uuid,
    pub products: i64,
    pub qty: i64,
    pub amount: i64,
}

/// Что лежит на местах магазина: размеры с остатком по их местам (ADR-0036 п. 7: место — у размера).
pub async fn place_stock(conn: &mut PgConnection, store_id: Uuid) -> AppResult<Vec<PlaceStockRow>> {
    Ok(sqlx::query_as!(
        PlaceStockRow,
        r#"SELECT s.location_id AS "location_id!", count(DISTINCT s.product_id) AS "products!", COALESCE(sum(b.qty), 0)::bigint AS "qty!",
                  COALESCE(sum(b.qty * p.sale_price), 0)::bigint AS "amount!"
           FROM stock_balances b
           JOIN skus s ON s.id = b.sku_id
           JOIN products p ON p.id = s.product_id
           WHERE b.store_id = $1 AND b.qty > 0 AND s.location_id IS NOT NULL
           GROUP BY s.location_id"#,
        store_id
    )
    .fetch_all(conn)
    .await?)
}

pub struct PlaceGoodsRow {
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub sizes: Vec<String>,
    pub qty: i64,
}

/// Товары на месте с размерами в наличии.
pub async fn place_goods(conn: &mut PgConnection, store_id: Uuid, location_id: Uuid) -> AppResult<Vec<PlaceGoodsRow>> {
    Ok(sqlx::query_as!(
        PlaceGoodsRow,
        r#"SELECT p.id AS product_id, p.name, p.article,
                  COALESCE(array_agg(v.label ORDER BY v.sort_order) FILTER (WHERE v.label IS NOT NULL), '{}') AS "sizes!",
                  sum(b.qty)::bigint AS "qty!"
           FROM stock_balances b
           JOIN skus s ON s.id = b.sku_id
           JOIN products p ON p.id = s.product_id
           LEFT JOIN size_values v ON v.id = s.size_value_id
           WHERE b.store_id = $1 AND b.qty > 0 AND s.location_id = $2
           GROUP BY p.id, p.name, p.article
           ORDER BY p.name"#,
        store_id,
        location_id
    )
    .fetch_all(conn)
    .await?)
}

/// Черновики, правки которых пришли с компьютеров: порядковые номера строк — без повторов, итоги и номер документа — по
/// сложенным строкам (ADR-0137).
pub async fn settle_drafts(conn: &mut PgConnection, ids: &[Uuid]) -> AppResult<()> {
    let drafts: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM documents WHERE id = ANY($1) AND status = 'draft' AND doc_type <> 'inventory' ORDER BY id",
    )
    .bind(ids)
    .fetch_all(&mut *conn)
    .await?;
    // Программа до ADR-0137 при сохранении заводит строки заново: один размер мог прийти дважды.
    sqlx::query(
        "DELETE FROM document_lines l USING (
             SELECT l.id, row_number() OVER (PARTITION BY l.document_id, l.sku_id,
                        CASE WHEN d.doc_type = 'writeoff' THEN concat(l.reason_id, l.reason_text) END ORDER BY l.id DESC) AS n
             FROM document_lines l JOIN documents d ON d.id = l.document_id WHERE d.id = ANY($1)) x
         WHERE x.id = l.id AND x.n > 1",
    )
    .bind(&drafts)
    .execute(&mut *conn)
    .await?;
    sqlx::query(
        "UPDATE document_lines l SET line_no = x.n
         FROM (SELECT id, (row_number() OVER (PARTITION BY document_id ORDER BY line_no, id))::smallint AS n
               FROM document_lines
               WHERE document_id IN (SELECT document_id FROM document_lines WHERE document_id = ANY($1)
                                     GROUP BY document_id, line_no HAVING count(*) > 1)) x
         WHERE x.id = l.id AND l.line_no <> x.n",
    )
    .bind(&drafts)
    .execute(&mut *conn)
    .await?;
    for id in drafts {
        recalc_totals(conn, id).await?;
    }
    Ok(())
}
