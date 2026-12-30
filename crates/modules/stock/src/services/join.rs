//! Черновик меняют на нескольких устройствах сразу (ADR-0137): правка сотрудника накладывается на то, что в документе
//! сейчас. Разные строки остаются обе, у одной строки действует последняя правка каждого поля.

use std::collections::{HashMap, HashSet};
use std::hash::Hash;

use contracts::stock::{DocumentInput, LineInput};
use uuid::Uuid;

/// Изменённое сотрудником; не менял — то, что в документе сейчас.
fn pick<T: PartialEq + Clone>(base: &T, mine: &T, now: T) -> T {
    if base == mine { now } else { mine.clone() }
}

/// `base` — каким документ был у сотрудника, `mine` — каким он его сохраняет, `now` — какой он сейчас. `key` — что
/// считать одной строкой, `product` — товар размера: цена у него одна на все размеры.
pub(super) fn join<K: Eq + Hash>(
    base: &DocumentInput,
    mine: &DocumentInput,
    now: DocumentInput,
    key: impl Fn(&LineInput) -> K,
    product: impl Fn(Uuid) -> Uuid,
) -> DocumentInput {
    let was: HashMap<K, &LineInput> = base.lines.iter().map(|l| (key(l), l)).collect();
    let mut given: HashMap<K, &LineInput> = mine.lines.iter().map(|l| (key(l), l)).collect();
    let mut prices: HashMap<Uuid, (Option<i64>, Option<i64>)> = HashMap::new();
    for l in &mine.lines {
        if was
            .get(&key(l))
            .is_none_or(|b| (b.sale_price, b.new_price) != (l.sale_price, l.new_price))
        {
            prices.insert(product(l.sku_id), (l.sale_price, l.new_price));
        }
    }
    let mut lines = Vec::with_capacity(now.lines.len());
    let mut kept: HashSet<K> = HashSet::new();
    for n in now.lines {
        let k = key(&n);
        let line = match (was.get(&k), given.remove(&k)) {
            // Строки у сотрудника ещё не было: её добавили на другом устройстве.
            (None, None) => n,
            // Он её убрал.
            (Some(_), None) => continue,
            // Тот же размер добавили и здесь, и там: действует последняя правка.
            (None, Some(m)) => m.clone(),
            (Some(b), Some(m)) => LineInput {
                sku_id: n.sku_id,
                qty: pick(&b.qty, &m.qty, n.qty),
                unit_cost: pick(&b.unit_cost, &m.unit_cost, n.unit_cost),
                sale_price: pick(&b.sale_price, &m.sale_price, n.sale_price),
                new_price: pick(&b.new_price, &m.new_price, n.new_price),
                location_id: pick(&b.location_id, &m.location_id, n.location_id),
                reason_id: pick(&b.reason_id, &m.reason_id, n.reason_id),
                reason_text: pick(&b.reason_text, &m.reason_text, n.reason_text),
                comment: pick(&b.comment, &m.comment, n.comment),
                photo_file_ids: pick(&b.photo_file_ids, &m.photo_file_ids, n.photo_file_ids),
            },
        };
        kept.insert(k);
        lines.push(line);
    }
    for m in &mine.lines {
        let k = key(m);
        // Строку убрали на другом устройстве, а здесь не меняли — её больше нет.
        if kept.contains(&k) || was.get(&k).is_some_and(|b| *b == m) {
            continue;
        }
        kept.insert(k);
        lines.push(m.clone());
    }
    for l in &mut lines {
        if let Some((sale, new)) = prices.get(&product(l.sku_id)) {
            (l.sale_price, l.new_price) = (*sale, *new);
        }
    }
    DocumentInput {
        version: None,
        doc_date: pick(&base.doc_date, &mine.doc_date, now.doc_date),
        supplier_id: pick(&base.supplier_id, &mine.supplier_id, now.supplier_id),
        supplier_doc_no: pick(&base.supplier_doc_no, &mine.supplier_doc_no, now.supplier_doc_no),
        supplier_doc_date: pick(&base.supplier_doc_date, &mine.supplier_doc_date, now.supplier_doc_date),
        reason_id: pick(&base.reason_id, &mine.reason_id, now.reason_id),
        comment: pick(&base.comment, &mine.comment, now.comment),
        lines,
        base: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: Uuid = Uuid::from_u128(1);
    const B: Uuid = Uuid::from_u128(2);
    const C: Uuid = Uuid::from_u128(3);

    fn doc(comment: &str, lines: &[(Uuid, i32, i64)]) -> DocumentInput {
        DocumentInput {
            comment: Some(comment.into()),
            lines: lines
                .iter()
                .map(|(sku_id, qty, price)| LineInput {
                    sku_id: *sku_id,
                    qty: Some(*qty),
                    sale_price: Some(*price),
                    ..LineInput::default()
                })
                .collect(),
            ..DocumentInput::default()
        }
    }

    fn joined(base: &DocumentInput, mine: &DocumentInput, now: DocumentInput) -> (String, Vec<(Uuid, i32, i64)>) {
        // Размеры A и B — один товар, C — другой.
        let product = |s: Uuid| if s == B { A } else { s };
        let d = join(base, mine, now, |l| l.sku_id, product);
        let lines = d.lines.iter();
        (
            d.comment.unwrap(),
            lines
                .map(|l| (l.sku_id, l.qty.unwrap(), l.sale_price.unwrap()))
                .collect(),
        )
    }

    #[test]
    fn different_lines_of_two_people_stay() {
        let base = doc("", &[(A, 1, 10)]);
        let (comment, lines) = joined(
            &base,
            &doc("", &[(A, 5, 10)]),
            doc("с телефона", &[(A, 1, 10), (C, 2, 30)]),
        );
        assert_eq!(comment, "с телефона");
        assert_eq!(lines, [(A, 5, 10), (C, 2, 30)]);
    }

    #[test]
    fn the_last_change_of_one_line_wins() {
        let base = doc("", &[(A, 1, 10)]);
        assert_eq!(
            joined(&base, &doc("", &[(A, 3, 10)]), doc("", &[(A, 7, 10)])).1,
            [(A, 3, 10)]
        );
        // Количество и цену изменили разные люди: остаются обе правки.
        assert_eq!(
            joined(&base, &doc("", &[(A, 3, 10)]), doc("", &[(A, 1, 20)])).1,
            [(A, 3, 20)]
        );
    }

    #[test]
    fn removed_lines_do_not_come_back() {
        let base = doc("", &[(A, 1, 10), (C, 1, 30)]);
        // Убрали там, здесь меняли другую строку; убрали здесь, там меняли другую.
        assert_eq!(
            joined(&base, &doc("", &[(A, 2, 10), (C, 1, 30)]), doc("", &[(A, 1, 10)])).1,
            [(A, 2, 10)]
        );
        assert_eq!(
            joined(&base, &doc("", &[(A, 1, 10)]), doc("", &[(A, 4, 10), (C, 1, 30)])).1,
            [(A, 4, 10)]
        );
    }

    #[test]
    fn a_product_has_one_price() {
        let base = doc("", &[(A, 1, 10)]);
        let got = joined(&base, &doc("", &[(A, 1, 25)]), doc("", &[(A, 1, 10), (B, 1, 10)]));
        assert_eq!(got.1, [(A, 1, 25), (B, 1, 25)]);
    }
}
