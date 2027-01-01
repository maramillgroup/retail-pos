//! Сверка без базы (ТЗ §6.4, §7.1; ADR-0052): что считать недостачей, излишком, пересортицей и «найдено в другом
//! месте». На входе — посчитанное, остатки и основные места, на выходе — план, который проводит `posting`.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Duration, Utc};
use uuid::Uuid;

/// Посчитанное место: `at` — «Место готово».
#[derive(Clone, Debug)]
pub struct Place {
    pub id: Uuid,
    pub code: String,
    pub started: DateTime<Utc>,
    pub at: DateTime<Utc>,
}

/// Продажа или возврат размера в кассе.
#[derive(Clone, Copy, Debug)]
pub struct TillMove {
    pub at: DateTime<Utc>,
    pub sale: bool,
}

/// Пару, которую примеряли, когда считали её место, на полке не нашли, а продали уже после «Место готово».
const TRY_ON_MINUTES: i64 = 30;

/// Расхождение могла дать касса (ADR-0147): размер продали или вернули, пока считали места, где он лежит, — или
/// недостающую пару продали сразу после счёта. Где проданная пара была в момент сканирования, неизвестно.
fn sold_during(item: &Item, diff: i32, places: &[Place], moves: &[TillMove]) -> bool {
    let counted = || {
        places
            .iter()
            .filter(|p| item.found.iter().any(|(f, _)| *f == p.id) || Some(p.id) == item.main)
    };
    let (Some(from), Some(to)) = (counted().map(|p| p.started).min(), counted().map(|p| p.at).max()) else {
        return false;
    };
    let after = to + Duration::minutes(TRY_ON_MINUTES);
    diff != 0
        && moves
            .iter()
            .any(|m| m.at > from && (m.at <= to || diff < 0 && m.sale && m.at <= after))
}

/// Размер, который попадает в сверку.
#[derive(Clone, Debug)]
pub struct Item {
    pub sku: Uuid,
    pub product: Uuid,
    /// Порядок размера в сетке: пересортица ищет ближайший.
    pub sort: i32,
    /// Основное место: размера, иначе товара.
    pub main: Option<Uuid>,
    /// Остаток сейчас: недостача не больше него.
    pub balance: i32,
    /// Посчитано по местам.
    pub found: Vec<(Uuid, i32)>,
}

impl Item {
    pub fn fact(&self) -> i32 {
        self.found.iter().map(|(_, q)| q).sum()
    }
}

/// Момент, на который берётся остаток для сравнения: «Место готово» основного места, если размер нашли на нём или
/// не нашли нигде; иначе — последнее из мест, где его нашли. Продажи после этого момента учитываются сами.
pub fn moment(item: &Item, places: &[Place]) -> Option<DateTime<Utc>> {
    let at = |id: Uuid| places.iter().find(|p| p.id == id).map(|p| p.at);
    let main = item.main.and_then(at);
    let on_main = item.found.iter().any(|(p, _)| Some(*p) == item.main);
    if main.is_some() && (on_main || item.found.is_empty()) {
        return main;
    }
    item.found
        .iter()
        .filter_map(|(p, _)| at(*p))
        .max()
        .or_else(|| places.iter().map(|p| p.at).max())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Checked {
    pub sku: Uuid,
    pub book: i32,
    pub fact: i32,
    pub main: Option<Uuid>,
    /// Где нашли больше всего.
    pub target: Option<Uuid>,
    /// Основное место не посчитано, а количество не сошлось: не расхождение, нужно посчитать основное место.
    pub suggest: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Regrade {
    pub from: Uuid,
    pub to: Uuid,
    pub qty: i32,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Plan {
    pub checked: Vec<Checked>,
    pub shortages: Vec<(Uuid, i32)>,
    pub surpluses: Vec<(Uuid, i32)>,
    pub regrades: Vec<Regrade>,
    /// Зачёты, которые сняли при сверке: их можно вернуть.
    pub regrades_off: Vec<Regrade>,
    /// Размеры, проданные во время счёта: их расхождение не исправляется, а пересчитывается (ADR-0147). В зачёт
    /// пересортицы не входят.
    pub sold: HashSet<Uuid>,
    /// Размер, прежнее место, новое место.
    pub moved: Vec<(Uuid, Option<Uuid>, Uuid)>,
}

pub struct Input<'a> {
    pub full: bool,
    pub places: &'a [Place],
    pub items: &'a [Item],
    /// Остаток на момент сравнения.
    pub book: &'a HashMap<Uuid, i32>,
    pub off: &'a HashSet<(Uuid, Uuid)>,
    /// Продажи и возвраты с начала счёта.
    pub till: &'a HashMap<Uuid, Vec<TillMove>>,
}

pub fn plan(input: &Input<'_>) -> Plan {
    let mut out = Plan::default();
    // Чего не хватает (−) и что лишнее (+) по каждому размеру.
    let mut diffs: Vec<(&Item, i32)> = Vec::new();
    for i in input.items {
        let fact = i.fact();
        let book = input.book.get(&i.sku).copied().unwrap_or(0);
        let main_counted = i.main.is_some_and(|m| input.places.iter().any(|p| p.id == m));
        let target = target(i, input.places);
        let suggest = !input.full && !main_counted && if i.main.is_some() { fact != book } else { fact < book };
        // Без основного места недостачи в частичной нет, но место, где товар нашли, известно точно.
        if let Some(t) = target
            && Some(t) != i.main
            && (!suggest || i.main.is_none())
        {
            out.moved.push((i.sku, i.main, t));
        }
        if !suggest {
            let d = fact - book;
            let d = if d < 0 { -((-d).min(i.balance.max(0))) } else { d };
            if d != 0 {
                diffs.push((i, d));
            }
            let moves = input.till.get(&i.sku).map_or(&[][..], Vec::as_slice);
            if sold_during(i, d, input.places, moves) {
                out.sold.insert(i.sku);
            }
        }
        out.checked.push(Checked {
            sku: i.sku,
            book,
            fact,
            main: i.main,
            target,
            suggest: suggest && i.main.is_some(),
        });
    }
    let (sold, mut diffs): (Vec<_>, Vec<_>) = diffs.into_iter().partition(|(i, _)| out.sold.contains(&i.sku));
    out.regrades = offset(&mut diffs, |a, b| !input.off.contains(&(a, b)));
    // Что зачлось бы, если вернуть снятые зачёты, — только подсказка для сверки.
    out.regrades_off = offset(&mut diffs.clone(), |a, b| input.off.contains(&(a, b)));
    for (i, d) in diffs.into_iter().chain(sold) {
        match d {
            0 => {}
            d if d < 0 => out.shortages.push((i.sku, -d)),
            d => out.surpluses.push((i.sku, d)),
        }
    }
    out
}

/// Пересортица: недостача одного размера против излишка другого внутри одного товара, в равном количестве,
/// ближайшие размеры — первыми.
fn offset(diffs: &mut [(&Item, i32)], allowed: impl Fn(Uuid, Uuid) -> bool) -> Vec<Regrade> {
    let mut pairs: Vec<(u32, usize, usize)> = Vec::new();
    for (a, (from, short)) in diffs.iter().enumerate() {
        for (b, (to, extra)) in diffs.iter().enumerate() {
            if *short < 0 && *extra > 0 && from.product == to.product && allowed(from.sku, to.sku) {
                pairs.push((from.sort.abs_diff(to.sort), a, b));
            }
        }
    }
    pairs.sort_unstable();
    let mut out = Vec::new();
    for (_, a, b) in pairs {
        let qty = (-diffs[a].1).min(diffs[b].1);
        if qty > 0 {
            diffs[a].1 += qty;
            diffs[b].1 -= qty;
            out.push(Regrade {
                from: diffs[a].0.sku,
                to: diffs[b].0.sku,
                qty,
            });
        }
    }
    out
}

/// Место, где нашли больше всего; поровну — основное, иначе первое по коду.
fn target(i: &Item, places: &[Place]) -> Option<Uuid> {
    let code = |id: Uuid| {
        places
            .iter()
            .find(|p| p.id == id)
            .map(|p| p.code.as_str())
            .unwrap_or_default()
    };
    i.found
        .iter()
        .max_by(|a, b| {
            a.1.cmp(&b.1)
                .then_with(|| (Some(a.0) == i.main).cmp(&(Some(b.0) == i.main)))
                .then_with(|| code(b.0).cmp(code(a.0)))
        })
        .map(|(p, _)| *p)
}

/// «A1–A4» для трёх мест подряд и больше, иначе через запятую. `codes` — в порядке мест магазина, `true` — выбрано.
pub fn places_text(codes: &[(String, bool)]) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut i = 0;
    while i < codes.len() {
        if !codes[i].1 {
            i += 1;
            continue;
        }
        let start = i;
        while i < codes.len() && codes[i].1 {
            i += 1;
        }
        if i - start >= 3 {
            parts.push(format!("{}–{}", codes[start].0, codes[i - 1].0));
        } else {
            parts.extend(codes[start..i].iter().map(|c| c.0.clone()));
        }
    }
    parts.join(", ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    fn place(n: u128, code: &str, minute: i64) -> Place {
        Place {
            id: id(n),
            code: code.into(),
            started: DateTime::from_timestamp((minute - 5) * 60, 0).unwrap_or_default(),
            at: DateTime::from_timestamp(minute * 60, 0).unwrap_or_default(),
        }
    }

    fn item(sku: u128, sort: i32, main: Option<u128>, balance: i32, found: &[(u128, i32)]) -> Item {
        Item {
            sku: id(sku),
            product: id(900),
            sort,
            main: main.map(id),
            balance,
            found: found.iter().map(|(p, q)| (id(*p), *q)).collect(),
        }
    }

    fn run(full: bool, places: &[Place], items: &[Item], off: &[(u128, u128)]) -> Plan {
        let book = items.iter().map(|i| (i.sku, i.balance)).collect();
        let off = off.iter().map(|(a, b)| (id(*a), id(*b))).collect();
        plan(&Input {
            full,
            places,
            items,
            book: &book,
            off: &off,
            till: &HashMap::new(),
        })
    }

    #[test]
    fn moment_is_the_main_place_or_the_last_found() {
        let p = [place(1, "A1", 10), place(2, "A2", 20)];
        let at = |i: &Item| moment(i, &p).map(|t| t.timestamp() / 60);
        assert_eq!(at(&item(11, 0, Some(1), 1, &[(1, 1), (2, 1)])), Some(10));
        assert_eq!(at(&item(11, 0, Some(1), 1, &[])), Some(10));
        assert_eq!(at(&item(11, 0, Some(1), 1, &[(2, 1)])), Some(20));
        assert_eq!(at(&item(11, 0, Some(3), 1, &[])), Some(20));
        assert_eq!(at(&item(11, 0, None, 1, &[(1, 1)])), Some(10));
    }

    #[test]
    fn full_not_found_is_a_shortage() {
        let p = run(true, &[place(1, "A1", 1)], &[item(11, 0, None, 3, &[])], &[]);
        assert_eq!(p.shortages, [(id(11), 3)]);
        assert!(p.moved.is_empty() && p.surpluses.is_empty());
    }

    #[test]
    fn partial_without_the_main_place_only_suggests() {
        let places = [place(1, "A1", 1)];
        // Сошлось — место обновится; не сошлось — посчитать основное место.
        let same = run(false, &places, &[item(11, 0, Some(5), 2, &[(1, 2)])], &[]);
        assert_eq!(same.moved, [(id(11), Some(id(5)), id(1))]);
        let part = run(false, &places, &[item(11, 0, Some(5), 2, &[(1, 1)])], &[]);
        assert!(part.moved.is_empty() && part.shortages.is_empty());
        assert!(part.checked[0].suggest);
        // Основное место посчитано — недостача.
        let p = [place(1, "A1", 1), place(5, "B1", 2)];
        let counted = run(false, &p, &[item(11, 0, Some(5), 2, &[(1, 1)])], &[]);
        assert_eq!(counted.shortages, [(id(11), 1)]);
        assert_eq!(counted.moved, [(id(11), Some(id(5)), id(1))]);
    }

    #[test]
    fn regrade_takes_the_nearest_size_in_equal_quantity() {
        let p = [place(1, "A1", 1)];
        let items = [
            item(37, 37, Some(1), 3, &[(1, 1)]),
            item(38, 38, Some(1), 0, &[(1, 1)]),
            item(41, 41, Some(1), 0, &[(1, 2)]),
        ];
        let full = run(true, &p, &items, &[]);
        assert_eq!(
            full.regrades,
            [
                Regrade {
                    from: id(37),
                    to: id(38),
                    qty: 1
                },
                Regrade {
                    from: id(37),
                    to: id(41),
                    qty: 1
                }
            ]
        );
        assert_eq!((full.shortages.len(), full.surpluses), (0, vec![(id(41), 1)]));
        // Снятый зачёт — снова недостача и излишек, но его можно вернуть.
        let off = run(true, &p, &items, &[(37, 38), (37, 41)]);
        assert!(off.regrades.is_empty());
        assert_eq!(off.regrades_off.len(), 2);
        assert_eq!(off.shortages, [(id(37), 2)]);
    }

    #[test]
    fn different_products_are_not_offset() {
        let mut other = item(38, 38, Some(1), 0, &[(1, 1)]);
        other.product = id(901);
        let p = run(true, &[place(1, "A1", 1)], &[item(37, 37, Some(1), 1, &[]), other], &[]);
        assert!(p.regrades.is_empty());
        assert_eq!((p.shortages.len(), p.surpluses.len()), (1, 1));
    }

    #[test]
    fn shortage_is_not_bigger_than_the_stock_left() {
        let places = [place(1, "A1", 1)];
        let items = [item(11, 0, Some(1), 1, &[])];
        let book = HashMap::from([(id(11), 3)]);
        let p = plan(&Input {
            full: true,
            places: &places,
            items: &items,
            book: &book,
            off: &HashSet::new(),
            till: &HashMap::new(),
        });
        assert_eq!(p.shortages, [(id(11), 1)]);
    }

    #[test]
    fn places_are_shown_as_ranges() {
        let t = |s: &[(&str, bool)]| places_text(&s.iter().map(|(c, x)| ((*c).to_owned(), *x)).collect::<Vec<_>>());
        assert_eq!(t(&[("A1", true), ("A2", true), ("A3", true), ("A4", true)]), "A1–A4");
        assert_eq!(
            t(&[("A1", true), ("A2", true), ("A3", false), ("B1", true)]),
            "A1, A2, B1"
        );
        assert_eq!(t(&[]), "");
    }

    /// Продажа во время счёта места, между счётом двух мест размера и сразу после счёта — пересчёт; до счёта, спустя
    /// время или без расхождения — нет.
    #[test]
    fn sold_during_the_count_is_recounted() {
        // A1 считали с 5-й по 10-ю минуту, A2 — с 35-й по 40-ю.
        let places = [place(1, "A1", 10), place(2, "A2", 40)];
        let run = |i: Item, book: i32, minute: i64, sale: bool| {
            let at = DateTime::from_timestamp(minute * 60, 0).unwrap_or_default();
            let sku = i.sku;
            plan(&Input {
                full: true,
                places: &places,
                items: &[i],
                book: &HashMap::from([(sku, book)]),
                off: &HashSet::new(),
                till: &HashMap::from([(sku, vec![TillMove { at, sale }])]),
            })
            .sold
            .len()
        };
        let on_a1 = |qty: i32| item(11, 0, Some(1), 3, &[(1, qty)]);
        assert_eq!(run(on_a1(3), 2, 7, true), 1, "отсканировали, потом продали");
        assert_eq!(run(on_a1(2), 2, 7, true), 0, "сошлось");
        assert_eq!(run(on_a1(1), 2, 3, true), 0, "продали до счёта");
        assert_eq!(run(on_a1(1), 2, 20, true), 1, "примеряли во время счёта");
        assert_eq!(run(on_a1(1), 2, 60, true), 0, "продали намного позже");
        assert_eq!(
            run(on_a1(3), 2, 20, true),
            0,
            "лишнюю пару продажа после счёта не объясняет"
        );
        assert_eq!(run(on_a1(1), 2, 20, false), 0, "вернули после счёта");
        let both = item(11, 0, Some(1), 3, &[(1, 1), (2, 1)]);
        assert_eq!(run(both, 3, 25, true), 1, "второе место ещё не считали");
    }

    #[test]
    fn sold_size_is_not_offset() {
        let p = [place(1, "A1", 10)];
        let items = [item(37, 37, Some(1), 2, &[(1, 1)]), item(38, 38, Some(1), 0, &[(1, 1)])];
        let at = DateTime::from_timestamp(7 * 60, 0).unwrap_or_default();
        let r = plan(&Input {
            full: true,
            places: &p,
            items: &items,
            book: &HashMap::from([(id(37), 2)]),
            off: &HashSet::new(),
            till: &HashMap::from([(id(37), vec![TillMove { at, sale: true }])]),
        });
        assert!(r.regrades.is_empty());
        assert_eq!((r.shortages, r.surpluses), (vec![(id(37), 1)], vec![(id(38), 1)]));
        assert_eq!(r.sold, HashSet::from([id(37)]));
    }
}
