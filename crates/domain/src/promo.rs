//! Акции в чеке (ТЗ §7.5, §9.1; ADR-0065): какая скидка достаётся каждой строке. Скидки не суммируются — на строке
//! остаётся одна, наибольшая в деньгах. Один код — на сервере и на ПК без связи.

use crate::money::{Money, MoneyError};
use crate::pricing::{PERCENT_100, PricingError, percent_discount};

/// Что даёт акция; проценты — в сотых долях (10 % = 1000).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Effect {
    /// Скидка в %.
    Percent(i64),
    /// Скидка суммой с каждой единицы товара; не больше цены.
    Amount(Money),
    /// Новая цена за единицу; не ниже обычной — скидки нет.
    FixedPrice(Money),
    /// Скидка в % на второй товар двойки — на тот, что дешевле.
    SecondItem(i64),
    /// День рождения: % на строки без акции на товар.
    Birthday(i64),
    /// Скидка в % на весь чек, если он не меньше `from` после остальных скидок.
    CheckSum { from: Money, percent_bp: i64 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Promo<Id> {
    pub id: Id,
    pub effect: Effect,
}

/// Строка чека: акции, в которые входит товар, и ручная скидка (сумма, 0 — нет).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PromoLine<Id> {
    pub qty: i64,
    pub price: Money,
    pub manual: Money,
    pub promos: Vec<Id>,
}

/// Откуда скидка строки.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source<Id> {
    None,
    Promo(Id),
    Birthday(Id),
    Manual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LineDiscount<Id> {
    pub discount: Money,
    pub source: Source<Id>,
}

/// Скидка каждой строки. Порядок: акции на товар → день рождения → ручная → от суммы чека; на строке остаётся
/// наибольшая. При равных суммах — та, что раньше: ручная скидка нужна, только если она больше акции, и подтверждать
/// меньшую не приходится. `step` — шаг округления цены магазина.
pub fn apply<Id: Copy + PartialEq>(
    lines: &[PromoLine<Id>],
    promos: &[Promo<Id>],
    step: i64,
) -> Result<Vec<LineDiscount<Id>>, PricingError> {
    if lines.iter().any(|l| l.qty <= 0) {
        return Err(PricingError::QtyNotPositive);
    }
    let mut out: Vec<LineDiscount<Id>> = lines
        .iter()
        .map(|l| LineDiscount {
            discount: Money::zero(l.price.currency()),
            source: Source::None,
        })
        .collect();
    for p in promos {
        let found = match p.effect {
            Effect::SecondItem(bp) => second_items(lines, p.id, bp, step)?,
            Effect::Birthday(_) | Effect::CheckSum { .. } => continue,
            Effect::Percent(_) | Effect::Amount(_) | Effect::FixedPrice(_) => {
                per_line(lines, p.id, |l| goods_discount(l.price, l.qty, p.effect, step))?
            }
        };
        keep_best(&mut out, &found, Source::Promo(p.id));
    }
    let free: Vec<bool> = out.iter().map(|d| d.source == Source::None).collect();
    for p in promos {
        if let Effect::Birthday(bp) = p.effect {
            let mut found = per_line(lines, p.id, |l| percent(l.price, l.qty, bp, step))?;
            for (f, free) in found.iter_mut().zip(&free) {
                if !free {
                    *f = None;
                }
            }
            keep_best(&mut out, &found, Source::Birthday(p.id));
        }
    }
    let manual: Vec<Option<Money>> = lines.iter().map(|l| Some(l.manual)).collect();
    keep_best(&mut out, &manual, Source::Manual);
    let paid = to_pay(lines, &out)?;
    for p in promos {
        if let Effect::CheckSum { from, percent_bp } = p.effect
            && paid >= i128::from(from.amount())
        {
            let found = per_line(lines, p.id, |l| percent(l.price, l.qty, percent_bp, step))?;
            keep_best(&mut out, &found, Source::Promo(p.id));
        }
    }
    Ok(out)
}

/// Цена единицы по акции — для этикетки и карточки товара; `None` — у вида акции нет цены за единицу или она не ниже
/// обычной.
pub fn unit_price(price: Money, effect: Effect, step: i64) -> Result<Option<Money>, PricingError> {
    match effect {
        Effect::Percent(_) | Effect::Amount(_) | Effect::FixedPrice(_) => {
            let d = goods_discount(price, 1, effect, step)?;
            Ok((d.amount() > 0).then_some(price.checked_sub(d)?))
        }
        Effect::SecondItem(_) | Effect::Birthday(_) | Effect::CheckSum { .. } => Ok(None),
    }
}

/// Скидка акции в процентах: больше 0 и не больше 100 %.
pub fn percent_ok(bp: i64) -> bool {
    (1..=PERCENT_100).contains(&bp)
}

/// Скидка акции, которая считается по самой строке; у остальных видов — 0.
fn goods_discount(price: Money, qty: i64, effect: Effect, step: i64) -> Result<Money, PricingError> {
    let zero = Money::zero(price.currency());
    Ok(match effect {
        Effect::Percent(bp) => percent(price, qty, bp, step)?,
        Effect::Amount(off) if off.amount() < price.amount() => off.checked_mul_qty(qty)?,
        Effect::Amount(_) => price.checked_mul_qty(qty)?,
        Effect::FixedPrice(new) if new.amount() < price.amount() => price.checked_sub(new)?.checked_mul_qty(qty)?,
        _ => zero,
    })
}

/// Процент от суммы строки; округление до шага не поднимает скидку выше самой суммы.
fn percent(price: Money, qty: i64, bp: i64, step: i64) -> Result<Money, PricingError> {
    let gross = price.checked_mul_qty(qty)?;
    let d = percent_discount(price, qty, bp, step)?;
    Ok(if d.amount() > gross.amount() { gross } else { d })
}

/// Сумма чека после уже найденных скидок.
fn to_pay<Id>(lines: &[PromoLine<Id>], found: &[LineDiscount<Id>]) -> Result<i128, PricingError> {
    let mut sum = 0_i128;
    for (l, d) in lines.iter().zip(found) {
        sum += i128::from(l.price.checked_mul_qty(l.qty)?.amount()) - i128::from(d.discount.amount());
    }
    Ok(sum)
}

fn keep_best<Id: Copy>(out: &mut [LineDiscount<Id>], found: &[Option<Money>], source: Source<Id>) {
    for (o, f) in out.iter_mut().zip(found) {
        if let Some(d) = f
            && d.amount() > o.discount.amount()
        {
            *o = LineDiscount { discount: *d, source };
        }
    }
}

fn per_line<Id: Copy + PartialEq>(
    lines: &[PromoLine<Id>],
    id: Id,
    f: impl Fn(&PromoLine<Id>) -> Result<Money, PricingError>,
) -> Result<Vec<Option<Money>>, PricingError> {
    lines
        .iter()
        .map(|l| {
            if l.promos.contains(&id) {
                f(l).map(Some)
            } else {
                Ok(None)
            }
        })
        .collect()
}

/// «Второй товар»: товары акции по убыванию цены делятся на двойки, скидка — на второй товар двойки. Без пары — без
/// скидки. Так сумма такая же, как если пробить двойки отдельными чеками.
fn second_items<Id: Copy + PartialEq>(
    lines: &[PromoLine<Id>],
    id: Id,
    bp: i64,
    step: i64,
) -> Result<Vec<Option<Money>>, PricingError> {
    let mut mine: Vec<(usize, &PromoLine<Id>)> = lines
        .iter()
        .enumerate()
        .filter(|(_, l)| l.promos.contains(&id))
        .collect();
    mine.sort_by_key(|(_, l)| std::cmp::Reverse(l.price.amount()));
    let mut out = vec![None; lines.len()];
    let mut before = 0_i64;
    for (i, l) in mine {
        let after = before.checked_add(l.qty).ok_or(MoneyError::Overflow)?;
        // Вторые в двойках — чётные места по порядку.
        let seconds = after / 2 - before / 2;
        before = after;
        out[i] = Some(percent(l.price, 1, bp, step)?.checked_mul_qty(seconds)?);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::money::Currency;

    fn t(tenge: i64) -> Money {
        Money::new(tenge * 100, Currency::KZT)
    }
    fn line(price: i64, qty: i64, promos: &[u8]) -> PromoLine<u8> {
        PromoLine {
            qty,
            price: t(price),
            manual: t(0),
            promos: promos.to_vec(),
        }
    }
    fn promo(id: u8, effect: Effect) -> Promo<u8> {
        Promo { id, effect }
    }
    fn run(lines: &[PromoLine<u8>], promos: &[Promo<u8>]) -> Vec<(i64, Source<u8>)> {
        apply(lines, promos, 100)
            .unwrap()
            .into_iter()
            .map(|d| (d.discount.amount() / 100, d.source))
            .collect()
    }
    const NONE: (i64, Source<u8>) = (0, Source::None);

    #[test]
    fn percent_only_on_goods_of_the_promo() {
        // Макет кассы: ботильоны 22 000 ₸ −10 % = 2 200 ₸, туфли не в акции.
        let r = run(
            &[line(22_000, 1, &[1]), line(19_000, 1, &[])],
            &[promo(1, Effect::Percent(1000))],
        );
        assert_eq!(r, vec![(2_200, Source::Promo(1)), NONE]);
    }

    #[test]
    fn amount_is_taken_from_every_pair_and_never_above_the_price() {
        let p = [promo(1, Effect::Amount(t(2_000)))];
        assert_eq!(run(&[line(20_000, 2, &[1])], &p), vec![(4_000, Source::Promo(1))]);
        assert_eq!(run(&[line(1_500, 2, &[1])], &p), vec![(3_000, Source::Promo(1))]);
    }

    #[test]
    fn fixed_price_not_below_regular_gives_nothing() {
        let p = [promo(1, Effect::FixedPrice(t(15_000)))];
        assert_eq!(run(&[line(20_000, 2, &[1])], &p), vec![(10_000, Source::Promo(1))]);
        assert_eq!(run(&[line(14_000, 1, &[1])], &p), vec![NONE]);
        assert_eq!(run(&[line(15_000, 1, &[1])], &p), vec![NONE]);
    }

    #[test]
    fn biggest_discount_wins_and_they_do_not_add_up() {
        let promos = [
            promo(1, Effect::Percent(1000)),
            promo(2, Effect::FixedPrice(t(15_000))),
            promo(3, Effect::Percent(2000)),
        ];
        // 20 000: −10 % = 2 000, новая цена 15 000 = 5 000, −20 % = 4 000.
        assert_eq!(
            run(&[line(20_000, 1, &[1, 2, 3])], &promos),
            vec![(5_000, Source::Promo(2))]
        );
        // Равные скидки — первая по порядку.
        let same = [promo(1, Effect::Percent(1000)), promo(2, Effect::FixedPrice(t(18_000)))];
        assert_eq!(run(&[line(20_000, 1, &[1, 2])], &same), vec![(2_000, Source::Promo(1))]);
    }

    #[test]
    fn second_item_discount_goes_to_the_cheaper_of_each_two() {
        let p = [promo(1, Effect::SecondItem(5000))];
        // Вопрос 141: 30 и 25, 20 и 15 → 12 500 + 7 500 = 20 000 ₸.
        let lines = [
            line(15_000, 1, &[1]),
            line(30_000, 1, &[1]),
            line(20_000, 1, &[1]),
            line(25_000, 1, &[1]),
        ];
        assert_eq!(
            run(&lines, &p),
            vec![(7_500, Source::Promo(1)), NONE, NONE, (12_500, Source::Promo(1))]
        );
        // Один товар — без скидки; два одинаковых — на один; три — тоже на один.
        assert_eq!(run(&[line(20_000, 1, &[1])], &p), vec![NONE]);
        assert_eq!(run(&[line(20_000, 2, &[1])], &p), vec![(10_000, Source::Promo(1))]);
        assert_eq!(run(&[line(20_000, 3, &[1])], &p), vec![(10_000, Source::Promo(1))]);
        // Товар не из акции двойку не составляет.
        assert_eq!(
            run(&[line(20_000, 1, &[1]), line(10_000, 1, &[])], &p),
            vec![NONE, NONE]
        );
    }

    #[test]
    fn birthday_only_on_goods_without_other_promo() {
        let p = [promo(9, Effect::Birthday(1500)), promo(1, Effect::Percent(1000))];
        assert_eq!(
            run(&[line(20_000, 1, &[1, 9]), line(10_000, 1, &[9])], &p),
            vec![(2_000, Source::Promo(1)), (1_500, Source::Birthday(9))]
        );
    }

    #[test]
    fn check_sum_counts_after_other_discounts_and_keeps_the_bigger() {
        let p = [
            promo(1, Effect::Percent(2000)),
            promo(
                2,
                Effect::CheckSum {
                    from: t(50_000),
                    percent_bp: 1000,
                },
            ),
        ];
        // 30 000 −20 % + 26 000 = 50 000 ₸ — порог набран: у первой пары остаётся акция, у второй −10 %.
        assert_eq!(
            run(&[line(30_000, 1, &[1, 2]), line(26_000, 1, &[2])], &p),
            vec![(6_000, Source::Promo(1)), (2_600, Source::Promo(2))]
        );
        // 30 000 −20 % + 25 000 = 49 000 ₸ — не набран, хотя без скидок 55 000.
        assert_eq!(
            run(&[line(30_000, 1, &[1, 2]), line(25_000, 1, &[2])], &p),
            vec![(6_000, Source::Promo(1)), NONE]
        );
    }

    #[test]
    fn manual_discount_replaces_promo_only_when_bigger() {
        let p = [promo(1, Effect::Percent(1000))];
        let with = |manual| PromoLine {
            manual: t(manual),
            ..line(20_000, 1, &[1])
        };
        assert_eq!(run(&[with(3_000)], &p), vec![(3_000, Source::Manual)]);
        assert_eq!(run(&[with(2_000)], &p), vec![(2_000, Source::Promo(1))]);
        assert_eq!(run(&[with(500)], &p), vec![(2_000, Source::Promo(1))]);
    }

    #[test]
    fn rounding_never_exceeds_the_line() {
        // 99,95 ₸ −100 % с шагом 1 ₸ — не 100 ₸, а вся сумма строки.
        let l = PromoLine {
            qty: 1,
            price: Money::new(9_995, Currency::KZT),
            manual: t(0),
            promos: vec![1_u8],
        };
        let r = apply(&[l], &[promo(1, Effect::Percent(10_000))], 100).unwrap();
        assert_eq!(r[0].discount.amount(), 9_995);
        assert_eq!(apply(&[line(1, 0, &[])], &[], 100), Err(PricingError::QtyNotPositive));
    }

    #[test]
    fn price_for_label() {
        let p = |price, effect| unit_price(t(price), effect, 100).unwrap();
        assert_eq!(p(22_000, Effect::Percent(1000)), Some(t(19_800)));
        assert_eq!(p(22_000, Effect::Amount(t(2_000))), Some(t(20_000)));
        assert_eq!(p(22_000, Effect::FixedPrice(t(15_000))), Some(t(15_000)));
        assert_eq!(p(14_000, Effect::FixedPrice(t(15_000))), None);
        assert_eq!(p(22_000, Effect::SecondItem(5000)), None);
        assert!(percent_ok(1) && percent_ok(10_000) && !percent_ok(0) && !percent_ok(10_001));
    }
}
