//! Список товаров магазина с остатками по размерам (макет Products, ADR-0026). Товары — таблицы `catalog`,
//! остатки и даты — свои; фильтры по остатку и итоги считает сервис.

use chrono::{DateTime, NaiveDate, Utc};
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

pub struct ProductListRow {
    pub id: Uuid,
    pub name: String,
    pub article: String,
    pub category_id: Uuid,
    pub category: String,
    pub type_id: Uuid,
    pub product_type: String,
    pub season: String,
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
}

/// Действующие товары (не черновые, не архивные) по тексту: название, артикул (шаблон ILIKE) или штрихкод.
pub async fn list(
    conn: &mut PgConnection,
    store_id: Uuid,
    pattern: Option<&str>,
    code: Option<&str>,
) -> AppResult<Vec<ProductListRow>> {
    Ok(sqlx::query_as!(
        ProductListRow,
        r#"SELECT p.id, p.name, p.article, c.id AS category_id, c.name AS category, t.id AS type_id,
                  t.name AS product_type, p.season, p.unit_code, p.sale_price, p.supplier_id,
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
                            FROM (SELECT DISTINCT ON (m.sku_id) m.location_id
                                  FROM stock_moves m
                                  JOIN skus k ON k.id = m.sku_id
                                  JOIN stock_balances b ON b.sku_id = m.sku_id AND b.store_id = $1 AND b.qty > 0
                                  WHERE m.store_id = $1 AND k.product_id = p.id AND m.qty > 0
                                    AND m.location_id IS NOT NULL AND NOT m.is_reversal
                                  ORDER BY m.sku_id, m.at DESC) x
                            JOIN locations pl ON pl.id = x.location_id), '{}') AS "places!",
                  (SELECT min(d.doc_date) FROM batches bt
                   JOIN documents d ON d.id = bt.receipt_doc_id
                   JOIN skus k ON k.id = bt.sku_id
                   WHERE bt.store_id = $1 AND k.product_id = p.id) AS "first_receipt?",
                  (SELECT max(m.at) FROM stock_moves m JOIN skus k ON k.id = m.sku_id
                   WHERE m.store_id = $1 AND k.product_id = p.id AND m.source_type = 'pos_sale'
                     AND NOT m.is_reversal) AS "last_sale?"
           FROM products p
           JOIN categories c ON c.id = p.category_id
           JOIN product_types t ON t.id = p.type_id
           LEFT JOIN locations l ON l.id = p.location_id
           WHERE p.draft_doc_id IS NULL AND p.archived_at IS NULL
             AND ($2::text IS NULL
                  OR (p.name || ' ' || p.article) ILIKE $2 ESCAPE '\'
                  OR EXISTS (SELECT 1 FROM barcodes bc JOIN skus k ON k.id = bc.sku_id
                             WHERE k.product_id = p.id AND bc.code = $3))
           ORDER BY p.name, p.article"#,
        store_id,
        pattern,
        code
    )
    .fetch_all(conn)
    .await?)
}
