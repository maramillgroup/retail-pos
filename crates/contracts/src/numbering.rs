//! Номера чеков, смен и документов: у каждого компьютера свой счёт (вопрос 127, ADR-0063).
//!
//! В базе номер — одно целое: `номер компьютера × 1 000 000 + счёт`. На экране и в печати — «2‑48». Номера, выданные до
//! этого решения (и выданные самим сервером), меньше миллиона и показываются как прежде: «48».

/// Сколько номеров одного вида у одного компьютера.
pub const PER_NODE: i32 = 1_000_000;

/// Номер для показа: «2‑48» (с неразрывным дефисом) или «48».
pub fn text(number: i32) -> String {
    match number / PER_NODE {
        0 => number.to_string(),
        node => format!("{node}\u{2011}{}", number % PER_NODE),
    }
}

/// Чем набирают дефис в номере: телефон сам меняет его на тире.
const DASHES: [char; 7] = [
    '-', '\u{2010}', '\u{2011}', '\u{2012}', '\u{2013}', '\u{2014}', '\u{2212}',
];

/// Номер, как его набрал человек: «2-48», «2‑48», «2–48», «48»; «№» и пробелы по краям допустимы.
pub fn parse(s: &str) -> Option<i32> {
    let s = s.trim().trim_start_matches('№').trim();
    let digits = |x: &str| -> Option<i32> {
        (!x.is_empty() && x.bytes().all(|b| b.is_ascii_digit()))
            .then(|| x.parse().ok())
            .flatten()
    };
    match s.split_once(DASHES) {
        None => digits(s).filter(|n| *n > 0),
        Some((node, n)) => {
            let n = digits(n).filter(|n| (1..PER_NODE).contains(n))?;
            digits(node).filter(|x| *x > 0)?.checked_mul(PER_NODE)?.checked_add(n)
        }
    }
}

/// Подходит ли номер под набранный: «48» — номер 48 любого компьютера, «2-48» — только второго.
pub fn matches(number: i32, asked: i32) -> bool {
    number == asked || (asked < PER_NODE && number % PER_NODE == asked)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shown_and_typed() {
        assert_eq!(text(48), "48");
        assert_eq!(text(2_000_048), "2\u{2011}48");
        assert_eq!(text(1_000_125), "1\u{2011}125");
        for s in ["2-48", "2\u{2011}48", "2\u{2013}48", " № 2-48 "] {
            assert_eq!(parse(s), Some(2_000_048), "{s}");
        }
        assert_eq!(parse("48"), Some(48));
        for s in [
            "",
            "0",
            "2-",
            "-48",
            "2-0",
            "0-48",
            "2-1000000",
            "D-101",
            "2-48-1",
            "9999-1",
        ] {
            assert_eq!(parse(s), None, "{s}");
        }
    }

    #[test]
    fn short_number_finds_every_computer() {
        assert!(matches(2_000_048, 48) && matches(48, 48) && matches(2_000_048, 2_000_048));
        assert!(!matches(1_000_048, 2_000_048) && !matches(48, 2_000_048) && !matches(2_000_480, 48));
    }
}
