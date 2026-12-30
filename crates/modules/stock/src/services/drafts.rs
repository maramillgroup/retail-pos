//! Черновики складских документов (ТЗ 7.1, 9.4): создание с номером, сохранение целиком
//! (автосохранение), новый товар из формы прихода, удаление, просмотр и список.

use std::collections::{HashMap, HashSet};

use chrono::Utc;
use contracts::Permission;
use contracts::stock::{
    DocumentFilter, DocumentInput, DocumentList, DocumentSummary, DocumentTotals, DocumentView, LineInput, LineView,
    MarkupInput, MarkupView, NewProductInput, PersonRef, QtyByUnit, RevaluePrice, RevaluePriceInput, SelectionInput,
    SimilarInput, SizeRange,
};
use domain::pricing;
use domain::{Currency, Money};
use module_catalog::{NewProduct, NewSku, SkuInfo};
use module_core::audit::{self, Action, Confirmed};
use module_core::links;
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use super::{DeleteQuery, DocType, check_price, check_tiyn, doc_date, max_len, opt, parse_date, record};
use crate::repo::{documents as r, ledger};

const MAX_LINES: usize = 2000;

pub async fn create(db: &Db, ctx: &Ctx, t: DocType, input: &DocumentInput) -> AppResult<DocumentView> {
    let store = ctx.store()?;
    let by = ctx.user()?;
    let id = Uuid::now_v7();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let currency = module_core::tenants::currency(&mut tx, ctx.tenant_id).await?;
    r::insert(
        &mut tx,
        r::DocInsert {
            id,
            tenant_id: ctx.tenant_id,
            store_id: store,
            doc_type: t.code(),
            number: None,
            doc_date: doc_date(&input.doc_date)?,
            currency: &currency,
            by,
        },
    )
    .await?;
    write_draft(&mut tx, ctx, t, id, store, input).await?;
    record(
        &mut tx,
        ctx,
        id,
        Action::Create,
        Confirmed::None,
        serde_json::json!({ "doc_type": t.code(), "lines": input.lines.len() }),
        None,
    )
    .await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Сохранение черновика целиком. Проведённый документ не меняется (ТЗ 7.1).
pub async fn save(db: &Db, ctx: &Ctx, t: DocType, id: Uuid, input: &DocumentInput) -> AppResult<DocumentView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    // С `base` чужая правка — не помеха: из запроса берётся только изменённое (ADR-0137).
    let version = input.version.filter(|_| input.base.is_none());
    let h = lock_draft(&mut tx, ctx, t, id, version).await?;
    let before = r::lines(&mut tx, id).await?;
    let head_before: HeadRow = sqlx::query_as(
        "SELECT doc_date, supplier_id, supplier_doc_no, supplier_doc_date, comment FROM documents WHERE id = $1",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    let merged = match &input.base {
        Some(base) => Some(join(&mut tx, t, id, base, input, &before).await?),
        None => None,
    };
    let input = merged.as_ref().unwrap_or(input);
    write_draft(&mut tx, ctx, t, id, h.store_id, input).await?;
    changed_here(&mut tx, id).await?;
    let changes = line_changes(&mut tx, &before, input).await?;
    let after = r::lines(&mut tx, id).await?;
    let head_after: HeadRow = sqlx::query_as(
        "SELECT doc_date, supplier_id, supplier_doc_no, supplier_doc_date, comment FROM documents WHERE id = $1",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    let header = head_before.changed(&head_after);
    let mut detail = audit::changes(&head_before.shown(&mut tx).await?, &head_after.shown(&mut tx).await?)?;
    let (lines, fields) = line_details(&mut tx, &before, &after).await?;
    detail.extend(lines);
    if t == DocType::Receipt {
        // Товар, заведённый в этом черновике и убранный «×», удаляется вместе со своей последней строкой.
        let skus: Vec<Uuid> = input.lines.iter().map(|l| l.sku_id).collect();
        let used: Vec<Uuid> = module_catalog::sku_infos(&mut tx, &skus)
            .await?
            .into_iter()
            .map(|i| i.product_id)
            .collect();
        module_catalog::drop_unused_draft_products(&mut tx, ctx, id, &used).await?;
        // Строку прихода по фото поправили или убрали — сомнение распознавания снято (ADR-0069).
        let see_cost = ctx.granted.has(Permission::StockProductsViewCost);
        let settled: Vec<Uuid> = before
            .iter()
            .filter(|b| {
                input.lines.iter().find(|l| l.sku_id == b.sku_id).is_none_or(|l| {
                    l.qty != Some(b.qty)
                        || (see_cost && l.unit_cost != b.unit_cost)
                        || l.sale_price.is_some_and(|p| p != b.sale_price)
                })
            })
            .map(|b| b.sku_id)
            .collect();
        if !settled.is_empty() {
            crate::repo::import::drop_doubts(&mut tx, id, &settled).await?;
        }
    }
    // Сохранение без изменений в историю не пишется; изменённая шапка — какими полями (замечание 295).
    if !(changes.added.is_empty()
        && changes.removed.is_empty()
        && changes.qty.is_empty()
        && header.is_empty()
        && fields.is_empty())
    {
        record(
            &mut tx,
            ctx,
            id,
            Action::Update,
            Confirmed::None,
            serde_json::json!({ "lines": input.lines.len(), "added": changes.added, "removed": changes.removed, "qty": changes.qty, "header": header, "fields": fields, "changes": detail }),
            None,
        )
        .await?;
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// «Проверено» у строк прихода по фото накладной: подсветка снимается, документ не меняется (ADR-0069).
pub async fn lines_checked(db: &Db, ctx: &Ctx, id: Uuid, skus: &[Uuid]) -> AppResult<DocumentView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    lock_draft(&mut tx, ctx, DocType::Receipt, id, None).await?;
    let checked = crate::repo::import::drop_doubts(&mut tx, id, skus).await?;
    if checked > 0 {
        let diff = serde_json::json!({ "event": "checked", "lines": checked });
        record(&mut tx, ctx, id, Action::Update, Confirmed::None, diff, None).await?;
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Шапка документа — что сравнивается при сохранении черновика.
#[derive(sqlx::FromRow, PartialEq)]
struct HeadRow {
    doc_date: chrono::NaiveDate,
    supplier_id: Option<Uuid>,
    supplier_doc_no: Option<String>,
    supplier_doc_date: Option<chrono::NaiveDate>,
    comment: Option<String>,
}

impl HeadRow {
    /// Поля шапки значениями — «было» и «стало» в «Истории» (ADR-0135).
    async fn shown(&self, conn: &mut PgConnection) -> AppResult<serde_json::Value> {
        let supplier: Option<String> = sqlx::query_scalar("SELECT name FROM suppliers WHERE id = $1")
            .bind(self.supplier_id)
            .fetch_optional(conn)
            .await?;
        Ok(serde_json::json!({
            "doc_date": self.doc_date, "supplier": supplier, "supplier_doc_no": self.supplier_doc_no,
            "supplier_doc_date": self.supplier_doc_date, "comment": self.comment,
        }))
    }

    /// Изменённые поля шапки — словами: «дата документа», «поставщик», «№ накладной», «дата накладной», «комментарий».
    fn changed(&self, after: &HeadRow) -> Vec<&'static str> {
        let mut out = Vec::new();
        if self.doc_date != after.doc_date {
            out.push(i18n::tr("audit-doc-date"));
        }
        if self.supplier_id != after.supplier_id {
            out.push(i18n::tr("audit-supplier"));
        }
        if self.supplier_doc_no != after.supplier_doc_no {
            out.push(i18n::tr("audit-supplier-doc-no"));
        }
        if self.supplier_doc_date != after.supplier_doc_date {
            out.push(i18n::tr("audit-supplier-doc-date"));
        }
        if self.comment != after.comment {
            out.push(i18n::tr("audit-comment"));
        }
        out
    }
}

/// Больше стольких изменений строк в одну запись журнала не пишется: в накладной бывает и тысяча строк.
const LOGGED_CHANGES: usize = 300;

/// Строки черновика «было — стало»: количество, цены, причина, примечание, фото. Второе — какие поля, кроме количества,
/// менялись, словами: для «Истории» самого документа.
async fn line_details(
    conn: &mut PgConnection,
    before: &[r::LineRow],
    after: &[r::LineRow],
) -> AppResult<(Vec<audit::Change>, Vec<&'static str>)> {
    let state = |l: &r::LineRow, reasons: &[(Uuid, String)]| {
        let reason = reasons.iter().find(|(id, _)| Some(*id) == l.reason_id).map(|(_, n)| n);
        serde_json::json!({
            "qty": l.qty, "unit_cost": l.unit_cost, "sale_price": l.sale_price, "new_price": l.new_price,
            "reason": l.reason_text.as_ref().or(reason), "line_comment": l.comment, "photos": l.photo_file_ids.len(),
        })
    };
    let skus: Vec<Uuid> = before.iter().chain(after).map(|l| l.sku_id).collect();
    let infos = module_catalog::sku_infos(&mut *conn, &skus).await?;
    let ids: Vec<Uuid> = before.iter().chain(after).filter_map(|l| l.reason_id).collect();
    let reasons: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM reasons WHERE id = ANY($1)")
        .bind(&ids)
        .fetch_all(conn)
        .await?;
    let name = |sku: Uuid| {
        infos
            .iter()
            .find(|i| i.sku_id == sku)
            .map(|i| super::goods_name(&i.name, i.size_label.as_deref()))
            .unwrap_or_default()
    };
    // Один размер бывает в нескольких строках (списание по разным причинам): сравниваются по порядку.
    let mut left: Vec<&r::LineRow> = before.iter().collect();
    let mut out = Vec::new();
    for l in after {
        let at = left.iter().position(|b| b.sku_id == l.sku_id);
        let Some(b) = at.map(|i| left.remove(i)) else {
            out.extend(audit::Change::new("added", None, Some(l.qty.to_string())).map(|c| c.of(&name(l.sku_id))));
            continue;
        };
        for c in audit::changes(&state(b, &reasons), &state(l, &reasons))? {
            out.push(c.of(&name(l.sku_id)));
        }
    }
    for b in left {
        out.extend(audit::Change::new("removed", Some(b.qty.to_string()), None).map(|c| c.of(&name(b.sku_id))));
    }
    let known = [
        ("unit_cost", "audit-line-unit-cost"),
        ("sale_price", "audit-line-sale-price"),
        ("new_price", "audit-line-new-price"),
        ("reason", "audit-line-reason"),
        ("line_comment", "audit-line-comment"),
        ("photos", "audit-line-photos"),
    ];
    let fields = known
        .iter()
        .filter(|(f, _)| out.iter().any(|c| c.field == *f))
        .map(|(_, key)| i18n::tr(key))
        .collect();
    out.truncate(LOGGED_CHANGES);
    Ok((out, fields))
}

/// Что изменилось в строках черновика — для истории документа (замечание 237): добавленные и убранные товары,
/// изменённое количество — «Ботильоны замша · 38 × 2».
#[derive(Default)]
struct LineChanges {
    added: Vec<String>,
    removed: Vec<String>,
    qty: Vec<String>,
}

async fn line_changes(conn: &mut PgConnection, before: &[r::LineRow], input: &DocumentInput) -> AppResult<LineChanges> {
    let sum = |it: &mut dyn Iterator<Item = (Uuid, i32)>| {
        let mut m: Vec<(Uuid, i32)> = Vec::new();
        for (sku, q) in it {
            match m.iter_mut().find(|(s, _)| *s == sku) {
                Some(e) => e.1 += q,
                None => m.push((sku, q)),
            }
        }
        m
    };
    let old = sum(&mut before.iter().map(|l| (l.sku_id, l.qty)));
    // У переоценки количество задаёт сервер (остаток) — в строке ввода его нет: считается прежним.
    let new = sum(&mut input.lines.iter().map(|l| {
        let was = old.iter().find(|(s, _)| *s == l.sku_id).map_or(0, |(_, q)| *q);
        (l.sku_id, l.qty.unwrap_or(was))
    }));
    let mut skus: Vec<Uuid> = old.iter().chain(new.iter()).map(|(s, _)| *s).collect();
    skus.dedup();
    let infos = module_catalog::sku_infos(&mut *conn, &skus).await?;
    // Количества у строки ещё нет (переоценка: его задаёт сервер по остатку) — «× 0» не пишется (замечание 1123).
    let label = |sku: Uuid, q: i32| {
        let goods = infos
            .iter()
            .find(|i| i.sku_id == sku)
            .map(|i| format!("{} · {}", i.name, i.size_label.as_deref().unwrap_or("—")));
        match (goods, q) {
            (Some(g), 0) => g,
            (Some(g), q) => format!("{g} × {q}"),
            (None, q) => format!("× {q}"),
        }
    };
    let mut c = LineChanges::default();
    for (sku, q) in &new {
        match old.iter().find(|(s, _)| s == sku) {
            None => c.added.push(label(*sku, *q)),
            Some((_, was)) if was != q => c.qty.push(i18n::t!("audit-was", line = label(*sku, *q), was = was)),
            Some(_) => {}
        }
    }
    for (sku, q) in &old {
        if !new.iter().any(|(s, _)| s == sku) {
            c.removed.push(label(*sku, *q));
        }
    }
    Ok(c)
}

/// «Форма товара» в приходе: новый товар с размерами и строки прихода по ним — в одной транзакции.
pub async fn add_new_product(db: &Db, ctx: &Ctx, id: Uuid, p: &NewProductInput) -> AppResult<DocumentView> {
    let by = ctx.user()?;
    check_new_product(p)?;
    check_cost_right(ctx, p)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    check_new_product_tiyn(&mut tx, p).await?;
    let h = lock_draft(&mut tx, ctx, DocType::Receipt, id, None).await?;
    check_unit_owner(&mut tx, by, p).await?;
    check_similar(&mut tx, h.store_id, id, p, None).await?;
    let created = insert_new_product(&mut tx, ctx, id, &h, p).await?;
    r::recalc_totals(&mut tx, id).await?;
    r::touch(&mut tx, id, by).await?;
    record(
        &mut tx,
        ctx,
        id,
        Action::Update,
        Confirmed::None,
        serde_json::json!({ "new_product": created.product_id, "sizes": created.skus.len(), "added": [i18n::t!("audit-new-product", name = p.name.trim())] }),
        None,
    )
    .await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// «Изменить товар» для товара, заведённого в этом черновике: его строки и черновая карточка заменяются
/// исправленными в одной транзакции. Товар из базы так не меняется — только строки документа.
pub async fn replace_new_product(
    db: &Db,
    ctx: &Ctx,
    id: Uuid,
    product_id: Uuid,
    p: &NewProductInput,
) -> AppResult<DocumentView> {
    let by = ctx.user()?;
    check_new_product(p)?;
    check_cost_right(ctx, p)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    check_new_product_tiyn(&mut tx, p).await?;
    let h = lock_draft(&mut tx, ctx, DocType::Receipt, id, None).await?;
    check_unit_owner(&mut tx, by, p).await?;
    // Без права «видеть себестоимость» закупка товара остаётся прежней (замечание 132 к b1.6).
    let mut p = p.clone();
    if !ctx.granted.has(Permission::StockProductsViewCost) {
        let lines = r::lines(&mut tx, id).await?;
        let skus: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
        let infos = module_catalog::sku_infos(&mut tx, &skus).await?;
        p.unit_cost = lines
            .iter()
            .find(|l| infos.iter().any(|i| i.sku_id == l.sku_id && i.product_id == product_id))
            .and_then(|l| l.unit_cost);
    }
    // Артикул стёрли — товар остаётся со своим номером, новый не назначается.
    if p.article.trim().is_empty()
        && let Some(own) = module_catalog::article_of(&mut tx, product_id).await?
    {
        p.article = own;
    }
    let p = &p;
    check_similar(&mut tx, h.store_id, id, p, Some(product_id)).await?;
    let state =
        "SELECT jsonb_build_object('product_name', p.name, 'article', p.article, 'factory_article', p.factory_article,
            'color', p.color, 'material', p.material, 'brand', p.brand, 'gender', p.gender, 'season', p.season,
            'sale_price', p.sale_price, 'type', t.name,
            'sizes', (SELECT jsonb_agg(v.label ORDER BY v.sort_order) FROM skus s
                      JOIN size_values v ON v.id = s.size_value_id WHERE s.product_id = p.id))
         FROM products p LEFT JOIN product_types t ON t.id = p.type_id WHERE p.id = $1";
    let was: Option<serde_json::Value> = sqlx::query_scalar(state)
        .bind(product_id)
        .fetch_optional(&mut *tx)
        .await?;
    r::delete_product_lines(&mut tx, id, product_id).await?;
    if !module_catalog::delete_draft_product(&mut tx, ctx, id, product_id).await? {
        return Err(AppError::Validation(i18n::tr("receipt-catalog-product-locked").into()));
    }
    let created = insert_new_product(&mut tx, ctx, id, &h, p).await?;
    let now: serde_json::Value = sqlx::query_scalar(state)
        .bind(created.product_id)
        .fetch_one(&mut *tx)
        .await?;
    let changes: Vec<audit::Change> = audit::changes(&was, &now)?
        .into_iter()
        .map(|c| c.of(p.name.trim()))
        .collect();
    r::recalc_totals(&mut tx, id).await?;
    r::touch(&mut tx, id, by).await?;
    record(
        &mut tx,
        ctx,
        id,
        Action::Update,
        Confirmed::None,
        serde_json::json!({ "replaced_product": product_id, "new_product": created.product_id, "sizes": created.skus.len(),
            "changes": changes }),
        None,
    )
    .await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Товар с таким заводским артикулом уже есть, а сотрудник его не видел — новая карточка не заводится молча
/// (ADR-0083).
async fn check_similar(
    tx: &mut PgConnection,
    store: Uuid,
    doc: Uuid,
    p: &NewProductInput,
    except: Option<Uuid>,
) -> AppResult<()> {
    if p.new_card {
        return Ok(());
    }
    let input = SimilarInput {
        factory_article: p.factory_article.clone().unwrap_or_default(),
        except,
        ..SimilarInput::default()
    };
    match super::similar::find_in(tx, store, doc, &input).await?.first() {
        Some(s) => Err(AppError::Validation(i18n::t!(
            "factory-article-exists",
            article = s.article,
            name = s.name
        ))),
        None => Ok(()),
    }
}

/// Единицу нового товара выбирает только владелец (как в «Изменить товар»); без выбора — по типу или категории.
async fn check_unit_owner(tx: &mut PgConnection, by: Uuid, p: &NewProductInput) -> AppResult<()> {
    if p.unit_code.is_some() && !module_auth::is_owner(&mut *tx, by).await? {
        return Err(AppError::Validation(i18n::tr("unit-owner-chooses").into()));
    }
    Ok(())
}

/// Закупочную цену нового товара указывает только тот, кто её видит (замечание 132 к b1.6).
fn check_cost_right(ctx: &Ctx, p: &NewProductInput) -> AppResult<()> {
    if p.unit_cost.is_some() && !ctx.granted.has(Permission::StockProductsViewCost) {
        return Err(AppError::Validation(i18n::tr("cost-who-sets").into()));
    }
    Ok(())
}

async fn check_new_product_tiyn(conn: &mut PgConnection, p: &NewProductInput) -> AppResult<()> {
    let tiyn = module_core::settings::numbers(conn).await?.price_step();
    if let Some(c) = p.unit_cost {
        check_tiyn(c, tiyn, i18n::tr("cost-price"))?;
    }
    check_tiyn(p.sale_price, tiyn, i18n::tr("sale-price"))
}

fn check_new_product(p: &NewProductInput) -> AppResult<()> {
    if p.sizes.iter().any(|s| s.qty <= 0) {
        return Err(AppError::Validation(i18n::tr("qty-above-zero").into()));
    }
    // Закупочная необязательна — «закупка не указана» (ADR-0028, решение к b1.2 п. 24); указана — больше нуля.
    if let Some(c) = p.unit_cost {
        if c <= 0 {
            return Err(AppError::Validation(i18n::tr("cost-above-zero").into()));
        }
        check_price(c, i18n::tr("cost-price"))?;
    }
    check_price(p.sale_price, i18n::tr("sale-price"))?;
    Ok(())
}

/// Черновой товар в каталоге и строки прихода по его размерам.
async fn insert_new_product(
    tx: &mut PgConnection,
    ctx: &Ctx,
    id: Uuid,
    h: &r::Header,
    p: &NewProductInput,
) -> AppResult<module_catalog::CreatedProduct> {
    if let Some(loc) = p.location_id {
        module_catalog::check_location(&mut *tx, h.store_id, loc).await?;
    }
    let currency = domain::Currency::new(&h.currency).map_err(|e| AppError::Internal(e.to_string()))?;
    let created = module_catalog::create_product(
        &mut *tx,
        ctx,
        NewProduct {
            name: p.name.clone(),
            article: p.article.clone(),
            factory_article: p.factory_article.clone(),
            category_id: p.category_id,
            type_name: p.type_name.clone(),
            gender: p.gender.clone(),
            season: p.season.clone(),
            color: p.color.clone(),
            material: p.material.clone(),
            brand: p.brand.clone(),
            country: p.country.clone(),
            attributes: p.attributes.iter().map(|a| (a.name.clone(), a.value.clone())).collect(),
            description: p.description.clone(),
            sale_price: Money::new(p.sale_price, currency),
            location_id: p.location_id,
            supplier_id: h.supplier_id,
            draft_doc_id: Some(id),
            photo_file_ids: p.photo_file_ids.clone(),
            sizes: p
                .sizes
                .iter()
                .map(|s| NewSku {
                    size_value_id: s.size_value_id,
                    factory_barcode: s.factory_barcode.clone(),
                    ntin: s.ntin.clone(),
                    gtin: s.gtin.clone(),
                })
                .collect(),
            unit_code: p.unit_code.clone(),
        },
    )
    .await?;
    let mut line_no = r::max_line_no(&mut *tx, id).await?;
    for (sku, size) in created.skus.iter().zip(&p.sizes) {
        line_no += 1;
        r::insert_line(
            &mut *tx,
            r::LineInsert {
                id: None,
                tenant_id: ctx.tenant_id,
                document_id: id,
                line_no,
                sku_id: sku.sku_id,
                qty: size.qty,
                unit_cost: p.unit_cost,
                sale_price: p.sale_price,
                new_price: None,
                location_id: p.location_id,
                reason_id: None,
                reason_text: None,
                comment: None,
                photo_file_ids: &[],
            },
        )
        .await?;
    }
    Ok(created)
}

/// Удаление черновика — физическое, с записью в аудит (ТЗ 7.1); черновик после отмены проведения — тоже.
/// `empty` — пустой черновик, с которого ушли: удаляется только свой и только если он всё ещё пуст (ADR-0137).
pub async fn delete(db: &Db, ctx: &Ctx, t: DocType, id: Uuid, how: &DeleteQuery) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let h = lock_draft(&mut tx, ctx, t, id, None).await?;
    if how.empty && (h.created_by != Some(ctx.user()?) || !r::lines(&mut tx, id).await?.is_empty()) {
        return Ok(());
    }
    here(&mut tx, ctx, id, how.anyway).await?;
    // После отмены проведения документ — обычный черновик: удаляется, как любой (ADR-0036 п. 6). Движения и сторно
    // отменённого проведения в учёте остаются; удаление — в журнале действий с отметкой, что документ проводился.
    let was_posted = r::posted_at(&mut tx, id).await?.is_some();
    // Что было в документе — в записи об удалении: самого документа больше нет (ADR-0135).
    let lines = r::lines(&mut tx, id).await?;
    let items = super::logged_items(&mut tx, &lines).await?;
    r::delete(&mut tx, id).await?;
    let removed = module_catalog::delete_draft_products(&mut tx, ctx, id).await?;
    // Размеры, которые черновик добавил к товарам из базы, уходят вместе с ним, если их не взял другой документ
    // (замечание 229).
    let draft_skus = module_catalog::draft_sku_ids(&mut tx, id).await?;
    let keep = r::skus_in_other_docs(&mut tx, &draft_skus, id).await?;
    let sizes_removed = module_catalog::settle_draft_skus(&mut tx, ctx, id, &keep).await?;
    record(
        &mut tx,
        ctx,
        id,
        Action::Delete,
        Confirmed::None,
        super::joined(
            serde_json::json!({ "doc_type": t.code(), "number": h.number, "draft_products_removed": removed,
                "draft_sizes_removed": sizes_removed, "was_posted": was_posted }),
            items,
        ),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn view(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<DocumentView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Список документов вида по фильтрам «воронки» с итогами по всему найденному (ТЗ 9.4).
pub async fn list(db: &Db, ctx: &Ctx, t: DocType, f: &DocumentFilter) -> AppResult<DocumentList> {
    let store = ctx.store()?;
    let see_cost = ctx.granted.has(Permission::StockProductsViewCost);
    let date = |v: &Option<String>, what: &str| -> AppResult<Option<chrono::NaiveDate>> {
        match opt(v.as_deref()) {
            Some(d) => Ok(Some(parse_date(&d, what)?)),
            None => Ok(None),
        }
    };
    let q = opt(f.q.as_deref());
    let filter = r::ListFilter {
        store_id: store,
        doc_type: t.code(),
        from: date(&f.from, i18n::tr("period-from"))?,
        to: date(&f.to, i18n::tr("period-to"))?,
        status: f.status.as_slice(),
        supplier_id: f.supplier_id.as_slice(),
        labels: match f.labels.as_deref() {
            Some("printed") => Some(true),
            Some("not_printed") => Some(false),
            _ => None,
        },
        source: f.source.as_slice(),
        author_id: f.author_id.as_slice(),
        reason_id: f.reason_id.as_slice(),
        number: q.as_deref().and_then(contracts::numbering::parse),
        // Запрос как набран: слова и номер разбирает `stock_list_match` (замечания 111–114 к b1.6).
        pattern: q.clone(),
        photos: match f.photos.as_deref() {
            Some("with") => Some(true),
            Some("without") => Some(false),
            _ => None,
        },
        offset: i64::from(f.offset.unwrap_or(0).max(0)),
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    // Черновики переоценки — по текущему остатку (ADR-0022 п. 2).
    if t == DocType::Revalue {
        r::revalue_sync(&mut tx, store, None).await?;
    }
    let rows = r::list(&mut tx, &filter).await?;
    let totals = r::list_totals(&mut tx, &filter).await?;
    let qty = r::list_qty(&mut tx, &filter).await?;
    let authors = r::authors(&mut tx, store, t.code()).await?;
    tx.commit().await?;
    Ok(DocumentList {
        rows: rows
            .into_iter()
            .map(|d| {
                let is_receipt = d.doc_type == DocType::Receipt.code();
                DocumentSummary {
                    editable: d.status == "draft" && super::may(ctx, t.draft_permission(), d.created_by),
                    can_unpost: d.status == "posted" && super::may(ctx, Permission::StockUnpost, d.created_by),
                    id: d.id,
                    doc_type: d.doc_type,
                    number: d.number,
                    doc_date: d.doc_date.to_string(),
                    status: d.status,
                    supplier_name: d.supplier_name.or(d.batch_suppliers),
                    products: if is_receipt { d.types } else { d.products },
                    reasons: d.reasons,
                    reason_count: i32::try_from(d.reason_count).unwrap_or(i32::MAX),
                    labels_printed: d.labels_printed,
                    source: d.source,
                    total_qty: d.total_qty,
                    total_cost: see_cost.then_some(d.total_cost),
                    total_sale: d.total_sale,
                    total_sale_new: d.total_sale_new,
                    author: author(d.author_first, d.author_last),
                    created_at: d.created_at.to_rfc3339(),
                    product_count: i32::try_from(d.product_count).unwrap_or(i32::MAX),
                    qty_units: serde_json::from_value(d.qty_units).unwrap_or_default(),
                    type_qty: serde_json::from_value(d.type_qty).unwrap_or_default(),
                    items: serde_json::from_value::<Vec<Item>>(d.items)
                        .unwrap_or_default()
                        .iter()
                        .map(item_text)
                        .collect(),
                    photo_count: i32::try_from(d.photo_count).unwrap_or(i32::MAX),
                    supplier_doc_no: d.supplier_doc_no,
                    posted_at: d.posted_at.map(|t| t.to_rfc3339()),
                    comment: d.comment.filter(|c| !c.trim().is_empty()),
                    markup_bp: (see_cost && is_receipt)
                        .then(|| markup_bp(d.total_sale, d.total_cost))
                        .flatten(),
                    change_bp: d.total_sale_new.and_then(|new| change_bp(d.total_sale, new)),
                }
            })
            .collect(),
        count: i32::try_from(totals.count).unwrap_or(i32::MAX),
        qty: qty
            .into_iter()
            .map(|u| QtyByUnit {
                unit_code: u.unit_code,
                qty: i32::try_from(u.qty).unwrap_or(i32::MAX),
            })
            .collect(),
        total_cost: see_cost.then_some(totals.total_cost),
        draft_count: i32::try_from(totals.draft_count).unwrap_or(i32::MAX),
        draft_cost: see_cost.then_some(totals.draft_cost),
        total_sale: totals.total_sale,
        total_change: (t == DocType::Revalue).then_some(totals.total_sale_new - totals.total_sale),
        authors: authors
            .into_iter()
            .map(|a| PersonRef {
                id: a.id,
                name: author(Some(a.first_name), a.last_name),
            })
            .collect(),
    })
}

/// Итоги выбранных в списке документов (замечание 227): считает сервер, как итог списка; без права «видеть
/// себестоимость» сумм закупа нет.
pub async fn selection_totals(db: &Db, ctx: &Ctx, t: DocType, input: &SelectionInput) -> AppResult<DocumentTotals> {
    if input.ids.len() > 1000 {
        return Err(AppError::Validation(i18n::tr("documents-max").into()));
    }
    let store = ctx.store()?;
    let see_cost = ctx.granted.has(Permission::StockProductsViewCost);
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let totals = r::selection_totals(&mut tx, store, t.code(), &input.ids).await?;
    let qty = r::selection_qty(&mut tx, store, t.code(), &input.ids, true).await?;
    let all_qty = r::selection_qty(&mut tx, store, t.code(), &input.ids, false).await?;
    let all = r::selection_all(&mut tx, store, t.code(), &input.ids).await?;
    tx.commit().await?;
    let units = |v: Vec<r::UnitQty>| -> Vec<QtyByUnit> {
        v.into_iter()
            .map(|u| QtyByUnit {
                unit_code: u.unit_code,
                qty: i32::try_from(u.qty).unwrap_or(i32::MAX),
            })
            .collect()
    };
    Ok(DocumentTotals {
        count: i32::try_from(totals.count).unwrap_or(i32::MAX),
        draft_count: i32::try_from(totals.draft_count).unwrap_or(i32::MAX),
        qty: units(qty),
        total_cost: see_cost.then_some(totals.total_cost),
        draft_cost: see_cost.then_some(totals.draft_cost),
        total_sale: totals.total_sale,
        total_change: totals.total_sale_new - totals.total_sale,
        all_qty: units(all_qty),
        all_cost: see_cost.then_some(all.cost),
        all_change: all.change,
    })
}

/// Наценка в окне товара (замечание 227): сумма и проценты в сотых — считает сервер, как наценку документа.
pub fn markup(input: &MarkupInput) -> MarkupView {
    MarkupView {
        sum: input.sale_price - input.unit_cost,
        bp: markup_bp(input.sale_price, input.unit_cost),
    }
}

/// Диапазон размеров нового товара по умолчанию — из прошлого прихода этого типа, иначе пусто (ТЗ 9.4).
pub async fn size_range(db: &Db, ctx: &Ctx, category_id: Uuid, type_name: &str) -> AppResult<Option<SizeRange>> {
    let store = ctx.store()?;
    let name = type_name.trim();
    if name.is_empty() {
        return Ok(None);
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let r = r::last_size_range(&mut tx, store, category_id, name).await?;
    tx.commit().await?;
    Ok(r.map(|(from_id, to_id)| SizeRange { from_id, to_id }))
}

/// Черновик нужного вида из магазина компьютера, заблокированный до конца транзакции.
pub(crate) async fn lock_draft(
    conn: &mut PgConnection,
    ctx: &Ctx,
    t: DocType,
    id: Uuid,
    version: Option<i32>,
) -> AppResult<r::Header> {
    let h = lock_doc(conn, ctx, t, id).await?;
    // Право черновика «свои» (продавец) — только свои черновики: чужой не правится и не удаляется (замечание 134
    // к b1.6, ADR-0035).
    super::must(ctx, t.draft_permission(), h.created_by)?;
    if h.status != "draft" {
        return Err(AppError::Validation(i18n::tr("document-posted-locked").into()));
    }
    if version.is_some_and(|v| v != h.version) {
        return Err(AppError::Conflict(i18n::tr("document-changed-elsewhere").into()));
    }
    Ok(h)
}

pub(crate) async fn lock_doc(conn: &mut PgConnection, ctx: &Ctx, t: DocType, id: Uuid) -> AppResult<r::Header> {
    let store = ctx.store()?;
    match r::lock(conn, id).await? {
        Some(h) if h.store_id == store && h.doc_type == t.code() => Ok(h),
        _ => Err(AppError::NotFound),
    }
}

/// Проводят, отменяют и удаляют документ один раз (ADR-0137). На сервере учёта — с отметкой, что документ занят (телефон
/// работает прямо на нём). На компьютере при связи отметку заранее ставит обмен (`module_sync::local::claim`), и документ
/// числится за ним; без связи проводить можно только то, что последним меняли здесь.
pub(crate) async fn here(conn: &mut PgConnection, ctx: &Ctx, id: Uuid, anyway: bool) -> AppResult<()> {
    if links::on_server(&mut *conn).await? {
        let d = ctx.device()?;
        if links::claim(&mut *conn, d.store_id, d.device_id, id, anyway).await? {
            links::claim(&mut *conn, d.store_id, d.device_id, id, true).await?;
        }
        // Операция идёт в этой же транзакции под блокировкой документа: ждать после неё некого.
        links::unclaim(conn, id).await?;
        return Ok(());
    }
    match r::elsewhere(conn, id).await? {
        Some(name) => Err(AppError::Conflict(i18n::t!("document-elsewhere", name = name))),
        None => Ok(()),
    }
}

/// Черновик изменили на телефоне: он за телефоном, и компьютер без связи его не проведёт (ADR-0137). Кто менял на
/// компьютере, сервер отметит при обмене.
async fn changed_here(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    if links::on_server(&mut *conn).await? {
        r::set_node(conn, id).await?;
    }
    Ok(())
}

/// Шапка и строки черновика с проверкой по виду документа.
async fn write_draft(
    conn: &mut PgConnection,
    ctx: &Ctx,
    t: DocType,
    id: Uuid,
    store: Uuid,
    input: &DocumentInput,
) -> AppResult<()> {
    let by = ctx.user()?;
    let comment = opt(input.comment.as_deref());
    max_len(&comment, 1000, i18n::tr("comment"))?;
    let supplier_doc_no = opt(input.supplier_doc_no.as_deref());
    max_len(&supplier_doc_no, 40, i18n::tr("supplier-doc-no"))?;
    let supplier_doc_date = match opt(input.supplier_doc_date.as_deref()) {
        Some(d) => {
            let d = parse_date(&d, i18n::tr("supplier-doc-date"))?;
            // Накладная из будущего — ошибка, как и дата прихода (замечание 235). Запас в день — часовые пояса.
            if d > chrono::Utc::now().date_naive() + chrono::Days::new(1) {
                return Err(AppError::Validation(i18n::tr("supplier-doc-date-future").into()));
            }
            Some(d)
        }
        None => None,
    };
    if input.lines.len() > MAX_LINES {
        return Err(AppError::Validation(i18n::t!("document-lines-max", max = MAX_LINES)));
    }
    let (supplier_id, supplier_doc_no, supplier_doc_date) = match t {
        DocType::Receipt => (input.supplier_id, supplier_doc_no, supplier_doc_date),
        _ => (None, None, None),
    };
    let reason_id = match t {
        DocType::Revalue => input.reason_id,
        _ => None,
    };
    if let Some(rid) = reason_id {
        check_reason(conn, rid, "revalue").await?;
    }
    r::update_header(
        conn,
        r::HeaderUpdate {
            id,
            doc_date: doc_date(&input.doc_date)?,
            supplier_id,
            supplier_doc_no: supplier_doc_no.as_deref(),
            supplier_doc_date,
            reason_id,
            comment: comment.as_deref(),
            by,
        },
    )
    .await?;

    let sku_ids: Vec<Uuid> = input.lines.iter().map(|l| l.sku_id).collect();
    let infos: HashMap<Uuid, SkuInfo> = module_catalog::sku_infos(conn, &sku_ids)
        .await?
        .into_iter()
        .map(|i| (i.sku_id, i))
        .collect();
    let tiyn = module_core::settings::numbers(conn).await?.price_step();
    let balances: HashMap<Uuid, i32> = ledger::balances(conn, store, &sku_ids)
        .await?
        .into_iter()
        .map(|b| (b.sku_id, b.qty))
        .collect();
    // Без права «видеть себестоимость» закупку не вводят и не стирают: у строки остаётся закупка, которую указал
    // владелец или управляющий (замечания 132, 133 к b1.6).
    let see_cost = ctx.granted.has(Permission::StockProductsViewCost);
    let kept_cost: HashMap<Uuid, Option<i64>> = if t == DocType::Receipt && !see_cost {
        r::lines(conn, id)
            .await?
            .into_iter()
            .map(|l| (l.sku_id, l.unit_cost))
            .collect()
    } else {
        HashMap::new()
    };
    let mut seen = HashSet::new();
    let mut product_price: HashMap<Uuid, i64> = HashMap::new();
    let mut rows = Vec::with_capacity(input.lines.len());
    for l in &input.lines {
        let info = infos
            .get(&l.sku_id)
            .ok_or_else(|| AppError::Validation(i18n::tr("product-not-found").into()))?;
        if info.draft_doc_id.is_some_and(|d| d != id) {
            return Err(AppError::Validation(i18n::t!(
                "product-in-other-receipt",
                name = info.name
            )));
        }
        // Списание: тот же размер может идти с другой причиной — отдельной строкой (ADR-0019 п. 3).
        let key = (
            l.sku_id,
            l.reason_id.filter(|_| t == DocType::Writeoff),
            opt(l.reason_text.as_deref()).filter(|_| t == DocType::Writeoff),
        );
        if !seen.insert(key) {
            return Err(AppError::Validation(i18n::t!(
                "document-line-duplicate",
                name = info.name,
                size = size_suffix(info)
            )));
        }
        if let Some(loc) = l.location_id {
            module_catalog::check_location(conn, store, loc).await?;
        }
        let mut row = line_for(
            conn,
            t,
            l,
            reason_id,
            info,
            balances.get(&l.sku_id).copied().unwrap_or(0),
            tiyn,
        )
        .await?;
        if t == DocType::Receipt && !see_cost {
            row.unit_cost = kept_cost.get(&l.sku_id).copied().flatten();
        }
        // Цена продажи — у товара, поэтому одна на все его размеры.
        let price = match t {
            DocType::Receipt => Some(row.sale_price),
            DocType::Revalue => row.new_price,
            DocType::Writeoff => None,
        };
        if let Some(p) = price
            && *product_price.entry(info.product_id).or_insert(p) != p
        {
            return Err(AppError::Validation(i18n::t!(
                "document-price-by-size",
                name = info.name
            )));
        }
        rows.push(row);
    }

    // Строка остаётся той же строкой: правки с разных устройств складываются по строкам (ADR-0137).
    let mut old: HashMap<LineKey, r::LineRow> = r::lines(conn, id)
        .await?
        .into_iter()
        .map(|l| (line_key(t, l.sku_id, l.reason_id, l.reason_text.as_deref()), l))
        .collect();
    let mut kept = Vec::with_capacity(rows.len());
    for row in &rows {
        kept.push(old.remove(&line_key(t, row.sku_id, row.reason_id, row.reason_text.as_deref())));
    }
    r::delete_lines(conn, &old.into_values().map(|l| l.id).collect::<Vec<_>>()).await?;
    for (i, (row, was)) in rows.iter().zip(kept).enumerate() {
        let line = r::LineInsert {
            id: None,
            tenant_id: ctx.tenant_id,
            document_id: id,
            line_no: i16::try_from(i + 1).map_err(|_| AppError::Internal(i18n::tr("line-number").into()))?,
            sku_id: row.sku_id,
            qty: row.qty,
            unit_cost: row.unit_cost,
            sale_price: row.sale_price,
            new_price: row.new_price,
            location_id: row.location_id,
            reason_id: row.reason_id,
            reason_text: row.reason_text.as_deref(),
            comment: row.comment.as_deref(),
            photo_file_ids: &row.photo_file_ids,
        };
        match was {
            Some(l) => r::update_line(conn, l.id, line).await?,
            None => {
                r::insert_line(conn, line).await?;
            }
        }
    }
    // Переоценка — на весь товар: остальные размеры с остатком добавляются строками (ADR-0022 п. 2).
    if t == DocType::Revalue {
        r::revalue_sync(conn, store, Some(id)).await?;
    }
    r::recalc_totals(conn, id).await
}

/// Черновики, правки которых пришли с компьютеров, — после приёма пакета.
pub async fn settle(conn: &mut PgConnection, ids: &[Uuid]) -> AppResult<()> {
    r::settle_drafts(conn, ids).await
}

/// Одна строка документа: размер, у списания — ещё и причина (ADR-0019 п. 3).
type LineKey = (Uuid, Option<Uuid>, Option<String>);

fn line_key(t: DocType, sku: Uuid, reason: Option<Uuid>, words: Option<&str>) -> LineKey {
    match t {
        DocType::Writeoff => (sku, reason, opt(words)),
        _ => (sku, None, None),
    }
}

/// Правка сотрудника поверх того, что в документе сейчас (ADR-0137): `base` — каким он документ получил.
async fn join(
    conn: &mut PgConnection,
    t: DocType,
    id: Uuid,
    base: &DocumentInput,
    mine: &DocumentInput,
    lines: &[r::LineRow],
) -> AppResult<DocumentInput> {
    let d = r::view(&mut *conn, id).await?.ok_or(AppError::NotFound)?;
    let now = DocumentInput {
        version: None,
        doc_date: d.doc_date.to_string(),
        supplier_id: d.supplier_id,
        supplier_doc_no: d.supplier_doc_no,
        supplier_doc_date: d.supplier_doc_date.map(|x| x.to_string()),
        reason_id: d.reason_id,
        comment: d.comment,
        lines: lines
            .iter()
            .map(|l| LineInput {
                sku_id: l.sku_id,
                qty: Some(l.qty),
                unit_cost: l.unit_cost,
                sale_price: Some(l.sale_price),
                new_price: l.new_price,
                location_id: l.location_id,
                reason_id: l.reason_id,
                reason_text: l.reason_text.clone(),
                comment: l.comment.clone(),
                photo_file_ids: l.photo_file_ids.clone(),
            })
            .collect(),
        base: None,
    };
    let skus: Vec<Uuid> = mine.lines.iter().chain(&now.lines).map(|l| l.sku_id).collect();
    let products: HashMap<Uuid, Uuid> = module_catalog::sku_infos(conn, &skus)
        .await?
        .into_iter()
        .map(|i| (i.sku_id, i.product_id))
        .collect();
    Ok(super::join::join(
        base,
        mine,
        now,
        |l| line_key(t, l.sku_id, l.reason_id, l.reason_text.as_deref()),
        |sku| products.get(&sku).copied().unwrap_or(sku),
    ))
}

struct LineData {
    sku_id: Uuid,
    qty: i32,
    unit_cost: Option<i64>,
    sale_price: i64,
    new_price: Option<i64>,
    location_id: Option<Uuid>,
    reason_id: Option<Uuid>,
    reason_text: Option<String>,
    comment: Option<String>,
    photo_file_ids: Vec<Uuid>,
}

/// Строка по правилам вида документа (ТЗ 6.4 `document_lines`). `doc_reason` — причина переоценки из шапки:
/// у строки без своей причины берётся она (прежние черновики, ADR-0021 п. 1).
async fn line_for(
    conn: &mut PgConnection,
    t: DocType,
    l: &LineInput,
    doc_reason: Option<Uuid>,
    info: &SkuInfo,
    balance: i32,
    tiyn: i64,
) -> AppResult<LineData> {
    let comment = opt(l.comment.as_deref());
    max_len(&comment, 500, i18n::tr("line-comment"))?;
    let positive_qty = || match l.qty {
        Some(q) if q > 0 => Ok(q),
        _ => Err(AppError::Validation(i18n::t!(
            "line-qty-above-zero",
            name = info.name,
            size = size_suffix(info)
        ))),
    };
    match t {
        DocType::Receipt => {
            // Без закупочной цены — «закупка не указана» (приход из Excel, ADR-0028 п. 4); указана — больше нуля.
            if l.unit_cost.is_some_and(|c| c <= 0) {
                return Err(AppError::Validation(i18n::t!("line-cost-above-zero", name = info.name)));
            }
            let unit_cost = l.unit_cost;
            if let Some(c) = unit_cost {
                check_price(c, i18n::tr("cost-price"))?;
                check_tiyn(c, tiyn, i18n::tr("cost-price"))?;
            }
            let sale_price = l.sale_price.unwrap_or(info.sale_price);
            check_price(sale_price, i18n::tr("sale-price"))?;
            if l.sale_price.is_some() {
                check_tiyn(sale_price, tiyn, i18n::tr("sale-price"))?;
            }
            Ok(LineData {
                sku_id: l.sku_id,
                qty: positive_qty()?,
                unit_cost,
                sale_price,
                new_price: None,
                location_id: l.location_id,
                reason_id: None,
                reason_text: None,
                comment,
                photo_file_ids: Vec::new(),
            })
        }
        DocType::Writeoff => {
            let reason_id = l
                .reason_id
                .ok_or_else(|| AppError::Validation(i18n::t!("line-writeoff-reason", name = info.name)))?;
            let is_other = module_catalog::reason_info(conn, reason_id)
                .await?
                .filter(|r| r.operation == "writeoff")
                .ok_or_else(|| AppError::Validation(i18n::tr("reason-wrong-document").into()))?
                .is_other;
            check_photos(conn, info, &l.photo_file_ids, i18n::tr("defect-photo")).await?;
            // «Другое» — причина своими словами, обязательно (ТЗ 7.6, ADR-0019 п. 2).
            let reason_text = if is_other { opt(l.reason_text.as_deref()) } else { None };
            if is_other && reason_text.is_none() {
                return Err(AppError::Validation(i18n::t!("line-reason-words", name = info.name)));
            }
            max_len(&reason_text, 200, i18n::tr("reason"))?;
            Ok(LineData {
                sku_id: l.sku_id,
                qty: positive_qty()?,
                unit_cost: None,
                sale_price: info.sale_price,
                new_price: None,
                location_id: l.location_id,
                reason_id: Some(reason_id),
                reason_text,
                comment,
                photo_file_ids: l.photo_file_ids.clone(),
            })
        }
        DocType::Revalue => {
            let new_price = l
                .new_price
                .ok_or_else(|| AppError::Validation(i18n::t!("line-new-price", name = info.name)))?;
            if new_price <= 0 {
                return Err(AppError::Validation(i18n::t!(
                    "line-new-price-above-zero",
                    name = info.name
                )));
            }
            check_price(new_price, i18n::tr("new-price"))?;
            check_tiyn(new_price, tiyn, i18n::tr("new-price"))?;
            // Причина — у каждой строки, как в макете RevalueDoc (ADR-0021 п. 1).
            let reason_id = l.reason_id.or(doc_reason);
            if let Some(rid) = reason_id {
                check_reason(conn, rid, "revalue").await?;
            }
            // Фото, если уценка из-за дефекта (макет RevalueDoc, ADR-0022 п. 4).
            check_photos(conn, info, &l.photo_file_ids, i18n::tr("photo")).await?;
            Ok(LineData {
                sku_id: l.sku_id,
                // Переоценка показывает изменение в ценах продажи по текущему остатку.
                qty: balance.max(0),
                unit_cost: None,
                sale_price: info.sale_price,
                new_price: Some(new_price),
                location_id: l.location_id.or(info.location_id),
                reason_id,
                reason_text: None,
                comment,
                photo_file_ids: l.photo_file_ids.clone(),
            })
        }
    }
}

/// До 4 фото на строку; каждое — загруженный файл (ADR-0019 п. 5).
async fn check_photos(conn: &mut PgConnection, info: &SkuInfo, ids: &[Uuid], what: &str) -> AppResult<()> {
    if ids.len() > 4 {
        return Err(AppError::Validation(i18n::t!(
            "line-photo-max",
            name = info.name,
            what = what
        )));
    }
    for f in ids {
        if !module_core::files::exists(conn, *f).await? {
            return Err(AppError::Validation(i18n::tr("photo-not-found").into()));
        }
    }
    Ok(())
}

/// Новая цена переоценки по проценту или процент по цене — для полей «сумма» и «%» панели (ADR-0022 п. 3).
pub async fn revalue_price(db: &Db, ctx: &Ctx, p: &RevaluePriceInput) -> AppResult<RevaluePrice> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let n = module_core::settings::numbers(&mut tx).await?;
    tx.commit().await?;
    revalue_price_by(p, n.revalue_step)
}

/// Цена по проценту — с шагом округления магазина (1, 10 или 100 ₸; ADR-0033).
pub fn revalue_price_by(p: &RevaluePriceInput, step: i64) -> AppResult<RevaluePrice> {
    if p.sale_price < 0 {
        return Err(AppError::Validation(i18n::tr("price-negative").into()));
    }
    match (p.change_bp, p.new_price) {
        (Some(bp), _) => {
            // Цену в 0 ₸ и ниже не ставят (решение к b1.2, п. 5): снижение — меньше 100 %.
            if bp <= -10_000 {
                return Err(AppError::Validation(i18n::tr("reduction-below-100").into()));
            }
            let new = pricing::price_by_percent(Money::new(p.sale_price, Currency::KZT), bp, step)
                .map_err(|e| AppError::Validation(e.to_string()))?;
            if new.amount() <= 0 {
                return Err(AppError::Validation(i18n::tr("new-price-above-zero").into()));
            }
            check_price(new.amount(), i18n::tr("new-price"))?;
            Ok(RevaluePrice {
                new_price: new.amount(),
                change_bp: Some(bp),
            })
        }
        (None, Some(new)) if new > 0 => {
            check_price(new, i18n::tr("new-price"))?;
            Ok(RevaluePrice {
                new_price: new,
                change_bp: pricing::price_change_bp(p.sale_price, new),
            })
        }
        (None, Some(_)) => Err(AppError::Validation(i18n::tr("new-price-above-zero").into())),
        (None, None) => Err(AppError::Validation(i18n::tr("new-price-or-percent").into())),
    }
}

async fn check_reason(conn: &mut PgConnection, id: Uuid, operation: &str) -> AppResult<()> {
    if module_catalog::reason_info(conn, id)
        .await?
        .map(|r| r.operation)
        .as_deref()
        != Some(operation)
    {
        return Err(AppError::Validation(i18n::tr("reason-wrong-document").into()));
    }
    Ok(())
}

fn size_suffix(info: &SkuInfo) -> String {
    info.size_label
        .as_deref()
        .map(|s| i18n::t!("size-suffix", s = s))
        .unwrap_or_default()
}

pub(crate) fn author(first: Option<String>, last: Option<String>) -> String {
    match (first, last.as_deref().and_then(|l| l.chars().next())) {
        (Some(f), Some(i)) => format!("{f} {i}."),
        (Some(f), None) => f,
        (None, _) => String::new(),
    }
}

pub(crate) async fn view_in(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<DocumentView> {
    let store = ctx.store()?;
    // Черновик переоценки — по текущему остатку; для других документов ничего не меняет (ADR-0022 п. 2).
    r::revalue_sync(conn, store, Some(id)).await?;
    let d = r::view(conn, id)
        .await?
        .filter(|d| d.store_id == store)
        .ok_or(AppError::NotFound)?;
    let lines = r::lines(conn, id).await?;
    let sku_ids: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
    let infos: HashMap<Uuid, SkuInfo> = module_catalog::sku_infos(conn, &sku_ids)
        .await?
        .into_iter()
        .map(|i| (i.sku_id, i))
        .collect();
    // Закупочную цену видит право «видеть себестоимость»; в черновике прихода её вводят — там видна всем.
    let is_receipt = d.doc_type == DocType::Receipt.code();
    // Закупку видит только право «видеть себестоимость» — и в черновике прихода тоже (замечание 132 к b1.6, ТЗ §5.2).
    let see_cost = ctx.granted.has(Permission::StockProductsViewCost);
    let place_ids: Vec<Uuid> = lines
        .iter()
        .filter_map(|l| l.location_id.or(infos.get(&l.sku_id).and_then(|i| i.location_id)))
        .collect();
    let places: HashMap<Uuid, String> = module_catalog::location_codes(conn, &place_ids)
        .await?
        .into_iter()
        .collect();
    let suppliers: HashMap<Uuid, String> = if d.doc_type == DocType::Writeoff.code() {
        r::writeoff_suppliers(conn, id).await?.into_iter().collect()
    } else {
        HashMap::new()
    };
    let labels_printed_count = match (d.labels_printed_at, d.posted_at) {
        (Some(_), Some(posted)) => r::labels_count(conn, id, posted).await?,
        _ => 0,
    };
    // Черновик списания: расчёт по партиям, остаток и поставщики по строкам (ADR-0018 п. 5, ADR-0019).
    let draft_writeoff = d.doc_type == DocType::Writeoff.code() && d.status == "draft";
    // Отложенное для заказов онлайн (замечание 708).
    let holds: HashMap<Uuid, r::Hold> = if draft_writeoff {
        r::holds(&mut *conn, id)
            .await?
            .into_iter()
            .map(|h| (h.sku_id, h))
            .collect()
    } else {
        HashMap::new()
    };
    let estimates: HashMap<Uuid, r::WriteoffDraftLine> = if draft_writeoff {
        r::writeoff_draft_lines(conn, id)
            .await?
            .into_iter()
            .map(|x| (x.line_id, x))
            .collect()
    } else {
        HashMap::new()
    };
    let product_ids: Vec<Uuid> = infos.values().map(|i| i.product_id).collect();
    // Переоценка: «закупочная» — средняя себестоимость остатка товара (ADR-0022 п. 4).
    let avg_costs: HashMap<Uuid, i64> = if d.doc_type == DocType::Revalue.code() && see_cost {
        ledger::avg_costs(conn, store, &product_ids).await?
    } else {
        HashMap::new()
    };
    let photos: HashMap<Uuid, Uuid> = module_catalog::main_photos(conn, &product_ids)
        .await?
        .into_iter()
        .collect();
    let doubts: HashMap<Uuid, String> = if is_receipt && d.status == "draft" {
        crate::repo::import::doubts(conn, id).await?.into_iter().collect()
    } else {
        HashMap::new()
    };
    let mut units: Vec<QtyByUnit> = Vec::new();
    for l in &lines {
        let unit = infos.get(&l.sku_id).map(|i| i.unit_code.clone()).unwrap_or_default();
        match units.iter_mut().find(|u| u.unit_code == unit) {
            Some(u) => u.qty += l.qty,
            None => units.push(QtyByUnit {
                unit_code: unit,
                qty: l.qty,
            }),
        }
    }
    let others = match ctx.device() {
        Ok(device) => links::also_here(conn, id, device.device_id).await?,
        Err(_) => Vec::new(),
    };
    let editable = d.status == "draft"
        && DocType::from_code(&d.doc_type).is_some_and(|t| super::may(ctx, t.draft_permission(), d.created_by));
    let can_post = d.status == "draft"
        && DocType::from_code(&d.doc_type).is_some_and(|t| super::may(ctx, t.post_permission(), d.created_by));
    let can_unpost = d.status == "posted" && super::may(ctx, Permission::StockUnpost, d.created_by);
    Ok(DocumentView {
        elsewhere: None,
        others,
        qty_units: units,
        lines: lines
            .into_iter()
            .map(|l| {
                let info = infos.get(&l.sku_id);
                let est = estimates.get(&l.id);
                let held = holds.get(&l.sku_id);
                LineView {
                    id: l.id,
                    line_no: l.line_no,
                    sku_id: l.sku_id,
                    product_id: info.map(|i| i.product_id).unwrap_or_default(),
                    name: info.map(|i| i.name.clone()).unwrap_or_default(),
                    article: info.map(|i| i.article.clone()).unwrap_or_default(),
                    size_label: info.and_then(|i| i.size_label.clone()),
                    unit_code: info.map(|i| i.unit_code.clone()).unwrap_or_default(),
                    qty: l.qty,
                    cost_unknown: see_cost && d.doc_type == DocType::Receipt.code() && l.unit_cost.is_none(),
                    new_in_draft: info.is_some_and(|i| i.draft_doc_id == Some(id)),
                    unit_cost: l
                        .unit_cost
                        .or_else(|| info.and_then(|i| avg_costs.get(&i.product_id).copied()))
                        .filter(|_| see_cost),
                    sale_price: l.sale_price,
                    new_price: l.new_price,
                    location_id: l.location_id,
                    reason_id: l.reason_id,
                    reason_text: l.reason_text,
                    amount: est
                        .map(|e| Some(e.cost))
                        .unwrap_or_else(|| {
                            line_amount(
                                &d.doc_type,
                                l.qty,
                                l.unit_cost,
                                l.sale_price,
                                l.new_price,
                                l.cost_amount,
                            )
                        })
                        .filter(|_| see_cost || d.doc_type == DocType::Revalue.code()),
                    cost_amount: l.cost_amount.filter(|_| see_cost),
                    comment: l.comment,
                    location_code: l
                        .location_id
                        .or(info.and_then(|i| i.location_id))
                        .and_then(|p| places.get(&p).cloned()),
                    // Несколько поставщиков у партий строки — «Разные» (ADR-0019 п. 4).
                    supplier_name: match est {
                        Some(e) if e.suppliers > 1 => Some(i18n::tr("mixed").to_owned()),
                        Some(e) => e.supplier_name.clone(),
                        None => suppliers.get(&l.id).cloned(),
                    },
                    available: est.map(|e| e.available),
                    reserved: held.map_or(0, |h| h.qty),
                    reserved_for: held
                        .map(|h| h.orders.iter().map(|n| contracts::numbering::text(*n)).collect())
                        .unwrap_or_default(),
                    photo_file_ids: l.photo_file_ids,
                    product_photo_id: info.and_then(|i| photos.get(&i.product_id).copied()),
                    change_bp: l.new_price.and_then(|n| change_bp(l.sale_price, n)),
                    catalog_price: info.map(|i| i.sale_price),
                    doubt: doubts.get(&l.sku_id).cloned(),
                }
            })
            .collect(),
        id: d.id,
        doc_type: d.doc_type,
        number: d.number,
        doc_date: d.doc_date.to_string(),
        status: d.status,
        supplier_id: d.supplier_id,
        supplier_name: d.supplier_name,
        supplier_doc_no: d.supplier_doc_no,
        supplier_doc_date: d.supplier_doc_date.map(|x| x.to_string()),
        reason_id: d.reason_id,
        comment: d.comment,
        total_qty: d.total_qty,
        total_cost: see_cost.then_some(if draft_writeoff {
            estimates.values().map(|e| e.cost).sum()
        } else {
            d.total_cost
        }),
        total_sale: d.total_sale,
        total_sale_new: d.total_sale_new,
        total_change: d.total_sale_new.map(|n| n - d.total_sale),
        markup_bp: (see_cost && is_receipt)
            .then(|| markup_bp(d.total_sale, d.total_cost))
            .flatten(),
        posted_at: d.posted_at.map(|x| x.to_rfc3339()),
        unposted_at: d.unposted_at.map(|x| x.to_rfc3339()),
        unpost_reason: d.unpost_reason,
        labels_printed_at: d.labels_printed_at.map(|x| x.to_rfc3339()),
        labels_printed_count,
        updated_at: d.updated_at.to_rfc3339(),
        author: author(d.author_first, d.author_last),
        version: d.version,
        editable,
        can_post,
        can_unpost,
    })
}

/// Сумма строки по виду документа (см. `LineView::amount`).
fn line_amount(
    doc_type: &str,
    qty: i32,
    unit_cost: Option<i64>,
    sale_price: i64,
    new_price: Option<i64>,
    cost_amount: Option<i64>,
) -> Option<i64> {
    let q = i64::from(qty);
    match DocType::from_code(doc_type)? {
        DocType::Receipt => cost_amount.or(unit_cost.map(|c| c.saturating_mul(q))),
        DocType::Writeoff => cost_amount,
        DocType::Revalue => new_price.map(|n| n.saturating_sub(sale_price).saturating_mul(q)),
    }
}

/// Изменение цены в сотых долях процента: 35 000 → 28 000 = −2000 (−20 %).
fn change_bp(old: i64, new: i64) -> Option<i64> {
    pricing::price_change_bp(old, new)
}

/// Наценка в сотых долях процента с округлением половины от нуля; без закупа — нет.
pub(crate) fn markup_bp(sale: i64, cost: i64) -> Option<i64> {
    if cost <= 0 {
        return None;
    }
    let num = i128::from(sale - cost) * 10_000;
    let den = i128::from(cost);
    let q = (num.abs() * 2 + den) / (den * 2);
    i64::try_from(if num < 0 { -q } else { q }).ok()
}

/// Размер товара в ячейке «Товары»: `pos` — место размера в его сетке (0, 1, 2 …).
#[derive(Debug, serde::Deserialize)]
pub(crate) struct ItemSize {
    pub label: String,
    pub qty: i64,
    pub pos: i64,
}

#[derive(Debug, serde::Deserialize)]
pub(crate) struct Item {
    pub name: String,
    pub sizes: Vec<ItemSize>,
}

/// «Ботильоны лак, бордо · 36, 37 × 2», «Кроссовки · 36–39»: три и больше размера подряд по сетке, каждый
/// по одной штуке, — диапазоном; остальные через запятую, количество больше одного — «× N» (ADR-0021 п. 2).
/// Правило одно для всех списков документов.
pub(crate) fn item_text(item: &Item) -> String {
    let s = &item.sizes;
    let mut parts = Vec::new();
    let mut i = 0;
    while i < s.len() {
        let mut j = i;
        while s[i].qty == 1 && j + 1 < s.len() && s[j + 1].qty == 1 && s[j + 1].pos == s[j].pos + 1 {
            j += 1;
        }
        if j - i >= 2 {
            parts.push(format!("{}–{}", s[i].label, s[j].label));
            i = j + 1;
            continue;
        }
        parts.push(if s[i].qty > 1 {
            format!("{} × {}", s[i].label, s[i].qty)
        } else {
            s[i].label.clone()
        });
        i += 1;
    }
    if parts.is_empty() {
        item.name.clone()
    } else {
        format!("{} · {}", item.name, parts.join(", "))
    }
}

/// Время проведения без долей микросекунды — как его хранит PostgreSQL.
pub(crate) fn now_micros() -> chrono::DateTime<Utc> {
    let now = Utc::now();
    chrono::DateTime::from_timestamp_micros(now.timestamp_micros()).unwrap_or(now)
}

#[cfg(test)]
mod tests {
    use super::{Item, ItemSize, item_text, line_amount, markup_bp};

    fn item(sizes: &[(&str, i64, i64)]) -> Item {
        Item {
            name: "Кроссовки".into(),
            sizes: sizes
                .iter()
                .map(|(label, qty, pos)| ItemSize {
                    label: (*label).into(),
                    qty: *qty,
                    pos: *pos,
                })
                .collect(),
        }
    }

    #[test]
    fn items_three_sizes_in_a_row_by_one_become_a_range() {
        let k = |v: &[(&str, i64, i64)]| item_text(&item(v));
        assert_eq!(
            k(&[("36", 1, 2), ("37", 1, 3), ("38", 1, 4), ("39", 1, 5)]),
            "Кроссовки · 36–39"
        );
        assert_eq!(k(&[("36", 1, 2), ("37", 1, 3), ("38", 1, 4)]), "Кроссовки · 36–38");
        // Два подряд — через запятую; пропуск в сетке разрывает диапазон.
        assert_eq!(k(&[("38", 1, 4), ("39", 1, 5)]), "Кроссовки · 38, 39");
        assert_eq!(k(&[("38", 1, 4), ("40", 1, 6)]), "Кроссовки · 38, 40");
        assert_eq!(k(&[("36", 1, 2), ("37", 1, 3), ("39", 1, 5)]), "Кроссовки · 36, 37, 39");
        // Размер с количеством больше одного — «× N» и разрывает диапазон.
        assert_eq!(k(&[("36", 1, 2), ("37", 2, 3)]), "Кроссовки · 36, 37 × 2");
        assert_eq!(
            k(&[("36", 1, 2), ("37", 2, 3), ("38", 1, 4), ("39", 1, 5), ("40", 1, 6)]),
            "Кроссовки · 36, 37 × 2, 38–40"
        );
        assert_eq!(
            k(&[
                ("35", 1, 1),
                ("36", 1, 2),
                ("37", 1, 3),
                ("39", 1, 5),
                ("40", 1, 6),
                ("41", 1, 7)
            ]),
            "Кроссовки · 35–37, 39–41"
        );
        assert_eq!(k(&[]), "Кроссовки");
    }

    #[test]
    fn line_amounts_by_document_type() {
        assert_eq!(
            line_amount("receipt", 3, Some(1_200_000), 0, None, None),
            Some(3_600_000)
        );
        assert_eq!(
            line_amount("receipt", 3, Some(1_200_000), 0, None, Some(3_700_000)),
            Some(3_700_000)
        );
        assert_eq!(line_amount("writeoff", 3, None, 0, None, None), None);
        assert_eq!(
            line_amount("revalue", 4, None, 2_400_000, Some(1_900_000), None),
            Some(-2_000_000)
        );
        assert_eq!(line_amount("inventory", 1, None, 0, None, None), None);
    }

    #[test]
    fn markup_rounds_half_away_from_zero() {
        assert_eq!(markup_bp(12_000_000, 6_000_000), Some(10_000));
        assert_eq!(markup_bp(2, 3), Some(-3_333));
        assert_eq!(markup_bp(1, 0), None);
        // 4 / 80 000 = 0,5 bp → 1; −0,5 → −1
        assert_eq!(markup_bp(80_004, 80_000), Some(1));
        assert_eq!(markup_bp(79_996, 80_000), Some(-1));
    }
}
