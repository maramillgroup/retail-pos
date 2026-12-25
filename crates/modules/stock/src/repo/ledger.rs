//! Регистры: партии, движения, остатки, история цен (ТЗ 6.5).

use std::collections::HashMap;

use chrono::{DateTime, Utc};
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

pub struct BatchRow {
    pub id: Uuid,
    pub sku_id: Uuid,
    pub receipt_doc_id: Uuid,
    pub receipt_line_id: Uuid,
    pub qty_in: i32,
    pub qty_left: i32,
    pub unit_cost: i64,
    pub unit_extra: i64,
}

/// Партии вариантов в порядке FIFO, с блокировкой до конца транзакции.
pub async fn batches_for_skus(conn: &mut PgConnection, store_id: Uuid, skus: &[Uuid]) -> AppResult<Vec<BatchRow>> {
    Ok(sqlx::query_as!(
        BatchRow,
        r#"SELECT id, sku_id, receipt_doc_id, receipt_line_id, qty_in, qty_left, unit_cost, unit_extra
           FROM batches WHERE store_id = $1 AND sku_id = ANY($2)
           ORDER BY received_at, seq
           FOR UPDATE"#,
        store_id,
        skus
    )
    .fetch_all(conn)
    .await?)
}

pub async fn batches_of_receipt(conn: &mut PgConnection, doc_id: Uuid) -> AppResult<Vec<BatchRow>> {
    Ok(sqlx::query_as!(
        BatchRow,
        r#"SELECT id, sku_id, receipt_doc_id, receipt_line_id, qty_in, qty_left, unit_cost, unit_extra
           FROM batches WHERE receipt_doc_id = $1
           ORDER BY received_at, seq
           FOR UPDATE"#,
        doc_id
    )
    .fetch_all(conn)
    .await?)
}

pub struct BatchInsert {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub store_id: Uuid,
    pub sku_id: Uuid,
    pub receipt_doc_id: Uuid,
    pub receipt_line_id: Uuid,
    pub received_at: DateTime<Utc>,
    pub qty: i32,
    pub unit_cost: i64,
    /// Закупочная цена указана; нет — «закупка не указана» (ADR-0028 п. 4).
    pub cost_known: bool,
}

pub async fn insert_batch(conn: &mut PgConnection, b: BatchInsert) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO batches (id, tenant_id, store_id, sku_id, receipt_doc_id, receipt_line_id, received_at,
                                qty_in, qty_left, unit_cost, cost_known)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $10)"#,
        b.id,
        b.tenant_id,
        b.store_id,
        b.sku_id,
        b.receipt_doc_id,
        b.receipt_line_id,
        b.received_at,
        b.qty,
        b.unit_cost,
        b.cost_known
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn set_qty_left(conn: &mut PgConnection, id: Uuid, qty_left: i32) -> AppResult<()> {
    sqlx::query!("UPDATE batches SET qty_left = $2 WHERE id = $1", id, qty_left)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn delete_batches_of_receipt(conn: &mut PgConnection, doc_id: Uuid) -> AppResult<()> {
    sqlx::query!("DELETE FROM batches WHERE receipt_doc_id = $1", doc_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// Партия и её остаток по движениям.
pub struct CountedRow {
    pub id: Uuid,
    pub store_id: Uuid,
    pub sku_id: Uuid,
    pub qty_in: i32,
    pub qty_left: i32,
    pub by_moves: i64,
}

/// Заблокировать партии и остатки вариантов до пересчёта — в том же порядке, что и проведение: партии, затем остатки.
pub async fn lock_counted(conn: &mut PgConnection, skus: &[Uuid]) -> AppResult<()> {
    sqlx::query!(
        "SELECT id FROM batches WHERE sku_id = ANY($1) ORDER BY received_at, seq FOR UPDATE",
        skus
    )
    .fetch_all(&mut *conn)
    .await?;
    sqlx::query!(
        "INSERT INTO stock_balances (tenant_id, store_id, sku_id, qty, cost_amount)
         SELECT DISTINCT tenant_id, store_id, sku_id, 0, 0::bigint FROM stock_moves WHERE sku_id = ANY($1)
         ON CONFLICT (store_id, sku_id) DO NOTHING",
        skus
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query!(
        "SELECT sku_id FROM stock_balances WHERE sku_id = ANY($1) ORDER BY store_id, sku_id FOR UPDATE",
        skus
    )
    .fetch_all(conn)
    .await?;
    Ok(())
}

/// Партии вариантов в порядке FIFO с остатком по движениям.
pub async fn batches_by_moves(conn: &mut PgConnection, skus: &[Uuid]) -> AppResult<Vec<CountedRow>> {
    Ok(sqlx::query_as!(
        CountedRow,
        r#"SELECT b.id, b.store_id, b.sku_id, b.qty_in, b.qty_left, COALESCE(sum(m.qty), 0)::bigint AS "by_moves!"
           FROM batches b
           LEFT JOIN stock_moves m ON m.store_id = b.store_id AND m.sku_id = b.sku_id AND m.batch_id = b.id
           WHERE b.sku_id = ANY($1)
           GROUP BY b.id
           ORDER BY b.received_at, b.seq"#,
        skus
    )
    .fetch_all(conn)
    .await?)
}

/// Доставка на единицу партий вариантов — сумма строк `batch_deliveries`: её привязывают на любом компьютере (ADR-0067).
pub async fn extras_by_deliveries(conn: &mut PgConnection, skus: &[Uuid]) -> AppResult<()> {
    sqlx::query(
        "UPDATE batches b SET unit_extra = x.extra
         FROM (SELECT b2.id, coalesce(sum(d.unit_extra), 0)::bigint AS extra
               FROM batches b2 LEFT JOIN batch_deliveries d ON d.batch_id = b2.id
               WHERE b2.sku_id = ANY($1) GROUP BY b2.id) x
         WHERE b.id = x.id AND b.unit_extra <> x.extra",
    )
    .bind(skus)
    .execute(conn)
    .await?;
    Ok(())
}

/// Остатки вариантов — сумма движений. Движение партии считается по её нынешней себестоимости: доставку могли привязать
/// после него или на другом компьютере (ADR-0067).
pub async fn balances_by_moves(conn: &mut PgConnection, skus: &[Uuid]) -> AppResult<()> {
    sqlx::query(
        "UPDATE stock_balances b SET qty = x.qty, cost_amount = x.cost, updated_at = now()
         FROM (SELECT b2.store_id, b2.sku_id, COALESCE(sum(m.qty), 0)::int AS qty,
                      COALESCE(sum(COALESCE(m.qty * p.unit_cost_total, m.cost_amount)), 0)::bigint AS cost
               FROM stock_balances b2
               LEFT JOIN stock_moves m ON m.store_id = b2.store_id AND m.sku_id = b2.sku_id
               LEFT JOIN batches p ON p.id = m.batch_id
               WHERE b2.sku_id = ANY($1) GROUP BY b2.store_id, b2.sku_id) x
         WHERE b.store_id = x.store_id AND b.sku_id = x.sku_id
           AND (b.qty, b.cost_amount) IS DISTINCT FROM (x.qty, x.cost)",
    )
    .bind(skus)
    .execute(conn)
    .await?;
    Ok(())
}

/// Варианты товара этих партий.
pub async fn skus_of_batches(conn: &mut PgConnection, batches: &[Uuid]) -> AppResult<Vec<Uuid>> {
    Ok(
        sqlx::query_scalar("SELECT DISTINCT sku_id FROM batches WHERE id = ANY($1)")
            .bind(batches)
            .fetch_all(conn)
            .await?,
    )
}

pub struct MoveInsert {
    pub tenant_id: Uuid,
    pub store_id: Uuid,
    pub at: DateTime<Utc>,
    pub sku_id: Uuid,
    pub location_id: Option<Uuid>,
    pub qty: i32,
    pub batch_id: Option<Uuid>,
    pub cost_amount: i64,
    pub source_id: Uuid,
    pub source_line_id: Uuid,
    pub is_reversal: bool,
    /// `document` — документ склада, `pos_sale` / `pos_return` — чек кассы (ТЗ 6.5).
    pub source_type: &'static str,
}

pub async fn insert_move(conn: &mut PgConnection, m: MoveInsert) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO stock_moves (id, tenant_id, store_id, at, sku_id, location_id, qty, batch_id, cost_amount,
                                    source_type, source_id, source_line_id, is_reversal)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $13, $10, $11, $12)"#,
        Uuid::now_v7(),
        m.tenant_id,
        m.store_id,
        m.at,
        m.sku_id,
        m.location_id,
        m.qty,
        m.batch_id,
        m.cost_amount,
        m.source_id,
        m.source_line_id,
        m.is_reversal,
        m.source_type
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query!(
        r#"INSERT INTO stock_balances (tenant_id, store_id, sku_id, qty, cost_amount, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (store_id, sku_id) DO UPDATE SET qty = stock_balances.qty + EXCLUDED.qty,
                  cost_amount = stock_balances.cost_amount + EXCLUDED.cost_amount, updated_at = EXCLUDED.updated_at"#,
        m.tenant_id,
        m.store_id,
        m.sku_id,
        m.qty,
        m.cost_amount,
        m.at
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub struct IssuedPart {
    pub batch_id: Option<Uuid>,
    pub qty: i32,
    pub cost_amount: i64,
}

/// Расход по строке документа в последнем проведении (движения с моментом проведения, без сторно).
/// Выданное по строке и уже возвращённое по партиям — для возврата по чеку (`returns` — строки прежних возвратов).
pub async fn issued_parts_any(conn: &mut PgConnection, source_id: Uuid, line_id: Uuid) -> AppResult<Vec<IssuedPart>> {
    Ok(sqlx::query_as!(
        IssuedPart,
        r#"SELECT batch_id, -qty AS "qty!", -cost_amount AS "cost_amount!"
           FROM stock_moves
           WHERE source_id = $1 AND source_line_id = $2 AND NOT is_reversal AND qty < 0
           ORDER BY id"#,
        source_id,
        line_id
    )
    .fetch_all(conn)
    .await?)
}

/// Сколько уже возвращено по партиям строками прежних возвратов.
pub async fn returned_by_batch(conn: &mut PgConnection, lines: &[Uuid]) -> AppResult<Vec<(Option<Uuid>, i64)>> {
    Ok(sqlx::query!(
        r#"SELECT batch_id, sum(qty)::bigint AS "qty!" FROM stock_moves
           WHERE source_line_id = ANY($1) AND qty > 0 AND NOT is_reversal
           GROUP BY batch_id"#,
        lines
    )
    .fetch_all(conn)
    .await?
    .into_iter()
    .map(|r| (r.batch_id, r.qty))
    .collect())
}

pub async fn issued_parts(
    conn: &mut PgConnection,
    doc_id: Uuid,
    line_id: Uuid,
    posted_at: DateTime<Utc>,
) -> AppResult<Vec<IssuedPart>> {
    Ok(sqlx::query_as!(
        IssuedPart,
        r#"SELECT batch_id, -qty AS "qty!", -cost_amount AS "cost_amount!"
           FROM stock_moves
           WHERE source_id = $1 AND source_line_id = $2 AND at = $3 AND NOT is_reversal AND qty < 0
           ORDER BY id"#,
        doc_id,
        line_id,
        posted_at
    )
    .fetch_all(conn)
    .await?)
}

pub struct BalanceRow {
    pub sku_id: Uuid,
    pub qty: i32,
}

pub async fn balances(conn: &mut PgConnection, store_id: Uuid, skus: &[Uuid]) -> AppResult<Vec<BalanceRow>> {
    Ok(sqlx::query_as!(
        BalanceRow,
        "SELECT sku_id, qty FROM stock_balances WHERE store_id = $1 AND sku_id = ANY($2)",
        store_id,
        skus
    )
    .fetch_all(conn)
    .await?)
}

/// Сколько штук держат заказы онлайн (ТЗ §7.2; представление `stock_reserves` модуля sales). `order` — заказ, который
/// сейчас выдают или меняют: ему мешают только более ранние заказы.
pub async fn reserved(
    conn: &mut PgConnection,
    store_id: Uuid,
    skus: &[Uuid],
    order: Option<Uuid>,
) -> AppResult<HashMap<Uuid, i32>> {
    let rows: Vec<(Uuid, i32)> = sqlx::query_as(
        "SELECT r.sku_id, sum(r.qty)::integer FROM stock_reserves r
         LEFT JOIN orders o ON o.id = $3
         WHERE r.store_id = $1 AND r.sku_id = ANY($2)
           AND (o.id IS NULL OR (r.created_at, r.order_id) < (o.created_at, o.id))
         GROUP BY r.sku_id",
    )
    .bind(store_id)
    .bind(skus)
    .bind(order)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().collect())
}

pub struct ProductCost {
    pub product_id: Uuid,
    pub qty: i64,
    pub cost: i64,
}

/// Остаток и его себестоимость по товарам (все размеры вместе).
pub async fn product_costs(conn: &mut PgConnection, store_id: Uuid, products: &[Uuid]) -> AppResult<Vec<ProductCost>> {
    Ok(sqlx::query_as!(
        ProductCost,
        r#"SELECT k.product_id, COALESCE(sum(b.qty), 0)::bigint AS "qty!", COALESCE(sum(b.cost_amount), 0)::bigint AS "cost!"
           FROM stock_balances b JOIN skus k ON k.id = b.sku_id
           WHERE b.store_id = $1 AND k.product_id = ANY($2) AND b.qty > 0
           GROUP BY k.product_id"#,
        store_id,
        products
    )
    .fetch_all(conn)
    .await?)
}

/// Средняя себестоимость единицы остатка товара, до тиына (половина — от нуля); без остатка — нет.
pub async fn avg_costs(conn: &mut PgConnection, store_id: Uuid, products: &[Uuid]) -> AppResult<HashMap<Uuid, i64>> {
    Ok(product_costs(conn, store_id, products)
        .await?
        .into_iter()
        .filter(|c| c.qty > 0)
        .map(|c| (c.product_id, (c.cost * 2 + c.qty) / (c.qty * 2)))
        .collect())
}

/// Последняя закупочная цена единицы товара — по партии последнего прихода (дата документа, затем время
/// проведения). Последняя партия без закупочной («закупка не указана») — нет (замечание 7 к b1.2).
pub async fn last_costs(conn: &mut PgConnection, store_id: Uuid, products: &[Uuid]) -> AppResult<HashMap<Uuid, i64>> {
    Ok(sqlx::query!(
        r#"SELECT DISTINCT ON (k.product_id) k.product_id, b.unit_cost, b.cost_known
           FROM batches b
           JOIN skus k ON k.id = b.sku_id
           JOIN documents d ON d.id = b.receipt_doc_id
           WHERE b.store_id = $1 AND k.product_id = ANY($2)
           ORDER BY k.product_id, d.doc_date DESC, b.received_at DESC"#,
        store_id,
        products
    )
    .fetch_all(conn)
    .await?
    .into_iter()
    .filter(|r| r.cost_known)
    .map(|r| (r.product_id, r.unit_cost))
    .collect())
}

pub struct ProductSize {
    pub product_id: Uuid,
    pub label: String,
    pub in_stock: bool,
}

/// Размеры товаров по сетке и есть ли каждый на складе магазина («Размеры в наличии», ADR-0025).
pub async fn product_sizes(conn: &mut PgConnection, store_id: Uuid, products: &[Uuid]) -> AppResult<Vec<ProductSize>> {
    Ok(sqlx::query_as!(
        ProductSize,
        r#"SELECT k.product_id, v.label, COALESCE(b.qty, 0) > 0 AS "in_stock!"
           FROM skus k
           JOIN size_values v ON v.id = k.size_value_id
           LEFT JOIN stock_balances b ON b.sku_id = k.id AND b.store_id = $1
           WHERE k.product_id = ANY($2)
           ORDER BY k.product_id, v.sort_order"#,
        store_id,
        products
    )
    .fetch_all(conn)
    .await?)
}

/// Цена товара без документа `doc`: последняя из проведённых приходов и переоценок и правок карточки, которые не
/// отменены (замечание 439).
#[derive(sqlx::FromRow)]
pub struct PriceBasis {
    pub product_id: Uuid,
    pub name: String,
    pub current: i64,
    /// Документ менял цену этого товара.
    pub changed: bool,
    /// Последняя действующая цена; нет ни документов, ни правок — цена до первого изменения.
    pub price: Option<i64>,
    /// Когда и чем она задана; у правки карточки вида документа нет.
    pub at: Option<DateTime<Utc>>,
    pub doc_type: Option<String>,
    pub number: Option<i32>,
}

pub async fn price_basis(conn: &mut PgConnection, doc: Uuid) -> AppResult<Vec<PriceBasis>> {
    Ok(sqlx::query_as(
        "SELECT p.id AS product_id, p.name, p.sale_price AS current,
                EXISTS (SELECT 1 FROM price_history h WHERE h.source_id = $1 AND h.product_id = p.id) AS changed,
                COALESCE(e.price, (SELECT h.old_price FROM price_history h WHERE h.product_id = p.id
                                   ORDER BY h.at, h.id LIMIT 1)) AS price,
                e.at, e.doc_type, e.number
         FROM products p
         LEFT JOIN LATERAL (
             SELECT x.at, x.price, x.doc_type, x.number
             FROM (SELECT d.posted_at AS at, CASE WHEN d.doc_type = 'revalue' THEN l.new_price ELSE l.sale_price END AS price,
                          d.doc_type, d.number, l.line_no::int AS line_no
                   FROM document_lines l
                   JOIN skus k ON k.id = l.sku_id
                   JOIN documents d ON d.id = l.document_id
                   WHERE k.product_id = p.id AND d.status = 'posted' AND d.doc_type IN ('receipt', 'revalue') AND d.id <> $1
                   UNION ALL
                   SELECT h.at, h.new_price, NULL, NULL, 0
                   FROM price_history h WHERE h.product_id = p.id AND h.source_type = 'product_edit') x
             ORDER BY x.at DESC, x.line_no LIMIT 1) e ON true
         WHERE p.id IN (SELECT k.product_id FROM document_lines l JOIN skus k ON k.id = l.sku_id WHERE l.document_id = $1)
         ORDER BY p.name, p.id",
    )
    .bind(doc)
    .fetch_all(conn)
    .await?)
}

pub struct PriceChange {
    pub tenant_id: Uuid,
    pub product_id: Uuid,
    pub at: DateTime<Utc>,
    pub old_price: i64,
    pub new_price: i64,
    pub source_type: &'static str,
    pub source_id: Uuid,
    pub user_id: Uuid,
}

pub async fn insert_price_history(conn: &mut PgConnection, p: PriceChange) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO price_history (id, tenant_id, product_id, at, old_price, new_price, source_type, source_id, user_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)"#,
        Uuid::now_v7(),
        p.tenant_id,
        p.product_id,
        p.at,
        p.old_price,
        p.new_price,
        p.source_type,
        p.source_id,
        p.user_id
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub struct LastPrice {
    pub product_id: Uuid,
    pub old_price: i64,
    pub new_price: i64,
    pub source_type: String,
    pub price_error: bool,
}

/// Последнее изменение цены каждого товара; `price_error` — переоценка с причиной «ошибка в цене» у его строки.
pub async fn last_prices(conn: &mut PgConnection, products: &[Uuid], price_error: &str) -> AppResult<Vec<LastPrice>> {
    Ok(sqlx::query_as!(
        LastPrice,
        r#"SELECT DISTINCT ON (h.product_id) h.product_id, h.old_price, h.new_price, h.source_type,
                  EXISTS (SELECT 1 FROM document_lines l
                          JOIN skus k ON k.id = l.sku_id
                          JOIN reasons r ON r.id = l.reason_id
                          WHERE l.document_id = h.source_id AND k.product_id = h.product_id
                            AND r.name = $2) AS "price_error!"
           FROM price_history h
           WHERE h.product_id = ANY($1)
           ORDER BY h.product_id, h.at DESC"#,
        products,
        price_error
    )
    .fetch_all(conn)
    .await?)
}

/// Доставка на единицу партии — в её себестоимость и в себестоимость остатка (ТЗ §7.3).
pub async fn add_unit_extra(conn: &mut PgConnection, batch: Uuid, extra: i64) -> AppResult<()> {
    if extra == 0 {
        return Ok(());
    }
    sqlx::query("UPDATE batches SET unit_extra = unit_extra + $2 WHERE id = $1")
        .bind(batch)
        .bind(extra)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "UPDATE stock_balances s SET cost_amount = s.cost_amount + b.qty_left * $2, updated_at = now()
         FROM batches b WHERE b.id = $1 AND s.store_id = b.store_id AND s.sku_id = b.sku_id AND b.qty_left > 0",
    )
    .bind(batch)
    .bind(extra)
    .execute(conn)
    .await?;
    Ok(())
}

/// Месяц даты закрыт (ТЗ §6.7 `month_closings`, модуль money): документы месяца не проводятся и не отменяются.
pub async fn month_closed(conn: &mut PgConnection, store: Uuid, date: chrono::NaiveDate) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM month_closings WHERE store_id = $1 AND month = date_trunc('month', $2::date)::date)",
    )
    .bind(store)
    .bind(date)
    .fetch_one(conn)
    .await?)
}

/// К приёмке привязана доставка.
pub async fn has_delivery(conn: &mut PgConnection, receipt: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM batch_deliveries d JOIN batches b ON b.id = d.batch_id WHERE b.receipt_doc_id = $1)",
    )
    .bind(receipt)
    .fetch_one(conn)
    .await?)
}

/// Нынешняя себестоимость единицы партии: по ней возвращается проданная пара, даже если доставку к приёмке привязали
/// после продажи (ТЗ §7.3, ADR-0067) или партия пришла позже самой продажи (ADR-0091).
pub async fn unit_cost_now(conn: &mut PgConnection, batch: Uuid) -> AppResult<i64> {
    Ok(sqlx::query_scalar("SELECT unit_cost_total FROM batches WHERE id = $1")
        .bind(batch)
        .fetch_one(conn)
        .await?)
}

/// Проданное без остатка и ещё не отнесённое к партии.
#[derive(sqlx::FromRow)]
pub struct OpenSale {
    pub id: Uuid,
    pub at: DateTime<Utc>,
    pub line_id: Uuid,
    pub qty: i32,
    pub cost_amount: i64,
    /// Возвращено по этой строке чека, тоже без партии.
    pub returned: i64,
}

/// Продажи варианта без партии, от ранней к поздней.
pub async fn open_sales(conn: &mut PgConnection, store: Uuid, sku: Uuid) -> AppResult<Vec<OpenSale>> {
    Ok(sqlx::query_as(
        "SELECT m.id, m.at, m.source_line_id AS line_id, -m.qty AS qty, -m.cost_amount AS cost_amount,
                (SELECT coalesce(sum(r.qty), 0) FROM pos_check_lines l JOIN stock_moves r ON r.source_line_id = l.id
                 WHERE l.original_line_id = m.source_line_id AND r.batch_id IS NULL AND r.qty > 0)::bigint AS returned
         FROM stock_moves m
         WHERE m.store_id = $1 AND m.sku_id = $2 AND m.batch_id IS NULL AND m.source_type = 'pos_sale' AND m.qty < 0
         ORDER BY m.at, m.id",
    )
    .bind(store)
    .bind(sku)
    .fetch_all(conn)
    .await?)
}

/// Партии варианта с остатком: id, остаток, себестоимость единицы — в порядке FIFO.
pub async fn batches_left(conn: &mut PgConnection, store: Uuid, sku: Uuid) -> AppResult<Vec<(Uuid, i32, i64)>> {
    Ok(sqlx::query_as(
        "SELECT id, qty_left, unit_cost_total FROM batches WHERE store_id = $1 AND sku_id = $2 AND qty_left > 0
         ORDER BY received_at, seq",
    )
    .bind(store)
    .bind(sku)
    .fetch_all(conn)
    .await?)
}

/// Изменить движение продажи: сколько единиц, из какой партии, себестоимость (знак — как у продажи, без минуса).
pub async fn assign_move(
    conn: &mut PgConnection,
    id: Uuid,
    qty: i32,
    batch: Option<Uuid>,
    cost_amount: i64,
) -> AppResult<()> {
    sqlx::query("UPDATE stock_moves SET qty = -$2, batch_id = $3, cost_amount = -$4 WHERE id = $1")
        .bind(id)
        .bind(qty)
        .bind(batch)
        .bind(cost_amount)
        .execute(conn)
        .await?;
    Ok(())
}

/// Отделить от движения продажи часть единиц — отдельным движением того же чека, времени и места.
pub async fn split_move(
    conn: &mut PgConnection,
    from: Uuid,
    qty: i32,
    batch: Option<Uuid>,
    cost_amount: i64,
) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO stock_moves (id, tenant_id, store_id, at, sku_id, location_id, qty, batch_id, cost_amount,
                                  source_type, source_id, source_line_id, is_reversal)
         SELECT $2, tenant_id, store_id, at, sku_id, location_id, -$3, $4, -$5, source_type, source_id, source_line_id, false
         FROM stock_moves WHERE id = $1",
    )
    .bind(from)
    .bind(Uuid::now_v7())
    .bind(qty)
    .bind(batch)
    .bind(cost_amount)
    .execute(conn)
    .await?;
    Ok(())
}

/// Себестоимость строки чека — сумма её движений.
pub async fn line_cost(conn: &mut PgConnection, line: Uuid) -> AppResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT coalesce(-sum(cost_amount), 0)::bigint FROM stock_moves WHERE source_line_id = $1 AND source_type = 'pos_sale'",
    )
    .bind(line)
    .fetch_one(conn)
    .await?)
}

/// Дата по часам магазина.
pub async fn local_date(conn: &mut PgConnection, store: Uuid, at: DateTime<Utc>) -> AppResult<chrono::NaiveDate> {
    Ok(sqlx::query_scalar(
        "SELECT ($2 AT TIME ZONE t.timezone)::date FROM stores s JOIN tenants t ON t.id = s.tenant_id WHERE s.id = $1",
    )
    .bind(store)
    .bind(at)
    .fetch_one(conn)
    .await?)
}

/// После списания к приёмке его товара привязали доставку: часть её уже отнесена на списанные пары.
pub async fn delivery_after_writeoff(conn: &mut PgConnection, doc: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM documents d JOIN stock_moves m ON m.source_id = d.id AND m.at = d.posted_at
                        JOIN batch_deliveries e ON e.batch_id = m.batch_id AND e.at > m.at WHERE d.id = $1)",
    )
    .bind(doc)
    .fetch_one(conn)
    .await?)
}
