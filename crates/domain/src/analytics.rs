//! Правила «Главной» и «Аналитики» (ТЗ §7.4, §9.2, §9.6; ADR-0071): доли и изменения, группы ABC, совет по
//! залежавшемуся товару, раскладка закупа по размерам, часы пик. Суммы на входе уже посчитаны по документам.

/// Доля `part` от `whole` в сотых процента, половина — от нуля; `None` — делить не на что.
pub fn share_bp(part: i64, whole: i64) -> Option<i64> {
    ratio(part, 10_000, whole)
}

/// На сколько изменилось к `before`, сотые доли процента; `None` — сравнивать не с чем.
pub fn change_bp(now: i64, before: i64) -> Option<i64> {
    if before <= 0 {
        return None;
    }
    share_bp(now.checked_sub(before)?, before)
}

/// `a × k / b` с округлением половины от нуля; `None` — `b` не положительное или результат не помещается.
pub fn ratio(a: i64, k: i64, b: i64) -> Option<i64> {
    if b <= 0 {
        return None;
    }
    let n = i128::from(a) * i128::from(k);
    let half = i128::from(b) / 2;
    let rounded = if n < 0 {
        (n - half) / i128::from(b)
    } else {
        (n + half) / i128::from(b)
    };
    i64::try_from(rounded).ok()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Abc {
    A,
    B,
    C,
}

impl Abc {
    pub fn code(self) -> &'static str {
        match self {
            Abc::A => "A",
            Abc::B => "B",
            Abc::C => "C",
        }
    }
}

/// Группы ABC: A — товары, которые дают первые 80 % прибыли, B — следующие 15 %, C — остальные, убыточные и с нулём.
/// Порядок ответа — как на входе; `None` — вклад не известен (нет закупочной цены), в группы не входит.
pub fn abc(values: &[Option<i64>]) -> Vec<Option<Abc>> {
    let mut order: Vec<(usize, i64)> = values
        .iter()
        .enumerate()
        .filter_map(|(i, v)| v.map(|v| (i, v)))
        .collect();
    order.sort_by_key(|(i, v)| (std::cmp::Reverse(*v), *i));
    let total: i128 = order.iter().map(|(_, v)| i128::from((*v).max(0))).sum();
    let mut out = vec![None; values.len()];
    let mut before: i128 = 0;
    for (i, v) in order {
        // Группа — по тому, сколько набрано до этого товара: единственный товар — A, а не C.
        out[i] = Some(if v <= 0 {
            Abc::C
        } else if before * 100 < total * 80 {
            Abc::A
        } else if before * 100 < total * 95 {
            Abc::B
        } else {
            Abc::C
        });
        before += i128::from(v.max(0));
    }
    out
}

/// Раскладка закупа: `pack` единиц по размерам пропорционально проданному (наибольшие остатки); сумма — ровно `pack`.
/// Ничего не продано — пусто.
pub fn pack(sold: &[i64], pack: i64) -> Vec<i64> {
    let sold: Vec<i64> = sold.iter().map(|v| (*v).max(0)).collect();
    let total: i64 = sold.iter().sum();
    if total == 0 || pack <= 0 {
        return Vec::new();
    }
    let mut out: Vec<i64> = sold.iter().map(|v| v * pack / total).collect();
    let mut rest: Vec<(usize, i64)> = sold.iter().map(|v| v * pack % total).enumerate().collect();
    rest.sort_by_key(|(i, r)| (std::cmp::Reverse(*r), *i));
    let missing = pack - out.iter().sum::<i64>();
    for (i, _) in rest.into_iter().take(usize::try_from(missing).unwrap_or(0)) {
        out[i] += 1;
    }
    out
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Advice {
    /// Не сезон: убрать до сезона или скидка 30 %.
    OffSeason,
    /// Остались крайние размеры: комплект со скидкой 20 %.
    LastSizes,
    /// Сезон идёт: скидка 20 % и на витрину.
    InSeason,
}

impl Advice {
    pub fn code(self) -> &'static str {
        match self {
            Advice::OffSeason => "off_season",
            Advice::LastSizes => "last_sizes",
            Advice::InSeason => "in_season",
        }
    }

    pub fn percent(self) -> i64 {
        match self {
            Advice::OffSeason => 30,
            Advice::LastSizes | Advice::InSeason => 20,
        }
    }
}

/// Сезон товара идёт в месяце `month` (1–12): зима — октябрь–февраль, лето — май–август, демисезон — март–май и
/// август–ноябрь; всесезонный и без сезона — всегда.
pub fn in_season(season: &str, month: u32) -> bool {
    match season {
        "winter" => month >= 10 || month <= 2,
        "summer" => (5..=8).contains(&month),
        "demi" => (3..=5).contains(&month) || (8..=11).contains(&month),
        _ => true,
    }
}

/// Что делать с залежавшимся товаром. `sizes` — сколько размеров у товара, `left` — в скольких есть остаток.
pub fn advice(season: &str, month: u32, sizes: usize, left: usize) -> Advice {
    if !in_season(season, month) {
        Advice::OffSeason
    } else if sizes >= 3 && left * 2 < sizes {
        Advice::LastSizes
    } else {
        Advice::InSeason
    }
}

/// Цена со скидкой `percent`, вниз до шага цены магазина; меньше шага не бывает.
pub fn sale_price(price: i64, percent: i64, step: i64) -> i64 {
    let step = step.max(1);
    let cut = i64::try_from(i128::from(price) * i128::from(100 - percent) / 100).unwrap_or(price);
    (cut / step * step).max(step.min(price))
}

/// Насыщенность клетки 0–4: 0 — пусто, 4 — самые большие.
pub fn level(value: i64, max: i64) -> u8 {
    if value <= 0 || max <= 0 {
        return 0;
    }
    let k = (i128::from(value) * 4 + i128::from(max) - 1) / i128::from(max);
    u8::try_from(k).unwrap_or(4).min(4)
}

/// Часы пик: самая большая клетка и соседние часы того же дня, где не меньше трёх четвертей от неё.
/// Ответ — (день, первый час, час после последнего) по индексам; пусто — продаж нет.
pub fn peak(days: &[Vec<i64>]) -> Option<(usize, usize, usize)> {
    let mut best: Option<(usize, usize, i64)> = None;
    for (d, hours) in days.iter().enumerate() {
        for (h, v) in hours.iter().enumerate() {
            if *v > best.map_or(0, |b| b.2) {
                best = Some((d, h, *v));
            }
        }
    }
    let (d, h, max) = best?;
    let near = |x: usize| days[d][x] * 4 >= max * 3;
    let mut from = h;
    while from > 0 && near(from - 1) {
        from -= 1;
    }
    let mut to = h + 1;
    while to < days[d].len() && near(to) {
        to += 1;
    }
    Some((d, from, to))
}

/// Сколько чеков должно быть в часе пик и в скольких разных датах этого дня недели были продажи, чтобы советовать.
const PEAK_CHECKS: i64 = 10;
const PEAK_DATES: i64 = 4;

/// Можно ли по этому часу советовать, когда нужны продавцы (замечание 495). Нужны сразу три условия:
/// - продажи хотя бы в четырёх разных датах этого дня недели — один удачный четверг не закономерность;
/// - в самом часе не меньше 10 чеков;
/// - это больше среднего рабочего часа на четыре корня из среднего. Число чеков в часе само колеблется примерно на
///   корень из среднего, а сравниваются десятки часов сразу: меньшая разница часто бывает случайной.
///
/// `checks` — чеков в этом часе, `total` — всего за период, `hours` — часов в неделе, когда магазин продаёт.
pub fn peak_is_steady(checks: i64, total: i64, hours: i64, dates: i64) -> bool {
    if checks < PEAK_CHECKS || dates < PEAK_DATES || hours <= 0 {
        return false;
    }
    let (checks, total, hours) = (i128::from(checks), i128::from(total), i128::from(hours));
    let over = checks * hours - total;
    over > 0 && over * over >= 16 * total * hours
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shares_and_changes() {
        assert_eq!(share_bp(1, 3), Some(3_333));
        assert_eq!(share_bp(-1, 3), Some(-3_333));
        assert_eq!(share_bp(1, 0), None);
        // Макет Main: 184 500 к 164 700 — +12 %.
        assert_eq!(change_bp(18_450_000, 16_470_000), Some(1_202));
        assert_eq!(change_bp(50, 100), Some(-5_000));
        assert_eq!(change_bp(50, 0), None);
        assert_eq!(ratio(i64::MAX, 10_000, 1), None);
    }

    /// Прибыль 700, 150, 100, 40, 10 — всего 1 000: до второго набрано 70 %, до третьего 85 %, до четвёртого 95 %.
    #[test]
    fn abc_by_share_of_profit() {
        use Abc::{A, B, C};
        let v = [
            Some(100),
            Some(700),
            None,
            Some(150),
            Some(10),
            Some(40),
            Some(-5),
            Some(0),
        ];
        assert_eq!(
            abc(&v),
            [Some(B), Some(A), None, Some(A), Some(C), Some(C), Some(C), Some(C)]
        );
        assert_eq!(abc(&[Some(5)]), [Some(A)]);
        assert_eq!(abc(&[]), []);
        assert_eq!(A.code(), "A");
        assert_eq!((B.code(), C.code()), ("B", "C"));
    }

    /// Макет Analytics: продано 3, 18, 41, 52, 44, 27, 9, 4 (всего 198) — на 12 пар.
    #[test]
    fn pack_of_twelve_sums_up() {
        let p = pack(&[3, 18, 41, 52, 44, 27, 9, 4], 12);
        assert_eq!(p, [0, 1, 2, 3, 3, 2, 1, 0]);
        assert_eq!(p.iter().sum::<i64>(), 12);
        assert_eq!(pack(&[1, 1, 1], 2), [1, 1, 0]);
        assert!(pack(&[0, -2], 12).is_empty());
    }

    #[test]
    fn advice_by_season_and_sizes() {
        assert_eq!(advice("summer", 12, 5, 4), Advice::OffSeason);
        assert_eq!(advice("winter", 12, 5, 4), Advice::InSeason);
        assert_eq!(advice("winter", 12, 5, 2), Advice::LastSizes);
        assert_eq!(advice("", 7, 1, 1), Advice::InSeason);
        assert!(in_season("demi", 9) && !in_season("demi", 1));
        assert_eq!(
            [Advice::OffSeason, Advice::LastSizes, Advice::InSeason].map(|a| (a.code(), a.percent())),
            [("off_season", 30), ("last_sizes", 20), ("in_season", 20)]
        );
    }

    #[test]
    fn discount_price_goes_down_to_step() {
        // 14 990 ₸ − 30 % = 10 493 ₸, шаг 10 ₸ — 10 490 ₸.
        assert_eq!(sale_price(1_499_000, 30, 1_000), 1_049_000);
        assert_eq!(sale_price(500, 30, 1_000), 500);
        assert_eq!(sale_price(2_700_000, 20, 100), 2_160_000);
    }

    /// 70 рабочих часов в неделю, 280 чеков за период — в среднем 4 в часе, порог 4 + 4 × 2 = 12.
    #[test]
    fn advice_needs_enough_sales() {
        assert!(peak_is_steady(12, 280, 70, 4));
        assert!(!peak_is_steady(11, 280, 70, 4));
        // Мало дат, мало чеков в часе, все часы одинаковы.
        assert!(!peak_is_steady(12, 280, 70, 3));
        assert!(!peak_is_steady(9, 14, 70, 9));
        assert!(!peak_is_steady(40, 2_800, 70, 9));
        assert!(!peak_is_steady(0, 0, 0, 0));
    }

    #[test]
    fn levels_and_peak() {
        assert_eq!(
            [0, 1, 25, 26, 50, 75, 76, 100].map(|v| level(v, 100)),
            [0, 1, 1, 2, 2, 3, 4, 4]
        );
        assert_eq!(level(5, 0), 0);
        let week = vec![vec![1, 2, 1], vec![6, 8, 10], vec![0, 0, 0]];
        assert_eq!(peak(&week), Some((1, 1, 3)));
        assert_eq!(peak(&[vec![0, 0]]), None);
    }
}
