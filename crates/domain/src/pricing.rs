//! Скидки и суммы строк чека (ТЗ 7.3 «Округление», 7.5).
//! Проценты — в сотых долях процента (`numeric(5,2)`, 10 % = 1000), как хранятся в БД.

use crate::money::{Money, MoneyError};
use crate::stock::{StockResult, split_proportionally};

/// 100 % в сотых долях процента.
pub const PERCENT_100: i64 = 10_000;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum PricingError {
    #[error(transparent)]
    Money(#[from] MoneyError),
    #[error("процент скидки должен быть от 0 до 100")]
    PercentOutOfRange,
    #[error("скидка больше суммы строки")]
    DiscountExceedsAmount,
    #[error("количество должно быть больше нуля")]
    QtyNotPositive,
}

/// Скидка в процентах на строку: от суммы строки, до шага округления страны (KZ: целый тенге, шаг 100 тиын).
pub fn percent_discount(price: Money, qty: i64, percent_bp: i64, step: i64) -> Result<Money, PricingError> {
    if !(0..=PERCENT_100).contains(&percent_bp) {
        return Err(PricingError::PercentOutOfRange);
    }
    if qty <= 0 {
        return Err(PricingError::QtyNotPositive);
    }
    let gross = price.checked_mul_qty(qty)?;
    Ok(gross.mul_div_round(percent_bp, PERCENT_100)?.round_to_step(step)?)
}

/// Несколько скидок на строку не суммируются: применяется наибольшая в ₸ (ТЗ 7.5).
pub fn best_discount(zero: Money, candidates: &[Money]) -> Money {
    candidates
        .iter()
        .copied()
        .fold(zero, |best, d| if d.amount() > best.amount() { d } else { best })
}

/// Сумма строки: `qty × price − скидка`; скидка не больше суммы строки.
pub fn line_amount(price: Money, qty: i64, discount: Money) -> Result<Money, PricingError> {
    if qty <= 0 {
        return Err(PricingError::QtyNotPositive);
    }
    let gross = price.checked_mul_qty(qty)?;
    if discount.amount() < 0 || discount.amount() > gross.amount() {
        return Err(PricingError::DiscountExceedsAmount);
    }
    Ok(gross.checked_sub(discount)?)
}

/// Скидка на чек делится по строкам пропорционально сумме (ТЗ 7.5); остаток — в наибольшую строку.
pub fn distribute_check_discount(discount: Money, line_amounts: &[Money]) -> StockResult<Vec<Money>> {
    split_proportionally(discount, line_amounts)
}

/// Сумма к возврату за `qty` единиц строки: фактически оплаченная доля с учётом скидки (ТЗ 7.5).
/// Считается от уже возвращённого, чтобы при возврате по частям сумма сошлась с оплаченной до тиына.
pub fn refund_amount(line_amount: Money, line_qty: i64, returned_before: i64, qty: i64) -> Result<Money, PricingError> {
    if qty <= 0 || line_qty <= 0 || returned_before < 0 || returned_before + qty > line_qty {
        return Err(PricingError::QtyNotPositive);
    }
    let upto = line_amount.mul_div_round(returned_before + qty, line_qty)?;
    let before = line_amount.mul_div_round(returned_before, line_qty)?;
    Ok(upto.checked_sub(before)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::money::Currency;

    fn t(tenge: i64) -> Money {
        Money::new(tenge * 100, Currency::KZT)
    }

    #[test]
    fn ten_percent_on_three_pairs_rounded_to_whole_tenge() {
        assert_eq!(percent_discount(t(24_000), 3, 1000, 100), Ok(t(7_200)));
        assert_eq!(
            percent_discount(Money::new(99_95, Currency::KZT), 1, 1000, 100),
            Ok(t(10))
        );
        assert_eq!(
            percent_discount(t(1), 1, 10_001, 100),
            Err(PricingError::PercentOutOfRange)
        );
        assert_eq!(percent_discount(t(1), 0, 100, 100), Err(PricingError::QtyNotPositive));
    }

    #[test]
    fn best_of_several_discounts_not_sum() {
        assert_eq!(best_discount(t(0), &[t(500), t(1_500), t(1_000)]), t(1_500));
        assert_eq!(best_discount(t(0), &[]), t(0));
    }

    #[test]
    fn line_amount_and_limits() {
        assert_eq!(line_amount(t(24_000), 3, t(7_200)), Ok(t(64_800)));
        assert_eq!(line_amount(t(100), 1, t(101)), Err(PricingError::DiscountExceedsAmount));
        assert_eq!(line_amount(t(100), 1, t(-1)), Err(PricingError::DiscountExceedsAmount));
        assert_eq!(line_amount(t(100), 0, t(0)), Err(PricingError::QtyNotPositive));
    }

    #[test]
    fn check_discount_split_by_line_sums() {
        let parts = distribute_check_discount(t(100), &[t(300), t(100)]).unwrap();
        assert_eq!(parts, vec![t(75), t(25)]);
    }

    #[test]
    fn partial_refunds_add_up_to_the_paid_amount() {
        let paid = Money::new(10_000, Currency::KZT);
        let a = refund_amount(paid, 3, 0, 1).unwrap();
        let b = refund_amount(paid, 3, 1, 1).unwrap();
        let c = refund_amount(paid, 3, 2, 1).unwrap();
        assert_eq!(a.amount() + b.amount() + c.amount(), 10_000);
        assert_eq!(refund_amount(t(64_800), 3, 0, 1), Ok(t(21_600)));
        assert_eq!(refund_amount(paid, 3, 2, 2), Err(PricingError::QtyNotPositive));
    }
}
