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
    #[error("{}", i18n::tr("domain-discount-percent"))]
    PercentOutOfRange,
    #[error("{}", i18n::tr("domain-discount-above-line"))]
    DiscountExceedsAmount,
    #[error("{}", i18n::tr("domain-qty-must-be-positive"))]
    QtyNotPositive,
    #[error("{}", i18n::tr("domain-price-change-range"))]
    ChangeOutOfRange,
}

/// Наибольшее повышение цены в переоценке — +1000 %.
pub const CHANGE_MAX: i64 = 10 * PERCENT_100;

/// Новая цена переоценки по проценту изменения: 35 000 ₸ и −20 % — 28 000 ₸; до шага округления страны
/// (KZ: целый тенге, шаг 100 тиын) — ТЗ 7.3, 9.4, ADR-0022 п. 3.
pub fn price_by_percent(old: Money, change_bp: i64, step: i64) -> Result<Money, PricingError> {
    if !(-PERCENT_100..=CHANGE_MAX).contains(&change_bp) {
        return Err(PricingError::ChangeOutOfRange);
    }
    Ok(old
        .mul_div_round(PERCENT_100 + change_bp, PERCENT_100)?
        .round_to_step(step)?)
}

/// Изменение цены в сотых долях процента, половина — от нуля: 35 000 → 28 000 — −2000 (−20 %).
/// Старой цены нет (0) — процента нет.
pub fn price_change_bp(old: i64, new: i64) -> Option<i64> {
    if old <= 0 {
        return None;
    }
    let num = i128::from(new - old) * i128::from(PERCENT_100);
    let den = i128::from(old);
    let q = (num.abs() * 2 + den) / (den * 2);
    i64::try_from(if num < 0 { -q } else { q }).ok()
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

/// Наименьший предел в процентах, которому разрешена скидка `discount` на строку: с тем же округлением, что у
/// [`percent_discount`]. Скидка больше любого предела — 100 %.
pub fn percent_needed(price: Money, qty: i64, discount: i64, step: i64) -> Result<i64, PricingError> {
    let (mut low, mut high) = (0, PERCENT_100);
    while low < high {
        let mid = (low + high) / 2;
        if percent_discount(price, qty, mid, step)?.amount() >= discount {
            high = mid;
        } else {
            low = mid + 1;
        }
    }
    Ok(low)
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

    /// Округление скидки не требует предела больше набранного процента: 10 % от 24 990 ₸ с шагом 100 ₸ — 2 500 ₸.
    #[test]
    fn percent_needed_follows_the_rounding_of_the_discount() {
        assert_eq!(percent_discount(t(24_990), 1, 1000, 10_000), Ok(t(2_500)));
        assert!(percent_needed(t(24_990), 1, 250_000, 10_000).unwrap() <= 1000);
        assert_eq!(percent_needed(t(20_000), 1, 200_000, 100), Ok(1000));
        // Две пары по 10 000 ₸: 5 000 ₸ — четверть строки.
        assert_eq!(percent_needed(t(10_000), 2, 500_000, 100), Ok(2500));
        assert_eq!(percent_needed(t(10_000), 1, 0, 100), Ok(0));
        assert_eq!(percent_needed(t(10_000), 1, 1_000_000, 100), Ok(PERCENT_100));
    }

    #[test]
    fn revalue_price_by_percent_is_rounded_to_whole_tenge() {
        assert_eq!(price_by_percent(t(35_000), -2000, 100), Ok(t(28_000)));
        assert_eq!(price_by_percent(t(22_000), -2000, 100), Ok(t(17_600)));
        assert_eq!(price_by_percent(t(20_000), 1000, 100), Ok(t(22_000)));
        // 19 990 × 0,85 = 16 991,5 → 16 992 (половина — от нуля).
        assert_eq!(price_by_percent(t(19_990), -1500, 100), Ok(t(16_992)));
        // 24 999 ₸ −12,5 % = 21 874,125 → 21 874.
        assert_eq!(price_by_percent(t(24_999), -1250, 100), Ok(t(21_874)));
        assert_eq!(price_by_percent(t(24_000), -PERCENT_100, 100), Ok(t(0)));
        assert_eq!(
            price_by_percent(t(24_000), -PERCENT_100 - 1, 100),
            Err(PricingError::ChangeOutOfRange)
        );
        assert_eq!(
            price_by_percent(t(24_000), CHANGE_MAX + 1, 100),
            Err(PricingError::ChangeOutOfRange)
        );
        assert_eq!(price_by_percent(t(24_000), CHANGE_MAX, 100), Ok(t(264_000)));
    }

    #[test]
    fn revalue_change_percent_from_prices() {
        assert_eq!(price_change_bp(3_500_000, 2_800_000), Some(-2000));
        assert_eq!(price_change_bp(2_000_000, 2_200_000), Some(1000));
        assert_eq!(price_change_bp(300, 200), Some(-3333));
        assert_eq!(price_change_bp(300, 400), Some(3333));
        // −0,005 % → −1 сотая (половина — от нуля); меньше половины сотой — 0.
        assert_eq!(price_change_bp(200_000, 199_990), Some(-1));
        assert_eq!(price_change_bp(2_000_000, 1_999_900), Some(-1));
        assert_eq!(price_change_bp(2_000_000, 2_000_100), Some(1));
        assert_eq!(price_change_bp(4_000_000, 3_999_980), Some(0));
        assert_eq!(price_change_bp(0, 100), None);
        assert_eq!(price_change_bp(100, 100), Some(0));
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
