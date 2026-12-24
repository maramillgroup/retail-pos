//! Начисления сотруднику за месяц (ТЗ §6.8, §9.7; ADR-0070). На входе — уже собранные смены, минуты и продажи; схема
//! оплаты могла смениться в середине месяца, тогда месяц приходит частями ([`Part`]).

use crate::money::{Money, MoneyError};

/// Условия оплаты. Пустое поле — такой оплаты нет.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Terms {
    /// За смену: один рабочий день — одна смена.
    pub shift_rate: Option<i64>,
    /// За час, считается по минутам.
    pub hour_rate: Option<i64>,
    /// За календарный месяц; за неполный — по дням.
    pub monthly_salary: Option<i64>,
    /// Процент с продаж, сотые доли процента.
    pub percent_bp: Option<i64>,
    pub plan_amount: Option<i64>,
    /// Премия за выполненный план.
    pub plan_bonus: Option<i64>,
    /// Процент на продажи сверх плана вместо обычного.
    pub plan_percent_bp: Option<i64>,
    /// Процент с сопутствующих товаров; обычный процент на них не начисляется.
    pub goods_percent_bp: Option<i64>,
}

/// Часть месяца с одними условиями. Продажи — за вычетом возвратов.
#[derive(Clone, Copy, Debug)]
pub struct Part {
    pub terms: Terms,
    /// Календарные дни, за которые идёт оклад.
    pub days: i64,
    pub shifts: i64,
    pub minutes: i64,
    /// Продажи, на которые идёт обычный процент.
    pub sales: Money,
    /// Личные продажи сопутствующих товаров.
    pub goods: Money,
}

/// План считается за весь месяц по условиям, действующим в его конце.
#[derive(Clone, Copy, Debug)]
pub struct Plan {
    pub terms: Terms,
    /// Все продажи месяца, с сопутствующими товарами.
    pub total: Money,
    /// Из них те, на которые идёт обычный процент.
    pub regular: Money,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Shifts,
    Hours,
    Salary,
    SalesPercent,
    /// Прибавка к проценту на продажи сверх плана.
    PlanPercent,
    PlanBonus,
    GoodsPercent,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Shifts => "shifts",
            Kind::Hours => "hours",
            Kind::Salary => "salary",
            Kind::SalesPercent => "sales_percent",
            Kind::PlanPercent => "plan_percent",
            Kind::PlanBonus => "plan_bonus",
            Kind::GoodsPercent => "goods_percent",
        }
    }
}

/// Строка расчёта: `rate` — ставка или сотые доли процента, `base` — смены, минуты, дни или сумма продаж.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Line {
    pub kind: Kind,
    pub rate: i64,
    pub base: i64,
    pub amount: Money,
}

/// Начисления месяца. Строки с нулевой базой не показываются.
pub fn accrue(parts: &[Part], plan: Option<&Plan>, days_in_month: i64) -> Result<Vec<Line>, MoneyError> {
    let mut out = Vec::new();
    for p in parts {
        let cur = p.sales.currency();
        let t = &p.terms;
        let mut add = |kind, rate: Option<i64>, base: i64, num: i64, den: i64| -> Result<(), MoneyError> {
            if let Some(rate) = rate
                && base != 0
            {
                let amount = Money::new(rate, cur).mul_div_round(num, den)?;
                out.push(Line {
                    kind,
                    rate,
                    base,
                    amount,
                });
            }
            Ok(())
        };
        add(Kind::Shifts, t.shift_rate, p.shifts, p.shifts, 1)?;
        add(Kind::Hours, t.hour_rate, p.minutes, p.minutes, 60)?;
        add(Kind::Salary, t.monthly_salary, p.days, p.days, days_in_month)?;
        let sales = p.sales.amount();
        add(Kind::SalesPercent, t.percent_bp, sales, sales, 10_000)?;
        let goods = p.goods.amount();
        add(Kind::GoodsPercent, t.goods_percent_bp, goods, goods, 10_000)?;
    }
    if let Some(p) = plan
        && let Some(target) = p.terms.plan_amount
        && p.total.amount() >= target
    {
        let cur = p.total.currency();
        if let Some(bonus) = p.terms.plan_bonus {
            out.push(Line {
                kind: Kind::PlanBonus,
                rate: bonus,
                base: target,
                amount: Money::new(bonus, cur),
            });
        }
        let over = p
            .total
            .checked_sub(Money::new(target, cur))?
            .amount()
            .min(p.regular.amount());
        if let Some(percent) = p.terms.plan_percent_bp
            && over > 0
        {
            // Обычный процент на эти продажи уже начислен выше — добавляется разница.
            let rate = percent - p.terms.percent_bp.unwrap_or(0);
            out.push(Line {
                kind: Kind::PlanPercent,
                rate,
                base: over,
                amount: Money::new(over, cur).mul_div_round(rate, 10_000)?,
            });
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::money::Currency;

    fn m(v: i64) -> Money {
        Money::new(v * 100, Currency::KZT)
    }

    fn part(terms: Terms) -> Part {
        Part {
            terms,
            days: 30,
            shifts: 0,
            minutes: 0,
            sales: m(0),
            goods: m(0),
        }
    }

    fn amounts(lines: &[Line]) -> Vec<(Kind, i64)> {
        lines.iter().map(|l| (l.kind, l.amount.amount())).collect()
    }

    /// Макет «Табель»: 14 смен × 3 000, 3 % с 2 190 000, бонус 10 % с сопутствующих на 107 000 — всего 118 400.
    #[test]
    fn mockup_example_adds_up() {
        let terms = Terms {
            shift_rate: Some(300_000),
            percent_bp: Some(300),
            plan_amount: Some(300_000_000),
            plan_percent_bp: Some(400),
            goods_percent_bp: Some(1_000),
            ..Terms::default()
        };
        let p = Part {
            shifts: 14,
            minutes: 8_400,
            sales: m(2_190_000),
            goods: m(107_000),
            ..part(terms)
        };
        let plan = Plan {
            terms,
            total: m(2_297_000),
            regular: m(2_190_000),
        };
        let lines = accrue(&[p], Some(&plan), 30).unwrap();
        assert_eq!(
            amounts(&lines),
            [
                (Kind::Shifts, 4_200_000),
                (Kind::SalesPercent, 6_570_000),
                (Kind::GoodsPercent, 1_070_000)
            ]
        );
        assert_eq!(lines.iter().map(|l| l.amount.amount()).sum::<i64>(), 11_840_000);
    }

    /// План 3 000 000, продано 3 500 000: 3 % со всего (105 000) и ещё 1 % с 500 000 сверх плана (5 000), премия 20 000.
    #[test]
    fn higher_percent_covers_only_sales_above_the_plan() {
        let terms = Terms {
            percent_bp: Some(300),
            plan_amount: Some(300_000_000),
            plan_bonus: Some(2_000_000),
            plan_percent_bp: Some(400),
            ..Terms::default()
        };
        let p = Part {
            sales: m(3_500_000),
            ..part(terms)
        };
        let plan = |total| Plan {
            terms,
            total: m(total),
            regular: m(total),
        };
        assert_eq!(
            amounts(&accrue(&[p], Some(&plan(3_500_000)), 30).unwrap()),
            [
                (Kind::SalesPercent, 10_500_000),
                (Kind::PlanBonus, 2_000_000),
                (Kind::PlanPercent, 500_000)
            ]
        );
        // Ровно план — премия есть, продаж сверх плана нет; на единицу меньше — нет и премии.
        assert_eq!(accrue(&[p], Some(&plan(3_000_000)), 30).unwrap().len(), 2);
        assert_eq!(accrue(&[p], Some(&plan(2_999_999)), 30).unwrap().len(), 1);
    }

    /// Оклад 90 000 с 16 ноября: 15 дней из 30 — 45 000. Сменили на 120 000 с 21-го: 5 и 10 дней.
    #[test]
    fn salary_goes_by_calendar_days() {
        let salary = |v: i64, days| Part {
            days,
            ..part(Terms {
                monthly_salary: Some(v * 100),
                ..Terms::default()
            })
        };
        assert_eq!(
            amounts(&accrue(&[salary(90_000, 15)], None, 30).unwrap()),
            [(Kind::Salary, 4_500_000)]
        );
        assert_eq!(
            amounts(&accrue(&[salary(90_000, 5), salary(120_000, 10)], None, 30).unwrap()),
            [(Kind::Salary, 1_500_000), (Kind::Salary, 4_000_000)]
        );
    }

    /// 9 ч 45 мин по 1 000 за час — 9 750; возвраты больше продаж — процент с минусом.
    #[test]
    fn hours_by_minutes_and_returns_reduce_pay() {
        let p = Part {
            minutes: 585,
            sales: m(-50_000),
            ..part(Terms {
                hour_rate: Some(100_000),
                percent_bp: Some(300),
                ..Terms::default()
            })
        };
        assert_eq!(
            amounts(&accrue(&[p], None, 30).unwrap()),
            [(Kind::Hours, 975_000), (Kind::SalesPercent, -150_000)]
        );
    }
}
