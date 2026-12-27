//! Список товаров магазина (макет Products, ТЗ 9.4, ADR-0026): фильтры, «Заканчивается», «Без продаж» и итоги
//! считаются здесь, а не в интерфейсе.

use std::collections::{BTreeMap, HashMap};

use chrono::{Duration, NaiveDate, Utc};
use contracts::stock::{
    ProductFilter, ProductList, ProductRow, ProductSizeQty, ProductTotals, QtyByUnit, SelectionInput,
};
use contracts::{Many, Permission};
use platform::{AppError, AppResult, Ctx, Db};
use serde::Deserialize;
use uuid::Uuid;

use super::drafts::markup_bp;
use crate::repo::ledger::last_costs;
use crate::repo::products as r;

/// «Заканчивается»: всего 1–2 пары (штуки) в наличии; порог — настройкой на вехе В8 (ADR-0026 п. 4).
pub const LOW_STOCK: i32 = 2;

#[derive(Deserialize)]
struct Size {
    sku_id: Uuid,
    label: Option<String>,
    qty: i32,
}

pub async fn list(db: &Db, ctx: &Ctx, f: &ProductFilter) -> AppResult<ProductList> {
    if let Some(d) = f.idle_days
        && d <= 0
    {
        return Err(AppError::Validation(i18n::tr("days-without-sales").into()));
    }
    if let (Some(from), Some(to)) = (f.price_from, f.price_to)
        && from > to
    {
        return Err(AppError::Validation(i18n::tr("price-from-above-to").into()));
    }
    let wanted: Vec<&str> = f.size.iter().map(String::as_str).collect();
    let store = ctx.device()?.store_id;
    let q = f.q.as_deref().map(str::trim).filter(|q| !q.is_empty());
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let mut found = r::list(&mut tx, store, q, q, q.and_then(platform::text::place_code).as_deref()).await?;
    // Набрано не в той раскладке (замечание 608).
    if found.is_empty()
        && let Some(other) = q.and_then(platform::text::other_layout)
    {
        let place = platform::text::place_code(&other);
        found = r::list(&mut tx, store, Some(&other), Some(&other), place.as_deref()).await?;
    }
    let sold = r::sold_30(&mut tx, store).await?;
    let costs = if ctx.granted.has(Permission::StockProductsViewCost) {
        let ids: Vec<Uuid> = found.iter().map(|p| p.id).collect();
        last_costs(&mut tx, store, &ids).await?
    } else {
        HashMap::new()
    };
    tx.commit().await?;

    let today = Utc::now().date_naive();
    let mut sizes_seen: Vec<String> = Vec::new();
    let mut rows = Vec::new();
    for p in found {
        let sizes: Vec<Size> = serde_json::from_value(p.sizes).map_err(|e| AppError::Internal(e.to_string()))?;
        for s in &sizes {
            if let Some(l) = &s.label
                && !sizes_seen.contains(l)
            {
                sizes_seen.push(l.clone());
            }
        }
        // Выбраны размеры — количество и сумма только по ним (замечание 49 к b1.2).
        let qty: i32 = sizes
            .iter()
            .filter(|s| wanted.is_empty() || s.label.as_deref().is_some_and(|l| wanted.contains(&l)))
            .map(|s| s.qty)
            .sum();
        // «Наличие» — по размерам, которые есть: минус одного размера не прячет пары другого (замечание 436).
        let on_hand: i32 = sizes.iter().map(|s| s.qty.max(0)).sum();
        let idle_since = p.last_sale.map(|t| t.date_naive()).or(p.first_receipt);
        let kind_ok = (f.category_id.is_empty() && f.type_id.is_empty())
            || f.category_id.iter().any(|c| p.category_id == *c)
            || f.type_id.iter().any(|t| p.type_id == Some(*t));
        let keep = stock_ok(&f.stock, on_hand)
            && kind_ok
            && f.season.allows_code(&p.season)
            && f.gender.allows_code(&p.gender)
            && f.supplier_id.any(|s| p.supplier_id == Some(*s))
            && f.price_from.is_none_or(|v| p.sale_price >= v)
            && f.price_to.is_none_or(|v| p.sale_price <= v)
            && size_ok(&wanted, &f.stock, &sizes)
            && f.idle_days.is_none_or(|d| idle_ok(idle_since, today, d));
        if !keep {
            continue;
        }
        let places = if p.places.is_empty() {
            p.location_code.into_iter().collect()
        } else {
            p.places
        };
        let last_cost = costs.get(&p.id).copied();
        rows.push(ProductRow {
            brand: p.brand.filter(|b| !b.is_empty()),
            supplier: p.supplier,
            sold_30: i32::try_from(sold.get(&p.id).copied().unwrap_or(0)).unwrap_or(0),
            idle_days: idle_since.and_then(|d| i32::try_from((today - d).num_days().max(0)).ok()),
            last_cost,
            markup_bp: last_cost.and_then(|c| markup_bp(p.sale_price, c)),
            product_id: p.id,
            name: p.name,
            article: p.article,
            factory_article: p.factory_article,
            category: p.category,
            product_type: p.product_type,
            season: p.season,
            gender: p.gender,
            unit_code: p.unit_code,
            photo_file_id: p.photo_file_id,
            amount: p.sale_price * i64::from(qty),
            price: p.sale_price,
            qty,
            places,
            sizes: sizes
                .into_iter()
                .map(|s| ProductSizeQty {
                    sku_id: s.sku_id,
                    label: s.label,
                    qty: s.qty,
                })
                .collect(),
        });
    }
    let mut units: BTreeMap<String, i32> = BTreeMap::new();
    for row in &rows {
        *units.entry(row.unit_code.clone()).or_default() += row.qty;
    }
    sizes_seen.sort_by(|a, b| size_key(a).total_cmp(&size_key(b)).then_with(|| a.cmp(b)));
    Ok(ProductList {
        count: i32::try_from(rows.len()).unwrap_or(i32::MAX),
        qty: units
            .into_iter()
            .filter(|(_, q)| *q != 0)
            .map(|(unit_code, qty)| QtyByUnit { unit_code, qty })
            .collect(),
        amount: rows.iter().map(|r| r.amount).sum(),
        sizes: sizes_seen,
        rows,
    })
}

/// Итоги выбранных в списке товаров при тех же фильтрах (выбран размер — по нему; замечание 227): считает сервер.
pub async fn selection_totals(
    db: &Db,
    ctx: &Ctx,
    f: &ProductFilter,
    input: &SelectionInput,
) -> AppResult<ProductTotals> {
    let list = list(db, ctx, f).await?;
    let rows: Vec<&ProductRow> = list.rows.iter().filter(|r| input.ids.contains(&r.product_id)).collect();
    let mut units: BTreeMap<String, i32> = BTreeMap::new();
    for row in &rows {
        *units.entry(row.unit_code.clone()).or_default() += row.qty;
    }
    Ok(ProductTotals {
        count: i32::try_from(rows.len()).unwrap_or(i32::MAX),
        qty: units
            .into_iter()
            .filter(|(_, q)| *q != 0)
            .map(|(unit_code, qty)| QtyByUnit { unit_code, qty })
            .collect(),
        amount: rows.iter().map(|r| r.amount).sum(),
    })
}

/// «Наличие»: `in` — есть остаток, `low` — 1–2, `out` — нет; подходит любое из выбранных.
fn stock_ok(stock: &Many<String>, qty: i32) -> bool {
    stock.any(|s| match s.as_str() {
        "in" => qty > 0,
        "low" => (1..=LOW_STOCK).contains(&qty),
        "out" => qty == 0,
        _ => true,
    })
}

/// «Размер»: любой из выбранных размеров в наличии; при «Наличие: Все» и «Нет в наличии» — такой размер есть у товара.
fn size_ok(wanted: &[&str], stock: &Many<String>, sizes: &[Size]) -> bool {
    if wanted.is_empty() {
        return true;
    }
    let any_stock = stock.is_empty() || stock.has("out");
    sizes
        .iter()
        .any(|s| s.label.as_deref().is_some_and(|l| wanted.contains(&l)) && (any_stock || s.qty > 0))
}

/// Без продаж не меньше `days` дней: с последней продажи, без продаж — с первого прихода (ADR-0026 п. 5).
/// Товар без прихода и продаж (в остатке не был) под фильтр не попадает.
fn idle_ok(since: Option<NaiveDate>, today: NaiveDate, days: i32) -> bool {
    since.is_some_and(|d| d <= today - Duration::days(i64::from(days)))
}

/// Порядок размеров для фильтра: числа по значению («36,5» — между 36 и 37), буквенные — после.
fn size_key(label: &str) -> f64 {
    label.replace(',', ".").parse::<f64>().unwrap_or(f64::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn size(label: &str, qty: i32) -> Size {
        Size {
            sku_id: Uuid::nil(),
            label: Some(label.into()),
            qty,
        }
    }

    fn one(code: &str) -> Many<String> {
        [code.to_owned()].into_iter().collect()
    }

    #[test]
    fn low_stock_is_one_or_two() {
        assert!(!stock_ok(&one("low"), 0));
        assert!(stock_ok(&one("low"), 1));
        assert!(stock_ok(&one("low"), 2));
        assert!(!stock_ok(&one("low"), 3));
        assert!(stock_ok(&one("out"), 0));
        assert!(!stock_ok(&one("in"), 0));
        assert!(stock_ok(&Many::default(), 0));
    }

    #[test]
    fn size_filter_needs_size_in_stock_unless_all() {
        let sizes = [size("37", 0), size("38", 1)];
        assert!(size_ok(&["38"], &one("in"), &sizes));
        assert!(!size_ok(&["37"], &one("in"), &sizes));
        assert!(size_ok(&["37", "38"], &one("in"), &sizes));
        assert!(size_ok(&["37"], &Many::default(), &sizes));
        assert!(!size_ok(&["41"], &Many::default(), &sizes));
        assert!(size_ok(&[], &one("in"), &sizes));
    }

    #[test]
    fn idle_days_count_from_last_sale_or_first_receipt() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 14).unwrap_or_default();
        let day = |m, d| NaiveDate::from_ymd_opt(2026, m, d);
        assert!(idle_ok(day(11, 14), today, 30));
        assert!(!idle_ok(day(11, 15), today, 30));
        assert!(idle_ok(day(10, 15), today, 60));
        assert!(!idle_ok(None, today, 30));
    }

    #[test]
    fn sizes_sort_by_value() {
        let mut s = vec!["40".to_owned(), "36,5".to_owned(), "M".to_owned(), "36".to_owned()];
        s.sort_by(|a, b| size_key(a).total_cmp(&size_key(b)).then_with(|| a.cmp(b)));
        assert_eq!(s, ["36", "36,5", "40", "M"]);
    }
}
