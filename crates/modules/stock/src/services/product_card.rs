//! Карточка товара (макет Product, ТЗ 9.4, ADR-0027): данные каталога, остатки и продажи по размерам, закупочная
//! и наценка по праву, история товара; правка карточки — с PIN при смене цены продажи.

use std::collections::{BTreeMap, HashMap};

use chrono::{DateTime, Utc};
use contracts::Permission;
use contracts::stock::{ProductBatchView, ProductEditInput, ProductEvent, ProductScreen, ProductSizeView};
use domain::{Currency, Money};
use module_core::audit::Confirmed;
use platform::{AppError, AppResult, Ctx, Db};
use uuid::Uuid;

use super::drafts::{author, markup_bp};
use crate::repo::{ledger, products as r};

/// Событий в карточке; остальные — в панели «История товара».
const LAST_EVENTS: usize = 5;

pub async fn screen(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<ProductScreen> {
    let store = ctx.device()?.store_id;
    let card = module_catalog::product_card(db, ctx, id).await?;
    let see_cost = ctx.granted.has(Permission::StockProductsViewCost);
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let sizes = r::sizes_of(&mut tx, store, id).await?;
    let batches = if see_cost {
        r::batches_of(&mut tx, store, id).await?
    } else {
        Vec::new()
    };
    let avg_cost = if see_cost {
        ledger::avg_costs(&mut tx, store, &[id]).await?.get(&id).copied()
    } else {
        None
    };
    let places = r::places_of(&mut tx, store, id).await?;
    let events = events(&mut tx, store, id, &sizes).await?;
    let reviews = super::inventory::product_reviews(&mut tx, ctx, store, id).await?;
    tx.commit().await?;

    // Продажа без остатка уводит размер в минус: он виден, и итог считается с ним (замечание 436).
    let qty: i32 = sizes.iter().map(|s| s.qty).sum();
    // Последняя партия без закупочной цены — «закупка не указана», наценки нет (ADR-0028 п. 4).
    let cost_unknown = batches.first().is_some_and(|b| !b.cost_known);
    let last_cost = batches.first().filter(|b| b.cost_known).map(|b| b.unit_cost);
    let labels: Vec<&str> = sizes.iter().filter_map(|s| s.label.as_deref()).collect();
    let sizes_text = match labels.as_slice() {
        [] => String::new(),
        [one] => (*one).to_owned(),
        [first, .., last] => format!("{first}–{last}"),
    };
    let places = if places.is_empty() {
        card.location_code.clone().into_iter().collect()
    } else {
        places
    };
    let history_count = i32::try_from(events.len()).unwrap_or(i32::MAX);
    Ok(ProductScreen {
        reviews,
        amount: card.sale_price * i64::from(qty),
        markup: last_cost.map(|c| card.sale_price - c),
        markup_bp: last_cost.and_then(|c| markup_bp(card.sale_price, c)),
        last_cost,
        cost_unknown,
        avg_cost,
        in_stock: sizes.iter().any(|s| s.qty > 0),
        qty,
        sizes_text,
        places,
        sizes: sizes
            .into_iter()
            .map(|s| ProductSizeView {
                sku_id: s.sku_id,
                size_value_id: s.size_value_id,
                label: s.label,
                barcode: s.barcode,
                qty: s.qty,
                sold_30: s.sold_30.max(0),
                reserved: s.reserved,
                removable: !s.used,
                location_id: s.location_id,
            })
            .collect(),
        batches: batches
            .into_iter()
            .map(|b| ProductBatchView {
                doc_id: b.doc_id,
                number: b.number,
                unit_cost: b.unit_cost,
                qty: b.qty,
                cost_known: b.cost_known,
            })
            .collect(),
        history: events.into_iter().take(LAST_EVENTS).collect(),
        history_count,
        card,
    })
}

/// Вся история товара — новые сверху.
pub async fn history(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<Vec<ProductEvent>> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let sizes = r::sizes_of(&mut tx, store, id).await?;
    if sizes.is_empty() {
        return Err(AppError::NotFound);
    }
    let events = events(&mut tx, store, id, &sizes).await?;
    tx.commit().await?;
    Ok(events)
}

/// Правка карточки (ADR-0027): цена продажи меняется с подтверждением PIN или бейджем, как проведение
/// переоценки; размер убирается только без движений; единицу меняет только владелец.
pub async fn edit(db: &Db, ctx: &Ctx, id: Uuid, input: &ProductEditInput) -> AppResult<ProductScreen> {
    let store = ctx.device()?.store_id;
    let by = ctx.user()?;
    let now = Utc::now();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let (old_price, _) = module_catalog::price_and_version(&mut tx, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let card = module_catalog::product_card(db, ctx, id).await?;
    let card_unit = card.unit_code.clone();
    let owner = module_auth::is_owner(&mut tx, by).await?;
    let sizes = r::sizes_of(&mut tx, store, id).await?;
    // Товар с приходами или продажами: категория — только с той же размерной сеткой, иначе размеры потеряют смысл
    // (замечание 91 к b1.6, ADR-0035).
    if input.category_id != card.category_id && sizes.iter().any(|s| s.used) {
        let old = module_catalog::category_scale(&mut tx, card.category_id)
            .await?
            .flatten();
        let new = module_catalog::category_scale(&mut tx, input.category_id)
            .await?
            .ok_or_else(|| AppError::Validation(i18n::tr("category-not-found").into()))?;
        if new != old {
            return Err(AppError::Validation(i18n::tr("category-change-locked").into()));
        }
    }
    tx.commit().await?;

    let unit_code = input.unit_code.clone().filter(|u| *u != card_unit);
    if unit_code.is_some() && !owner {
        return Err(AppError::Validation(i18n::tr("unit-owner-only").into()));
    }
    for sku in &input.remove_skus {
        let s = sizes
            .iter()
            .find(|s| s.sku_id == *sku)
            .ok_or_else(|| AppError::Validation(i18n::tr("product-size-not-found").into()))?;
        if s.used {
            return Err(AppError::Validation(i18n::t!(
                "size-remove-locked",
                size = s.label.as_deref().unwrap_or("")
            )));
        }
    }
    // Смена цены — с подтверждением, как проведение переоценки (ADR-0027 п. 1); до транзакции правки,
    // чтобы счётчик неверных PIN сохранился.
    let price_changed = input.sale_price != old_price;
    let confirmed = if price_changed {
        module_auth::confirm(db, ctx, Permission::StockRevaluePost, input.confirmation.as_ref(), now).await?
    } else {
        Confirmed::None
    };

    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if let Some(loc) = input.location_id {
        module_catalog::check_location(&mut tx, store, loc).await?;
    }
    let code = module_core::tenants::currency(&mut tx, ctx.tenant_id).await?;
    let currency = Currency::new(&code).map_err(|e| AppError::Internal(e.to_string()))?;
    let changed = module_catalog::update_product(
        &mut tx,
        ctx,
        id,
        module_catalog::ProductChange {
            version: input.version,
            name: input.name.clone(),
            article: input.article.clone(),
            factory_article: input.factory_article.clone(),
            category_id: input.category_id,
            type_name: input.type_name.clone(),
            unit_code,
            gender: input.gender.clone(),
            season: input.season.clone(),
            color: input.color.clone(),
            material: input.material.clone(),
            brand: input.brand.clone(),
            country: input.country.clone(),
            attributes: input
                .attributes
                .iter()
                .map(|a| (a.name.clone(), a.value.clone()))
                .collect(),
            description: input.description.clone(),
            photo_file_ids: input.photo_file_ids.clone(),
            add_sizes: input.add_sizes.clone(),
            remove_skus: input.remove_skus.clone(),
            sale_price: Money::new(input.sale_price, currency),
            location_id: input.location_id,
        },
        confirmed,
    )
    .await?;
    if changed.old_price != changed.new_price {
        ledger::insert_price_history(
            &mut tx,
            ledger::PriceChange {
                tenant_id: ctx.tenant_id,
                product_id: id,
                at: now,
                old_price: changed.old_price,
                new_price: changed.new_price,
                source_type: "product_edit",
                source_id: id,
                user_id: by,
            },
        )
        .await?;
        let about =
            serde_json::json!({ "product_id": id, "old": changed.old_price, "new": changed.new_price, "user_id": by });
        module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::PRICE_CHANGED, about).await?;
    }
    tx.commit().await?;
    screen(db, ctx, id).await
}

/// События истории товара — новые сверху: движения по документам, изменения цены, создание и правка карточки.
async fn events(
    conn: &mut sqlx::PgConnection,
    store: Uuid,
    id: Uuid,
    sizes: &[r::SizeRow],
) -> AppResult<Vec<ProductEvent>> {
    let order: Vec<&str> = sizes.iter().filter_map(|s| s.label.as_deref()).collect();
    let mut out: Vec<(DateTime<Utc>, ProductEvent)> = Vec::new();

    // Каждое проведение и каждая отмена — своё событие (замечание 437): размеры диапазоном, количество суммой.
    let mut docs: BTreeMap<(DateTime<Utc>, Uuid, bool), Vec<r::MoveEvent>> = BTreeMap::new();
    let mut unpost_reasons: HashMap<(DateTime<Utc>, Uuid), String> = HashMap::new();
    for r::DocMove { event: m, comment } in r::move_events(conn, store, id).await? {
        if let Some(c) = comment {
            unpost_reasons.insert((m.at, m.doc_id), c);
        }
        docs.entry((m.at, m.doc_id, m.is_reversal)).or_default().push(m);
    }
    // Продажи и возвраты на кассе — по чеку (замечание 273).
    for m in r::check_events(conn, store, id).await? {
        docs.entry((m.at, m.doc_id, false)).or_default().push(m);
    }
    for ((at, doc_id, reversal), list) in docs {
        let Some(first) = list.first() else { continue };
        let labels: Vec<&str> = list.iter().filter_map(|m| m.label.as_deref()).collect();
        let mut reasons: Vec<String> = list
            .iter()
            .filter_map(|m| m.reasons.clone())
            .flat_map(|r| r.split(", ").map(str::to_owned).collect::<Vec<_>>())
            .collect();
        reasons.sort();
        reasons.dedup();
        let title = doc_title(&first.doc_type);
        out.push((
            at,
            ProductEvent {
                at: at.to_rfc3339(),
                kind: if reversal {
                    "unpost".into()
                } else {
                    first.doc_type.clone()
                },
                // Причина списания — в названии события с заглавной («Списание · Брак»), а не в «Комментарии»
                // (замечание 22 к b1.5; ADR-0018 п. 2).
                title: if reversal {
                    i18n::tr("history-unposted").into()
                } else if reasons.is_empty() {
                    title.into()
                } else {
                    format!(
                        "{title} · {}",
                        reasons.iter().map(|r| capital(r)).collect::<Vec<_>>().join(", ")
                    )
                },
                doc_id: Some(doc_id),
                doc_type: Some(first.doc_type.clone()),
                document: Some(format!("{title} № {}", contracts::numbering::text(first.number))),
                sizes: size_range(&order, &labels),
                qty: Some(list.iter().map(|m| m.qty).sum()),
                author: author(first.first_name.clone(), first.last_name.clone()),
                comment: unpost_reasons.remove(&(at, doc_id)),
                old_price: None,
                new_price: None,
            },
        ));
    }

    for p in r::price_events(conn, id).await? {
        let revalue = p.source_type == "revalue";
        out.push((
            p.at,
            ProductEvent {
                at: p.at.to_rfc3339(),
                kind: match (revalue, p.is_reversal) {
                    (true, true) => "unpost".into(),
                    (true, false) => "revalue".into(),
                    _ => "price".into(),
                },
                title: if revalue && p.is_reversal {
                    i18n::tr("history-unposted").into()
                } else if revalue {
                    i18n::tr("doc-revaluation").into()
                } else {
                    i18n::tr("history-price-changed").into()
                },
                doc_id: p.doc_id,
                document: match (p.doc_type.as_deref(), p.number) {
                    (Some(t), Some(n)) => Some(format!("{} № {}", doc_title(t), contracts::numbering::text(n))),
                    _ => None,
                },
                doc_type: p.doc_type,
                sizes: String::new(),
                qty: None,
                author: author(p.first_name, p.last_name),
                comment: p.comment,
                old_price: Some(p.old_price),
                new_price: Some(p.new_price),
            },
        ));
    }

    for u in r::quiet_revalue_unposts(conn, store, id).await? {
        out.push((
            u.at,
            ProductEvent {
                at: u.at.to_rfc3339(),
                kind: "unpost".into(),
                title: i18n::tr("history-unposted").into(),
                doc_id: Some(u.doc_id),
                doc_type: Some("revalue".into()),
                document: u
                    .number
                    .map(|n| format!("{} № {}", i18n::tr("doc-revaluation"), contracts::numbering::text(n))),
                sizes: String::new(),
                qty: None,
                author: author(u.first_name, u.last_name),
                comment: u.comment,
                old_price: None,
                new_price: None,
            },
        ));
    }

    for c in r::card_events(conn, id).await? {
        let created = c.action == "create";
        let comment = c.diff.as_ref().and_then(|d| {
            let added = d.get("added_sizes").and_then(serde_json::Value::as_i64).unwrap_or(0);
            let removed = d.get("removed_sizes").and_then(serde_json::Value::as_i64).unwrap_or(0);
            let parts: Vec<String> = [
                (added, i18n::tr("audit-sizes-added")),
                (removed, i18n::tr("audit-sizes-removed")),
            ]
            .iter()
            .filter(|(n, _)| *n > 0)
            .map(|(n, t)| format!("{t}: {n}"))
            .collect();
            // Смена места размера или всех размеров — «Место размера 38: A1 → A2» (замечание 233).
            let place = d.get("place").and_then(serde_json::Value::as_str).map(str::to_owned);
            // Какие поля карточки изменились — «изменено: название, цвет» (замечание 299).
            let fields: Vec<String> = d
                .get("changed")
                .and_then(serde_json::Value::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(serde_json::Value::as_str)
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default();
            let fields = (!fields.is_empty()).then(|| i18n::t!("audit-changed", list = fields.join(", ")));
            // Размер, убранный программой, — какой и почему (замечание 320), словами для сотрудника, а не
            // служебной записью журнала (замечание 403).
            let removed_size =
                d.get("removed_sku_id")
                    .map(|_| match d.get("size").and_then(serde_json::Value::as_str) {
                        Some(z) => i18n::t!("audit-size-removed", z = z),
                        None => i18n::tr("audit-size-removed-none").to_owned(),
                    });
            let parts: Vec<String> = fields
                .into_iter()
                .chain(parts)
                .chain(place)
                .chain(removed_size)
                .collect();
            (!created && !parts.is_empty()).then(|| parts.join(", "))
        });
        // Комментарий изменения без сотрудника — служебный, в историю не выводится (замечание 403).
        let comment = comment.or_else(|| c.comment.clone().filter(|_| !created && !c.system));
        out.push((
            c.at,
            ProductEvent {
                at: c.at.to_rfc3339(),
                kind: if created { "created".into() } else { "edited".into() },
                title: if created {
                    i18n::tr("history-product-created").into()
                } else {
                    i18n::tr("history-product-changed").into()
                },
                doc_id: None,
                doc_type: None,
                document: None,
                sizes: String::new(),
                qty: None,
                author: if c.system {
                    i18n::tr("system-user").into()
                } else {
                    author(c.first_name, c.last_name)
                },
                comment,
                old_price: None,
                new_price: None,
            },
        ));
    }
    out.sort_by_key(|e| std::cmp::Reverse(e.0));
    Ok(out.into_iter().map(|(_, e)| e).collect())
}

fn doc_title(doc_type: &str) -> &'static str {
    match doc_type {
        "receipt" => i18n::tr("doc-receipt"),
        "writeoff" => i18n::tr("doc-writeoff"),
        "revalue" => i18n::tr("doc-revaluation"),
        "inventory" => i18n::tr("doc-inventory"),
        "pos_sale" => i18n::tr("doc-sale"),
        "pos_return" => i18n::tr("doc-return"),
        _ => i18n::tr("document"),
    }
}

/// Размеры события: подряд идущие (по сетке товара) три и больше — «36–39», иначе через запятую.
fn size_range(order: &[&str], labels: &[&str]) -> String {
    let mut pos: Vec<usize> = labels
        .iter()
        .filter_map(|l| order.iter().position(|o| o == l))
        .collect();
    pos.sort_unstable();
    pos.dedup();
    let names: Vec<&str> = pos.iter().filter_map(|p| order.get(*p).copied()).collect();
    let consecutive = pos.windows(2).all(|w| w[1] == w[0] + 1);
    match names.as_slice() {
        [] => String::new(),
        [first, .., last] if names.len() >= 3 && consecutive => format!("{first}–{last}"),
        _ => names.join(", "),
    }
}

/// Название из справочника — с заглавной буквы: «брак» → «Брак».
fn capital(s: &str) -> String {
    let mut c = s.chars();
    c.next()
        .map(|f| f.to_uppercase().chain(c).collect())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_three_in_a_row_become_a_range() {
        let order = ["36", "37", "38", "39", "40"];
        assert_eq!(size_range(&order, &["37", "36", "38", "39"]), "36–39");
        assert_eq!(size_range(&order, &["36", "38"]), "36, 38");
        assert_eq!(size_range(&order, &["36", "37"]), "36, 37");
        assert_eq!(size_range(&order, &["36", "38", "39"]), "36, 38, 39");
        assert_eq!(size_range(&order, &["38"]), "38");
        assert_eq!(size_range(&order, &[]), "");
    }
}
