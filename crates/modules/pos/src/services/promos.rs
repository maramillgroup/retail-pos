//! Продажи по акциям (макеты Promos и PromoView): строки чеков с акцией за вычетом возвратов. Сами акции — в `sales`.

use contracts::Permission;
use contracts::promos::{PromoProductSales, PromoSales, PromoSalesView};
use domain::pnl::margin_bp;
use domain::{Currency, Money};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

#[derive(sqlx::FromRow)]
struct SumRow {
    promotion_id: Uuid,
    checks: i64,
    qty: i64,
    full_price: i64,
    amount: i64,
    cost: i64,
}

async fn sums(conn: &mut PgConnection, store: Option<Uuid>, promo: Option<Uuid>) -> AppResult<Vec<SumRow>> {
    Ok(sqlx::query_as(
        "SELECT l.promotion_id, count(DISTINCT l.check_id) FILTER (WHERE l.qty > l.returned_qty) AS checks,
                sum(l.qty - l.returned_qty)::bigint AS qty,
                sum(l.price * (l.qty - l.returned_qty))::bigint AS full_price,
                sum(l.amount - r.amount)::bigint AS amount, sum(l.cost_amount - r.cost)::bigint AS cost
         FROM pos_check_lines l JOIN pos_checks c ON c.id = l.check_id
         CROSS JOIN LATERAL (SELECT coalesce(sum(b.amount), 0) AS amount, coalesce(sum(b.cost_amount), 0) AS cost
                             FROM pos_check_lines b WHERE b.original_line_id = l.id) r
         WHERE l.promotion_id IS NOT NULL AND c.kind = 'sale' AND c.status <> 'held'
           AND ($1::uuid IS NULL OR c.store_id = $1) AND ($2::uuid IS NULL OR l.promotion_id = $2)
         GROUP BY l.promotion_id",
    )
    .bind(store)
    .bind(promo)
    .fetch_all(conn)
    .await?)
}

fn view_of(s: &SumRow, cur: Currency, see_profit: bool) -> AppResult<PromoSales> {
    let of = |sales| {
        if see_profit {
            margin_bp(Money::new(sales, cur), Money::new(s.cost, cur)).map_err(|e| AppError::Internal(e.to_string()))
        } else {
            Ok(None)
        }
    };
    Ok(PromoSales {
        promo_id: s.promotion_id,
        checks: i32::try_from(s.checks).unwrap_or(i32::MAX),
        qty: i32::try_from(s.qty).unwrap_or(i32::MAX),
        amount: s.amount,
        discount: s.full_price - s.amount,
        margin_bp: of(s.amount)?,
        margin_full_bp: of(s.full_price)?,
    })
}

pub async fn sales(db: &Db, ctx: &Ctx) -> AppResult<Vec<PromoSales>> {
    let see = ctx.granted.has(Permission::MoneyProfitView);
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let cur = super::currency(&mut tx, ctx.tenant_id).await?;
    let rows = sums(&mut tx, ctx.store_id, None).await?;
    tx.commit().await?;
    rows.iter().map(|r| view_of(r, cur, see)).collect()
}

pub async fn view(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<PromoSalesView> {
    let see = ctx.granted.has(Permission::MoneyProfitView);
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let cur = super::currency(&mut tx, ctx.tenant_id).await?;
    let total = sums(&mut tx, ctx.store_id, Some(id)).await?;
    let products: Vec<(Uuid, i64)> = sqlx::query_as(
        "SELECT k.product_id, sum(l.qty - l.returned_qty)::bigint
         FROM pos_check_lines l JOIN pos_checks c ON c.id = l.check_id JOIN skus k ON k.id = l.sku_id
         WHERE l.promotion_id = $1 AND c.kind = 'sale' AND c.status <> 'held' AND ($2::uuid IS NULL OR c.store_id = $2)
         GROUP BY k.product_id",
    )
    .bind(id)
    .bind(ctx.store_id)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(PromoSalesView {
        total: total.first().map(|r| view_of(r, cur, see)).transpose()?,
        products: products
            .into_iter()
            .map(|(product_id, qty)| PromoProductSales {
                product_id,
                qty: i32::try_from(qty).unwrap_or(i32::MAX),
            })
            .collect(),
    })
}
