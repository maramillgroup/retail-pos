//! Прибыль и убытки за период (ТЗ 7.4). На входе — уже посчитанные суммы по документам периода.

use crate::money::{Currency, Money, MoneyError};

/// Суммы документов за период, все в базовой валюте магазина.
#[derive(Clone, Copy, Debug)]
pub struct PeriodTotals {
    /// Σ total чеков продажи.
    pub sales: Money,
    /// Σ total чеков возврата.
    pub returns: Money,
    /// Σ cost_total чеков продажи.
    pub sales_cost: Money,
    /// Σ cost_total чеков возврата.
    pub returns_cost: Money,
    /// Доля доставки на уже проданные единицы (ТЗ 7.3) — в себестоимость продаж месяца расхода.
    pub delivery_to_cogs: Money,
    /// Выручка за товар без закупочной цены: себестоимость «не известна», в прибыль не входит (ADR-0028 п. 4).
    pub without_cost: Money,
    /// Σ расходов без привязки к приходу, кроме списаний.
    pub expenses: Money,
    /// Σ себестоимости проведённых списаний, включая недостачи.
    pub writeoffs: Money,
}

impl PeriodTotals {
    pub fn zero(c: Currency) -> Self {
        let z = Money::zero(c);
        PeriodTotals {
            sales: z,
            returns: z,
            sales_cost: z,
            returns_cost: z,
            delivery_to_cogs: z,
            without_cost: z,
            expenses: z,
            writeoffs: z,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Pnl {
    pub revenue: Money,
    pub cogs: Money,
    pub gross_profit: Money,
    /// Валовая маржа в сотых долях процента; `None`, если выручки нет.
    pub gross_margin_bp: Option<i64>,
    pub expenses: Money,
    pub writeoffs: Money,
    pub net_profit: Money,
}

/// Маржа в сотых долях процента: `(продажи − себестоимость) / продажи`; `None`, если продаж нет или возвратов
/// больше, чем продаж: доля от отрицательной выручки ничего не значит (замечание 711).
pub fn margin_bp(sales: Money, cost: Money) -> Result<Option<i64>, MoneyError> {
    if sales.amount() <= 0 {
        return Ok(None);
    }
    Ok(Some(
        sales.checked_sub(cost)?.mul_div_round(10_000, sales.amount())?.amount(),
    ))
}

/// Формулы ТЗ 7.4.
pub fn compute(t: &PeriodTotals) -> Result<Pnl, MoneyError> {
    let revenue = t.sales.checked_sub(t.returns)?;
    let cogs = t
        .sales_cost
        .checked_sub(t.returns_cost)?
        .checked_add(t.delivery_to_cogs)?;
    let costs = cogs.checked_add(t.without_cost)?;
    let gross_profit = revenue.checked_sub(costs)?;
    // Продан только товар без закупочной цены: прибыль не известна, а не равна нулю (замечание 713).
    let unknown = !t.without_cost.is_zero() && t.without_cost == revenue && cogs.is_zero();
    let gross_margin_bp = if unknown { None } else { margin_bp(revenue, costs)? };
    let net_profit = gross_profit.checked_sub(t.expenses)?.checked_sub(t.writeoffs)?;
    Ok(Pnl {
        revenue,
        cogs,
        gross_profit,
        gross_margin_bp,
        expenses: t.expenses,
        writeoffs: t.writeoffs,
        net_profit,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_period_has_no_margin() {
        let p = compute(&PeriodTotals::zero(Currency::KZT)).unwrap();
        assert_eq!(p.gross_margin_bp, None);
        assert!(p.net_profit.is_zero());
    }

    /// Возвратов на 30 000 ₸ больше, чем продаж; прибыль −12 000 ₸ — процента нет, а не «+40 %».
    #[test]
    fn more_returns_than_sales_have_no_margin() {
        let m = |v| Money::new(v, Currency::KZT);
        let p = compute(&PeriodTotals {
            sales: m(1_000_000),
            returns: m(4_000_000),
            sales_cost: m(600_000),
            returns_cost: m(2_400_000),
            ..PeriodTotals::zero(Currency::KZT)
        })
        .unwrap();
        assert_eq!((p.gross_profit, p.gross_margin_bp), (m(-1_200_000), None));
    }

    #[test]
    fn only_goods_without_cost_have_no_margin() {
        let m = |v| Money::new(v, Currency::KZT);
        let p = compute(&PeriodTotals {
            sales: m(1_000_000),
            without_cost: m(1_000_000),
            ..PeriodTotals::zero(Currency::KZT)
        })
        .unwrap();
        assert_eq!((p.gross_profit, p.gross_margin_bp), (m(0), None));
    }

    /// Продано на 50 000 ₸, из них 20 000 ₸ — без закупочной цены; себестоимость остального 18 000 ₸.
    #[test]
    fn goods_without_cost_give_no_profit() {
        let m = |v| Money::new(v, Currency::KZT);
        let p = compute(&PeriodTotals {
            sales: m(5_000_000),
            sales_cost: m(1_800_000),
            without_cost: m(2_000_000),
            ..PeriodTotals::zero(Currency::KZT)
        })
        .unwrap();
        assert_eq!((p.revenue, p.gross_profit), (m(5_000_000), m(1_200_000)));
        assert_eq!(p.gross_margin_bp, Some(2_400));
    }
}
