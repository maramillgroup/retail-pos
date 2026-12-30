use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

pub struct CategoryInfo {
    pub unit_code: String,
    pub size_scale_id: Option<Uuid>,
    pub marking_required: bool,
}

pub async fn category(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<CategoryInfo>> {
    Ok(sqlx::query_as!(
        CategoryInfo,
        "SELECT unit_code, size_scale_id, marking_required FROM categories WHERE id = $1 AND archived_at IS NULL",
        id
    )
    .fetch_optional(conn)
    .await?)
}

pub struct TypeInfo {
    pub id: Uuid,
    pub unit_code: Option<String>,
}

pub async fn find_type(conn: &mut PgConnection, category_id: Uuid, name: &str) -> AppResult<Option<TypeInfo>> {
    Ok(sqlx::query_as!(
        TypeInfo,
        "SELECT id, unit_code FROM product_types WHERE category_id = $1 AND app_lower(name) = app_lower($2)",
        category_id,
        name
    )
    .fetch_optional(conn)
    .await?)
}

pub async fn insert_type(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    category_id: Uuid,
    name: &str,
    by: Uuid,
) -> AppResult<Uuid> {
    let id = super::same_id(conn, "product_types", &[&category_id.to_string(), name]).await?;
    sqlx::query!(
        "INSERT INTO product_types (id, tenant_id, category_id, name, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $5)",
        id,
        tenant_id,
        category_id,
        name,
        by
    )
    .execute(conn)
    .await?;
    Ok(id)
}

/// Значения шкалы, которые принадлежат шкале (проверка размеров товара).
pub async fn size_labels(conn: &mut PgConnection, scale_id: Uuid, ids: &[Uuid]) -> AppResult<Vec<(Uuid, String)>> {
    let rows = sqlx::query!(
        "SELECT id, label FROM size_values WHERE scale_id = $1 AND id = ANY($2)",
        scale_id,
        ids
    )
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(|r| (r.id, r.label)).collect())
}

pub struct ProductInsert<'a> {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub name: &'a str,
    pub article: &'a str,
    pub factory_article: Option<&'a str>,
    pub category_id: Uuid,
    /// Тип, пол и сезон могут быть не указаны (ADR-0028 п. 2).
    pub type_id: Option<Uuid>,
    pub gender: Option<&'a str>,
    pub season: Option<&'a str>,
    pub color: Option<&'a str>,
    pub material: Option<&'a str>,
    pub brand: Option<&'a str>,
    pub country: Option<&'a str>,
    pub attributes: serde_json::Value,
    pub description: Option<&'a str>,
    pub unit_code: &'a str,
    pub sale_price: i64,
    pub location_id: Option<Uuid>,
    pub supplier_id: Option<Uuid>,
    pub marking_required: bool,
    pub draft_doc_id: Option<Uuid>,
    pub by: Uuid,
}

pub async fn insert_product(conn: &mut PgConnection, p: ProductInsert<'_>) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"INSERT INTO products (id, tenant_id, name, article, category_id, type_id, gender, season, color, material, brand,
                                 country, attributes, description, unit_code, sale_price, location_id, supplier_id,
                                 marking_required, draft_doc_id, created_by, updated_by, factory_article)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $21, $20, $20, $22)"#,
        p.id,
        p.tenant_id,
        p.name,
        p.article,
        p.category_id,
        p.type_id,
        p.gender,
        p.season,
        p.color,
        p.material,
        p.brand,
        p.country,
        p.attributes,
        p.description,
        p.unit_code,
        p.sale_price,
        p.location_id,
        p.supplier_id,
        p.marking_required,
        p.by,
        p.draft_doc_id,
        p.factory_article
    )
    .execute(conn)
    .await?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub async fn insert_sku(
    conn: &mut PgConnection,
    id: Uuid,
    tenant_id: Uuid,
    product_id: Uuid,
    size_value_id: Option<Uuid>,
    ntin: Option<&str>,
    gtin: Option<&str>,
    by: Uuid,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        // Новый размер — на месте товара (ADR-0036 п. 7).
        r#"INSERT INTO skus (id, tenant_id, product_id, size_value_id, ntin, gtin, created_by, updated_by, location_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7, (SELECT location_id FROM products WHERE id = $3))"#,
        id,
        tenant_id,
        product_id,
        size_value_id,
        ntin,
        gtin,
        by
    )
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn insert_barcode(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    code: &str,
    sku_id: Uuid,
    kind: &str,
    is_primary: bool,
    by: Uuid,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "INSERT INTO barcodes (tenant_id, code, sku_id, kind, is_primary, created_by) VALUES ($1, $2, $3, $4, $5, $6)",
        tenant_id,
        code,
        sku_id,
        kind,
        is_primary,
        by
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Блокировка счётчика внутренних штрихкодов магазина до конца транзакции.
pub async fn lock_barcode_counter(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<()> {
    sqlx::query!(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        format!("barcode:{tenant_id}")
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Последний свой номер артикула магазина (ADR-0083); блокирует выдачу до конца транзакции.
pub async fn last_article_no(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<i32> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("article:{tenant_id}"))
        .execute(&mut *conn)
        .await?;
    Ok(sqlx::query_scalar(
        "SELECT coalesce(max(substring(article FROM '[0-9]{1,6}$')::integer), 0) FROM products
         WHERE tenant_id = $1 AND article ~ '^([0-9]{1,3}-)?[0-9]{1,6}$'",
    )
    .bind(tenant_id)
    .fetch_one(conn)
    .await?)
}

/// Приставка артикула: у первого действующего компьютера и у сервера её нет, у остальных — номер компьютера.
pub async fn article_prefix(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<String> {
    Ok(sqlx::query_scalar(
        "SELECT CASE WHEN EXISTS (SELECT 1 FROM devices d WHERE d.tenant_id = $1 AND d.revoked_at IS NULL
                                    AND d.number BETWEEN 1 AND n.no - 1)
                     THEN n.no || '-' ELSE '' END
         FROM (SELECT node_no() AS no) n",
    )
    .bind(tenant_id)
    .fetch_one(conn)
    .await?)
}

pub async fn article_taken(conn: &mut PgConnection, article: &str) -> AppResult<bool> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM products WHERE article = $1)")
            .bind(article)
            .fetch_one(conn)
            .await?,
    )
}

/// Номер этого компьютера (0 — сервер учёта).
pub async fn node_no(conn: &mut PgConnection) -> AppResult<u32> {
    let n: i32 = sqlx::query_scalar("SELECT node_no()").fetch_one(conn).await?;
    Ok(u32::try_from(n).unwrap_or(0))
}

/// Последний внутренний код, выданный этим компьютером: «2» + 3 цифры номера компьютера + 8 цифр счётчика + контрольная.
/// Код берётся с конца диапазона по ключу таблицы, без перебора: приёмка из Excel спрашивает его на каждый размер.
pub async fn last_internal_code(conn: &mut PgConnection) -> AppResult<Option<String>> {
    Ok(sqlx::query_scalar(
        "WITH n AS MATERIALIZED (SELECT '2' || lpad(node_no()::text, 3, '0') AS node)
         SELECT max(code) FROM (
            (SELECT code FROM barcodes
             WHERE code BETWEEN (SELECT node || '000000000' FROM n) AND (SELECT node || '999999999' FROM n)
               AND kind = 'internal' AND length(code) = 13 ORDER BY code DESC LIMIT 1)
            UNION ALL
            (SELECT code FROM barcode_used
             WHERE code BETWEEN (SELECT node || '000000000' FROM n) AND (SELECT node || '999999999' FROM n)
               AND length(code) = 13 ORDER BY code DESC LIMIT 1)) c",
    )
    .fetch_one(conn)
    .await?)
}

/// Перед заменой данных копией (ADR-0068): последний выданный код каждого компьютера («2» + 3 цифры номера) остаётся
/// занятым.
pub async fn keep_used_barcodes(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO barcode_used (tenant_id, code)
         SELECT tenant_id, max(code) FROM barcodes WHERE tenant_id = $1 AND kind = 'internal' AND length(code) = 13
         GROUP BY tenant_id, left(code, 4) ON CONFLICT DO NOTHING",
    )
    .bind(tenant_id)
    .execute(conn)
    .await?;
    Ok(())
}

pub struct LookupRow {
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub size_label: Option<String>,
    pub sale_price: i64,
    pub unit_code: String,
}

pub async fn lookup_barcode(conn: &mut PgConnection, code: &str) -> AppResult<Option<LookupRow>> {
    Ok(sqlx::query_as!(
        LookupRow,
        r#"SELECT s.id AS sku_id, p.id AS product_id, p.name, p.article, v.label AS "size_label?", p.sale_price, p.unit_code
           FROM barcodes b
           JOIN skus s ON s.id = b.sku_id
           JOIN products p ON p.id = s.product_id
           LEFT JOIN size_values v ON v.id = s.size_value_id
           WHERE b.code = $1 AND s.archived_at IS NULL AND p.draft_doc_id IS NULL"#,
        code
    )
    .fetch_optional(conn)
    .await?)
}

pub struct CardRow {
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
    pub material: Option<String>,
    pub brand: Option<String>,
    pub country: Option<String>,
    pub description: Option<String>,
    pub attributes: serde_json::Value,
    pub unit_code: String,
    pub sale_price: i64,
    pub location_id: Option<Uuid>,
    pub location_code: Option<String>,
    pub supplier: Option<String>,
    pub show_online: bool,
    pub draft_doc_id: Option<Uuid>,
    pub version: i32,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub archived: bool,
}

pub async fn card(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<CardRow>> {
    Ok(sqlx::query_as!(
        CardRow,
        r#"SELECT p.id, p.name, p.article, p.factory_article, p.category_id, c.name AS category, COALESCE(t.name, '') AS "product_type!",
                  COALESCE(p.gender, '') AS "gender!", COALESCE(p.season, '') AS "season!", p.color, p.material, p.brand, p.country, p.description, p.attributes, p.unit_code,
                  p.sale_price, p.location_id, l.code AS "location_code?", s.name AS "supplier?", p.show_online,
                  p.draft_doc_id, p.version, p.created_at, p.archived_at IS NOT NULL AS "archived!"
           FROM products p
           JOIN categories c ON c.id = p.category_id
           LEFT JOIN product_types t ON t.id = p.type_id
           LEFT JOIN locations l ON l.id = p.location_id
           LEFT JOIN suppliers s ON s.id = p.supplier_id
           WHERE p.id = $1"#,
        id
    )
    .fetch_optional(conn)
    .await?)
}

/// Фото товара по порядку: первое — главное.
pub async fn photo_ids(conn: &mut PgConnection, product_id: Uuid) -> AppResult<Vec<Uuid>> {
    Ok(sqlx::query_scalar!(
        "SELECT file_id FROM product_photos WHERE product_id = $1 ORDER BY position",
        product_id
    )
    .fetch_all(conn)
    .await?)
}

pub struct SuggestionRow {
    pub kind: String,
    pub value: String,
}

/// Уже введённые значения характеристик магазина — для подсказок формы товара, частые первыми.
pub async fn suggestions(conn: &mut PgConnection) -> AppResult<Vec<SuggestionRow>> {
    Ok(sqlx::query_as!(
        SuggestionRow,
        r#"SELECT kind AS "kind!", value AS "value!" FROM (
               SELECT 'color' AS kind, color AS value FROM products WHERE color IS NOT NULL
               UNION ALL SELECT 'material', material FROM products WHERE material IS NOT NULL
               UNION ALL SELECT 'brand', brand FROM products WHERE brand IS NOT NULL
               UNION ALL SELECT 'country', country FROM products WHERE country IS NOT NULL
               UNION ALL SELECT 'attribute', a->>'name' FROM products, jsonb_array_elements(attributes) a
           ) v
           WHERE value <> ''
           GROUP BY kind, value
           ORDER BY kind, count(*) DESC, value
           LIMIT 2000"#
    )
    .fetch_all(conn)
    .await?)
}

/// Удаляет один черновой товар этого черновика (его заменяет исправленная карточка). `false` — товар
/// не черновой или из другого документа.
/// Черновые товары документа (заведены в этом черновике прихода).
pub async fn draft_ids(conn: &mut PgConnection, doc_id: Uuid) -> AppResult<Vec<Uuid>> {
    Ok(
        sqlx::query_scalar!("SELECT id FROM products WHERE draft_doc_id = $1", doc_id)
            .fetch_all(conn)
            .await?,
    )
}

pub async fn delete_draft(conn: &mut PgConnection, doc_id: Uuid, product_id: Uuid) -> AppResult<bool> {
    let own = sqlx::query_scalar!(
        "SELECT EXISTS (SELECT 1 FROM products WHERE id = $1 AND draft_doc_id = $2) AS \"own!\"",
        product_id,
        doc_id
    )
    .fetch_one(&mut *conn)
    .await?;
    if !own {
        return Ok(false);
    }
    sqlx::query!(
        "DELETE FROM barcodes WHERE sku_id IN (SELECT id FROM skus WHERE product_id = $1)",
        product_id
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query!("DELETE FROM skus WHERE product_id = $1", product_id)
        .execute(&mut *conn)
        .await?;
    sqlx::query!("DELETE FROM product_photos WHERE product_id = $1", product_id)
        .execute(&mut *conn)
        .await?;
    sqlx::query!("DELETE FROM products WHERE id = $1", product_id)
        .execute(&mut *conn)
        .await?;
    Ok(true)
}

pub struct SkuRow {
    pub id: Uuid,
    pub size_value_id: Option<Uuid>,
    pub size_label: Option<String>,
    pub ntin: Option<String>,
    pub gtin: Option<String>,
}

pub async fn skus(conn: &mut PgConnection, product_id: Uuid) -> AppResult<Vec<SkuRow>> {
    Ok(sqlx::query_as!(
        SkuRow,
        r#"SELECT s.id, s.size_value_id, v.label AS "size_label?", s.ntin, s.gtin
           FROM skus s LEFT JOIN size_values v ON v.id = s.size_value_id
           WHERE s.product_id = $1 AND s.archived_at IS NULL
           ORDER BY v.sort_order NULLS FIRST"#,
        product_id
    )
    .fetch_all(conn)
    .await?)
}

pub struct BarcodeRow {
    pub sku_id: Uuid,
    pub code: String,
    pub kind: String,
    pub is_primary: bool,
}

pub async fn barcodes(conn: &mut PgConnection, sku_ids: &[Uuid]) -> AppResult<Vec<BarcodeRow>> {
    Ok(sqlx::query_as!(
        BarcodeRow,
        "SELECT sku_id, code, kind, is_primary FROM barcodes WHERE sku_id = ANY($1) ORDER BY is_primary DESC, code",
        sku_ids
    )
    .fetch_all(conn)
    .await?)
}

pub struct SkuInfo {
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub name: String,
    pub article: String,
    pub factory_article: Option<String>,
    pub size_label: Option<String>,
    pub unit_code: String,
    pub sale_price: i64,
    pub location_id: Option<Uuid>,
    pub draft_doc_id: Option<Uuid>,
}

pub async fn sku_infos(conn: &mut PgConnection, ids: &[Uuid]) -> AppResult<Vec<SkuInfo>> {
    Ok(sqlx::query_as!(
        SkuInfo,
        r#"SELECT s.id AS sku_id, p.id AS product_id, p.name, p.article, p.factory_article, v.label AS "size_label?",
                  p.unit_code, p.sale_price, p.location_id, p.draft_doc_id
           FROM skus s
           JOIN products p ON p.id = s.product_id
           LEFT JOIN size_values v ON v.id = s.size_value_id
           WHERE s.id = ANY($1)"#,
        ids
    )
    .fetch_all(conn)
    .await?)
}

/// Цена продажи и место товара; возвращает прежнюю цену. Строка блокируется до конца транзакции.
pub async fn set_price_and_location(
    conn: &mut PgConnection,
    product_id: Uuid,
    sale_price: i64,
    location_id: Option<Uuid>,
    by: Uuid,
) -> AppResult<Option<i64>> {
    let old = sqlx::query_scalar!("SELECT sale_price FROM products WHERE id = $1 FOR UPDATE", product_id)
        .fetch_optional(&mut *conn)
        .await?;
    if old.is_some() {
        sqlx::query!(
            r#"UPDATE products SET sale_price = $2, location_id = COALESCE($3, location_id),
                      updated_at = now(), updated_by = $4, version = version + 1
               WHERE id = $1"#,
            product_id,
            sale_price,
            location_id,
            by
        )
        .execute(conn)
        .await?;
    }
    Ok(old)
}

pub struct ReasonKind {
    pub operation: String,
    pub name: String,
}

pub async fn reason_kind(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<ReasonKind>> {
    Ok(
        sqlx::query_as!(ReasonKind, "SELECT operation, name FROM reasons WHERE id = $1", id)
            .fetch_optional(conn)
            .await?,
    )
}

pub async fn location_store(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<(Uuid, bool)>> {
    let row = sqlx::query!(
        "SELECT store_id, disabled_at IS NOT NULL AS \"disabled!\" FROM locations WHERE id = $1",
        id
    )
    .fetch_optional(conn)
    .await?;
    Ok(row.map(|r| (r.store_id, r.disabled)))
}

pub async fn activate_drafts(conn: &mut PgConnection, doc_id: Uuid) -> AppResult<u64> {
    let r = sqlx::query!(
        "UPDATE products SET draft_doc_id = NULL, updated_at = now(), version = version + 1 WHERE draft_doc_id = $1",
        doc_id
    )
    .execute(conn)
    .await?;
    Ok(r.rows_affected())
}

/// Размеры, которые черновик добавил к товарам из базы (замечание 229): (размер, товар).
pub async fn draft_skus(conn: &mut PgConnection, doc_id: Uuid) -> AppResult<Vec<(Uuid, Uuid)>> {
    Ok(
        sqlx::query!("SELECT id, product_id FROM skus WHERE draft_doc_id = $1", doc_id)
            .fetch_all(conn)
            .await?
            .into_iter()
            .map(|r| (r.id, r.product_id))
            .collect(),
    )
}

pub async fn mark_draft_skus(conn: &mut PgConnection, ids: &[Uuid], doc_id: Uuid) -> AppResult<()> {
    sqlx::query!("UPDATE skus SET draft_doc_id = $2 WHERE id = ANY($1)", ids, doc_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// Черновые размеры документа становятся действующими.
pub async fn clear_draft_skus(conn: &mut PgConnection, doc_id: Uuid) -> AppResult<()> {
    sqlx::query!("UPDATE skus SET draft_doc_id = NULL WHERE draft_doc_id = $1", doc_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// Удаляет черновые размеры документа со штрихкодами (движений у них нет — они появляются при проведении).
pub async fn delete_draft_skus(conn: &mut PgConnection, doc_id: Uuid, ids: &[Uuid]) -> AppResult<()> {
    sqlx::query!(
        "DELETE FROM barcodes WHERE sku_id IN (SELECT id FROM skus WHERE draft_doc_id = $1 AND id = ANY($2))",
        doc_id,
        ids
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query!("DELETE FROM skus WHERE draft_doc_id = $1 AND id = ANY($2)", doc_id, ids)
        .execute(conn)
        .await?;
    Ok(())
}

/// Удаляет черновые товары документа со штрихкодами, вариантами и фото; возвращает id товаров.
pub async fn delete_drafts(conn: &mut PgConnection, doc_id: Uuid) -> AppResult<Vec<Uuid>> {
    sqlx::query!(
        "DELETE FROM barcodes WHERE sku_id IN (SELECT s.id FROM skus s JOIN products p ON p.id = s.product_id WHERE p.draft_doc_id = $1)",
        doc_id
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query!(
        "DELETE FROM skus WHERE product_id IN (SELECT id FROM products WHERE draft_doc_id = $1)",
        doc_id
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query!(
        "DELETE FROM product_photos WHERE product_id IN (SELECT id FROM products WHERE draft_doc_id = $1)",
        doc_id
    )
    .execute(&mut *conn)
    .await?;
    Ok(
        sqlx::query_scalar!("DELETE FROM products WHERE draft_doc_id = $1 RETURNING id", doc_id)
            .fetch_all(conn)
            .await?,
    )
}

pub struct FoundRow {
    pub id: Uuid,
    pub name: String,
    pub article: String,
    pub factory_article: Option<String>,
    pub category: String,
    pub product_type: String,
    pub material: Option<String>,
    pub brand: Option<String>,
    pub sale_price: i64,
    pub unit_code: String,
    pub location_code: Option<String>,
}

/// Действующие товары: каждое слово запроса — в названии, типе или артикуле (`app_match`, замечания 111–113
/// к b1.6), либо точный штрихкод, либо место хранения `place` (замечание 821). Точное совпадение
/// артикула или штрихкода — первым (и не отрезается лимитом), частичные — ниже, по названию.
pub async fn search(
    conn: &mut PgConnection,
    pattern: &str,
    code: &str,
    place: Option<&str>,
    limit: i64,
) -> AppResult<Vec<FoundRow>> {
    Ok(sqlx::query_as!(
        FoundRow,
        r#"SELECT p.id, p.name, p.article, p.factory_article, c.name AS category, COALESCE(t.name, '') AS "product_type!", p.material, p.brand,
                  p.sale_price, p.unit_code, l.code AS "location_code?"
           FROM products p
           JOIN categories c ON c.id = p.category_id
           LEFT JOIN product_types t ON t.id = p.type_id
           LEFT JOIN locations l ON l.id = p.location_id
           WHERE p.draft_doc_id IS NULL AND p.archived_at IS NULL
             AND (app_match(p.name || ' ' || COALESCE(t.name, ''), p.article, p.factory_article, $1)
                  OR EXISTS (SELECT 1 FROM barcodes b JOIN skus s ON s.id = b.sku_id
                             WHERE s.product_id = p.id AND b.code = $2)
                  OR EXISTS (SELECT 1 FROM locations pl
                             WHERE pl.code = $4
                               AND (EXISTS (SELECT 1 FROM skus k WHERE k.product_id = p.id AND k.location_id = pl.id
                                              AND k.archived_at IS NULL)
                                    OR (pl.id = p.location_id
                                        AND NOT EXISTS (SELECT 1 FROM skus k WHERE k.product_id = p.id
                                                          AND k.location_id IS NOT NULL AND k.archived_at IS NULL)))))
           ORDER BY (app_lower(p.article) = app_lower($2)
                     OR EXISTS (SELECT 1 FROM barcodes b JOIN skus s ON s.id = b.sku_id
                                WHERE s.product_id = p.id AND b.code = $2)) DESC,
                    (app_code($2) <> '' AND app_code(p.factory_article) = app_code($2)) DESC, p.name, p.article
           LIMIT $3"#,
        pattern,
        code,
        limit,
        place
    )
    .fetch_all(conn)
    .await?)
}

pub struct FoundSku {
    pub product_id: Uuid,
    pub sku_id: Uuid,
    pub size_value_id: Option<Uuid>,
    pub size_label: Option<String>,
    pub barcode: Option<String>,
}

/// Размеры товаров с основным штрихкодом, в порядке шкалы.
pub async fn skus_of(conn: &mut PgConnection, product_ids: &[Uuid]) -> AppResult<Vec<FoundSku>> {
    Ok(sqlx::query_as!(
        FoundSku,
        r#"SELECT s.product_id, s.id AS sku_id, s.size_value_id, v.label AS "size_label?",
                  (SELECT b.code FROM barcodes b WHERE b.sku_id = s.id ORDER BY b.is_primary DESC, b.code LIMIT 1) AS barcode
           FROM skus s LEFT JOIN size_values v ON v.id = s.size_value_id
           WHERE s.product_id = ANY($1) AND s.archived_at IS NULL
           ORDER BY s.product_id, v.sort_order NULLS FIRST"#,
        product_ids
    )
    .fetch_all(conn)
    .await?)
}

pub struct LabelRow {
    pub sku_id: Uuid,
    pub product_id: Uuid,
    pub color: Option<String>,
    /// `winter` / `demi` / `summer` / `all`.
    pub season: String,
    pub name: String,
    pub article: String,
    pub factory_article: Option<String>,
    pub size_label: Option<String>,
    pub barcode: Option<String>,
    pub location_code: Option<String>,
    pub material: Option<String>,
    pub brand: Option<String>,
    pub sale_price: i64,
}

pub async fn label_rows(conn: &mut PgConnection, ids: &[Uuid]) -> AppResult<Vec<LabelRow>> {
    Ok(sqlx::query_as!(
        LabelRow,
        r#"SELECT s.id AS sku_id, p.id AS product_id, p.color, COALESCE(p.season, '') AS "season!", p.name, p.article, p.factory_article, v.label AS "size_label?",
                  (SELECT b.code FROM barcodes b WHERE b.sku_id = s.id ORDER BY b.is_primary DESC, b.code LIMIT 1) AS barcode,
                  l.code AS "location_code?", p.material, p.brand, p.sale_price
           FROM skus s
           JOIN products p ON p.id = s.product_id
           LEFT JOIN size_values v ON v.id = s.size_value_id
           LEFT JOIN locations l ON l.id = p.location_id
           WHERE s.id = ANY($1)"#,
        ids
    )
    .fetch_all(conn)
    .await?)
}

pub async fn location_codes(conn: &mut PgConnection, ids: &[Uuid]) -> AppResult<Vec<(Uuid, String)>> {
    let rows = sqlx::query!("SELECT id, code FROM locations WHERE id = ANY($1)", ids)
        .fetch_all(conn)
        .await?;
    Ok(rows.into_iter().map(|r| (r.id, r.code)).collect())
}

pub async fn insert_photo(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    product_id: Uuid,
    position: i16,
    file_id: Uuid,
    by: Uuid,
) -> AppResult<()> {
    sqlx::query!(
        "INSERT INTO product_photos (tenant_id, product_id, position, file_id, created_by) VALUES ($1, $2, $3, $4, $5)",
        tenant_id,
        product_id,
        position,
        file_id,
        by
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Главное фото товара (позиция 1) — миниатюра в строках документов.
pub async fn main_photos(conn: &mut PgConnection, product_ids: &[Uuid]) -> AppResult<Vec<(Uuid, Uuid)>> {
    let rows = sqlx::query!(
        "SELECT product_id, file_id FROM product_photos WHERE product_id = ANY($1) AND position = 1",
        product_ids
    )
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(|r| (r.product_id, r.file_id)).collect())
}

/// Изменённые данные карточки товара (правка в карточке, ADR-0027).
pub struct ProductUpdate<'a> {
    pub id: Uuid,
    pub version: i32,
    pub name: &'a str,
    pub article: &'a str,
    pub factory_article: Option<&'a str>,
    pub category_id: Uuid,
    /// Тип, пол и сезон могут быть не указаны (ADR-0028 п. 2).
    pub type_id: Option<Uuid>,
    pub gender: Option<&'a str>,
    pub season: Option<&'a str>,
    pub color: Option<&'a str>,
    pub material: Option<&'a str>,
    pub brand: Option<&'a str>,
    pub country: Option<&'a str>,
    pub attributes: serde_json::Value,
    pub description: Option<&'a str>,
    pub unit_code: &'a str,
    pub sale_price: i64,
    pub location_id: Option<Uuid>,
    pub by: Uuid,
}

/// Строка товара для правки: версия, цена и категория до изменения; `None` — товара нет.
pub struct ProductLock {
    pub version: i32,
    pub sale_price: i64,
    pub category_id: Uuid,
    pub unit_code: String,
    pub draft_doc_id: Option<Uuid>,
    pub location_id: Option<Uuid>,
}

pub async fn lock_product(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<ProductLock>> {
    Ok(sqlx::query_as!(
        ProductLock,
        "SELECT version, sale_price, category_id, unit_code, draft_doc_id, location_id FROM products WHERE id = $1 AND archived_at IS NULL FOR UPDATE",
        id
    )
    .fetch_optional(conn)
    .await?)
}

pub struct ProductFill<'a> {
    pub id: Uuid,
    pub type_id: Option<Uuid>,
    pub gender: Option<&'a str>,
    pub season: Option<&'a str>,
    pub color: Option<&'a str>,
    pub material: Option<&'a str>,
    pub brand: Option<&'a str>,
    pub country: Option<&'a str>,
    pub factory_article: Option<&'a str>,
    pub attributes: serde_json::Value,
    pub by: Uuid,
}

/// Дописывает в карточку заполненные поля: `None` — поле не меняется (ADR-0028 п. 12).
pub async fn fill_product(conn: &mut PgConnection, p: ProductFill<'_>) -> AppResult<()> {
    sqlx::query!(
        r#"UPDATE products SET type_id = COALESCE($2, type_id), gender = COALESCE($3, gender),
                  season = COALESCE($4, season), color = COALESCE($5, color), material = COALESCE($6, material),
                  brand = COALESCE($7, brand), country = COALESCE($8, country), attributes = $9,
                  factory_article = COALESCE(factory_article, $11),
                  version = version + 1, updated_at = now(), updated_by = $10
           WHERE id = $1"#,
        p.id,
        p.type_id,
        p.gender,
        p.season,
        p.color,
        p.material,
        p.brand,
        p.country,
        p.attributes,
        p.by,
        p.factory_article
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Сохраняет карточку, если версия совпала; возвращает новую версию (`None` — товар уже изменили).
pub async fn update_product(conn: &mut PgConnection, p: ProductUpdate<'_>) -> Result<Option<i32>, sqlx::Error> {
    sqlx::query_scalar!(
        r#"UPDATE products SET name = $3, article = $4, category_id = $5, type_id = $6, gender = $7, season = $8,
                  color = $9, material = $10, brand = $11, country = $12, attributes = $13, description = $14,
                  unit_code = $15, sale_price = $16, location_id = $17, updated_at = now(), updated_by = $18,
                  factory_article = $19,
                  version = version + 1
           WHERE id = $1 AND version = $2
           RETURNING version"#,
        p.id,
        p.version,
        p.name,
        p.article,
        p.category_id,
        p.type_id,
        p.gender,
        p.season,
        p.color,
        p.material,
        p.brand,
        p.country,
        p.attributes,
        p.description,
        p.unit_code,
        p.sale_price,
        p.location_id,
        p.by,
        p.factory_article
    )
    .fetch_optional(conn)
    .await
}

/// Место всех размеров товара (форма товара, приход, «Указать место» в списке; ADR-0036 п. 7).
pub async fn set_product_sizes_location(
    conn: &mut PgConnection,
    product_id: Uuid,
    location_id: Option<Uuid>,
    by: Uuid,
) -> AppResult<()> {
    sqlx::query!(
        "UPDATE skus SET location_id = $2, updated_at = now(), updated_by = $3 WHERE product_id = $1",
        product_id,
        location_id,
        by
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query!(
        "UPDATE products SET location_id = $2, updated_at = now(), updated_by = $3 WHERE id = $1",
        product_id,
        location_id,
        by
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Место одного размера (таблица «Размеры» в карточке, строка прихода).
/// Место размера сейчас и его подпись — для истории товара (замечание 233).
pub async fn sku_place(conn: &mut PgConnection, sku_id: Uuid) -> AppResult<Option<(Option<String>, Option<String>)>> {
    Ok(sqlx::query!(
        r#"SELECT v.label AS "label?", l.code AS "code?"
           FROM skus s LEFT JOIN size_values v ON v.id = s.size_value_id LEFT JOIN locations l ON l.id = s.location_id
           WHERE s.id = $1"#,
        sku_id
    )
    .fetch_optional(conn)
    .await?
    .map(|r| (r.label, r.code)))
}

pub async fn set_sku_location(
    conn: &mut PgConnection,
    sku_id: Uuid,
    location_id: Option<Uuid>,
    by: Uuid,
) -> AppResult<bool> {
    Ok(sqlx::query!(
        "UPDATE skus SET location_id = $2, updated_at = now(), updated_by = $3 WHERE id = $1",
        sku_id,
        location_id,
        by
    )
    .execute(conn)
    .await?
    .rows_affected()
        > 0)
}

pub async fn delete_photos(conn: &mut PgConnection, product_id: Uuid) -> AppResult<()> {
    sqlx::query!("DELETE FROM product_photos WHERE product_id = $1", product_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// Убирает размер товара вместе со штрихкодами; движения проверяет модуль stock до вызова.
pub async fn delete_sku(conn: &mut PgConnection, product_id: Uuid, sku_id: Uuid) -> AppResult<bool> {
    sqlx::query!("DELETE FROM barcodes WHERE sku_id = $1", sku_id)
        .execute(&mut *conn)
        .await?;
    let done = sqlx::query!("DELETE FROM skus WHERE id = $1 AND product_id = $2", sku_id, product_id)
        .execute(conn)
        .await?;
    Ok(done.rows_affected() == 1)
}
