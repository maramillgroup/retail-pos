//! Расчёт чека кассы (ТЗ §9.1, §7.5; ADR-0038 п. 9): строки, ручная скидка, итог, оплата и сдача. Один код — на
//! сервере и в офлайн-кассе; интерфейс только показывает результат.

use crate::money::{Currency, Money, MoneyError};

/// Строка чека до расчёта: цена за единицу и скидка на строку (ручная — сумма, не больше суммы строки).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CartLine {
    pub qty: i64,
    pub price: Money,
    pub discount: Money,
}

/// Строка после расчёта: `amount = qty × price − discount`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PricedLine {
    pub gross: Money,
    pub discount: Money,
    pub amount: Money,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CartTotals {
    pub lines: Vec<PricedLine>,
    pub subtotal: Money,
    pub discount_total: Money,
    pub total: Money,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum PosError {
    #[error("{}", i18n::tr("domain-receipt-empty"))]
    Empty,
    #[error("{}", i18n::tr("domain-qty-above-zero"))]
    QtyNotPositive,
    #[error("{}", i18n::tr("domain-price-negative"))]
    NegativePrice,
    #[error("{}", i18n::tr("domain-discount-range"))]
    BadDiscount,
    #[error("{}", i18n::tr("domain-payments-mismatch"))]
    PaymentsMismatch,
    #[error("{}", i18n::tr("domain-received-less"))]
    CashShort,
    #[error("{}", i18n::tr("domain-payment-above-zero"))]
    PaymentNotPositive,
    #[error(transparent)]
    Money(#[from] MoneyError),
}

pub type PosResult<T> = Result<T, PosError>;

/// Итог чека: `subtotal` — до скидок, `total = subtotal − discount_total` (ТЗ §6.6 `pos_checks`).
pub fn price_cart(currency: Currency, lines: &[CartLine]) -> PosResult<CartTotals> {
    if lines.is_empty() {
        return Err(PosError::Empty);
    }
    let mut priced = Vec::with_capacity(lines.len());
    for l in lines {
        if l.qty <= 0 {
            return Err(PosError::QtyNotPositive);
        }
        if l.price.amount() < 0 {
            return Err(PosError::NegativePrice);
        }
        let gross = l.price.checked_mul_qty(l.qty)?;
        if l.discount.amount() < 0 || l.discount.amount() > gross.amount() {
            return Err(PosError::BadDiscount);
        }
        priced.push(PricedLine {
            gross,
            discount: l.discount,
            amount: gross.checked_sub(l.discount)?,
        });
    }
    let subtotal = Money::sum(currency, priced.iter().map(|p| p.gross))?;
    let discount_total = Money::sum(currency, priced.iter().map(|p| p.discount))?;
    Ok(CartTotals {
        lines: priced,
        subtotal,
        discount_total,
        total: subtotal.checked_sub(discount_total)?,
    })
}

/// Способ оплаты: смешанная — две строки, наличные и карта (ТЗ §6.6 `pos_check_payments`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    Cash,
    Card,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Payment {
    pub method: Method,
    pub amount: Money,
    /// Получено от покупателя наличными (только для `Cash`).
    pub cash_given: Option<Money>,
}

/// Оплата проверена: сдача по наличной части.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Settled {
    pub cash: Money,
    pub card: Money,
    pub change: Money,
}

/// Проверка оплаты (ТЗ §9.1): сумма оплат = итог; получено ≥ наличной части; сдача = получено − наличные.
pub fn settle(currency: Currency, total: Money, payments: &[Payment]) -> PosResult<Settled> {
    let mut cash = Money::zero(currency);
    let mut card = Money::zero(currency);
    let mut given = Money::zero(currency);
    let mut any_given = false;
    for p in payments {
        if p.amount.amount() <= 0 {
            return Err(PosError::PaymentNotPositive);
        }
        match p.method {
            Method::Cash => {
                cash = cash.checked_add(p.amount)?;
                if let Some(g) = p.cash_given {
                    given = given.checked_add(g)?;
                    any_given = true;
                }
            }
            Method::Card => card = card.checked_add(p.amount)?,
        }
    }
    if cash.checked_add(card)? != total {
        return Err(PosError::PaymentsMismatch);
    }
    // Не ввели «получено» — без сдачи (покупатель дал без сдачи).
    let given = if any_given { given } else { cash };
    if given.amount() < cash.amount() {
        return Err(PosError::CashShort);
    }
    Ok(Settled {
        cash,
        card,
        change: given.checked_sub(cash)?,
    })
}

/// Возврат: сколько ещё можно вернуть по строке (ТЗ §9.1: «количество ≤ продано − уже возвращено»).
pub fn returnable(sold: i64, returned: i64) -> i64 {
    (sold - returned).max(0)
}

/// Сумма возврата по строке: доля суммы строки продажи с учётом скидки, нарастающим итогом — «сколько вернуто после
/// этого возврата» минус «сколько до него», каждое округлено до тиына. Так сумма всех возвратов строки совпадает с её
/// суммой при любом делении на части.
pub fn return_amount(line_amount: Money, sold: i64, returned_before: i64, qty: i64) -> PosResult<Money> {
    if qty <= 0 || qty > returnable(sold, returned_before) {
        return Err(PosError::QtyNotPositive);
    }
    let after = line_amount.mul_div_round(returned_before + qty, sold)?;
    let before = line_amount.mul_div_round(returned_before, sold)?;
    Ok(after.checked_sub(before)?)
}

/// Наличные в кассе: начало смены + наличные продаж − наличные возвратов + внесения − изъятия.
pub fn cash_expected(
    start: Money,
    sales_cash: Money,
    returns_cash: Money,
    cash_in: Money,
    cash_out: Money,
) -> PosResult<Money> {
    Ok(start
        .checked_add(sales_cash)?
        .checked_sub(returns_cash)?
        .checked_add(cash_in)?
        .checked_sub(cash_out)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kzt() -> Currency {
        Currency::new("KZT").unwrap()
    }
    fn m(v: i64) -> Money {
        Money::new(v, kzt())
    }

    #[test]
    fn cart_totals_with_manual_discount() {
        let t = price_cart(
            kzt(),
            &[
                CartLine {
                    qty: 1,
                    price: m(2_200_000),
                    discount: m(220_000),
                },
                CartLine {
                    qty: 2,
                    price: m(1_900_000),
                    discount: m(0),
                },
            ],
        )
        .unwrap();
        assert_eq!(t.subtotal, m(6_000_000));
        assert_eq!(t.discount_total, m(220_000));
        assert_eq!(t.total, m(5_780_000));
        assert_eq!(t.lines[0].amount, m(1_980_000));
    }

    #[test]
    fn cart_rejects_bad_input() {
        assert_eq!(price_cart(kzt(), &[]), Err(PosError::Empty));
        let bad = |qty, price, discount| {
            price_cart(
                kzt(),
                &[CartLine {
                    qty,
                    price: m(price),
                    discount: m(discount),
                }],
            )
        };
        assert_eq!(bad(0, 100, 0), Err(PosError::QtyNotPositive));
        assert_eq!(bad(1, -1, 0), Err(PosError::NegativePrice));
        assert_eq!(bad(1, 100, 101), Err(PosError::BadDiscount));
        assert_eq!(bad(1, 100, -1), Err(PosError::BadDiscount));
    }

    #[test]
    fn cash_card_mixed_and_change() {
        let cash = |amount, given: Option<i64>| Payment {
            method: Method::Cash,
            amount: m(amount),
            cash_given: given.map(m),
        };
        let card = |amount| Payment {
            method: Method::Card,
            amount: m(amount),
            cash_given: None,
        };
        assert_eq!(
            settle(kzt(), m(5_480_000), &[cash(5_480_000, Some(6_000_000))]).unwrap(),
            Settled {
                cash: m(5_480_000),
                card: m(0),
                change: m(520_000)
            }
        );
        assert_eq!(settle(kzt(), m(100), &[cash(100, None)]).unwrap().change, m(0));
        let mixed = settle(
            kzt(),
            m(5_480_000),
            &[cash(2_000_000, Some(2_000_000)), card(3_480_000)],
        )
        .unwrap();
        assert_eq!(
            (mixed.cash, mixed.card, mixed.change),
            (m(2_000_000), m(3_480_000), m(0))
        );
        assert_eq!(settle(kzt(), m(100), &[card(90)]), Err(PosError::PaymentsMismatch));
        assert_eq!(settle(kzt(), m(100), &[cash(100, Some(50))]), Err(PosError::CashShort));
        assert_eq!(settle(kzt(), m(0), &[card(0)]), Err(PosError::PaymentNotPositive));
    }

    #[test]
    fn partial_returns_add_up_to_line_amount() {
        // 3 пары со скидкой: 1 000 000 за строку не делится на 3 — последний возврат забирает остаток.
        let line = m(1_000_000);
        let a = return_amount(line, 3, 0, 1).unwrap();
        let b = return_amount(line, 3, 1, 1).unwrap();
        let c = return_amount(line, 3, 2, 1).unwrap();
        assert_eq!(a.checked_add(b).unwrap().checked_add(c).unwrap(), line);
        assert_eq!(return_amount(line, 3, 0, 3).unwrap(), line);
        assert_eq!(return_amount(line, 3, 2, 2), Err(PosError::QtyNotPositive));
        assert_eq!(return_amount(line, 3, 0, 0), Err(PosError::QtyNotPositive));
        assert_eq!(returnable(3, 5), 0);
    }

    #[test]
    fn expected_cash_in_drawer() {
        assert_eq!(
            cash_expected(m(1_000), m(5_000), m(500), m(200), m(700)).unwrap(),
            m(5_000)
        );
    }
}
