//! Заказ в чеке кассы: цена и скидка — те, что назвали покупателю в день заказа (ADR-0072 п. 3).

use contracts::discounts::{AppliedDiscount, DiscountKind};
use contracts::orders::OrderTerms;
use platform::{AppError, AppResult};
use sqlx::PgConnection;
use uuid::Uuid;

use super::repo::{self, LineRow, OrderRow};

pub(crate) struct OrderSale {
    order: OrderRow,
    lines: Vec<LineRow>,
}

/// Невыданный заказ — для чека выдачи.
pub(crate) async fn for_sale(conn: &mut PgConnection, store: Uuid, id: Uuid) -> AppResult<OrderSale> {
    let refuse = |text: String| Err(AppError::Validation(text));
    let Some(order) = repo::orders(&mut *conn, store, Some(id), None, None).await?.pop() else {
        return refuse(i18n::tr("order-not-found").into());
    };
    match order.status.as_str() {
        "issued" => {
            return refuse(i18n::t!(
                "order-already-issued",
                no = contracts::numbering::text(order.number)
            ));
        }
        "cancelled" => {
            return refuse(i18n::t!(
                "order-is-cancelled",
                no = contracts::numbering::text(order.number)
            ));
        }
        _ => {}
    }
    let lines = repo::lines(conn, id).await?;
    Ok(OrderSale { order, lines })
}

impl OrderSale {
    /// Условия строки чека с товаром заказа; `None` — товар добавили в кассе, он продаётся по обычной цене. Взяли
    /// меньше, чем заказали, — скидка на взятое. Ручная скидка `manual` действует, если она больше, но не в оплаченном
    /// заказе: деньги за него уже получены. `in_cart` — сколько этого размера во всём чеке.
    pub fn line(&self, sku: Uuid, qty: i64, manual: i64, in_cart: i64) -> AppResult<Option<AppliedDiscount>> {
        let Some(l) = self.lines.iter().find(|l| l.sku_id == sku) else {
            return Ok(None);
        };
        let ordered = i64::from(l.qty);
        if in_cart > ordered {
            return Err(AppError::Validation(i18n::t!(
                "order-line-over",
                name = l.name,
                size = l.size.as_deref().unwrap_or("—"),
                qty = ordered
            )));
        }
        let price = Some(l.price);
        let discount = share(l.discount, qty, ordered);
        if manual > discount && self.order.paid_at.is_none() {
            return Ok(Some(AppliedDiscount {
                discount: manual,
                kind: Some(DiscountKind::Manual),
                price,
                ..AppliedDiscount::default()
            }));
        }
        Ok(Some(AppliedDiscount {
            discount,
            kind: (discount > 0).then_some(DiscountKind::Promo),
            promo_id: l.promotion_id,
            promo_name: l.promo_name.clone(),
            price,
        }))
    }

    pub fn terms(&self, in_cart: impl Fn(Uuid) -> i64) -> OrderTerms {
        OrderTerms {
            id: self.order.id,
            number: self.order.number,
            channel: self.order.channel.clone(),
            paid: self.order.paid_at.is_some(),
            total: self.order.total,
            complete: self.lines.iter().all(|l| in_cart(l.sku_id) == i64::from(l.qty)),
            started: self.lines.iter().any(|l| in_cart(l.sku_id) > 0),
        }
    }
}

/// Доля скидки строки, вниз до тиына: покупателю не насчитают скидки больше, чем дали.
fn share(discount: i64, qty: i64, ordered: i64) -> i64 {
    if ordered <= 0 {
        return 0;
    }
    discount.saturating_mul(qty) / ordered
}

#[cfg(test)]
mod tests {
    use super::share;

    #[test]
    fn discount_is_shared_by_quantity() {
        assert_eq!(share(300_000, 2, 2), 300_000);
        assert_eq!(share(300_000, 1, 2), 150_000);
        assert_eq!(share(100, 1, 3), 33);
    }
}
