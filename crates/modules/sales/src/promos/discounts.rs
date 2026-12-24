//! Скидки чека для кассы: интерфейс `contracts::discounts` (ADR-0007 п. 2).

use chrono::{Datelike, Days, NaiveDate};
use contracts::discounts::{
    AppliedDiscount, CartDiscount, CartDiscounts, DiscountCart, DiscountFuture, DiscountKind, DiscountLine,
};
use contracts::pos::BirthdayOffer;
use domain::promo::{self, Promo, PromoLine, Source};
use domain::{Currency, Money};
use platform::{AppError, AppResult};
use sqlx::PgConnection;
use uuid::Uuid;

use super::services::{ActivePromo, active, today};
use crate::customers::{self, BirthdayInfo};
use crate::orders;

pub struct PromoDiscounts;

impl CartDiscounts<PgConnection, AppError> for PromoDiscounts {
    fn apply<'a>(
        &'a self,
        conn: &'a mut PgConnection,
        cart: &'a DiscountCart,
    ) -> DiscountFuture<'a, CartDiscount, AppError> {
        Box::pin(apply(conn, cart))
    }

    fn birthday_used<'a>(&'a self, conn: &'a mut PgConnection, customer_id: Uuid) -> DiscountFuture<'a, (), AppError> {
        Box::pin(async move {
            let day = today(&mut *conn).await?;
            customers::set_birthday_discount(conn, customer_id, day).await
        })
    }
}

async fn apply(conn: &mut PgConnection, cart: &DiscountCart) -> AppResult<CartDiscount> {
    let cur = Currency::new(&cart.currency).map_err(|e| AppError::Internal(e.to_string()))?;
    let products: Vec<Uuid> = cart.lines.iter().map(|l| l.product_id).collect();
    let order = match cart.order_id {
        Some(id) => Some(orders::for_sale(&mut *conn, cart.store_id, id).await?),
        None => None,
    };
    // Товар заказа — по условиям дня заказа: сегодняшние акции на него не действуют (ADR-0072 п. 3).
    let in_cart = |sku: Uuid| {
        cart.lines
            .iter()
            .filter(|l| l.sku_id == sku)
            .map(|l| l.qty)
            .sum::<i64>()
    };
    let agreed: Vec<Option<AppliedDiscount>> = cart
        .lines
        .iter()
        .map(|l| {
            order
                .as_ref()
                .map_or(Ok(None), |o| o.line(l.sku_id, l.qty, l.manual, in_cart(l.sku_id)))
        })
        .collect::<AppResult<_>>()?;
    let active = active(conn, cur, &products).await?;
    let birthday = birthday(conn, cart, &active).await?;
    // День рождения сам не применяется: только кнопкой и только найденному покупателю, который прошёл проверки (ТЗ §7.5).
    let applied = birthday.as_ref().filter(|b| b.applied).map(|b| b.promo_id);
    let promos: Vec<Promo<Uuid>> = active
        .iter()
        .filter(|p| !matches!(p.effect, promo::Effect::Birthday(_)) || applied == Some(p.id))
        .map(|p| Promo {
            id: p.id,
            effect: p.effect,
        })
        .collect();
    let lines: Vec<PromoLine<Uuid>> = cart
        .lines
        .iter()
        .zip(&agreed)
        .filter(|(_, a)| a.is_none())
        .map(|(l, _)| PromoLine {
            qty: l.qty,
            price: Money::new(l.price, cur),
            manual: Money::new(l.manual, cur),
            promos: active.iter().filter(|p| p.covers(l.product_id)).map(|p| p.id).collect(),
        })
        .collect();
    let found = promo::apply(&lines, &promos, cart.step).map_err(|e| AppError::Validation(e.to_string()))?;
    let name = |id: Uuid| active.iter().find(|p| p.id == id).map(|p| p.name.clone());
    let mut found = found.into_iter().map(|d| {
        let (kind, promo_id) = match d.source {
            Source::None => (None, None),
            Source::Promo(id) => (Some(DiscountKind::Promo), Some(id)),
            Source::Birthday(id) => (Some(DiscountKind::Birthday), Some(id)),
            Source::Manual => (Some(DiscountKind::Manual), None),
        };
        AppliedDiscount {
            discount: d.discount.amount(),
            kind,
            promo_id,
            promo_name: promo_id.and_then(name),
            price: None,
        }
    });
    let lines = agreed
        .into_iter()
        .map(|a| a.or_else(|| found.next()).unwrap_or_default())
        .collect();
    Ok(CartDiscount {
        lines,
        birthday,
        order: order.map(|o| o.terms(in_cart)),
    })
}

/// Скидки акций на товары нового заказа: `(товар, количество, цена)`. День рождения — только в кассе, кнопкой.
pub(crate) async fn for_goods(
    conn: &mut PgConnection,
    cur: Currency,
    goods: &[(Uuid, i64, i64)],
) -> AppResult<Vec<AppliedDiscount>> {
    let cart = DiscountCart {
        currency: cur.as_str().to_owned(),
        step: module_core::settings::numbers(&mut *conn).await?.price_step(),
        lines: goods
            .iter()
            .map(|(product_id, qty, price)| DiscountLine {
                sku_id: *product_id,
                product_id: *product_id,
                qty: *qty,
                price: *price,
                manual: 0,
            })
            .collect(),
        customer_id: None,
        birthday: false,
        store_id: Uuid::nil(),
        order_id: None,
    };
    Ok(apply(conn, &cart).await?.lines)
}

/// Акция «День рождения» с самой большой скидкой и проверки покупателя.
async fn birthday(
    conn: &mut PgConnection,
    cart: &DiscountCart,
    active: &[ActivePromo],
) -> AppResult<Option<BirthdayOffer>> {
    let Some((percent_bp, p)) = active
        .iter()
        .filter_map(|p| match p.effect {
            promo::Effect::Birthday(bp) => Some((bp, p)),
            _ => None,
        })
        .max_by_key(|(bp, _)| *bp)
    else {
        return Ok(None);
    };
    let day = today(&mut *conn).await?;
    let info = match cart.customer_id {
        Some(id) => customers::birthday_info(&mut *conn, id).await?,
        None => None,
    };
    let offset = module_core::settings::tenant_offset(conn).await?;
    let registered = info
        .as_ref()
        .map(|i| i.registered_at.with_timezone(&offset).date_naive());
    let checks = check(day, info.as_ref(), registered, p.window_days, p.signup_days);
    let available = checks.in_window && checks.signed_up && checks.unused && checks.rules_accepted;
    Ok(Some(BirthdayOffer {
        promo_id: p.id,
        name: p.name.clone(),
        percent_bp,
        window_days: p.window_days,
        signup_days: p.signup_days,
        customer: info.is_some(),
        in_window: checks.in_window,
        signed_up: checks.signed_up,
        unused: checks.unused,
        rules_accepted: checks.rules_accepted,
        available,
        applied: available && cart.birthday,
    }))
}

#[derive(Debug, Default, PartialEq, Eq)]
struct Checks {
    in_window: bool,
    signed_up: bool,
    unused: bool,
    rules_accepted: bool,
}

fn check(
    day: NaiveDate,
    info: Option<&BirthdayInfo>,
    registered: Option<NaiveDate>,
    window_days: i16,
    signup_days: i16,
) -> Checks {
    let Some(info) = info else {
        return Checks::default();
    };
    let near = info.birth_date.and_then(|b| nearest_birthday(b, day));
    Checks {
        in_window: near.is_some_and(|b| (day - b).num_days().abs() <= i64::from(window_days)),
        signed_up: registered.is_some_and(|r| (day - r).num_days() >= i64::from(signup_days)),
        // «Раз в год» — раз к каждому дню рождения: прошлая скидка дальше полугода от него относится к прошлому.
        unused: match (info.last_birthday_discount_at, near) {
            (Some(last), Some(b)) => (last - b).num_days().abs() > 180,
            (last, _) => last.is_none(),
        },
        rules_accepted: info.rules_accepted,
    }
}

/// День рождения, ближайший к `day`, — в этом году или в соседнем; 29 февраля в обычный год — 28-го.
fn nearest_birthday(birth: NaiveDate, day: NaiveDate) -> Option<NaiveDate> {
    [day.year() - 1, day.year(), day.year() + 1]
        .into_iter()
        .filter_map(|y| {
            birth
                .with_year(y)
                .or_else(|| NaiveDate::from_ymd_opt(y, 3, 1)?.checked_sub_days(Days::new(1)))
        })
        .min_by_key(|b| (day - *b).num_days().abs())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn run(day: &str, birth: &str, last: Option<&str>, registered: &str) -> (bool, bool, bool) {
        let info = BirthdayInfo {
            birth_date: Some(d(birth)),
            registered_at: Utc::now(),
            last_birthday_discount_at: last.map(d),
            rules_accepted: true,
        };
        let c = check(d(day), Some(&info), Some(d(registered)), 7, 30);
        (c.in_window, c.signed_up, c.unused)
    }

    #[test]
    fn window_is_seven_days_each_side_and_crosses_new_year() {
        for (day, ok) in [
            ("2026-12-24", false),
            ("2026-12-25", true),
            ("2027-01-01", true),
            ("2027-01-08", true),
            ("2027-01-09", false),
        ] {
            assert_eq!(run(day, "1990-01-01", None, "2026-01-01").0, ok, "{day}");
        }
    }

    #[test]
    fn leap_day_birthday_is_february_28_in_ordinary_year() {
        assert_eq!(
            nearest_birthday(d("2000-02-29"), d("2027-03-05")),
            Some(d("2027-02-28"))
        );
        assert_eq!(
            nearest_birthday(d("2000-02-29"), d("2028-03-05")),
            Some(d("2028-02-29"))
        );
    }

    #[test]
    fn once_for_each_birthday() {
        // В конце прошлого окна и в начале нового — меньше года, но дни рождения разные.
        assert!(run("2027-03-01", "1990-03-08", Some("2026-03-15"), "2025-01-01").2);
        assert!(!run("2027-03-10", "1990-03-08", Some("2027-03-01"), "2025-01-01").2);
    }

    #[test]
    fn thirty_days_after_signup() {
        assert!(!run("2027-03-01", "1990-03-01", None, "2027-01-31").1);
        assert!(run("2027-03-02", "1990-03-01", None, "2027-01-31").1);
    }
}
