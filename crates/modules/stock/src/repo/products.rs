//! Список товаров магазина с остатками по размерам (макет Products, ADR-0026). Товары — таблицы `catalog`,
//! остатки и даты — свои; фильтры по остатку и итоги считает сервис.

use std::collections::HashMap;

use chrono::{DateTime, NaiveDate, Utc};
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

pub struct ProductListRow {
    pub id: Uuid,
    pub name: String,
    pub article: String,
    pub factory_article: Option<String>,
    pub category_id: Uuid,
    pub category: String,
    pub type_id: Option<Uuid>,
    pub product_type: String,
    pub season: String,
    pub gender: String,
    pub unit_code: String,
    pub sale_price: i64,
    pub supplier_id: Option<Uuid>,
    pub location_code: Option<String>,
    pub photo_file_id: Option<Uuid>,
    /// `[{"sku_id", "label", "qty"}]` по порядку сетки.
    pub sizes: serde_json::Value,
    /// Места размеров в наличии — по последнему поступлению размера с местом.
    pub places: Vec<String>,
    pub first_receipt: Option<NaiveDate>,
    pub last_sale: Option<DateTime<Utc>>,
    pub brand: Option<String>,
    pub supplier: Option<String>,
}

/// Продано за 30 дней по товарам магазина — за вычетом возвратов.
pub async fn sold_30(conn: &mut PgConnection, store_id: Uuid) -> AppResult<HashMap<Uuid, i64>> {
    let rows: Vec<(Uuid, i64)> = sqlx::query_as(
        "SELECT k.product_id, -sum(m.qty)::bigint
         FROM stock_moves m JOIN skus k ON k.id = m.sku_id
         WHERE m.store_id = $1 AND m.source_type IN ('pos_sale', 'pos_return') AND m.at > now() - interval '30 days'
         GROUP BY k.product_id",
    )
    .bind(store_id)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().collect())
}

/// Действующие товары (не черновые, не архивные) по тексту: каждое слово — в названии, типе или артикуле
/// (`app_match`, замечания 111–113 к b1.6), или штрихкод целиком, или место хранения `place` (замечание 821).
/// Точное совпадение артикула или штрихкода — первым, частичные — ниже, по названию.
pub async fn list(
    conn: &mut PgConnection,
    store_id: Uuid,
    pattern: Option<&str>,
    code: Option<&str>,
    place: Option<&str>,
) -> AppResult<Vec<ProductListRow>> {
    Ok(sqlx::query_as!(
        ProductListRow,
        r#"SELECT p.id, p.name, p.article, p.factory_article, c.id AS category_id, c.name AS category, t.id AS "type_id?",
                  COALESCE(t.name, '') AS "product_type!", COALESCE(p.season, '') AS "season!", COALESCE(p.gender, '') AS "gender!", p.unit_code, p.sale_price, p.supplier_id,
                  l.code AS "location_code?",
                  (SELECT ph.file_id FROM product_photos ph WHERE ph.product_id = p.id
                   ORDER BY ph.position LIMIT 1) AS "photo_file_id?",
                  COALESCE((SELECT jsonb_agg(jsonb_build_object('sku_id', k.id, 'label', v.label, 'qty', COALESCE(b.qty, 0))
                                             ORDER BY v.sort_order NULLS FIRST, k.id)
                            FROM skus k
                            LEFT JOIN size_values v ON v.id = k.size_value_id
                            LEFT JOIN stock_balances b ON b.sku_id = k.id AND b.store_id = $1
                            WHERE k.product_id = p.id), '[]'::jsonb) AS "sizes!",
                  COALESCE((SELECT array_agg(DISTINCT pl.code ORDER BY pl.code)
                            FROM skus k
                            JOIN locations pl ON pl.id = k.location_id AND pl.store_id = $1
                            WHERE k.product_id = p.id AND k.archived_at IS NULL), '{}') AS "places!",
                  (SELECT min(d.doc_date) FROM batches bt
                   JOIN documents d ON d.id = bt.receipt_doc_id
                   JOIN skus k ON k.id = bt.sku_id
                   WHERE bt.store_id = $1 AND k.product_id = p.id) AS "first_receipt?",
                  (SELECT max(m.at) FROM stock_moves m JOIN skus k ON k.id = m.sku_id
                   WHERE m.store_id = $1 AND k.product_id = p.id AND m.source_type = 'pos_sale'
                     AND NOT m.is_reversal) AS "last_sale?",
                  p.brand, su.name AS "supplier?"
           FROM products p
           JOIN categories c ON c.id = p.category_id
           LEFT JOIN product_types t ON t.id = p.type_id
           LEFT JOIN locations l ON l.id = p.location_id
           LEFT JOIN suppliers su ON su.id = p.supplier_id
           WHERE p.draft_doc_id IS NULL AND p.archived_at IS NULL
             AND ($2::text IS NULL
                  OR app_match(p.name || ' ' || COALESCE(t.name, ''), p.article, p.factory_article, $2)
                  OR EXISTS (SELECT 1 FROM barcodes bc JOIN skus k ON k.id = bc.sku_id
                             WHERE k.product_id = p.id AND bc.code = $3)
                  OR EXISTS (SELECT 1 FROM locations pl
                             WHERE pl.code = $4 AND pl.store_id = $1
                               AND (EXISTS (SELECT 1 FROM skus k WHERE k.product_id = p.id AND k.location_id = pl.id
                                              AND k.archived_at IS NULL)
                                    OR (pl.id = p.location_id
                                        AND NOT EXISTS (SELECT 1 FROM skus k WHERE k.product_id = p.id
                                                          AND k.location_id IS NOT NULL AND k.archived_at IS NULL)))))
           ORDER BY (app_lower(p.article) = app_lower($3)
                     OR EXISTS (SELECT 1 FROM barcodes bc JOIN skus k ON k.id = bc.sku_id
                                WHERE k.product_id = p.id AND bc.code = $3)) DESC,
                    (app_code($3) <> '' AND app_code(p.factory_article) = app_code($3)) DESC, p.name, p.article"#,
        store_id,
        pattern,
        code,
        place
    )
    .fetch_all(conn)
    .await?)
}

pub struct SizeRow {
    pub sku_id: Uuid,
    pub size_value_id: Option<Uuid>,
    pub label: Option<String>,
    pub barcode: Option<String>,
    pub qty: i32,
    pub sold_30: i32,
    /// Отложено для заказов онлайн (ТЗ §7.2).
    pub reserved: i32,
    /// Были приходы, списания, продажи или строки документов — размер не убрать (ADR-0027 п. 2).
    pub used: bool,
    /// Место этого размера (ADR-0036 п. 7).
    pub location_id: Option<Uuid>,
}

/// Размеры товара по порядку сетки: основной штрихкод, остаток в магазине, продано за 30 дней.
pub async fn sizes_of(conn: &mut PgConnection, store_id: Uuid, product_id: Uuid) -> AppResult<Vec<SizeRow>> {
    Ok(sqlx::query_as!(
        SizeRow,
        r#"SELECT k.id AS sku_id, k.size_value_id, v.label AS "label?",
                  (SELECT bc.code FROM barcodes bc WHERE bc.sku_id = k.id AND bc.is_primary) AS "barcode?",
                  COALESCE(b.qty, 0) AS "qty!",
                  COALESCE((SELECT -sum(m.qty) FROM stock_moves m
                            WHERE m.sku_id = k.id AND m.store_id = $1 AND m.source_type IN ('pos_sale', 'pos_return')
                              AND m.at > now() - interval '30 days'), 0)::int AS "sold_30!",
                  (EXISTS (SELECT 1 FROM stock_moves m WHERE m.sku_id = k.id)
                   OR EXISTS (SELECT 1 FROM document_lines l WHERE l.sku_id = k.id)
                   OR EXISTS (SELECT 1 FROM order_lines ol WHERE ol.sku_id = k.id)
                   OR EXISTS (SELECT 1 FROM batches bt WHERE bt.sku_id = k.id)) AS "used!",
                  COALESCE((SELECT sum(r.qty) FROM stock_reserves r
                            WHERE r.sku_id = k.id AND r.store_id = $1), 0)::int AS "reserved!",
                  k.location_id
           FROM skus k
           LEFT JOIN size_values v ON v.id = k.size_value_id
           LEFT JOIN stock_balances b ON b.sku_id = k.id AND b.store_id = $1
           WHERE k.product_id = $2
           ORDER BY v.sort_order NULLS FIRST, k.id"#,
        store_id,
        product_id
    )
    .fetch_all(conn)
    .await?)
}

pub struct BatchSum {
    pub doc_id: Uuid,
    pub number: i32,
    pub unit_cost: i64,
    pub qty: i32,
    /// Закупочная цена указана (ADR-0028 п. 4).
    pub cost_known: bool,
}

/// Партии закупа товара в магазине по приходам — новые сверху (для «Закупочная, последняя»).
pub async fn batches_of(conn: &mut PgConnection, store_id: Uuid, product_id: Uuid) -> AppResult<Vec<BatchSum>> {
    Ok(sqlx::query_as!(
        BatchSum,
        r#"SELECT d.id AS doc_id, d.number AS "number!", b.unit_cost, sum(b.qty_in)::int AS "qty!", b.cost_known
           FROM batches b
           JOIN skus k ON k.id = b.sku_id
           JOIN documents d ON d.id = b.receipt_doc_id
           WHERE b.store_id = $1 AND k.product_id = $2
           GROUP BY d.id, d.number, d.doc_date, b.unit_cost, b.cost_known
           ORDER BY d.doc_date DESC, max(b.received_at) DESC, d.number DESC"#,
        store_id,
        product_id
    )
    .fetch_all(conn)
    .await?)
}

/// Места товара — места его размеров (ADR-0036 п. 7; замечание 233): в шапке карточки и в списке.
pub async fn places_of(conn: &mut PgConnection, store_id: Uuid, product_id: Uuid) -> AppResult<Vec<String>> {
    Ok(sqlx::query_scalar!(
        r#"SELECT pl.code AS "code!"
           FROM skus k
           JOIN locations pl ON pl.id = k.location_id AND pl.store_id = $1
           WHERE k.product_id = $2 AND k.archived_at IS NULL
           GROUP BY pl.code
           ORDER BY pl.code"#,
        store_id,
        product_id
    )
    .fetch_all(conn)
    .await?)
}

#[derive(sqlx::FromRow)]
pub struct MoveEvent {
    pub doc_id: Uuid,
    pub doc_type: String,
    pub number: i32,
    pub is_reversal: bool,
    pub at: DateTime<Utc>,
    pub qty: i32,
    pub label: Option<String>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
    pub reasons: Option<String>,
}

/// Движение по документу; `comment` — причина отмены проведения.
#[derive(sqlx::FromRow)]
pub struct DocMove {
    #[sqlx(flatten)]
    pub event: MoveEvent,
    pub comment: Option<String>,
}

/// Движения товара по документам — по размеру; каждое проведение и каждая отмена — отдельно, по моменту движения
/// (замечание 437). Сотрудник и причина отмены — из ближайшей по времени записи журнала о том же действии: в самом
/// документе остаётся только последнее проведение.
pub async fn move_events(conn: &mut PgConnection, store_id: Uuid, product_id: Uuid) -> AppResult<Vec<DocMove>> {
    Ok(sqlx::query_as(
        "SELECT x.doc_id, x.doc_type, x.number, x.is_reversal, x.at, x.qty, x.label, u.first_name, u.last_name, x.reasons,
                CASE WHEN x.is_reversal THEN w.comment END AS comment
         FROM (SELECT d.id AS doc_id, d.doc_type, d.number, m.is_reversal, m.at, sum(m.qty)::int AS qty, v.label, v.sort_order,
                      CASE WHEN m.is_reversal THEN d.unposted_by ELSE d.created_by END AS user_id,
                      (SELECT string_agg(DISTINCT COALESCE(l.reason_text, r.name), ', ')
                       FROM document_lines l LEFT JOIN reasons r ON r.id = l.reason_id
                       WHERE l.document_id = d.id AND l.sku_id = m.sku_id) AS reasons
               FROM stock_moves m
               JOIN skus k ON k.id = m.sku_id
               LEFT JOIN size_values v ON v.id = k.size_value_id
               JOIN documents d ON d.id = m.source_id
               WHERE k.product_id = $2 AND m.store_id = $1 AND m.source_type = 'document'
               GROUP BY d.id, m.is_reversal, m.at, m.sku_id, v.label, v.sort_order) x
         LEFT JOIN LATERAL (SELECT a.user_id, a.comment FROM audit_log a
                            WHERE a.entity = 'documents' AND a.entity_id = x.doc_id
                              AND a.action = CASE WHEN x.is_reversal THEN 'unpost' ELSE 'post' END
                            ORDER BY abs(extract(epoch FROM a.at - x.at)) LIMIT 1) w ON true
         LEFT JOIN users u ON u.id = COALESCE(w.user_id, x.user_id)
         ORDER BY x.sort_order NULLS FIRST",
    )
    .bind(store_id)
    .bind(product_id)
    .fetch_all(conn)
    .await?)
}

/// Продажи и возвраты товара на кассе — чек на событие, по размерам (замечание 273). Номер чека — для показа.
pub async fn check_events(conn: &mut PgConnection, store_id: Uuid, product_id: Uuid) -> AppResult<Vec<MoveEvent>> {
    Ok(sqlx::query_as!(
        MoveEvent,
        r#"SELECT c.id AS doc_id, m.source_type AS doc_type, COALESCE(c.number, 0) AS "number!", false AS "is_reversal!",
                  min(m.at) AS "at!", sum(m.qty)::int AS "qty!",
                  v.label AS "label?", u.first_name AS "first_name?", u.last_name AS "last_name?",
                  NULL::text AS reasons
           FROM stock_moves m
           JOIN skus k ON k.id = m.sku_id
           LEFT JOIN size_values v ON v.id = k.size_value_id
           JOIN pos_checks c ON c.id = m.source_id
           LEFT JOIN users u ON u.id = c.cashier_id
           WHERE k.product_id = $2 AND m.store_id = $1 AND m.source_type IN ('pos_sale', 'pos_return')
           GROUP BY c.id, m.source_type, c.number, m.sku_id, v.label, v.sort_order, u.first_name, u.last_name
           ORDER BY v.sort_order NULLS FIRST"#,
        store_id,
        product_id
    )
    .fetch_all(conn)
    .await?)
}

#[derive(sqlx::FromRow)]
pub struct PriceEvent {
    pub at: DateTime<Utc>,
    pub old_price: i64,
    pub new_price: i64,
    pub source_type: String,
    pub doc_id: Option<Uuid>,
    pub doc_type: Option<String>,
    pub number: Option<i32>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
    /// Цена вернулась отменой проведения — это отмена, а не новая переоценка (замечание 404).
    pub is_reversal: bool,
    /// Причина отмены проведения.
    pub comment: Option<String>,
}

/// Изменения цены товара: приходом, переоценкой, в карточке; отмена документа узнаётся по записи журнала. Время цены
/// берётся до проверки PIN-кода, запись журнала — после неё, поэтому своя запись — ближайшая следующая.
pub async fn price_events(conn: &mut PgConnection, product_id: Uuid) -> AppResult<Vec<PriceEvent>> {
    Ok(sqlx::query_as(
        "SELECT h.at, h.old_price, h.new_price, h.source_type, d.id AS doc_id, d.doc_type, d.number,
                u.first_name, u.last_name, COALESCE(w.action = 'unpost', false) AS is_reversal,
                CASE WHEN w.action = 'unpost' THEN w.comment END AS comment
         FROM price_history h
         LEFT JOIN documents d ON d.id = h.source_id
         LEFT JOIN users u ON u.id = h.user_id
         LEFT JOIN LATERAL (SELECT a.action, a.comment FROM audit_log a
                            WHERE a.entity = 'documents' AND a.entity_id = d.id AND a.action IN ('post', 'unpost')
                            ORDER BY a.at < h.at - interval '50 ms', abs(extract(epoch FROM a.at - h.at)) LIMIT 1) w ON true
         WHERE h.product_id = $1 AND h.old_price <> h.new_price",
    )
    .bind(product_id)
    .fetch_all(conn)
    .await?)
}

#[derive(sqlx::FromRow)]
pub struct RevalueUnpost {
    pub at: DateTime<Utc>,
    pub doc_id: Uuid,
    pub number: Option<i32>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
    pub comment: Option<String>,
}

/// Отмены переоценок, которые цену товара не изменили (после них её меняли): движений у переоценки нет, и в истории
/// такая отмена пропадала (замечание 437).
pub async fn quiet_revalue_unposts(
    conn: &mut PgConnection,
    store_id: Uuid,
    product_id: Uuid,
) -> AppResult<Vec<RevalueUnpost>> {
    Ok(sqlx::query_as(
        "SELECT a.at, d.id AS doc_id, d.number, u.first_name, u.last_name, a.comment
         FROM documents d
         JOIN audit_log a ON a.entity = 'documents' AND a.entity_id = d.id AND a.action = 'unpost'
         LEFT JOIN users u ON u.id = a.user_id
         WHERE d.store_id = $1 AND d.doc_type = 'revalue'
           AND EXISTS (SELECT 1 FROM document_lines l JOIN skus k ON k.id = l.sku_id
                       WHERE l.document_id = d.id AND k.product_id = $2)
           AND NOT EXISTS (SELECT 1 FROM price_history h
                           WHERE h.source_id = d.id AND h.product_id = $2
                             AND a.id = (SELECT n.id FROM audit_log n
                                         WHERE n.entity = 'documents' AND n.entity_id = d.id
                                           AND n.action IN ('post', 'unpost')
                                         ORDER BY n.at < h.at - interval '50 ms', abs(extract(epoch FROM n.at - h.at)) LIMIT 1))",
    )
    .bind(store_id)
    .bind(product_id)
    .fetch_all(conn)
    .await?)
}

pub struct CardEvent {
    pub at: DateTime<Utc>,
    pub action: String,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
    pub diff: Option<serde_json::Value>,
    /// Пояснение журнала (изменение миграцией — почему, замечание 320).
    pub comment: Option<String>,
    /// Без сотрудника — изменение программой («Система»).
    pub system: bool,
}

/// Создание и правка карточки — из журнала аудита.
pub async fn card_events(conn: &mut PgConnection, product_id: Uuid) -> AppResult<Vec<CardEvent>> {
    Ok(sqlx::query_as!(
        CardEvent,
        r#"SELECT a.at, a.action, u.first_name AS "first_name?", u.last_name AS "last_name?", a.diff, a.comment,
                  (a.user_id IS NULL) AS "system!"
           FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
           WHERE a.entity = 'products' AND a.entity_id = $1 AND a.action IN ('create', 'update')"#,
        product_id
    )
    .fetch_all(conn)
    .await?)
}
