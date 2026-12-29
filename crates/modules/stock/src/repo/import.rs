//! Справочники для проверки строк загрузки прихода из Excel (ADR-0028): категории и их сетки, товары по артикулам,
//! владельцы штрихкодов — одним запросом на файл, а не на строку.

use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

pub struct CategoryRow {
    pub id: Uuid,
    pub name: String,
    pub size_scale_id: Option<Uuid>,
    pub scale_name: Option<String>,
}

pub async fn categories(conn: &mut PgConnection) -> AppResult<Vec<CategoryRow>> {
    Ok(sqlx::query_as!(
        CategoryRow,
        r#"SELECT c.id, c.name, c.size_scale_id, s.name AS "scale_name?"
           FROM categories c LEFT JOIN size_scales s ON s.id = c.size_scale_id
           WHERE c.archived_at IS NULL"#
    )
    .fetch_all(conn)
    .await?)
}

pub struct ScaleValue {
    pub scale_id: Uuid,
    pub id: Uuid,
    pub label: String,
}

pub async fn scale_values(conn: &mut PgConnection, scales: &[Uuid]) -> AppResult<Vec<ScaleValue>> {
    Ok(sqlx::query_as!(
        ScaleValue,
        "SELECT scale_id, id, label FROM size_values WHERE scale_id = ANY($1) ORDER BY sort_order",
        scales
    )
    .fetch_all(conn)
    .await?)
}

pub struct ArticleRow {
    pub id: Uuid,
    pub article: String,
    pub factory_article: Option<String>,
    pub name: String,
    pub draft_doc_id: Option<Uuid>,
    pub category_id: Uuid,
}

/// Товары по артикулам (без учёта регистра).
pub async fn products_by_articles(conn: &mut PgConnection, articles: &[String]) -> AppResult<Vec<ArticleRow>> {
    Ok(sqlx::query_as!(
        ArticleRow,
        r#"SELECT id, article, factory_article, name, draft_doc_id, category_id
           FROM products WHERE app_lower(article) = ANY($1) AND archived_at IS NULL"#,
        articles
    )
    .fetch_all(conn)
    .await?)
}

/// Карточка с тем же заводским артикулом (ADR-0083) и всё, по чему её сравнивают.
#[derive(Clone, sqlx::FromRow)]
pub struct SimilarRow {
    /// Заводской артикул из запроса, на который нашлась карточка.
    pub asked: String,
    pub id: Uuid,
    pub name: String,
    pub article: String,
    pub factory_article: Option<String>,
    pub category_id: Uuid,
    pub category: String,
    pub product_type: String,
    pub gender: String,
    pub season: String,
    pub color: Option<String>,
    pub brand: Option<String>,
    pub material: Option<String>,
    pub country: Option<String>,
    pub attributes: serde_json::Value,
    pub draft_doc_id: Option<Uuid>,
    pub photo_file_id: Option<Uuid>,
    pub unit_code: String,
    pub sale_price: i64,
    pub qty: i32,
}

/// Карточки по заводским артикулам, как их ищет поиск: без разделителей и регистра. У карточки без заводского
/// артикула сравнивается «Артикул»: до ADR-0083 в него вписывали артикул поставщика.
pub async fn similar(conn: &mut PgConnection, store: Uuid, factory: &[String]) -> AppResult<Vec<SimilarRow>> {
    if factory.is_empty() {
        return Ok(Vec::new());
    }
    Ok(sqlx::query_as(
        "WITH i AS MATERIALIZED (SELECT DISTINCT v, app_code(v) AS code FROM unnest($1::text[]) v),
              c AS MATERIALIZED (SELECT id, app_code(coalesce(factory_article, article)) AS code FROM products
                                 WHERE archived_at IS NULL)
         SELECT i.v AS asked, p.id, p.name, p.article, p.factory_article, p.category_id, g.name AS category,
                coalesce(t.name, '') AS product_type, coalesce(p.gender, '') AS gender, coalesce(p.season, '') AS season,
                p.color, p.brand, p.material, p.country, p.attributes, p.draft_doc_id, p.unit_code, p.sale_price,
                (SELECT ph.file_id FROM product_photos ph WHERE ph.product_id = p.id ORDER BY ph.position LIMIT 1)
                    AS photo_file_id,
                (SELECT coalesce(sum(b.qty), 0)::int FROM skus k JOIN stock_balances b ON b.sku_id = k.id AND b.store_id = $2
                 WHERE k.product_id = p.id) AS qty
         FROM i JOIN c ON c.code = i.code AND i.code <> ''
         JOIN products p ON p.id = c.id
         JOIN categories g ON g.id = p.category_id
         LEFT JOIN product_types t ON t.id = p.type_id
         ORDER BY p.name, p.article",
    )
    .bind(factory)
    .bind(store)
    .fetch_all(conn)
    .await?)
}

pub struct ProductSku {
    pub product_id: Uuid,
    pub sku_id: Uuid,
    pub size_value_id: Option<Uuid>,
}

pub async fn skus_of(conn: &mut PgConnection, products: &[Uuid]) -> AppResult<Vec<ProductSku>> {
    Ok(sqlx::query_as!(
        ProductSku,
        "SELECT product_id, id AS sku_id, size_value_id FROM skus WHERE product_id = ANY($1)",
        products
    )
    .fetch_all(conn)
    .await?)
}

pub struct CodeOwner {
    pub code: String,
    pub product_id: Uuid,
    pub name: String,
}

pub async fn barcode_owners(conn: &mut PgConnection, codes: &[String]) -> AppResult<Vec<CodeOwner>> {
    Ok(sqlx::query_as!(
        CodeOwner,
        r#"SELECT b.code, k.product_id, p.name
           FROM barcodes b JOIN skus k ON k.id = b.sku_id JOIN products p ON p.id = k.product_id
           WHERE b.code = ANY($1)"#,
        codes
    )
    .fetch_all(conn)
    .await?)
}

/// Источник документа: приход из Excel — `excel` (ТЗ 6.4).
pub async fn set_source(conn: &mut PgConnection, id: Uuid, source: &str) -> AppResult<()> {
    sqlx::query!("UPDATE documents SET source = $2 WHERE id = $1", id, source)
        .execute(conn)
        .await?;
    Ok(())
}

/// Что дописать в карточку найденного товара при проведении (ADR-0028 п. 12): новая загрузка в тот же черновик
/// дополняет прежнюю (поле из нового файла заменяет поле из прежнего).
pub async fn add_fill(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    doc: Uuid,
    product: Uuid,
    fields: &serde_json::Value,
) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO import_card_fills (tenant_id, document_id, product_id, fields) VALUES ($1, $2, $3, $4)
           ON CONFLICT (document_id, product_id) DO UPDATE SET fields = import_card_fills.fields || EXCLUDED.fields"#,
        tenant_id,
        doc,
        product,
        fields
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub struct FillRow {
    pub product_id: Uuid,
    pub fields: serde_json::Value,
}

/// Дополнения карточек по приходу — забираются (удаляются) при проведении.
pub async fn take_fills(conn: &mut PgConnection, doc: Uuid) -> AppResult<Vec<FillRow>> {
    Ok(sqlx::query_as!(
        FillRow,
        "DELETE FROM import_card_fills WHERE document_id = $1 RETURNING product_id, fields",
        doc
    )
    .fetch_all(conn)
    .await?)
}

/// «Проверьте»: сомнение распознавания в строке прихода по фото (ADR-0069).
pub async fn add_doubt(conn: &mut PgConnection, tenant_id: Uuid, doc: Uuid, sku: Uuid, note: &str) -> AppResult<()> {
    let note: String = note.chars().take(200).collect();
    sqlx::query(
        "INSERT INTO import_doubts (tenant_id, document_id, sku_id, note) VALUES ($1, $2, $3, $4)
         ON CONFLICT (document_id, sku_id) DO UPDATE SET note = EXCLUDED.note",
    )
    .bind(tenant_id)
    .bind(doc)
    .bind(sku)
    .bind(note)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn doubts(conn: &mut PgConnection, doc: Uuid) -> AppResult<Vec<(Uuid, String)>> {
    Ok(
        sqlx::query_as("SELECT sku_id, note FROM import_doubts WHERE document_id = $1")
            .bind(doc)
            .fetch_all(conn)
            .await?,
    )
}

/// Сотрудник проверил строки — пометки снимаются.
pub async fn drop_doubts(conn: &mut PgConnection, doc: Uuid, skus: &[Uuid]) -> AppResult<u64> {
    Ok(
        sqlx::query("DELETE FROM import_doubts WHERE document_id = $1 AND sku_id = ANY ($2)")
            .bind(doc)
            .bind(skus)
            .execute(conn)
            .await?
            .rows_affected(),
    )
}
