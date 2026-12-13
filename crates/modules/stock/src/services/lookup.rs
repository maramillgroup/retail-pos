//! Данные для экранов склада: поиск товара с остатками, история документа, этикетки (ТЗ 9.4, 10.4).

use std::collections::HashMap;

use contracts::Permission;
use contracts::stock::{HistoryEntry, LabelItem, StockProduct, StockSku};
use module_core::audit::{Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use uuid::Uuid;

use super::drafts::{author, lock_doc, now_micros};
use super::{DocType, record};
use crate::repo::{documents as docs, ledger};

const SEARCH_LIMIT: i64 = 30;
/// Причина переоценки, при которой на этикетке нет старой цены (ADR-0023 п. 3).
const PRICE_ERROR: &str = "ошибка в цене";

/// «Уже есть в базе?»: действующие товары по названию, артикулу или штрихкоду, с остатком по размерам.
pub async fn search(db: &Db, ctx: &Ctx, query: &str) -> AppResult<Vec<StockProduct>> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let found = module_catalog::search_products(&mut tx, query, SEARCH_LIMIT).await?;
    let skus: Vec<Uuid> = found.iter().flat_map(|p| p.skus.iter().map(|s| s.sku_id)).collect();
    let qty: HashMap<Uuid, i32> = ledger::balances(&mut tx, store, &skus)
        .await?
        .into_iter()
        .map(|b| (b.sku_id, b.qty))
        .collect();
    // «Закупочная» в переоценке — средняя себестоимость остатка, по праву (ADR-0022 п. 4).
    let costs: HashMap<Uuid, i64> = if ctx.granted.has(Permission::StockProductsViewCost) {
        let ids: Vec<Uuid> = found.iter().map(|p| p.product_id).collect();
        ledger::avg_costs(&mut tx, store, &ids).await?
    } else {
        HashMap::new()
    };
    tx.commit().await?;
    Ok(found
        .into_iter()
        .map(|p| StockProduct {
            skus: p
                .skus
                .into_iter()
                .map(|s| StockSku {
                    qty: qty.get(&s.sku_id).copied().unwrap_or(0),
                    sku_id: s.sku_id,
                    size_value_id: s.size_value_id,
                    size_label: s.size_label,
                    barcode: s.barcode,
                })
                .collect(),
            product_id: p.product_id,
            name: p.name,
            article: p.article,
            category: p.category,
            product_type: p.product_type,
            material: p.material,
            brand: p.brand,
            sale_price: p.sale_price,
            unit_code: p.unit_code,
            location_code: p.location_code,
            avg_cost: costs.get(&p.product_id).copied(),
        })
        .collect())
}

pub async fn history(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<Vec<HistoryEntry>> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if docs::view(&mut tx, id).await?.filter(|d| d.store_id == store).is_none() {
        return Err(AppError::NotFound);
    }
    let rows = docs::history(&mut tx, id).await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|h| HistoryEntry {
            at: h.at.to_rfc3339(),
            action: h.action,
            author: author(h.first_name, h.last_name),
            confirmed_by: h.confirmed_by,
            comment: h.comment,
            labels: h.labels,
        })
        .collect())
}

/// Этикетки по проведённому приходу (количество = количеству в строке) или переоценке
/// (новая цена, «Было» — для этикетки «Акция») — ТЗ 10.4 «Источники пачки».
pub async fn labels(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<Vec<LabelItem>> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let d = docs::view(&mut tx, id)
        .await?
        .filter(|d| d.store_id == store)
        .ok_or(AppError::NotFound)?;
    let revalue = match DocType::from_code(&d.doc_type) {
        Some(DocType::Receipt) => false,
        Some(DocType::Revalue) => true,
        _ => {
            return Err(AppError::Validation(
                "Этикетки печатаются по приходу или переоценке".into(),
            ));
        }
    };
    if d.status != "posted" {
        return Err(AppError::Validation("Этикетки печатаются после проведения".into()));
    }
    let lines = docs::lines(&mut tx, id).await?;
    // «Было» для этикетки «Акция» — только у уценки и не при «Ошибке в цене» (ADR-0023 п. 3).
    let mut price_error: HashMap<Uuid, bool> = HashMap::new();
    for rid in lines.iter().filter_map(|l| l.reason_id) {
        if let std::collections::hash_map::Entry::Vacant(e) = price_error.entry(rid) {
            let name = module_catalog::reason_info(&mut tx, rid).await?.map(|r| r.name);
            e.insert(name.as_deref() == Some(PRICE_ERROR));
        }
    }
    let ids: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
    let rows: HashMap<Uuid, module_catalog::LabelRow> = module_catalog::label_rows(&mut tx, &ids)
        .await?
        .into_iter()
        .map(|r| (r.sku_id, r))
        .collect();
    tx.commit().await?;
    Ok(lines
        .into_iter()
        .filter(|l| l.qty > 0)
        .filter_map(|l| {
            let r = rows.get(&l.sku_id)?;
            Some(LabelItem {
                sku_id: l.sku_id,
                name: r.name.clone(),
                article: r.article.clone(),
                size_label: r.size_label.clone(),
                barcode: r.barcode.clone(),
                location_code: r.location_code.clone(),
                material: r.material.clone(),
                brand: r.brand.clone(),
                price: if revalue {
                    l.new_price.unwrap_or(r.sale_price)
                } else {
                    l.sale_price
                },
                old_price: (revalue
                    && l.new_price.is_some_and(|n| n < l.sale_price)
                    && !l
                        .reason_id
                        .is_some_and(|r| price_error.get(&r).copied().unwrap_or(false)))
                .then_some(l.sale_price),
                qty: l.qty,
            })
        })
        .collect())
}

/// «Этикетки напечатаны» у прихода или переоценки; печать пишется в аудит.
pub async fn mark_labels_printed(db: &Db, ctx: &Ctx, id: Uuid, count: i32) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let t = docs::lock(&mut tx, id)
        .await?
        .and_then(|h| DocType::from_code(&h.doc_type))
        .filter(|t| *t != DocType::Writeoff)
        .ok_or(AppError::NotFound)?;
    let h = lock_doc(&mut tx, ctx, t, id).await?;
    if h.status != "posted" {
        return Err(AppError::Validation("Этикетки печатаются после проведения".into()));
    }
    docs::set_labels_printed(&mut tx, id, now_micros()).await?;
    record(
        &mut tx,
        ctx,
        id,
        Action::Print,
        Confirmed::None,
        serde_json::json!({ "labels": count }),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
