//! Товары и варианты (ТЗ 6.3, 9.4 «Форма товара»). Новый товар создаётся только в приходе:
//! модуль stock вызывает [`create_product`] в транзакции проведения или сохранения черновика.

use std::collections::HashSet;

use contracts::catalog::{BarcodeLookup, BarcodeView, ProductAttribute, ProductCard, SkuView, Suggestions};
use domain::Money;
use domain::barcode::{factory_code, internal_counter, internal_ean13};
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use super::{opt, required};
use crate::repo::{self, products as r};

const GENDERS: [&str; 4] = ["female", "male", "unisex", "kids"];
const SEASONS: [&str; 4] = ["winter", "demi", "summer", "all"];

/// Пол и сезон: пусто — не указаны (ADR-0028 п. 2), иначе — из списка.
fn gender_season(gender: &str, season: &str) -> AppResult<(Option<String>, Option<String>)> {
    let gender = opt(Some(gender));
    let season = opt(Some(season));
    if gender.as_deref().is_some_and(|g| !GENDERS.contains(&g)) {
        return Err(AppError::Validation(i18n::tr("gender-values").into()));
    }
    if season.as_deref().is_some_and(|x| !SEASONS.contains(&x)) {
        return Err(AppError::Validation(i18n::tr("season-values").into()));
    }
    Ok((gender, season))
}

/// Тип по названию в категории: пусто — не указан; нового нет — создаётся (ТЗ 9.4).
async fn type_of(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    category_id: Uuid,
    name: &str,
    by: Uuid,
) -> AppResult<Option<r::TypeInfo>> {
    let Some(name) = opt(Some(name)) else { return Ok(None) };
    if name.chars().count() > 60 {
        return Err(AppError::Validation(i18n::tr("type-length").into()));
    }
    Ok(Some(match r::find_type(conn, category_id, &name).await? {
        Some(t) => t,
        None => r::TypeInfo {
            id: r::insert_type(conn, tenant_id, category_id, &name, by).await?,
            unit_code: None,
        },
    }))
}

/// Размер нового товара. Без `size_value_id` — товар без размера (один вариант).
#[derive(Clone, Debug, Default)]
pub struct NewSku {
    pub size_value_id: Option<Uuid>,
    /// Заводской штрихкод с коробки; без него сервер выдаёт внутренний EAN-13.
    pub factory_barcode: Option<String>,
    pub ntin: Option<String>,
    pub gtin: Option<String>,
}

#[derive(Clone, Debug)]
pub struct NewProduct {
    pub name: String,
    /// Артикул магазина; пусто — следующий номер (ADR-0083).
    pub article: String,
    pub factory_article: Option<String>,
    pub category_id: Uuid,
    /// Тип по названию: если такого нет в категории, создаётся (ТЗ 9.4).
    pub type_name: String,
    pub gender: String,
    pub season: String,
    pub color: Option<String>,
    pub material: Option<String>,
    pub brand: Option<String>,
    pub country: Option<String>,
    pub attributes: Vec<(String, String)>,
    pub description: Option<String>,
    pub sale_price: Money,
    pub location_id: Option<Uuid>,
    pub supplier_id: Option<Uuid>,
    /// Черновик прихода, в котором заведён товар: до его проведения товар черновой (ТЗ 9.4).
    pub draft_doc_id: Option<Uuid>,
    /// Фото, загруженные заранее (`core::files`), до 4; первое — главное.
    pub photo_file_ids: Vec<Uuid>,
    pub sizes: Vec<NewSku>,
    /// Единица, выбранная владельцем; `None` — по типу или категории (ТЗ 6.3).
    pub unit_code: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CreatedSku {
    pub sku_id: Uuid,
    pub size_value_id: Option<Uuid>,
    pub size_label: Option<String>,
    pub barcode: String,
}

#[derive(Clone, Debug)]
pub struct CreatedProduct {
    pub product_id: Uuid,
    pub unit_code: String,
    pub skus: Vec<CreatedSku>,
}

/// Id нового размера существующего товара: тот же на любом компьютере.
async fn same_sku_id(conn: &mut PgConnection, product: Uuid, size: Option<Uuid>) -> AppResult<Uuid> {
    let size = size.map(|v| v.to_string()).unwrap_or_default();
    repo::same_id(conn, "skus", &[&product.to_string(), &size]).await
}

/// Заводской артикул (ADR-0083): до 100 знаков, как написан; повторы допустимы.
fn factory(v: Option<&str>) -> AppResult<Option<String>> {
    match opt(v) {
        Some(v) if v.chars().count() > 100 => Err(AppError::Validation(i18n::tr("factory-article-length").into())),
        v => Ok(v),
    }
}

/// Следующий свой артикул: последний номер магазина + 1. Компьютеры без связи не выдадут один и тот же: у всех, кроме
/// первого, впереди номер компьютера — «7354» и «2-7354» (ADR-0083).
async fn next_article(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<String> {
    let mut no = i64::from(r::last_article_no(conn, tenant_id).await?);
    let prefix = r::article_prefix(conn, tenant_id).await?;
    loop {
        no += 1;
        let article = format!("{prefix}{no}");
        if !r::article_taken(conn, &article).await? {
            return Ok(article);
        }
    }
}

/// Создаёт товар, его размеры (SKU) и штрихкоды в транзакции вызывающего; пишет аудит.
pub async fn create_product(conn: &mut PgConnection, ctx: &Ctx, p: NewProduct) -> AppResult<CreatedProduct> {
    let by = ctx.user()?;
    let tenant_id = ctx.tenant_id;
    let name = required(&p.name, 120, i18n::tr("field-name"))?;
    let article = match opt(Some(&p.article)) {
        Some(a) => required(&a, 40, i18n::tr("field-article"))?,
        None => next_article(conn, tenant_id).await?,
    };
    let factory_article = factory(p.factory_article.as_deref())?;
    let (gender, season) = gender_season(&p.gender, &p.season)?;
    if p.sale_price.amount() < 0 {
        return Err(AppError::Validation(i18n::tr("sale-price-negative").into()));
    }
    if p.description.as_deref().is_some_and(|d| d.chars().count() > 4000) {
        return Err(AppError::Validation(i18n::tr("description-length").into()));
    }
    if p.sizes.is_empty() {
        return Err(AppError::Validation(i18n::tr("sizes-required").into()));
    }
    if p.photo_file_ids.len() > 4 {
        return Err(AppError::Validation(i18n::tr("photo-max").into()));
    }
    for f in &p.photo_file_ids {
        if !module_core::files::exists(conn, *f).await? {
            return Err(AppError::Validation(i18n::tr("photo-not-found").into()));
        }
    }

    let category = r::category(conn, p.category_id)
        .await?
        .ok_or_else(|| AppError::Validation(i18n::tr("category-not-found").into()))?;
    let size_labels = check_sizes(conn, category.size_scale_id, &p.sizes).await?;

    let ptype = type_of(conn, tenant_id, p.category_id, &p.type_name, by).await?;
    let unit_code = match p.unit_code.clone() {
        Some(u) => u,
        None => ptype
            .as_ref()
            .and_then(|t| t.unit_code.clone())
            .unwrap_or(category.unit_code.clone()),
    };
    let attributes = serde_json::Value::Array(
        p.attributes
            .iter()
            .filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
            .map(|(k, v)| serde_json::json!({ "name": k.trim(), "value": v.trim() }))
            .collect(),
    );

    let product_id = Uuid::now_v7();
    r::insert_product(
        conn,
        r::ProductInsert {
            id: product_id,
            tenant_id,
            name: &name,
            article: &article,
            factory_article: factory_article.as_deref(),
            category_id: p.category_id,
            type_id: ptype.as_ref().map(|t| t.id),
            gender: gender.as_deref(),
            season: season.as_deref(),
            color: opt(p.color.as_deref()).as_deref(),
            material: opt(p.material.as_deref()).as_deref(),
            brand: opt(p.brand.as_deref()).as_deref(),
            country: opt(p.country.as_deref()).as_deref(),
            attributes,
            description: opt(p.description.as_deref()).as_deref(),
            unit_code: &unit_code,
            sale_price: p.sale_price.amount(),
            location_id: p.location_id,
            supplier_id: p.supplier_id,
            marking_required: category.marking_required,
            draft_doc_id: p.draft_doc_id,
            by,
        },
    )
    .await
    .map_err(|e| match repo::unique_violation(&e) {
        Some(_) => AppError::Validation(i18n::t!("article-exists", article = article)),
        None => AppError::Db(e),
    })?;

    for (i, f) in p.photo_file_ids.iter().enumerate() {
        r::insert_photo(conn, tenant_id, product_id, i16::try_from(i + 1).unwrap_or(4), *f, by).await?;
    }

    let mut skus = Vec::with_capacity(p.sizes.len());
    for (s, label) in p.sizes.iter().zip(size_labels) {
        let sku_id = Uuid::now_v7();
        r::insert_sku(
            conn,
            sku_id,
            tenant_id,
            product_id,
            s.size_value_id,
            opt(s.ntin.as_deref()).as_deref(),
            opt(s.gtin.as_deref()).as_deref(),
            by,
        )
        .await
        .map_err(sku_error)?;
        let (code, kind) = match opt(s.factory_barcode.as_deref()) {
            Some(c) => (factory_code(&c).map_err(|e| AppError::Validation(e.into()))?, "factory"),
            None => (next_internal_barcode(conn, tenant_id).await?, "internal"),
        };
        r::insert_barcode(conn, tenant_id, &code, sku_id, kind, true, by)
            .await
            .map_err(|e| match repo::unique_violation(&e) {
                Some(_) => AppError::Validation(i18n::t!("barcode-taken", code = code)),
                None => AppError::Db(e),
            })?;
        skus.push(CreatedSku {
            sku_id,
            size_value_id: s.size_value_id,
            size_label: label,
            barcode: code,
        });
    }

    audit::record(
        conn,
        audit::Entry {
            tenant_id,
            user_id: Some(by),
            device_id: ctx.device_id,
            entity: "products",
            entity_id: product_id,
            action: Action::Create,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "article": article, "name": name, "sizes": skus.len(), "sale_price": p.sale_price.amount() })),
            comment: None,
        },
    )
    .await?;
    Ok(CreatedProduct {
        product_id,
        unit_code,
        skus,
    })
}

fn sku_error(e: sqlx::Error) -> AppError {
    match &e {
        sqlx::Error::Database(d) if d.code().as_deref() == Some("23514") => {
            AppError::Validation(i18n::tr("nkt-format").into())
        }
        _ => match repo::unique_violation(&e) {
            Some(_) => AppError::Validation(i18n::tr("size-repeated").into()),
            None => AppError::Db(e),
        },
    }
}

/// Размеры — из шкалы категории; у категории без шкалы — один вариант без размера (ТЗ 9.4).
async fn check_sizes(conn: &mut PgConnection, scale: Option<Uuid>, sizes: &[NewSku]) -> AppResult<Vec<Option<String>>> {
    match scale {
        None => {
            if sizes.len() != 1 || sizes[0].size_value_id.is_some() {
                return Err(AppError::Validation(i18n::tr("category-no-sizes").into()));
            }
            Ok(vec![None])
        }
        Some(scale_id) => {
            let ids: Vec<Uuid> = sizes.iter().filter_map(|s| s.size_value_id).collect();
            if ids.len() != sizes.len() {
                return Err(AppError::Validation(i18n::tr("size-required-each").into()));
            }
            if ids.iter().collect::<HashSet<_>>().len() != ids.len() {
                return Err(AppError::Validation(i18n::tr("size-repeated").into()));
            }
            let found = r::size_labels(conn, scale_id, &ids).await?;
            ids.iter()
                .map(|id| {
                    found
                        .iter()
                        .find(|(v, _)| v == id)
                        .map(|(_, l)| Some(l.clone()))
                        .ok_or_else(|| AppError::Validation(i18n::tr("size-not-in-scale").into()))
                })
                .collect()
        }
    }
}

/// Следующий внутренний EAN-13: «2» + номер компьютера (3 цифры) + счётчик (8 цифр) + контрольная (ТЗ 7.7, ADR-0063):
/// коды, выданные без связи на разных компьютерах, не совпадают. Счётчик блокируется
/// до конца транзакции, поэтому одновременные приходы не получат один и тот же код.
async fn next_internal_barcode(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<String> {
    r::lock_barcode_counter(conn, tenant_id).await?;
    let last = r::last_internal_code(conn)
        .await?
        .and_then(|c| internal_counter(&c))
        .unwrap_or(u64::from(r::node_no(conn).await?) * 100_000_000);
    internal_ean13(last + 1).ok_or_else(|| AppError::Internal(i18n::tr("barcode-pool-empty").into()))
}

/// Вариант по штрихкоду: сканер в документе, общий поиск (ТЗ 8.8, 9.10).
pub async fn lookup_barcode(conn: &mut PgConnection, code: &str) -> AppResult<Option<BarcodeLookup>> {
    // Код с латиницей хранится заглавными — поиск без учёта регистра.
    Ok(r::lookup_barcode(conn, &code.trim().to_ascii_uppercase())
        .await?
        .map(|x| BarcodeLookup {
            sku_id: x.sku_id,
            product_id: x.product_id,
            name: x.name,
            article: x.article,
            size_label: x.size_label,
            sale_price: x.sale_price,
            unit_code: x.unit_code,
        }))
}

pub async fn card(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<ProductCard> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let c = r::card(&mut tx, id)
        .await?
        .filter(|c| !c.archived)
        .ok_or(AppError::NotFound)?;
    let skus = r::skus(&mut tx, id).await?;
    let ids: Vec<Uuid> = skus.iter().map(|s| s.id).collect();
    let codes = r::barcodes(&mut tx, &ids).await?;
    let photo_ids = r::photo_ids(&mut tx, id).await?;
    tx.commit().await?;
    let attributes = c
        .attributes
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| {
                    Some(ProductAttribute {
                        name: x.get("name")?.as_str()?.to_owned(),
                        value: x.get("value")?.as_str()?.to_owned(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(ProductCard {
        id: c.id,
        name: c.name,
        article: c.article,
        factory_article: c.factory_article,
        category_id: c.category_id,
        category: c.category,
        product_type: c.product_type,
        gender: c.gender,
        season: c.season,
        color: c.color,
        material: c.material,
        brand: c.brand,
        country: c.country,
        description: c.description,
        attributes,
        photo_ids,
        unit_code: c.unit_code,
        sale_price: c.sale_price,
        location_id: c.location_id,
        location_code: c.location_code,
        supplier: c.supplier,
        show_online: c.show_online,
        is_draft: c.draft_doc_id.is_some(),
        version: c.version,
        created_at: c.created_at.to_rfc3339(),
        skus: skus
            .into_iter()
            .map(|s| SkuView {
                barcodes: codes
                    .iter()
                    .filter(|b| b.sku_id == s.id)
                    .map(|b| BarcodeView {
                        code: b.code.clone(),
                        kind: b.kind.clone(),
                        is_primary: b.is_primary,
                    })
                    .collect(),
                id: s.id,
                size_value_id: s.size_value_id,
                size_label: s.size_label,
                ntin: s.ntin,
                gtin: s.gtin,
            })
            .collect(),
    })
}

/// Подсказки формы товара: цвета, материалы, бренды, страны и названия своих характеристик магазина.
pub async fn suggestions(db: &Db, ctx: &Ctx) -> AppResult<Suggestions> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = r::suggestions(&mut tx).await?;
    tx.commit().await?;
    let mut out = Suggestions::default();
    for row in rows {
        let list = match row.kind.as_str() {
            "color" => &mut out.colors,
            "material" => &mut out.materials,
            "brand" => &mut out.brands,
            "country" => &mut out.countries,
            _ => &mut out.attribute_names,
        };
        list.push(row.value);
    }
    Ok(out)
}

pub async fn lookup(db: &Db, ctx: &Ctx, code: &str) -> AppResult<BarcodeLookup> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let r = lookup_barcode(&mut tx, code).await?;
    tx.commit().await?;
    r.ok_or(AppError::NotFound)
}

/// Вариант с товаром — для строк складских документов.
pub use crate::repo::products::SkuInfo;

pub async fn sku_infos(conn: &mut PgConnection, ids: &[Uuid]) -> AppResult<Vec<SkuInfo>> {
    r::sku_infos(conn, ids).await
}

/// Новая цена продажи и место товара из проведённого документа (ТЗ 7.2: приход, переоценка).
/// Возвращает прежнюю цену для `price_history`.
pub async fn set_sale_price(
    conn: &mut PgConnection,
    ctx: &Ctx,
    product_id: Uuid,
    sale_price: Money,
    location_id: Option<Uuid>,
) -> AppResult<i64> {
    if sale_price.amount() < 0 {
        return Err(AppError::Validation(i18n::tr("sale-price-negative").into()));
    }
    r::set_price_and_location(conn, product_id, sale_price.amount(), location_id, ctx.user()?)
        .await?
        .ok_or(AppError::NotFound)
}

/// Места размеров по строкам прихода (ADR-0036 п. 7): у строки есть место — оно у её размера.
pub async fn set_sku_locations(conn: &mut PgConnection, ctx: &Ctx, places: &[(Uuid, Uuid)]) -> AppResult<()> {
    let by = ctx.user()?;
    for (sku, loc) in places {
        r::set_sku_location(conn, *sku, Some(*loc), by).await?;
    }
    Ok(())
}

/// Место одного размера — из карточки товара (таблица «Размеры»); `None` — без места.
pub async fn set_size_location(
    db: &Db,
    ctx: &Ctx,
    product_id: Uuid,
    sku_id: Uuid,
    location_id: Option<Uuid>,
) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if let Some(loc) = location_id {
        check_location(&mut tx, ctx.store()?, loc).await?;
    }
    if !r::skus(&mut tx, product_id).await?.iter().any(|s| s.id == sku_id) {
        return Err(AppError::NotFound);
    }
    // Было → стало — текстом для истории товара (замечание 233).
    let (label, was) = r::sku_place(&mut tx, sku_id).await?.unwrap_or((None, None));
    r::set_sku_location(&mut tx, sku_id, location_id, ctx.user()?).await?;
    let (_, now) = r::sku_place(&mut tx, sku_id).await?.unwrap_or((None, None));
    let change: Vec<audit::Change> = audit::Change::new("place", was.clone(), now.clone())
        .map(|c| c.of(label.as_deref().unwrap_or("—")))
        .into_iter()
        .collect();
    let place = i18n::t!(
        "audit-size-place",
        size = label.as_deref().unwrap_or("—"),
        was = was.as_deref().unwrap_or(i18n::tr("none")),
        now = now.as_deref().unwrap_or(i18n::tr("none"))
    );
    audit::record(
        &mut tx,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "products",
            entity_id: product_id,
            action: Action::Update,
            confirmed_by: Confirmed::None,
            diff: Some(
                serde_json::json!({ "sku_id": sku_id, "location_id": location_id, "place": place,
                "changes": change.as_slice() }),
            ),
            comment: None,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Места размеров товара одной строкой: «A1», «A1, B2».
async fn size_places(conn: &mut PgConnection, product_id: Uuid) -> AppResult<Option<String>> {
    Ok(sqlx::query_scalar(
        "SELECT string_agg(DISTINCT l.code, ', ' ORDER BY l.code)
         FROM skus s JOIN locations l ON l.id = s.location_id WHERE s.product_id = $1",
    )
    .bind(product_id)
    .fetch_one(conn)
    .await?)
}

/// Название и артикул удаляемого черновика: после удаления взять их больше неоткуда.
async fn removed(conn: &mut PgConnection, doc_id: Uuid) -> AppResult<Vec<(Uuid, serde_json::Value)>> {
    Ok(sqlx::query_as(
        "SELECT id, jsonb_build_object('draft_doc_id', draft_doc_id, 'name', name, 'article', article)
         FROM products WHERE draft_doc_id = $1",
    )
    .bind(doc_id)
    .fetch_all(conn)
    .await?)
}

fn removed_diff(all: &[(Uuid, serde_json::Value)], id: Uuid) -> Option<serde_json::Value> {
    all.iter().find(|(i, _)| *i == id).map(|(_, d)| d.clone())
}

/// «Указать место» у выбранных в списке товаров — всем их размерам (ADR-0036 п. 7).
pub async fn set_products_location(
    db: &Db,
    ctx: &Ctx,
    product_ids: &[Uuid],
    location_id: Option<Uuid>,
) -> AppResult<usize> {
    if product_ids.is_empty() || product_ids.len() > 1000 {
        return Err(AppError::Validation(i18n::tr("products-choose-range").into()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if let Some(loc) = location_id {
        check_location(&mut tx, ctx.store()?, loc).await?;
    }
    let by = ctx.user()?;
    for id in product_ids {
        r::lock_product(&mut tx, *id).await?.ok_or(AppError::NotFound)?;
        let was = size_places(&mut tx, *id).await?;
        r::set_product_sizes_location(&mut tx, *id, location_id, by).await?;
        let code = match location_id {
            Some(l) => r::location_codes(&mut tx, &[l])
                .await?
                .into_iter()
                .next()
                .map(|(_, c)| c),
            None => None,
        };
        let place = i18n::t!(
            "audit-all-sizes-place",
            place = code.as_deref().unwrap_or(i18n::tr("none"))
        );
        audit::record(
            &mut tx,
            audit::Entry {
                tenant_id: ctx.tenant_id,
                user_id: ctx.user_id,
                device_id: ctx.device_id,
                entity: "products",
                entity_id: *id,
                action: Action::Update,
                confirmed_by: Confirmed::None,
                diff: Some(serde_json::json!({ "location_id": location_id, "place": place,
                    "changes": audit::Change::new("place", was, code.clone()).as_slice() })),
                comment: None,
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(product_ids.len())
}

/// Причина из справочника для проверки в документе.
pub struct ReasonInfo {
    /// `writeoff`, `revalue`, `unpost` …
    pub operation: String,
    /// «Другое» (`другое`) требует текст в строке документа (ТЗ 7.6, ADR-0019).
    pub is_other: bool,
    /// Название из справочника: «ошибка в цене» …
    pub name: String,
}

pub async fn reason_info(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<ReasonInfo>> {
    Ok(r::reason_kind(conn, id).await?.map(|k| ReasonInfo {
        is_other: k.name == "другое",
        operation: k.operation,
        name: k.name,
    }))
}

/// Проведён приход: его черновые товары становятся действующими (ТЗ 9.4).
/// Черновые товары прихода, у которых не осталось строк (убраны «×»), удаляются (замечание 1 к сборке b1.2):
/// иначе при проведении такой товар попадал в справочник с остатком 0. `used` — товары, строки которых есть.
pub async fn drop_unused_draft_products(
    conn: &mut PgConnection,
    ctx: &Ctx,
    doc_id: Uuid,
    used: &[Uuid],
) -> AppResult<u64> {
    let mut n = 0;
    let known = removed(conn, doc_id).await?;
    for id in r::draft_ids(conn, doc_id).await? {
        if used.contains(&id) || !r::delete_draft(conn, doc_id, id).await? {
            continue;
        }
        audit::record(
            conn,
            audit::Entry {
                tenant_id: ctx.tenant_id,
                user_id: ctx.user_id,
                device_id: ctx.device_id,
                entity: "products",
                entity_id: id,
                action: Action::Delete,
                confirmed_by: Confirmed::None,
                diff: removed_diff(&known, id),
                comment: Some(i18n::tr("draft-product-removed-empty")),
            },
        )
        .await?;
        n += 1;
    }
    Ok(n)
}

pub async fn activate_draft_products(conn: &mut PgConnection, doc_id: Uuid) -> AppResult<u64> {
    r::activate_drafts(conn, doc_id).await
}

/// Удалён черновик прихода: его черновые товары удаляются вместе со штрихкодами (ТЗ 9.4).
/// Движений у чернового товара нет: они появляются только при проведении, а оно делает товар действующим.
pub async fn delete_draft_products(conn: &mut PgConnection, ctx: &Ctx, doc_id: Uuid) -> AppResult<u64> {
    let known = removed(conn, doc_id).await?;
    let ids = r::delete_drafts(conn, doc_id).await?;
    for id in &ids {
        audit::record(
            conn,
            audit::Entry {
                tenant_id: ctx.tenant_id,
                user_id: ctx.user_id,
                device_id: ctx.device_id,
                entity: "products",
                entity_id: *id,
                action: Action::Delete,
                confirmed_by: Confirmed::None,
                diff: removed_diff(&known, *id),
                comment: Some(i18n::tr("draft-product-deleted")),
            },
        )
        .await?;
    }
    Ok(ids.len() as u64)
}

/// Исправленная карточка чернового товара прихода: прежний черновой товар удаляется вместе со штрихкодами
/// (движений у него нет), затем создаётся заново. `false` — товар не черновой этого документа.
pub async fn delete_draft_product(
    conn: &mut PgConnection,
    ctx: &Ctx,
    doc_id: Uuid,
    product_id: Uuid,
) -> AppResult<bool> {
    let known = removed(conn, doc_id).await?;
    if !r::delete_draft(conn, doc_id, product_id).await? {
        return Ok(false);
    }
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "products",
            entity_id: product_id,
            action: Action::Delete,
            confirmed_by: Confirmed::None,
            diff: removed_diff(&known, product_id),
            comment: Some(i18n::tr("draft-product-replaced")),
        },
    )
    .await?;
    Ok(true)
}

/// Место из магазина документа и в работе.
pub async fn check_location(conn: &mut PgConnection, store_id: Uuid, id: Uuid) -> AppResult<()> {
    match r::location_store(conn, id).await? {
        Some((s, false)) if s == store_id => Ok(()),
        Some((s, true)) if s == store_id => Err(AppError::Validation(i18n::tr("location-unused-choose").into())),
        _ => Err(AppError::Validation(i18n::tr("location-not-found").into())),
    }
}

/// Найденный товар с размерами (без остатков: их добавляет модуль stock).
pub struct FoundProduct {
    pub product_id: Uuid,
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
    pub skus: Vec<FoundSkuView>,
}

pub struct FoundSkuView {
    pub sku_id: Uuid,
    pub size_value_id: Option<Uuid>,
    pub size_label: Option<String>,
    pub barcode: Option<String>,
}

/// Поиск действующих товаров: слова из названия, типа или артикула, штрихкод целиком (ТЗ 9.4 «Уже есть в базе?») или
/// место хранения — его код или метка (замечание 821).
/// Черновые товары не находятся (ТЗ 9.4).
pub async fn search_products(conn: &mut PgConnection, query: &str, limit: i64) -> AppResult<Vec<FoundProduct>> {
    let q = query.trim();
    if q.chars().count() < 2 {
        return Ok(Vec::new());
    }
    let mut rows = r::search(conn, q, q, platform::text::place_code(q).as_deref(), limit).await?;
    // Набрано не в той раскладке (замечание 608).
    if rows.is_empty()
        && let Some(other) = platform::text::other_layout(q)
    {
        rows = r::search(
            conn,
            &other,
            &other,
            platform::text::place_code(&other).as_deref(),
            limit,
        )
        .await?;
    }
    let ids: Vec<Uuid> = rows.iter().map(|p| p.id).collect();
    let skus = r::skus_of(conn, &ids).await?;
    Ok(rows
        .into_iter()
        .map(|p| FoundProduct {
            skus: skus
                .iter()
                .filter(|s| s.product_id == p.id)
                .map(|s| FoundSkuView {
                    sku_id: s.sku_id,
                    size_value_id: s.size_value_id,
                    size_label: s.size_label.clone(),
                    barcode: s.barcode.clone(),
                })
                .collect(),
            product_id: p.id,
            name: p.name,
            article: p.article,
            factory_article: p.factory_article,
            category: p.category,
            product_type: p.product_type,
            material: p.material,
            brand: p.brand,
            sale_price: p.sale_price,
            unit_code: p.unit_code,
            location_code: p.location_code,
        })
        .collect())
}

/// Данные для этикеток вариантов: название, размер, штрихкод, место, материал, производитель, цена (ТЗ 10.4).
pub use crate::repo::products::LabelRow;

pub async fn label_rows(conn: &mut PgConnection, sku_ids: &[Uuid]) -> AppResult<Vec<LabelRow>> {
    r::label_rows(conn, sku_ids).await
}

/// Коды мест хранения: «B3», «D1-4».
pub async fn location_codes(conn: &mut PgConnection, ids: &[Uuid]) -> AppResult<Vec<(Uuid, String)>> {
    r::location_codes(conn, ids).await
}

/// Главные фото товаров: `(товар, файл)`.
pub async fn main_photos(conn: &mut PgConnection, product_ids: &[Uuid]) -> AppResult<Vec<(Uuid, Uuid)>> {
    r::main_photos(conn, product_ids).await
}

/// Правка карточки товара (макет Product, ADR-0027). `add_sizes` — новые размеры шкалы (штрихкод выдаётся сам),
/// `remove_skus` — размеры, которые убирают; что у них нет движений, проверяет модуль stock до вызова.
#[derive(Clone, Debug)]
pub struct ProductChange {
    pub version: i32,
    pub name: String,
    pub article: String,
    pub factory_article: Option<String>,
    pub category_id: Uuid,
    pub type_name: String,
    /// Единица; `None` — оставить как есть. Менять может только владелец (вызывающий проверяет).
    pub unit_code: Option<String>,
    pub gender: String,
    pub season: String,
    pub color: Option<String>,
    pub material: Option<String>,
    pub brand: Option<String>,
    pub country: Option<String>,
    pub attributes: Vec<(String, String)>,
    pub description: Option<String>,
    pub photo_file_ids: Vec<Uuid>,
    pub add_sizes: Vec<Uuid>,
    pub remove_skus: Vec<Uuid>,
    pub sale_price: Money,
    pub location_id: Option<Uuid>,
}

/// Что изменилось: цена до и после, новые размеры.
#[derive(Clone, Debug)]
pub struct ChangedProduct {
    pub old_price: i64,
    pub new_price: i64,
    pub unit_code_before: String,
    pub added: Vec<CreatedSku>,
}

/// Артикул магазина у товара.
pub async fn article_of(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<String>> {
    Ok(r::card(conn, id).await?.map(|c| c.article))
}

/// Цена и версия товара до правки (для подтверждения смены цены — до транзакции правки).
pub async fn price_and_version(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<(i64, i32)>> {
    Ok(r::card(conn, id).await?.map(|c| (c.sale_price, c.version)))
}

/// `confirmed` — чем подтверждена смена цены (PIN, бейдж), для аудита.
/// Размерная сетка категории (`None` — категории нет): смена категории у товара с движением — только на категорию с
/// Карточка товара для сравнения до и после правки (история товара, замечание 299).
const PRODUCT_STATE: &str = "SELECT p.name, p.article, p.factory_article, p.category_id, t.name AS type_name, p.gender, p.season, p.color, p.material, p.brand,
                p.country, p.attributes, p.description, p.location_id,
                (SELECT c.name FROM categories c WHERE c.id = p.category_id) AS category,
                (SELECT l.code FROM locations l WHERE l.id = p.location_id) AS place,
                coalesce((SELECT array_agg(f.file_id ORDER BY f.position) FROM product_photos f WHERE f.product_id = p.id),
                         ARRAY[]::uuid[]) AS photos
         FROM products p LEFT JOIN product_types t ON t.id = p.type_id WHERE p.id = $1";

#[derive(sqlx::FromRow, PartialEq)]
struct ProductBefore {
    name: String,
    article: String,
    factory_article: Option<String>,
    category_id: Uuid,
    type_name: Option<String>,
    gender: Option<String>,
    season: Option<String>,
    color: Option<String>,
    material: Option<String>,
    brand: Option<String>,
    country: Option<String>,
    attributes: serde_json::Value,
    description: Option<String>,
    location_id: Option<Uuid>,
    photos: Vec<Uuid>,
    category: Option<String>,
    place: Option<String>,
}

impl ProductBefore {
    /// Поля карточки значениями — «было» и «стало» в «Истории» склада (ADR-0135).
    fn shown(&self) -> serde_json::Value {
        let attributes: Vec<String> = self
            .attributes
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|a| Some(format!("{}: {}", a["name"].as_str()?, a["value"].as_str()?)))
            .collect();
        serde_json::json!({
            "product_name": self.name, "article": self.article, "factory_article": self.factory_article,
            "category": self.category, "type": self.type_name, "gender": self.gender, "season": self.season,
            "color": self.color, "material": self.material, "brand": self.brand, "country": self.country,
            "attributes": attributes, "description": self.description, "place": self.place, "photos": self.photos.len(),
        })
    }

    /// Изменённые поля карточки словами: «название», «цвет», «фото»…
    fn changed(&self, a: &ProductBefore) -> Vec<&'static str> {
        let pairs: [(bool, &'static str); 15] = [
            (self.name != a.name, i18n::tr("audit-field-name")),
            (self.article != a.article, i18n::tr("audit-field-article")),
            (
                self.factory_article != a.factory_article,
                i18n::tr("audit-field-factory-article"),
            ),
            (self.category_id != a.category_id, i18n::tr("audit-field-category")),
            (self.type_name != a.type_name, i18n::tr("audit-field-type")),
            (self.gender != a.gender, i18n::tr("audit-field-gender")),
            (self.season != a.season, i18n::tr("audit-field-season")),
            (self.color != a.color, i18n::tr("audit-field-color")),
            (self.material != a.material, i18n::tr("audit-field-material")),
            (self.brand != a.brand, i18n::tr("audit-field-brand")),
            (self.country != a.country, i18n::tr("audit-field-country")),
            (self.attributes != a.attributes, i18n::tr("audit-field-attributes")),
            (self.description != a.description, i18n::tr("audit-field-description")),
            (self.location_id != a.location_id, i18n::tr("audit-field-place")),
            (self.photos != a.photos, i18n::tr("photo")),
        ];
        pairs.into_iter().filter(|(c, _)| *c).map(|(_, n)| n).collect()
    }
}

/// той же сеткой (замечание 91 к b1.6, ADR-0035).
pub async fn category_scale(conn: &mut PgConnection, id: Uuid) -> AppResult<Option<Option<Uuid>>> {
    Ok(r::category(conn, id).await?.map(|c| c.size_scale_id))
}

pub async fn update_product(
    conn: &mut PgConnection,
    ctx: &Ctx,
    id: Uuid,
    p: ProductChange,
    confirmed: Confirmed,
) -> AppResult<ChangedProduct> {
    let by = ctx.user()?;
    let tenant_id = ctx.tenant_id;
    let lock = r::lock_product(conn, id).await?.ok_or(AppError::NotFound)?;
    if lock.draft_doc_id.is_some() {
        return Err(AppError::Validation(i18n::tr("product-in-draft-receipt").into()));
    }
    if lock.version != p.version {
        return Err(AppError::Conflict(i18n::tr("product-changed-elsewhere").into()));
    }
    // Карточка до правки — для истории: какие поля изменились (замечание 299).
    let before: ProductBefore = sqlx::query_as(PRODUCT_STATE).bind(id).fetch_one(&mut *conn).await?;
    let name = required(&p.name, 120, i18n::tr("field-name"))?;
    let article = required(&p.article, 40, i18n::tr("field-article"))?;
    // Поля нет в запросе (программа прежней версии) — остаётся как было; пустая строка — стёрли в карточке.
    let factory_article = match &p.factory_article {
        None => before.factory_article.clone(),
        v => factory(v.as_deref())?,
    };
    let (gender, season) = gender_season(&p.gender, &p.season)?;
    if p.sale_price.amount() < 0 {
        return Err(AppError::Validation(i18n::tr("sale-price-negative").into()));
    }
    if p.description.as_deref().is_some_and(|d| d.chars().count() > 4000) {
        return Err(AppError::Validation(i18n::tr("description-length").into()));
    }
    if p.photo_file_ids.len() > 4 {
        return Err(AppError::Validation(i18n::tr("photo-max").into()));
    }
    for f in &p.photo_file_ids {
        if !module_core::files::exists(conn, *f).await? {
            return Err(AppError::Validation(i18n::tr("photo-not-found").into()));
        }
    }
    let category = r::category(conn, p.category_id)
        .await?
        .ok_or_else(|| AppError::Validation(i18n::tr("category-not-found").into()))?;
    let ptype = type_of(conn, tenant_id, p.category_id, &p.type_name, by).await?;
    // Единица: по умолчанию прежняя; при смене категории — по типу или категории (ТЗ 6.3).
    let unit_code = match p.unit_code {
        Some(u) => u,
        None if lock.category_id != p.category_id => ptype
            .as_ref()
            .and_then(|t| t.unit_code.clone())
            .unwrap_or(category.unit_code.clone()),
        None => lock.unit_code.clone(),
    };
    let attributes = serde_json::Value::Array(
        p.attributes
            .iter()
            .filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
            .map(|(k, v)| serde_json::json!({ "name": k.trim(), "value": v.trim() }))
            .collect(),
    );
    let version = r::update_product(
        conn,
        r::ProductUpdate {
            id,
            version: p.version,
            name: &name,
            article: &article,
            factory_article: factory_article.as_deref(),
            category_id: p.category_id,
            type_id: ptype.as_ref().map(|t| t.id),
            gender: gender.as_deref(),
            season: season.as_deref(),
            color: opt(p.color.as_deref()).as_deref(),
            material: opt(p.material.as_deref()).as_deref(),
            brand: opt(p.brand.as_deref()).as_deref(),
            country: opt(p.country.as_deref()).as_deref(),
            attributes,
            description: opt(p.description.as_deref()).as_deref(),
            unit_code: &unit_code,
            sale_price: p.sale_price.amount(),
            location_id: p.location_id,
            by,
        },
    )
    .await
    .map_err(|e| match repo::unique_violation(&e) {
        Some(_) => AppError::Validation(i18n::t!("article-exists", article = article)),
        None => match &e {
            sqlx::Error::Database(d) if d.code().as_deref() == Some("23503") => {
                AppError::Validation(i18n::tr("unit-unknown").into())
            }
            _ => AppError::Db(e),
        },
    })?;
    if version.is_none() {
        return Err(AppError::Conflict(i18n::tr("product-changed-elsewhere").into()));
    }

    // «Место» в форме товара — одно на все размеры: поменяли — у всех размеров (ADR-0036 п. 7); не трогали — у
    // размеров остаются их места из карточки.
    if lock.location_id != p.location_id {
        r::set_product_sizes_location(conn, id, p.location_id, by).await?;
    }

    r::delete_photos(conn, id).await?;
    for (i, f) in p.photo_file_ids.iter().enumerate() {
        r::insert_photo(conn, tenant_id, id, i16::try_from(i + 1).unwrap_or(4), *f, by).await?;
    }

    let mut removed_labels = Vec::new();
    for sku in &p.remove_skus {
        removed_labels.extend(r::sku_place(conn, *sku).await?.and_then(|(label, _)| label));
        if !r::delete_sku(conn, id, *sku).await? {
            return Err(AppError::Validation(i18n::tr("product-size-not-found").into()));
        }
    }
    let existing = r::skus(conn, id).await?;
    if existing.is_empty() && p.add_sizes.is_empty() {
        return Err(AppError::Validation(i18n::tr("sizes-required").into()));
    }
    let new_sizes: Vec<NewSku> = p
        .add_sizes
        .iter()
        .map(|v| NewSku {
            size_value_id: Some(*v),
            ..NewSku::default()
        })
        .collect();
    if new_sizes
        .iter()
        .any(|n| existing.iter().any(|e| e.size_value_id == n.size_value_id))
    {
        return Err(AppError::Validation(i18n::tr("product-size-exists").into()));
    }
    // Все размеры товара — из шкалы его категории (при смене категории — тоже).
    let all: Vec<NewSku> = existing
        .iter()
        .map(|e| NewSku {
            size_value_id: e.size_value_id,
            ..NewSku::default()
        })
        .chain(new_sizes.iter().cloned())
        .collect();
    let labels = check_sizes(conn, category.size_scale_id, &all).await?;
    let mut added = Vec::with_capacity(new_sizes.len());
    for (s, label) in new_sizes.iter().zip(labels.into_iter().skip(existing.len())) {
        let sku_id = same_sku_id(conn, id, s.size_value_id).await?;
        r::insert_sku(conn, sku_id, tenant_id, id, s.size_value_id, None, None, by)
            .await
            .map_err(sku_error)?;
        let code = next_internal_barcode(conn, tenant_id).await?;
        r::insert_barcode(conn, tenant_id, &code, sku_id, "internal", true, by).await?;
        added.push(CreatedSku {
            sku_id,
            size_value_id: s.size_value_id,
            size_label: label,
            barcode: code,
        });
    }

    let after: ProductBefore = sqlx::query_as(PRODUCT_STATE).bind(id).fetch_one(&mut *conn).await?;
    let changed = before.changed(&after);
    let mut changes = audit::changes(&before.shown(), &after.shown())?;
    if before.photos != after.photos && before.photos.len() == after.photos.len() {
        changes.extend(audit::Change::new("photo_new", None, Some("true".into())));
    }
    let money = |v: i64| Some(v.to_string());
    changes.extend(audit::Change::new(
        "sale_price",
        money(lock.sale_price),
        money(p.sale_price.amount()),
    ));
    changes.extend(audit::Change::new(
        "unit",
        Some(lock.unit_code.clone()),
        Some(unit_code.clone()),
    ));
    let sizes = |l: Vec<String>| Some(l.join(", "));
    changes.extend(audit::Change::new("sizes_removed", sizes(removed_labels), None));
    changes.extend(audit::Change::new(
        "sizes_added",
        None,
        sizes(added.iter().filter_map(|a| a.size_label.clone()).collect()),
    ));
    audit::record(
        conn,
        audit::Entry {
            tenant_id,
            user_id: Some(by),
            device_id: ctx.device_id,
            entity: "products",
            entity_id: id,
            action: Action::Update,
            confirmed_by: confirmed,
            diff: Some(serde_json::json!({
                "article": article, "name": name, "added_sizes": added.len(), "removed_sizes": p.remove_skus.len(),
                "sale_price": [lock.sale_price, p.sale_price.amount()], "unit_code": [lock.unit_code, unit_code],
                "changed": changed, "changes": changes
            })),
            comment: None,
        },
    )
    .await?;
    Ok(ChangedProduct {
        old_price: lock.sale_price,
        new_price: p.sale_price.amount(),
        unit_code_before: lock.unit_code,
        added,
    })
}

/// Что дописать в карточку товара из файла прихода (ADR-0028 п. 12): `None` и пустое — не трогать.
/// Пол и сезон — коды (`female`, `demi`…); характеристики — «название → значение».
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ProductFillIn {
    pub type_name: Option<String>,
    pub gender: Option<String>,
    pub season: Option<String>,
    pub color: Option<String>,
    pub material: Option<String>,
    pub brand: Option<String>,
    pub country: Option<String>,
    /// Только если в карточке его ещё нет: заполненный заводской артикул не заменяется (ADR-0083).
    pub factory_article: Option<String>,
    pub attributes: Vec<(String, String)>,
}

/// Дописывает в карточку найденного товара заполненные ячейки файла: пустое ничего не стирает, название и цена
/// не меняются; характеристика с тем же названием получает новое значение, новая — добавляется. Изменение — в аудит
/// с комментарием `comment`; не изменилось ничего — записи нет.
pub async fn fill_product(
    conn: &mut PgConnection,
    ctx: &Ctx,
    id: Uuid,
    f: &ProductFillIn,
    comment: &str,
) -> AppResult<()> {
    let by = ctx.user()?;
    if r::lock_product(conn, id).await?.is_none() {
        return Ok(());
    }
    let c = r::card(conn, id).await?.ok_or(AppError::NotFound)?;
    let filled = |v: &Option<String>| v.as_deref().map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned);
    let mut diff = serde_json::Map::new();
    let mut text = |key: &str, old: &str, new: Option<String>| -> Option<String> {
        let new = new.filter(|n| n.chars().count() <= 60 && n.to_lowercase() != old.to_lowercase())?;
        diff.insert(key.to_owned(), serde_json::json!([old, new]));
        Some(new)
    };
    let type_name = text("type", &c.product_type, filled(&f.type_name));
    let (gender, season) = gender_season(
        filled(&f.gender).as_deref().unwrap_or(""),
        filled(&f.season).as_deref().unwrap_or(""),
    )?;
    let gender = text("gender", &c.gender, gender);
    let season = text("season", &c.season, season);
    let color = text("color", c.color.as_deref().unwrap_or(""), filled(&f.color));
    let material = text("material", c.material.as_deref().unwrap_or(""), filled(&f.material));
    let brand = text("brand", c.brand.as_deref().unwrap_or(""), filled(&f.brand));
    let country = text("country", c.country.as_deref().unwrap_or(""), filled(&f.country));

    let factory_article = factory(f.factory_article.as_deref())?.filter(|_| c.factory_article.is_none());
    if let Some(v) = &factory_article {
        diff.insert("factory_article".into(), serde_json::json!(["", v]));
    }

    let mut attrs: Vec<(String, String)> = c
        .attributes
        .as_array()
        .map(|a| {
            a.iter()
                .map(|x| {
                    (
                        x["name"].as_str().unwrap_or_default().to_owned(),
                        x["value"].as_str().unwrap_or_default().to_owned(),
                    )
                })
                .collect()
        })
        .unwrap_or_default();
    for (name, value) in &f.attributes {
        let (name, value) = (name.trim(), value.trim());
        if name.is_empty() || value.is_empty() {
            continue;
        }
        match attrs.iter_mut().find(|(n, _)| n.to_lowercase() == name.to_lowercase()) {
            Some((_, v)) if v == value => {}
            Some((_, v)) => {
                diff.insert(name.to_owned(), serde_json::json!([v.clone(), value]));
                *v = value.to_owned();
            }
            None => {
                diff.insert(name.to_owned(), serde_json::json!([serde_json::Value::Null, value]));
                attrs.push((name.to_owned(), value.to_owned()));
            }
        }
    }
    if diff.is_empty() {
        return Ok(());
    }
    let type_id = match &type_name {
        Some(t) => type_of(conn, ctx.tenant_id, c.category_id, t, by).await?.map(|t| t.id),
        None => None,
    };
    r::fill_product(
        conn,
        r::ProductFill {
            id,
            type_id,
            gender: gender.as_deref(),
            season: season.as_deref(),
            color: color.as_deref(),
            material: material.as_deref(),
            brand: brand.as_deref(),
            country: country.as_deref(),
            factory_article: factory_article.as_deref(),
            attributes: serde_json::Value::Array(
                attrs
                    .iter()
                    .map(|(n, v)| serde_json::json!({ "name": n, "value": v }))
                    .collect(),
            ),
            by,
        },
    )
    .await?;
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(by),
            device_id: ctx.device_id,
            entity: "products",
            entity_id: id,
            action: Action::Update,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::Value::Object(diff)),
            comment: Some(comment),
        },
    )
    .await
}

/// Новые размеры товара из базы при загрузке прихода из Excel (ADR-0028 п. 8): штрихкод выдаётся сам. Размер —
/// черновой документа `doc_id`, пока его не проведут (замечание 229).
pub async fn add_sizes(
    conn: &mut PgConnection,
    ctx: &Ctx,
    product_id: Uuid,
    size_value_ids: &[Uuid],
    doc_id: Uuid,
) -> AppResult<Vec<CreatedSku>> {
    let by = ctx.user()?;
    let c = r::card(conn, product_id).await?.ok_or(AppError::NotFound)?;
    let category = r::category(conn, c.category_id)
        .await?
        .ok_or_else(|| AppError::Validation(i18n::tr("category-not-found").into()))?;
    let sizes: Vec<NewSku> = size_value_ids
        .iter()
        .map(|v| NewSku {
            size_value_id: Some(*v),
            ..NewSku::default()
        })
        .collect();
    let labels = check_sizes(conn, category.size_scale_id, &sizes).await?;
    let mut out = Vec::with_capacity(sizes.len());
    for (s, label) in sizes.iter().zip(labels) {
        let sku_id = same_sku_id(conn, product_id, s.size_value_id).await?;
        r::insert_sku(conn, sku_id, ctx.tenant_id, product_id, s.size_value_id, None, None, by)
            .await
            .map_err(sku_error)?;
        let code = next_internal_barcode(conn, ctx.tenant_id).await?;
        r::insert_barcode(conn, ctx.tenant_id, &code, sku_id, "internal", true, by).await?;
        out.push(CreatedSku {
            sku_id,
            size_value_id: s.size_value_id,
            size_label: label,
            barcode: code,
        });
    }
    let ids: Vec<Uuid> = out.iter().map(|c| c.sku_id).collect();
    r::mark_draft_skus(conn, &ids, doc_id).await?;
    Ok(out)
}

/// Черновые размеры документа при его удалении или проведении (замечание 229): размеры из `keep` (есть в строках
/// этого или другого документа) становятся действующими, остальные удаляются со штрихкодами. Возвращает число
/// удалённых.
pub async fn settle_draft_skus(conn: &mut PgConnection, ctx: &Ctx, doc_id: Uuid, keep: &[Uuid]) -> AppResult<u64> {
    let all = r::draft_skus(conn, doc_id).await?;
    let drop: Vec<(Uuid, Uuid)> = all.into_iter().filter(|(s, _)| !keep.contains(s)).collect();
    let ids: Vec<Uuid> = drop.iter().map(|(s, _)| *s).collect();
    if !ids.is_empty() {
        r::delete_draft_skus(conn, doc_id, &ids).await?;
    }
    for (sku, product) in &drop {
        audit::record(
            conn,
            audit::Entry {
                tenant_id: ctx.tenant_id,
                user_id: ctx.user_id,
                device_id: ctx.device_id,
                entity: "products",
                entity_id: *product,
                action: Action::Update,
                confirmed_by: Confirmed::None,
                diff: Some(serde_json::json!({ "removed_sku_id": sku, "draft_doc_id": doc_id })),
                comment: Some(i18n::tr("draft-size-removed")),
            },
        )
        .await?;
    }
    r::clear_draft_skus(conn, doc_id).await?;
    Ok(drop.len() as u64)
}

/// Размеры, которые черновик добавил к товарам из базы.
pub async fn draft_sku_ids(conn: &mut PgConnection, doc_id: Uuid) -> AppResult<Vec<Uuid>> {
    Ok(r::draft_skus(conn, doc_id).await?.into_iter().map(|(s, _)| s).collect())
}
