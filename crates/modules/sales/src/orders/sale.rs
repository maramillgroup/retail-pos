//! Заказ в чеке кассы: цена и скидка — те, что назвали покупателю в день заказа (ADR-0072 п. 3).

use contracts::orders::OrderTerms;
use platform::{AppError, AppResult};
use sqlx::PgConnection;
use uuid::Uuid;

use super::repo::{self, LineRow};

pub(crate) struct OrderSale {
    pub terms: OrderTerms,
    lines: Vec<LineRow>,
}

/// Невыданный заказ — для чека выдачи.
pub(crate) async fn for_sale(conn: &mut PgConnection, store: Uuid, id: Uuid) -> AppResult<OrderSale> {
    let refuse = |text: String| Err(AppError::Validation(text));
    let Some(o) = repo::orders(&mut *conn, store, Some(id), None, None).await?.pop() else {
        return refuse(i18n::tr("order-not-found").into());
    };
    match o.status.as_str() {
        "issued" => return refuse(i18n::t!("order-already-issued", no = o.number)),
        "cancelled" => return refuse(i18n::t!("order-is-cancelled", no = o.number)),
        _ => {}
    }
    let lines = repo::lines(conn, id).await?;
    Ok(OrderSale {
        terms: OrderTerms {
            id,
            number: o.number,
            channel: o.channel,
            paid: o.paid_at.is_some(),
            total: o.total,
            complete: false,
        },
        lines,
    })
}

/// Условия строки чека по заказу.
pub(crate) struct AgreedLine {
    pub price: i64,
    pub discount: i64,
    pub promo_id: Option<Uuid>,
    pub promo_name: Option<String>,
}

impl OrderSale {
    /// Строка чека с товаром заказа; `None` — товар добавили в кассе, он продаётся по обычной цене. Взяли меньше, чем
    /// заказали, — скидка на взятое. `in_cart` — сколько этого размера во всём чеке.
    pub fn line(&self, sku: Uuid, qty: i64, in_cart: i64) -> AppResult<Option<AgreedLine>> {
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
        Ok(Some(AgreedLine {
            price: l.price,
            discount: share(l.discount, qty, ordered),
            promo_id: l.promotion_id,
            promo_name: l.promo_name.clone(),
        }))
    }

    /// В чеке весь заказ целиком.
    pub fn covered(&self, cart: impl Fn(Uuid) -> i64) -> bool {
        self.lines.iter().all(|l| cart(l.sku_id) == i64::from(l.qty))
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
