//! Данные для экранов склада: поиск товара с остатками, история документа, этикетки (ТЗ 9.4, 10.4).

use std::collections::HashMap;

use contracts::Permission;
use contracts::stock::{HistoryEntry, LabelFields, LabelItem, LabelSize, LabelsPrinted, StockProduct, StockSku};
use module_core::audit::{Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use uuid::Uuid;

use super::drafts::{author, now_micros};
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
    let reserved = ledger::reserved(&mut tx, store, &skus, None).await?;
    // Последняя закупочная и средняя себестоимость остатка — по праву (ADR-0022 п. 4, замечание 7 к b1.2).
    let (costs, last): (HashMap<Uuid, i64>, HashMap<Uuid, i64>) = if ctx.granted.has(Permission::StockProductsViewCost)
    {
        let ids: Vec<Uuid> = found.iter().map(|p| p.product_id).collect();
        (
            ledger::avg_costs(&mut tx, store, &ids).await?,
            ledger::last_costs(&mut tx, store, &ids).await?,
        )
    } else {
        (HashMap::new(), HashMap::new())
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
                    reserved: reserved.get(&s.sku_id).copied().unwrap_or(0),
                    sku_id: s.sku_id,
                    size_value_id: s.size_value_id,
                    size_label: s.size_label,
                    barcode: s.barcode,
                })
                .collect(),
            product_id: p.product_id,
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
            avg_cost: costs.get(&p.product_id).copied(),
            last_cost: last.get(&p.product_id).copied(),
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
    Ok(collapse_edits(rows)
        .into_iter()
        .map(|h| HistoryEntry {
            at: h.at.to_rfc3339(),
            action: h.action,
            author: author(h.first_name, h.last_name),
            confirmed_by: h.confirmed_by,
            comment: h.comment,
            labels: h.labels,
            printer: h
                .changes
                .as_ref()
                .and_then(|c| c.get("printer"))
                .and_then(|x| x.as_str())
                .map(str::to_owned),
        })
        .collect())
}

/// Автосохранения черновика — в историю записью «Изменение» (§8.7; замечание 50 к b1.6), но не каждое: подряд идущие
/// правки одного сотрудника в пределах 15 минут — одна строка. В ней — что именно изменилось: «добавлено: …»,
/// «убрано: …», «количество: …» (замечание 237), «шапка: поставщик, № накладной» (замечание 295).
fn collapse_edits(rows: Vec<docs::HistoryRow>) -> Vec<docs::HistoryRow> {
    let list = |v: &Option<serde_json::Value>, k: &str| -> Vec<String> {
        v.as_ref()
            .and_then(|d| d.get(k))
            .and_then(|x| x.as_array())
            .map(|a| a.iter().filter_map(|s| s.as_str().map(str::to_owned)).collect())
            .unwrap_or_default()
    };
    // Строки — от новых к старым; серия собирается в первую (самую новую) запись.
    let mut out: Vec<(docs::HistoryRow, Option<[Vec<String>; 5]>)> = Vec::new();
    for h in rows {
        let auto = h.action == "update" && h.comment.is_none();
        if !auto {
            out.push((h, None));
            continue;
        }
        let parts = [
            list(&h.changes, "added"),
            list(&h.changes, "removed"),
            list(&h.changes, "qty"),
            list(&h.changes, "header"),
            list(&h.changes, "fields"),
        ];
        if let Some((last, Some(acc))) = out.last_mut()
            && last.user_id == h.user_id
            && last.at - h.at <= chrono::Duration::minutes(15)
            && last.labels.is_none()
        {
            for (a, p) in acc.iter_mut().zip(parts) {
                for x in p.into_iter().rev() {
                    if !a.contains(&x) {
                        a.insert(0, x);
                    }
                }
            }
            continue;
        }
        out.push((h, Some(parts)));
    }
    out.into_iter()
        .map(|(mut h, acc)| {
            if let Some([added, removed, qty, header, fields]) = acc {
                let mut text: Vec<String> = Vec::new();
                if !header.is_empty() {
                    text.push(i18n::t!("audit-header", list = header.join(", ")));
                }
                if !added.is_empty() {
                    text.push(i18n::t!("audit-added", list = added.join(", ")));
                }
                if !removed.is_empty() {
                    text.push(i18n::t!("audit-removed", list = removed.join(", ")));
                }
                if !qty.is_empty() {
                    text.push(i18n::t!("audit-qty", list = qty.join(", ")));
                }
                if !fields.is_empty() {
                    text.push(i18n::t!("audit-line-fields", list = fields.join(", ")));
                }
                // Старые записи без подробностей — «изменён черновик», а не «позиций: 0» (замечание 295).
                h.comment = Some(if text.is_empty() {
                    i18n::tr("audit-draft-changed").to_owned()
                } else {
                    text.join("; ")
                });
            }
            h
        })
        .collect()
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
            return Err(AppError::Validation(i18n::tr("labels-by-document").into()));
        }
    };
    if d.status != "posted" {
        return Err(AppError::Validation(i18n::tr("labels-after-posting").into()));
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
    let rows = label_rows(&mut tx, store, &ids).await?;
    tx.commit().await?;
    Ok(lines
        .into_iter()
        .filter(|l| l.qty > 0)
        .filter_map(|l| {
            let r = rows.get(&l.sku_id)?;
            // Цена на этикетке — всегда текущая цена продажи из карточки, а не цена строки документа: после
            // переоценки этикетка по старому приходу печаталась по старой цене (замечание 87 к b1.6).
            let price = r.price;
            let old_price = (revalue
                && l.new_price.is_some_and(|n| n < l.sale_price && n == r.price)
                && !l
                    .reason_id
                    .is_some_and(|r| price_error.get(&r).copied().unwrap_or(false)))
            .then_some(l.sale_price);
            // Не из переоценки — «было» по последней уценке товара (`label_rows`).
            let old_price = if revalue { old_price } else { r.old_price };
            Some(LabelItem {
                price,
                old_price,
                qty: l.qty,
                ..r.clone()
            })
        })
        .collect())
}

/// Этикетки выбранных размеров без документа (поштучно, сканером — макет LabelsFree): текущая цена, одна штука.
/// `by_stock` — этикеток столько, сколько размера на складе (1–999), а не по одной (замечание 22 к b1.3).
pub async fn labels_of(db: &Db, ctx: &Ctx, sku_ids: &[Uuid], by_stock: bool) -> AppResult<Vec<LabelItem>> {
    if sku_ids.len() > 500 {
        return Err(AppError::Validation(i18n::tr("labels-max").into()));
    }
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = label_rows(&mut tx, store, sku_ids).await?;
    let stock: HashMap<Uuid, i32> = if by_stock {
        ledger::balances(&mut tx, store, sku_ids)
            .await?
            .into_iter()
            .map(|b| (b.sku_id, b.qty))
            .collect()
    } else {
        HashMap::new()
    };
    tx.commit().await?;
    Ok(sku_ids
        .iter()
        .filter_map(|id| rows.get(id).cloned())
        .map(|mut l| {
            if let Some(q) = stock.get(&l.sku_id) {
                l.qty = (*q).clamp(1, 999);
            }
            l
        })
        .collect())
}

/// Данные этикеток по размерам: товар, штрихкод, место, текущая цена, размеры товара в наличии (ADR-0025).
async fn label_rows(conn: &mut sqlx::PgConnection, store: Uuid, ids: &[Uuid]) -> AppResult<HashMap<Uuid, LabelItem>> {
    let rows = module_catalog::label_rows(conn, ids).await?;
    let products: Vec<Uuid> = rows.iter().map(|r| r.product_id).collect();
    // «Было» на этикетке «Акция» — у товара, последнее изменение цены которого — уценка переоценкой (не «ошибка в
    // цене») и цена с тех пор не менялась: где бы ни печатали этикетку (замечание 128 к b1.6, ADR-0023 п. 3).
    let markdown: HashMap<Uuid, i64> = ledger::last_prices(conn, &products, PRICE_ERROR)
        .await?
        .into_iter()
        .filter(|p| p.source_type == "revalue" && p.old_price > p.new_price && !p.price_error)
        .map(|p| (p.product_id, p.old_price))
        .collect();
    let mut sizes: HashMap<Uuid, Vec<LabelSize>> = HashMap::new();
    for z in ledger::product_sizes(conn, store, &products).await? {
        sizes.entry(z.product_id).or_default().push(LabelSize {
            label: z.label,
            in_stock: z.in_stock,
        });
    }
    Ok(rows
        .into_iter()
        .map(|r| {
            (
                r.sku_id,
                LabelItem {
                    sku_id: r.sku_id,
                    product_id: r.product_id,
                    color: r.color,
                    season: r.season,
                    sizes: sizes.get(&r.product_id).cloned().unwrap_or_default(),
                    name: r.name,
                    article: r.article,
                    factory_article: r.factory_article,
                    size_label: r.size_label,
                    barcode: r.barcode,
                    location_code: r.location_code,
                    material: r.material,
                    brand: r.brand,
                    price: r.sale_price,
                    old_price: markdown.get(&r.product_id).copied().filter(|old| *old > r.sale_price),
                    qty: 1,
                },
            )
        })
        .collect())
}

/// Поля этикеток (ADR-0025); ключ настроек магазина — по магазину.
const LABEL_FIELDS: [&str; 13] = [
    "shop", "name", "sku", "factory", "color", "mat", "maker", "season", "size", "price", "range", "place", "code",
];

/// Поля вместе с «Ценой» (ADR-0049); до b1.14 цена полем не была — прежний набор лежит под [`old_settings_key`].
fn settings_key(store: Uuid) -> String {
    format!("labels.fields.price:{store}")
}

fn old_settings_key(store: Uuid) -> String {
    format!("labels.fields:{store}")
}

/// Запомненные поля; набор до b1.14 дополняется «Ценой» — кроме видов, где цены не было («На коробку», «Мини»).
async fn stored_fields(conn: &mut sqlx::PgConnection, store: Uuid) -> AppResult<Vec<LabelFields>> {
    if let Some(v) = module_core::settings::get(conn, &settings_key(store)).await? {
        return Ok(serde_json::from_value(v).unwrap_or_default());
    }
    let old = module_core::settings::get(conn, &old_settings_key(store)).await?;
    let mut all: Vec<LabelFields> = old.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
    for f in all.iter_mut().filter(|f| f.kind != "box" && f.kind != "mini") {
        f.fields.push("price".to_owned());
    }
    Ok(all)
}

/// Поля этикеток, запомненные для магазина: только виды, у которых их меняли; остальные — по умолчанию вида.
pub async fn label_fields(db: &Db, ctx: &Ctx) -> AppResult<Vec<LabelFields>> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let all = stored_fields(&mut tx, store).await?;
    tx.commit().await?;
    Ok(all)
}

/// Запомнить поля вида для магазина (ADR-0025 п. 5).
pub async fn save_label_fields(db: &Db, ctx: &Ctx, f: &LabelFields) -> AppResult<Vec<LabelFields>> {
    if !module_core::settings::LABEL_KINDS.contains(&f.kind.as_str()) {
        return Err(AppError::Validation(i18n::tr("label-kind-unknown").into()));
    }
    if let Some(bad) = f.fields.iter().find(|x| !LABEL_FIELDS.contains(&x.as_str())) {
        return Err(AppError::Validation(i18n::t!("label-field-unknown", bad = bad)));
    }
    let store = ctx.device()?.store_id;
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let mut all = stored_fields(&mut tx, store).await?;
    let mut fields: Vec<String> = LABEL_FIELDS
        .iter()
        .filter(|x| f.fields.iter().any(|y| y == *x))
        .map(|x| (*x).to_owned())
        .collect();
    fields.dedup();
    let was = all
        .iter()
        .find(|x| x.kind == f.kind)
        .map(|x| x.fields.clone())
        .unwrap_or_default();
    let shown = |l: &[String]| (!l.is_empty()).then(|| l.join(", "));
    let changes: Vec<module_core::audit::Change> =
        module_core::audit::Change::new("label_fields", shown(&was), shown(&fields))
            .map(|c| c.of(&f.kind))
            .into_iter()
            .collect();
    match all.iter_mut().find(|x| x.kind == f.kind) {
        Some(x) => x.fields = fields,
        None => all.push(LabelFields {
            kind: f.kind.clone(),
            fields,
        }),
    }
    let value = serde_json::to_value(&all).map_err(|e| AppError::Internal(e.to_string()))?;
    module_core::settings::put(&mut tx, ctx.tenant_id, &settings_key(store), &value, by).await?;
    module_core::audit::setting(&mut tx, ctx, "labels", changes).await?;
    tx.commit().await?;
    Ok(all)
}

/// «Этикетки напечатаны» у прихода или переоценки; печать пишется в аудит.
pub async fn mark_labels_printed(db: &Db, ctx: &Ctx, id: Uuid, p: &LabelsPrinted) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let t = docs::lock(&mut tx, id)
        .await?
        .and_then(|h| DocType::from_code(&h.doc_type))
        .filter(|t| *t != DocType::Writeoff)
        .ok_or(AppError::NotFound)?;
    let h = docs::lock(&mut tx, id)
        .await?
        .filter(|h| h.doc_type == t.code() && Some(h.store_id) == ctx.store_id)
        .ok_or(AppError::NotFound)?;
    if h.status != "posted" {
        return Err(AppError::Validation(i18n::tr("labels-after-posting").into()));
    }
    let printer = p.printer.as_deref().map(str::trim).filter(|x| !x.is_empty());
    let printer: Option<String> = printer.map(|x| x.chars().take(100).collect());
    docs::set_labels_printed(&mut tx, id, now_micros()).await?;
    record(
        &mut tx,
        ctx,
        id,
        Action::Print,
        Confirmed::None,
        serde_json::json!({ "labels": p.count, "printer": printer }),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
