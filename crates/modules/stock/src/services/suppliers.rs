//! Список поставщиков со сводкой приходов магазина (макет Suppliers, ТЗ 9.4, ADR-0016). Реквизиты — из
//! `catalog`, приходы — свои документы; фильтры и итоги считаются здесь, а не в интерфейсе.

use std::collections::HashMap;

use contracts::Permission;
use contracts::stock::{SupplierFilter, SupplierList, SupplierRow};
use platform::{AppResult, Ctx, Db};

use crate::repo::documents as r;

pub async fn list(db: &Db, ctx: &Ctx, f: &SupplierFilter) -> AppResult<SupplierList> {
    let store = ctx.device()?.store_id;
    let see_cost = ctx.granted.has(Permission::StockProductsViewCost);
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let suppliers = module_catalog::suppliers_list(&mut tx).await?;
    let stats: HashMap<_, _> = r::supplier_stats(&mut tx, store)
        .await?
        .into_iter()
        .map(|s| (s.supplier_id, s))
        .collect();
    let goods: HashMap<_, _> = r::supplier_goods(&mut tx, store)
        .await?
        .into_iter()
        .map(|g| (g.supplier_id, g))
        .collect();
    tx.commit().await?;

    let mut cities: Vec<String> = suppliers.iter().filter_map(|s| s.city.clone()).collect();
    cities.sort();
    cities.dedup();
    let q = f.q.as_deref().map(str::trim).filter(|q| !q.is_empty());
    let city = f.city.as_deref().map(str::trim).filter(|c| !c.is_empty());
    let rows: Vec<SupplierRow> = suppliers
        .into_iter()
        .map(|s| {
            let st = stats.get(&s.id);
            let g = goods.get(&s.id);
            SupplierRow {
                receipts: st.map_or(0, |x| i32::try_from(x.receipts).unwrap_or(i32::MAX)),
                year_cost: see_cost.then(|| st.map_or(0, |x| x.year_cost)),
                last_receipt: st.and_then(|x| x.last_date).map(|d| d.to_string()),
                stock_qty: g.map_or(0, |x| i32::try_from(x.qty_left).unwrap_or(i32::MAX)),
                sold_percent: g.and_then(|x| percent(x.sold, x.qty_in)),
                supplier: s,
            }
        })
        .filter(|row| {
            let s = &row.supplier;
            let text_ok = q.is_none_or(|q| {
                let fields = [
                    Some(&s.name),
                    s.tax_id.as_ref(),
                    s.contact_name.as_ref(),
                    s.phone.as_ref(),
                ]
                .into_iter()
                .flatten()
                .map(String::as_str);
                platform::text::matches_words(fields, q)
            });
            let city_ok = city.is_none_or(|c| s.city.as_deref() == Some(c));
            let year = stats.get(&s.id).is_some_and(|x| x.year_cost > 0);
            let receipts_ok = match f.receipts.as_deref() {
                Some("year") => year,
                Some("none") => !year,
                _ => true,
            };
            text_ok && city_ok && receipts_ok
        })
        .collect();
    Ok(SupplierList {
        count: i32::try_from(rows.len()).unwrap_or(i32::MAX),
        year_cost: see_cost.then(|| rows.iter().filter_map(|r| r.year_cost).sum()),
        rows,
        cities,
    })
}

/// Доля в целых процентах с округлением половины вверх; целого нет — пусто.
fn percent(part: i64, whole: i64) -> Option<i32> {
    if whole <= 0 {
        return None;
    }
    i32::try_from((part.max(0) * 200 + whole) / (whole * 2)).ok()
}

#[cfg(test)]
mod tests {
    use super::percent;

    #[test]
    fn sold_percent_is_rounded_and_empty_without_receipts() {
        assert_eq!(percent(1, 3), Some(33));
        assert_eq!(percent(1, 8), Some(13));
        assert_eq!(percent(10, 10), Some(100));
        assert_eq!(percent(-1, 10), Some(0));
        assert_eq!(percent(0, 0), None);
    }
}
