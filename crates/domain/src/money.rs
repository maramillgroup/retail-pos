//! Деньги (ТЗ 3.2, 6.1): целое число минимальных единиц валюты и код валюты ISO 4217.
//! Сложить суммы в разных валютах нельзя; дробных типов нет.

use std::fmt;

use serde::{Deserialize, Serialize};

/// Код валюты ISO 4217 из трёх латинских заглавных букв.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct Currency([u8; 3]);

impl Currency {
    pub const KZT: Currency = Currency(*b"KZT");

    pub fn new(code: &str) -> Result<Self, MoneyError> {
        let bytes = code.as_bytes();
        if bytes.len() != 3 || !bytes.iter().all(u8::is_ascii_uppercase) {
            return Err(MoneyError::InvalidCurrency(code.to_owned()));
        }
        Ok(Currency([bytes[0], bytes[1], bytes[2]]))
    }

    pub fn as_str(&self) -> &str {
        // Байты — только ASCII A–Z (проверено в `new`), поэтому строка всегда корректна.
        std::str::from_utf8(&self.0).unwrap_or("???")
    }
}

impl fmt::Display for Currency {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl TryFrom<String> for Currency {
    type Error = MoneyError;
    fn try_from(value: String) -> Result<Self, Self::Error> {
        Currency::new(&value)
    }
}

impl From<Currency> for String {
    fn from(value: Currency) -> Self {
        value.as_str().to_owned()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum MoneyError {
    #[error("{}", i18n::t!("domain-currency-unknown", code = .0))]
    InvalidCurrency(String),
    #[error("{}", i18n::t!("domain-currency-mismatch", a = .0, b = .1))]
    CurrencyMismatch(Currency, Currency),
    #[error("{}", i18n::tr("domain-money-overflow"))]
    Overflow,
    #[error("{}", i18n::tr("domain-division-by-zero"))]
    DivisionByZero,
}

/// Деление с округлением половины от нуля: 5/2 → 3, −5/2 → −3.
fn div_round_i128(num: i128, den: i128) -> Result<i64, MoneyError> {
    let (n, d) = if den < 0 { (-num, -den) } else { (num, den) };
    let q = n / d;
    let r = n % d;
    let q = if 2 * r.abs() >= d { q + n.signum() } else { q };
    i64::try_from(q).map_err(|_| MoneyError::Overflow)
}

/// Сумма в минимальных единицах валюты (тиын, цент).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Money {
    amount: i64,
    currency: Currency,
}

impl Money {
    pub const fn new(amount: i64, currency: Currency) -> Self {
        Money { amount, currency }
    }

    pub const fn zero(currency: Currency) -> Self {
        Money { amount: 0, currency }
    }

    pub const fn amount(&self) -> i64 {
        self.amount
    }

    pub const fn currency(&self) -> Currency {
        self.currency
    }

    pub fn is_zero(&self) -> bool {
        self.amount == 0
    }

    pub fn checked_add(self, other: Money) -> Result<Money, MoneyError> {
        self.same_currency(other)?;
        let amount = self.amount.checked_add(other.amount).ok_or(MoneyError::Overflow)?;
        Ok(Money::new(amount, self.currency))
    }

    pub fn checked_sub(self, other: Money) -> Result<Money, MoneyError> {
        self.same_currency(other)?;
        let amount = self.amount.checked_sub(other.amount).ok_or(MoneyError::Overflow)?;
        Ok(Money::new(amount, self.currency))
    }

    /// Сумма за единицу × целое количество (количество в учёте только целое, ТЗ 6.1).
    pub fn checked_mul_qty(self, qty: i64) -> Result<Money, MoneyError> {
        let amount = self.amount.checked_mul(qty).ok_or(MoneyError::Overflow)?;
        Ok(Money::new(amount, self.currency))
    }

    pub fn checked_neg(self) -> Result<Money, MoneyError> {
        let amount = self.amount.checked_neg().ok_or(MoneyError::Overflow)?;
        Ok(Money::new(amount, self.currency))
    }

    /// `self × num / den` с математическим округлением (половина — от нуля), ТЗ 7.3.
    /// Для пропорций: доля доставки, скидка в процентах, возврат части строки.
    pub fn mul_div_round(self, num: i64, den: i64) -> Result<Money, MoneyError> {
        if den == 0 {
            return Err(MoneyError::DivisionByZero);
        }
        let amount = div_round_i128(i128::from(self.amount) * i128::from(num), i128::from(den))?;
        Ok(Money::new(amount, self.currency))
    }

    /// Округление до шага (например, до целого тенге — шаг 100 тиын), математическое.
    pub fn round_to_step(self, step: i64) -> Result<Money, MoneyError> {
        if step <= 0 {
            return Err(MoneyError::DivisionByZero);
        }
        let units = div_round_i128(i128::from(self.amount), i128::from(step))?;
        Money::new(units, self.currency).checked_mul_qty(step)
    }

    /// Сумма списка; пустой список — ноль в указанной валюте.
    pub fn sum<I: IntoIterator<Item = Money>>(currency: Currency, items: I) -> Result<Money, MoneyError> {
        items.into_iter().try_fold(Money::zero(currency), Money::checked_add)
    }

    fn same_currency(&self, other: Money) -> Result<(), MoneyError> {
        if self.currency == other.currency {
            Ok(())
        } else {
            Err(MoneyError::CurrencyMismatch(self.currency, other.currency))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kzt(amount: i64) -> Money {
        Money::new(amount, Currency::KZT)
    }

    #[test]
    fn currency_accepts_iso_codes_only() {
        assert_eq!(Currency::new("EUR").map(|c| c.to_string()), Ok("EUR".to_owned()));
        assert!(Currency::new("eur").is_err());
        assert!(Currency::new("EURO").is_err());
        assert!(Currency::new("").is_err());
    }

    #[test]
    fn add_and_sub_in_same_currency() {
        assert_eq!(kzt(2_400_000).checked_add(kzt(100)), Ok(kzt(2_400_100)));
        assert_eq!(kzt(100).checked_sub(kzt(250)), Ok(kzt(-150)));
    }

    #[test]
    fn different_currencies_are_rejected() {
        let eur = Money::new(100, Currency::new("EUR").unwrap_or(Currency::KZT));
        assert_eq!(
            kzt(100).checked_add(eur),
            Err(MoneyError::CurrencyMismatch(Currency::KZT, eur.currency()))
        );
        assert!(kzt(100).checked_sub(eur).is_err());
    }

    #[test]
    fn overflow_is_an_error_not_a_wrap() {
        assert_eq!(kzt(i64::MAX).checked_add(kzt(1)), Err(MoneyError::Overflow));
        assert_eq!(kzt(i64::MIN).checked_sub(kzt(1)), Err(MoneyError::Overflow));
        assert_eq!(kzt(i64::MAX).checked_mul_qty(2), Err(MoneyError::Overflow));
        assert_eq!(kzt(i64::MIN).checked_neg(), Err(MoneyError::Overflow));
    }

    #[test]
    fn price_times_quantity_and_negation() {
        assert_eq!(kzt(1_200_000).checked_mul_qty(4), Ok(kzt(4_800_000)));
        assert_eq!(kzt(500).checked_neg(), Ok(kzt(-500)));
        assert!(kzt(0).is_zero());
        assert_eq!(kzt(7).amount(), 7);
    }

    #[test]
    fn proportional_and_step_rounding_is_half_away_from_zero() {
        assert_eq!(kzt(400_000).mul_div_round(1, 4), Ok(kzt(100_000)));
        assert_eq!(kzt(5).mul_div_round(1, 2), Ok(kzt(3)));
        assert_eq!(kzt(-5).mul_div_round(1, 2), Ok(kzt(-3)));
        assert_eq!(kzt(10).mul_div_round(1, 3), Ok(kzt(3)));
        assert_eq!(kzt(7).mul_div_round(1, -2), Ok(kzt(-4)));
        assert_eq!(kzt(1).mul_div_round(1, 0), Err(MoneyError::DivisionByZero));
        assert_eq!(kzt(i64::MAX).mul_div_round(2, 1), Err(MoneyError::Overflow));
        assert_eq!(kzt(2_399_950).round_to_step(100), Ok(kzt(2_400_000)));
        assert_eq!(kzt(2_399_949).round_to_step(100), Ok(kzt(2_399_900)));
        assert_eq!(kzt(-150).round_to_step(100), Ok(kzt(-200)));
        assert_eq!(kzt(1).round_to_step(0), Err(MoneyError::DivisionByZero));
    }

    #[test]
    fn sum_of_list() {
        assert_eq!(Money::sum(Currency::KZT, [kzt(1), kzt(2), kzt(3)]), Ok(kzt(6)));
        assert_eq!(Money::sum(Currency::KZT, []), Ok(kzt(0)));
    }

    #[test]
    fn serde_round_trip_keeps_currency_code() {
        let json = serde_json::to_string(&kzt(2_400_000)).unwrap();
        assert_eq!(json, r#"{"amount":2400000,"currency":"KZT"}"#);
        let back: Money = serde_json::from_str(&json).unwrap();
        assert_eq!(back, kzt(2_400_000));
        assert!(serde_json::from_str::<Money>(r#"{"amount":1,"currency":"kzt"}"#).is_err());
    }
}
