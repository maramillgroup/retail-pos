//! «На проверке» (ТЗ §7.1; ADR-0052): расхождения частичных инвентаризаций ждут решения руководителя. Программа
//! сама ничего не списывает.

use module_core::audit;
use std::collections::{BTreeMap, HashMap};

use chrono::Utc;
use contracts::Permission;
use contracts::inventory::{DocLink, InventoryBlock, InventoryReviewConfirm, InventoryReviewList, InventoryReviewRow};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use super::calc::Regrade;
use super::posting::{Short, adjust, write_off};
use super::{by_sku, confirmed, decides, len32, note, person, sees_cost};
use crate::repo::inventory::{self as r, Review};
use crate::repo::ledger as reg;
use crate::services::drafts::now_micros;

pub async fn list(db: &Db, ctx: &Ctx) -> AppResult<InventoryReviewList> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let v = list_in(&mut tx, ctx, store).await?;
    tx.commit().await?;
    Ok(v)
}

async fn list_in(conn: &mut PgConnection, ctx: &Ctx, store: Uuid) -> AppResult<InventoryReviewList> {
    let mut found = r::open_reviews(&mut *conn, store, None).await?;
    found.retain(|x| decides(ctx, x.created_by));
    let rows = rows(&mut *conn, ctx, store, found).await?;
    Ok(InventoryReviewList {
        blocked: blocked(conn, store).await?,
        count: len32(rows.len()),
        overdue: len32(rows.iter().filter(|x| x.overdue).count()),
        rows,
    })
}

/// Строки одного товара — пометка в карточке товара.
pub async fn of_product(
    conn: &mut PgConnection,
    ctx: &Ctx,
    store: Uuid,
    product: Uuid,
) -> AppResult<Vec<InventoryReviewRow>> {
    let found = r::open_reviews(&mut *conn, store, Some(product)).await?;
    rows(conn, ctx, store, found).await
}

async fn rows(
    conn: &mut PgConnection,
    ctx: &Ctx,
    store: Uuid,
    found: Vec<Review>,
) -> AppResult<Vec<InventoryReviewRow>> {
    let ids: Vec<Uuid> = found
        .iter()
        .flat_map(|x| [Some(x.sku_id), x.pair_sku_id])
        .flatten()
        .collect();
    let infos = by_sku(r::skus(conn, store, &ids).await?);
    let see_cost = sees_cost(ctx);
    let now = Utc::now();
    Ok(found
        .into_iter()
        .filter_map(|x| {
            let i = infos.get(&x.sku_id)?;
            Some(InventoryReviewRow {
                id: x.id,
                kind: x.kind,
                sku_id: x.sku_id,
                product_id: i.product_id,
                name: i.name.clone(),
                article: i.article.clone(),
                size_label: i.size_label.clone(),
                pair_size: x
                    .pair_sku_id
                    .and_then(|p| infos.get(&p))
                    .and_then(|p| p.size_label.clone()),
                unit_code: i.unit_code.clone(),
                place_code: x.place_code,
                qty_book: x.qty_book,
                qty_fact: x.qty_fact,
                qty_diff: x.qty_diff,
                cost_diff: see_cost.then_some(x.cost_diff),
                due_at: x.due_at.to_rfc3339(),
                overdue: x.due_at < now,
                inventory_id: x.document_id,
                inventory_number: x.number,
                counted_by: person(&x.first_name, &x.last_name),
            })
        })
        .collect())
}

/// Идёт счёт: он сравнивается с остатком на «Место готово», и решение посреди него списало бы товар второй раз.
async fn blocked(conn: &mut PgConnection, store: Uuid) -> AppResult<Option<InventoryBlock>> {
    Ok(r::counting(conn, store).await?.map(|(id, number)| InventoryBlock {
        message: i18n::t!("inventory-review-running", n = contracts::numbering::text(number)),
        document: Some(DocLink { id, number }),
    }))
}

/// Выбранные строки под блокировкой, по инвентаризациям. Хоть одну уже решили — список показывают заново.
async fn chosen(
    conn: &mut PgConnection,
    ctx: &Ctx,
    store: Uuid,
    ids: &[Uuid],
) -> AppResult<BTreeMap<(i32, Uuid), Vec<Review>>> {
    r::lock_reviews(&mut *conn, store).await?;
    let mut groups: BTreeMap<(i32, Uuid), Vec<Review>> = BTreeMap::new();
    let mut picked = 0;
    for x in r::open_reviews(conn, store, None).await? {
        if ids.contains(&x.id) {
            crate::services::must(ctx, Permission::StockInventoryPost, x.created_by)?;
            picked += 1;
            groups.entry((x.number, x.document_id)).or_default().push(x);
        }
    }
    if picked == 0 || picked != ids.len() {
        return Err(AppError::Conflict(i18n::tr("inventory-review-changed").to_owned()));
    }
    Ok(groups)
}

/// Какие товары подтвердили или отклонили: числилось и посчитано.
async fn review_items(conn: &mut PgConnection, event: &str, found: &[Review]) -> AppResult<serde_json::Value> {
    let skus: Vec<Uuid> = found.iter().map(|x| x.sku_id).collect();
    let infos = module_catalog::sku_infos(conn, &skus).await?;
    let changes: Vec<audit::Change> = found
        .iter()
        .filter_map(|x| {
            let i = infos.iter().find(|i| i.sku_id == x.sku_id)?;
            let c = audit::Change::new("counted", Some(x.qty_book.to_string()), Some(x.qty_fact.to_string()))?;
            Some(c.of(&crate::services::goods_name(&i.name, i.size_label.as_deref())))
        })
        .collect();
    Ok(serde_json::json!({ "event": event, "changes": changes }))
}

/// «Отклонить» (замечание 542, ADR-0085): расхождение снято, остаток прежний, кто отклонил — в истории инвентаризации.
/// Остаток не меняется, поэтому идущий счёт не мешает.
pub async fn reject(db: &Db, ctx: &Ctx, input: &InventoryReviewConfirm) -> AppResult<InventoryReviewList> {
    let by = confirmed(db, ctx, input.confirmation.as_ref()).await?;
    let store = ctx.device()?.store_id;
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    r::lock_store(&mut tx, store).await?;
    let at = now_micros();
    for ((_, doc), found) in chosen(&mut tx, ctx, store, &input.ids).await? {
        let ids: Vec<Uuid> = found.iter().map(|x| x.id).collect();
        r::close_reviews(&mut tx, &ids, "rejected", user, at, None).await?;
        let text = i18n::t!("inventory-audit-reviews-rejected", n = found.len());
        let detail = review_items(&mut tx, "review_reject", &found).await?;
        note(&mut tx, ctx, doc, by, &text, detail).await?;
    }
    let v = list_in(&mut tx, ctx, store).await?;
    tx.commit().await?;
    Ok(v)
}

/// «Подтвердить выбранные»: недостача — списание, излишек — приход по себестоимости, пересортица — зачёт. Проданное
/// после счёта повторно не списывается: недостача и пересортица не больше остатка.
pub async fn confirm(db: &Db, ctx: &Ctx, input: &InventoryReviewConfirm) -> AppResult<InventoryReviewList> {
    let by = confirmed(db, ctx, input.confirmation.as_ref()).await?;
    let store = ctx.device()?.store_id;
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    r::lock_store(&mut tx, store).await?;
    if let Some(b) = blocked(&mut tx, store).await? {
        return Err(AppError::Conflict(b.message));
    }
    let groups = chosen(&mut tx, ctx, store, &input.ids).await?;
    let skus: Vec<Uuid> = groups.values().flatten().map(|x| x.sku_id).collect();
    let mut left: HashMap<Uuid, i32> = reg::balances(&mut tx, store, &skus)
        .await?
        .into_iter()
        .map(|b| (b.sku_id, b.qty))
        .collect();
    let mut take = |sku: Uuid, qty: i32| {
        let have = left.entry(sku).or_insert(0);
        let q = qty.min((*have).max(0));
        *have -= q;
        q
    };
    let at = now_micros();
    for ((_, doc), found) in groups {
        let d = r::doc(&mut tx, doc, true).await?.ok_or(AppError::NotFound)?;
        let (mut short, mut surpluses, mut regrades) = (Vec::new(), Vec::new(), Vec::new());
        let (mut by_writeoff, mut by_doc, mut empty) = (Vec::new(), Vec::new(), Vec::new());
        let mut places = HashMap::new();
        for x in &found {
            places.insert(x.sku_id, x.location_id);
            if let Some(p) = x.pair_sku_id {
                places.entry(p).or_insert(x.location_id);
            }
            match (x.kind.as_str(), x.pair_sku_id) {
                ("shortage", _) => {
                    let qty = take(x.sku_id, x.qty_diff.abs());
                    if qty == 0 {
                        empty.push(x.id);
                        continue;
                    }
                    by_writeoff.push(x.id);
                    short.push(Short {
                        sku: x.sku_id,
                        qty,
                        location: x.location_id,
                    });
                }
                ("regrade", Some(to)) => {
                    let qty = take(x.sku_id, x.qty_diff);
                    if qty == 0 {
                        empty.push(x.id);
                        continue;
                    }
                    by_doc.push(x.id);
                    regrades.push(Regrade {
                        from: x.sku_id,
                        to,
                        qty,
                    });
                }
                _ => {
                    by_doc.push(x.id);
                    surpluses.push((x.sku_id, x.qty_diff));
                }
            }
        }
        let writeoff = write_off(&mut tx, ctx, &d, &short, by, at).await?;
        adjust(&mut tx, ctx, &d, &surpluses, &regrades, &places, at).await?;
        r::close_reviews(&mut tx, &by_writeoff, "confirmed", user, at, writeoff.map(|w| w.id)).await?;
        r::close_reviews(&mut tx, &by_doc, "confirmed", user, at, Some(d.id)).await?;
        r::close_reviews(&mut tx, &empty, "confirmed", user, at, None).await?;
        let text = i18n::t!("inventory-audit-reviews", n = found.len());
        let detail = review_items(&mut tx, "review_confirm", &found).await?;
        note(&mut tx, ctx, d.id, by, &text, detail).await?;
    }
    let v = list_in(&mut tx, ctx, store).await?;
    tx.commit().await?;
    Ok(v)
}
