//! Ячейка «Размеры» при загрузке прихода из Excel (ADR-0028 п. 5): «36, 36,5, 37×2» — 36, 36,5, 37, 37.
//!
//! - разделитель размеров — запятая с пробелом после неё или точка с запятой;
//! - запятая или точка без пробела между цифрами — половинный размер («36,5» и «36.5» = 36,5);
//! - несколько пар — повтором «37, 37» или множителем «37×2» (знаки «×», «x», «х», «*»);
//! - ряд размеров — через дефис или тире: «36-38» = 36, 37, 38; с половинным краем шаг — половина
//!   («36,5-37,5» = 36,5, 37, 37,5); множитель — к каждому размеру ряда («36-38×2»; замечание 300).

use std::fmt;

/// Размер и сколько пар: «37» × 2. Подпись — как в сетке: половинный через запятую («36,5»).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SizeQty {
    pub label: String,
    pub qty: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SizesError {
    Empty,
    /// Часть ячейки не похожа на размер: «4а».
    Bad(String),
    /// Множитель не число: «37×два».
    BadCount(String),
    /// Множитель «×0» (замечание 216 к b1.7: сказать, что не так).
    ZeroCount(String),
}

impl fmt::Display for SizesError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SizesError::Empty => f.write_str(i18n::tr("sizes-none")),
            SizesError::Bad(s) => f.write_str(&i18n::t!("sizes-bad-size", s = s)),
            SizesError::BadCount(s) => f.write_str(&i18n::t!("sizes-bad-qty", s = s)),
            SizesError::ZeroCount(s) => f.write_str(&i18n::t!("sizes-qty-range", s = s)),
        }
    }
}

/// Знаки множителя-буквы: латинские и русские «x», «х» — их можно спутать с буквенным размером («XL»).
const TIMES_LETTERS: [char; 4] = ['x', 'X', 'х', 'Х'];

/// Где в части ячейки знак множителя: «×» и «*» — всегда; буква «x» / «х» — если после неё число
/// («37x2»), или если перед ней цифра («37xдва» — ошибка количества). В «XL» буква — часть размера.
fn times_at(part: &str) -> Option<usize> {
    if let Some(i) = part.rfind(['×', '*']) {
        return Some(i);
    }
    let (i, c) = part.char_indices().rev().find(|(_, c)| TIMES_LETTERS.contains(c))?;
    let rest = part[i + c.len_utf8()..].trim();
    let before = part[..i].trim_end().chars().last();
    let digits = !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit());
    (digits || before.is_some_and(|b| b.is_ascii_digit())).then_some(i)
}

/// Размеры по порядку первого появления; повторы складываются.
pub fn parse(cell: &str) -> Result<Vec<SizeQty>, SizesError> {
    let mut out: Vec<SizeQty> = Vec::new();
    for part in split(cell) {
        let (size, count) = match times_at(&part) {
            Some(i) => {
                let (a, b) = part.split_at(i);
                let n = b.chars().skip(1).collect::<String>();
                let n: u32 = n.trim().parse().map_err(|_| SizesError::BadCount(part.clone()))?;
                if n == 0 {
                    return Err(SizesError::ZeroCount(part.clone()));
                }
                (a.trim().to_owned(), n)
            }
            None => (part.clone(), 1),
        };
        let labels = match range(&size) {
            Some(r) => r,
            None => vec![label(&size).ok_or_else(|| SizesError::Bad(size.clone()))?],
        };
        for label in labels {
            match out.iter_mut().find(|s| s.label == label) {
                Some(s) => s.qty += count,
                None => out.push(SizeQty { label, qty: count }),
            }
        }
    }
    if out.is_empty() {
        return Err(SizesError::Empty);
    }
    Ok(out)
}

/// Как программа поняла ячейку: «36 · 36,5 · 37 ×2».
pub fn describe(sizes: &[SizeQty]) -> String {
    sizes
        .iter()
        .map(|s| {
            if s.qty > 1 {
                format!("{} ×{}", s.label, s.qty)
            } else {
                s.label.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" · ")
}

/// Части ячейки: «;» — всегда разделитель; «,» — разделитель, только если после неё пробел (или конец).
fn split(cell: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    let chars: Vec<char> = cell.chars().collect();
    for (i, c) in chars.iter().enumerate() {
        let sep = *c == ';' || (*c == ',' && chars.get(i + 1).is_none_or(|n| n.is_whitespace()));
        if sep {
            parts.push(std::mem::take(&mut cur));
        } else {
            cur.push(*c);
        }
    }
    parts.push(cur);
    parts
        .into_iter()
        .map(|p| p.trim().to_owned())
        .filter(|p| !p.is_empty())
        .collect()
}

/// Ряд «36-38» / «36–38» / «36 — 38»: размеры по порядку; шаг 1, а если край половинный — 0,5. Не ряд — `None`.
fn range(s: &str) -> Option<Vec<String>> {
    let i = s.find(['-', '–', '—'])?;
    let dash = s[i..].chars().next()?.len_utf8();
    let halves = |t: &str| -> Option<u32> {
        let l = label(t)?;
        match l.split_once(',') {
            Some((w, _)) => w.parse::<u32>().ok().map(|w| w * 2 + 1),
            None => l.parse::<u32>().ok().map(|w| w * 2),
        }
    };
    let (a, b) = (halves(&s[..i])?, halves(&s[i + dash..])?);
    if b <= a || b - a > 60 {
        return None;
    }
    let step = if a % 2 == 1 || b % 2 == 1 { 1 } else { 2 };
    Some(
        (a..=b)
            .step_by(step)
            .map(|h| {
                if h % 2 == 1 {
                    format!("{},5", h / 2)
                } else {
                    (h / 2).to_string()
                }
            })
            .collect(),
    )
}

/// «36.5» → «36,5»; только числа с половиной («36», «36,5») или буквенные размеры одежды («M», «XL»).
fn label(s: &str) -> Option<String> {
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    let num = s.replace('.', ",");
    let mut it = num.splitn(2, ',');
    let whole = it.next().unwrap_or_default();
    let frac = it.next();
    if !whole.is_empty() && whole.chars().all(|c| c.is_ascii_digit()) {
        return match frac {
            None => Some(whole.trim_start_matches('0').to_owned()).filter(|w| !w.is_empty()),
            Some("5") => Some(format!("{},5", whole.trim_start_matches('0'))),
            Some(_) => None,
        };
    }
    let up = s.to_uppercase();
    (up.len() <= 4 && up.chars().all(|c| c.is_ascii_alphanumeric())).then_some(up)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(cell: &str) -> Vec<(String, u32)> {
        parse(cell)
            .unwrap_or_default()
            .into_iter()
            .map(|s| (s.label, s.qty))
            .collect()
    }

    #[test]
    fn example_from_adr() {
        assert_eq!(
            p("36, 36,5, 37×2"),
            vec![("36".into(), 1), ("36,5".into(), 1), ("37".into(), 2)]
        );
        assert_eq!(
            describe(&parse("36, 36,5, 37×2").unwrap_or_default()),
            "36 · 36,5 · 37 ×2"
        );
    }

    #[test]
    fn separators_and_repeats() {
        assert_eq!(p("36;37;37"), vec![("36".into(), 1), ("37".into(), 2)]);
        assert_eq!(
            p("36; 37 ; 38"),
            vec![("36".into(), 1), ("37".into(), 1), ("38".into(), 1)]
        );
        assert_eq!(p("37, 37"), vec![("37".into(), 2)]);
        assert_eq!(p("36.5, 36,5"), vec![("36,5".into(), 2)]);
        assert_eq!(p("38,"), vec![("38".into(), 1)]);
    }

    #[test]
    fn multipliers_with_all_signs() {
        for c in ["37×2", "37x2", "37х2", "37*2", "37 × 2", "37X2", "37Х2"] {
            assert_eq!(p(c), vec![("37".into(), 2)], "{c}");
        }
        assert_eq!(p("36×2, 36"), vec![("36".into(), 3)]);
    }

    #[test]
    fn ranges_with_dash_and_halves() {
        let three = vec![("36".into(), 1), ("37".into(), 1), ("38".into(), 1)];
        for c in ["36-38", "36–38", "36 - 38", "36 — 38"] {
            assert_eq!(p(c), three, "{c}");
        }
        assert_eq!(
            p("36,5-37,5"),
            vec![("36,5".into(), 1), ("37".into(), 1), ("37,5".into(), 1)]
        );
        assert_eq!(p("36-37×2, 37"), vec![("36".into(), 2), ("37".into(), 3)]);
        assert_eq!(parse("38-36"), Err(SizesError::Bad("38-36".into())));
    }

    #[test]
    fn letters_for_clothes() {
        assert_eq!(
            p("s, M, xl×2"),
            vec![("S".into(), 1), ("M".into(), 1), ("XL".into(), 2)]
        );
    }

    #[test]
    fn errors() {
        assert_eq!(parse(""), Err(SizesError::Empty));
        assert_eq!(parse(" ; "), Err(SizesError::Empty));
        assert_eq!(parse("37×0"), Err(SizesError::ZeroCount("37×0".into())));
        assert_eq!(
            SizesError::ZeroCount("37×0".into()).to_string(),
            "«37×0»: количество от 1 до 999"
        );
        assert_eq!(parse("37×два"), Err(SizesError::BadCount("37×два".into())));
        assert_eq!(parse("36,7"), Err(SizesError::Bad("36,7".into())));
        assert_eq!(parse("сорок"), Err(SizesError::Bad("сорок".into())));
        // «36,37» без пробела — не два размера, а неверный половинный.
        assert_eq!(parse("36,37"), Err(SizesError::Bad("36,37".into())));
    }
}
