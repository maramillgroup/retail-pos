//! Разбор запроса (ТЗ §9.10): номер, вид документа, штрихкод, телефон, остальное — слова.

use platform::text::fold;

/// Вид, который ищут по номеру: «приход 13», «возврат 5».
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Receipt,
    Writeoff,
    Revalue,
    Inventory,
    Sale,
    Return,
    Order,
}

impl Kind {
    /// Вид складского документа в базе; у чеков и заказов его нет.
    pub fn doc_type(self) -> Option<&'static str> {
        match self {
            Kind::Receipt => Some("receipt"),
            Kind::Writeoff => Some("writeoff"),
            Kind::Revalue => Some("revalue"),
            Kind::Inventory => Some("inventory"),
            Kind::Sale | Kind::Return | Kind::Order => None,
        }
    }

    /// Вид чека в базе; у документов склада его нет.
    pub fn check_kind(self) -> Option<&'static str> {
        match self {
            Kind::Sale => Some("sale"),
            Kind::Return => Some("return"),
            _ => None,
        }
    }
}

/// Запрос длиннее не бывает: дальше — вставленный по ошибке текст.
const MAX_CHARS: usize = 100;
/// В номере чека и документа — до 7 цифр (ТЗ §9.10).
const NUMBER_DIGITS: usize = 7;

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Parsed {
    /// Запрос целиком — для поиска товаров, поставщиков, мест и сотрудников.
    pub text: String,
    /// 8–14 цифр подряд: штрихкод товара или чека.
    pub code: Option<String>,
    pub number: Option<i32>,
    pub kinds: Vec<Kind>,
    /// Что осталось без номера и вида; пусто — `None`.
    pub words: Option<String>,
    /// Цифры телефона без «+7» и «8» — от четырёх.
    pub phone: Option<String>,
    /// В запросе нет букв.
    pub digits_only: bool,
}

/// `names` — названия видов на языке сотрудника.
pub fn parse(q: &str, names: &[(&str, &[Kind])]) -> Parsed {
    let clean: String = q
        .chars()
        .take(MAX_CHARS)
        .map(|c| if c == '№' { ' ' } else { c })
        .collect();
    let tokens: Vec<&str> = clean.split_whitespace().collect();
    let text = tokens.join(" ");
    let mut out = Parsed {
        code: Some(text.clone()).filter(|t| (8..=14).contains(&t.len()) && all_digits(t)),
        phone: phone(&text),
        digits_only: !text.chars().any(char::is_alphabetic),
        ..Parsed::default()
    };
    let mut words: Vec<&str> = Vec::new();
    for t in tokens {
        if let Some((n, is_return)) = number(t).filter(|_| out.number.is_none()) {
            out.number = Some(n);
            if is_return {
                out.kinds.push(Kind::Return);
            }
        } else if let Some((_, kinds)) = names.iter().find(|(name, _)| same_word(name, t)) {
            out.kinds.extend_from_slice(kinds);
        } else {
            words.push(t);
        }
    }
    out.words = Some(words.join(" ")).filter(|w| !w.is_empty());
    out.text = text;
    out
}

fn all_digits(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_ascii_digit())
}

/// «13», «2-13» — номер (ADR-0063); «13-В», «2-13-В» — номер возврата (своя серия, замечание 276).
fn number(t: &str) -> Option<(i32, bool)> {
    let (body, is_return) = match t.rsplit_once(['-', '\u{2011}']) {
        Some((d, s)) if s.chars().count() == 1 && s.chars().all(char::is_alphabetic) => (d, true),
        _ => (t, false),
    };
    if body.chars().filter(char::is_ascii_digit).count() > NUMBER_DIGITS {
        return None;
    }
    contracts::numbering::parse(body).map(|n| (n, is_return))
}

/// Название вида в любой форме: «приход», «приходы», «прих» — от трёх букв.
fn same_word(name: &str, t: &str) -> bool {
    let name: Vec<char> = fold(name).chars().collect();
    let t: Vec<char> = fold(t).chars().collect();
    if t.len() < 3 || t.len() > name.len() + 2 {
        return false;
    }
    let common = name.iter().zip(&t).take_while(|(a, b)| a == b).count();
    // «приходы» — название целиком; «списания» — другая последняя буква.
    let ending = name.len() > 4 && common + 1 == name.len() && t.len() <= name.len();
    common == t.len() || common == name.len() || ending
}

/// Телефон как набран: «+7 701 555-44-33», «8 (701) 555».
fn phone(text: &str) -> Option<String> {
    if !text.chars().all(|c| c.is_ascii_digit() || " ()+-".contains(c)) {
        return None;
    }
    let digits: String = text.chars().filter(char::is_ascii_digit).collect();
    let tail = match digits.len() {
        11 => digits.strip_prefix(['7', '8']).unwrap_or(&digits),
        _ if text.starts_with('+') => digits.strip_prefix('7').unwrap_or(&digits),
        _ => &digits,
    };
    (tail.len() >= 4).then(|| tail.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAMES: &[(&str, &[Kind])] = &[
        ("Приход", &[Kind::Receipt]),
        ("Списание", &[Kind::Writeoff]),
        ("Чек", &[Kind::Sale, Kind::Return]),
        ("Возврат", &[Kind::Return]),
    ];

    #[test]
    fn numbers_and_kinds() {
        let p = parse(" № 13 ", NAMES);
        assert_eq!((p.number, p.words.as_deref(), p.digits_only), (Some(13), None, true));
        let p = parse("приходы №13", NAMES);
        assert_eq!((p.number, p.kinds), (Some(13), vec![Kind::Receipt]));
        let p = parse("прих 13 обувь опт", NAMES);
        assert_eq!(
            (p.number, p.words.as_deref(), p.kinds),
            (Some(13), Some("обувь опт"), vec![Kind::Receipt])
        );
        assert_eq!(parse("списания", NAMES).kinds, vec![Kind::Writeoff]);
        assert_eq!(parse("чеки 5", NAMES).kinds, vec![Kind::Sale, Kind::Return]);
        // «№ 5‑В» копируют со списка чеков с неразрывным дефисом.
        for q in ["5-В", "5\u{2011}В"] {
            let p = parse(q, NAMES);
            assert_eq!((p.number, p.kinds), (Some(5), vec![Kind::Return]));
        }
        // Номер с номером компьютера (ADR-0063).
        for (q, kinds) in [("2-48", vec![]), ("2\u{2011}48\u{2011}В", vec![Kind::Return])] {
            let p = parse(q, NAMES);
            assert_eq!((p.number, p.kinds, p.words), (Some(2_000_048), kinds, None), "{q}");
        }
    }

    #[test]
    fn words_are_not_kinds() {
        for q in ["прихожая", "Приходько", "при", "D-101", "0"] {
            let p = parse(q, &NAMES[..1]);
            assert_eq!((p.number, p.kinds.len()), (None, usize::from(q == "при")), "{q}");
        }
        assert_eq!(parse("12345678", NAMES).number, None);
    }

    #[test]
    fn codes_and_phones() {
        assert_eq!(parse("4870001234567", NAMES).code.as_deref(), Some("4870001234567"));
        assert_eq!(parse("1234567", NAMES).code, None);
        for q in ["+7 701 555-44-33", "8 (701) 555 44 33", "7015554433"] {
            assert_eq!(parse(q, NAMES).phone.as_deref(), Some("7015554433"), "{q}");
        }
        assert_eq!(parse("123", NAMES).phone, None);
        assert_eq!(parse("туфли", NAMES).phone, None);
    }
}
