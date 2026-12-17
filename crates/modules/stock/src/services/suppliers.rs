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
    tx.commit().await?;

    let mut cities: Vec<String> = suppliers.iter().filter_map(|s| s.city.clone()).collect();
    cities.sort();
    cities.dedup();
    let q =
        f.q.as_deref()
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .map(platform::text::fold);
    let city = f.city.as_deref().map(str::trim).filter(|c| !c.is_empty());
    let rows: Vec<SupplierRow> = suppliers
        .into_iter()
        .map(|s| {
            let st = stats.get(&s.id);
            SupplierRow {
                receipts: st.map_or(0, |x| i32::try_from(x.receipts).unwrap_or(i32::MAX)),
                year_cost: see_cost.then(|| st.map_or(0, |x| x.year_cost)),
                last_receipt: st.and_then(|x| x.last_date).map(|d| d.to_string()),
                supplier: s,
            }
        })
        .filter(|row| {
            let s = &row.supplier;
            let text_ok = q.as_ref().is_none_or(|q| {
                [
                    Some(&s.name),
                    s.tax_id.as_ref(),
                    s.contact_name.as_ref(),
                    s.phone.as_ref(),
                ]
                .into_iter()
                .flatten()
                .any(|v| platform::text::fold(v).contains(q.as_str()))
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
