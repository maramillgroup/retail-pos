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
    pub name: String,
    pub draft_doc_id: Option<Uuid>,
    pub category_id: Uuid,
}

/// Товары по артикулам (без учёта регистра).
pub async fn products_by_articles(conn: &mut PgConnection, articles: &[String]) -> AppResult<Vec<ArticleRow>> {
    Ok(sqlx::query_as!(
        ArticleRow,
        r#"SELECT id, article, name, draft_doc_id, category_id
           FROM products WHERE app_lower(article) = ANY($1) AND archived_at IS NULL"#,
        articles
    )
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
pub async fn drop_doubts(conn: &mut PgConnection, doc: Uuid, skus: &[Uuid]) -> AppResult<()> {
    sqlx::query("DELETE FROM import_doubts WHERE document_id = $1 AND sku_id = ANY ($2)")
        .bind(doc)
        .bind(skus)
        .execute(conn)
        .await?;
    Ok(())
}
