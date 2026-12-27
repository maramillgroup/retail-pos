//! Места хранения со сводкой товара (макет Places, ТЗ 9.4, ADR-0016). Места — из `catalog`, остатки —
//! свои; фильтры и итоги считаются здесь, а не в интерфейсе.

use std::collections::HashMap;

use chrono::{Duration, NaiveDate, Utc};
use contracts::stock::{PlaceFilter, PlaceGoods, PlaceList, PlaceRow};
use platform::{AppResult, Ctx, Db};
use uuid::Uuid;

use crate::repo::documents as r;

pub async fn list(db: &Db, ctx: &Ctx, f: &PlaceFilter) -> AppResult<PlaceList> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let zones = module_catalog::places_list(&mut tx, store).await?;
    let stock: HashMap<Uuid, r::PlaceStockRow> = r::place_stock(&mut tx, store)
        .await?
        .into_iter()
        .map(|s| (s.location_id, s))
        .collect();
    tx.commit().await?;

    let stock = &stock;
    let q = f.q.as_deref().map(str::trim).filter(|q| !q.is_empty());
    let unused = f.goods.as_deref() == Some("unused");
    let stale = Utc::now().date_naive() - Duration::days(30);
    let rows: Vec<PlaceRow> = zones
        .into_iter()
        .flat_map(|z| {
            z.locations
                .into_iter()
                .filter(move |l| l.disabled == unused)
                .map(move |l| {
                    let st = stock.get(&l.id);
                    PlaceRow {
                        products: st.map_or(0, |s| i32::try_from(s.products).unwrap_or(i32::MAX)),
                        qty: st.map_or(0, |s| i32::try_from(s.qty).unwrap_or(i32::MAX)),
                        amount: st.map_or(0, |s| s.amount),
                        zone_id: z.id,
                        zone_letter: z.letter.clone(),
                        zone_name: z.name.clone(),
                        place: l,
                    }
                })
        })
        .filter(|p| {
            let text_ok = q.is_none_or(|q| {
                let fields = [Some(p.place.code.as_str()), p.place.description.as_deref()]
                    .into_iter()
                    .flatten();
                platform::text::matches_label(&p.place.label_code, q)
                    || platform::text::matches_words(fields.clone(), q)
                    // Код места в русской раскладке: «в3-1» — «D3-1».
                    || platform::text::other_layout(q).is_some_and(|q| platform::text::matches_words(fields, &q))
            });
            let zone_ok = f.zone_id.is_none_or(|z| p.zone_id == z);
            let goods_ok = match f.goods.as_deref() {
                Some("with") => p.qty > 0,
                Some("empty") => p.qty == 0,
                _ => true,
            };
            let counted = p
                .place
                .last_counted_at
                .as_deref()
                .and_then(|d| d.parse::<NaiveDate>().ok());
            let counted_ok = match f.counted.as_deref() {
                Some("stale") => counted.is_none_or(|d| d < stale),
                Some("never") => counted.is_none(),
                _ => true,
            };
            text_ok && zone_ok && goods_ok && counted_ok
        })
        .collect();
    let with_goods = rows.iter().filter(|p| p.qty > 0).count();
    Ok(PlaceList {
        count: i32::try_from(rows.len()).unwrap_or(i32::MAX),
        with_goods: i32::try_from(with_goods).unwrap_or(i32::MAX),
        empty: i32::try_from(rows.len() - with_goods).unwrap_or(i32::MAX),
        rows,
    })
}

/// «На этом месте»: товары с остатком и размеры в наличии.
pub async fn goods(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<Vec<PlaceGoods>> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let rows = r::place_goods(&mut tx, store, id).await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|g| PlaceGoods {
            product_id: g.product_id,
            name: g.name,
            article: g.article,
            sizes: g.sizes,
            qty: i32::try_from(g.qty).unwrap_or(i32::MAX),
        })
        .collect())
}
