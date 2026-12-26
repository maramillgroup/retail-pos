//! Текст для поиска.

/// Строка для сравнения при поиске: нижний регистр, похожие латинские буквы — русскими
/// (А/A, С/C, Е/E, О/O, Р/P, К/K, М/M, Т/T, Х/X, В/B, Н/H; замечание 25 к b1.2), «ё» — «е» (замечание 112 к b1.6).
/// Как `app_fold` в базе.
pub fn fold(s: &str) -> String {
    s.chars()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'a' => 'а',
            'c' => 'с',
            'e' => 'е',
            'o' => 'о',
            'p' => 'р',
            'k' => 'к',
            'm' => 'м',
            't' => 'т',
            'x' => 'х',
            'b' => 'в',
            'h' => 'н',
            'ё' => 'е',
            c => c,
        })
        .collect()
}

/// Каждое слово запроса есть хотя бы в одном поле (замечание 111 к b1.6): «обувь опт» находит «ТОО «Обувь Опт»».
pub fn matches_words<'a>(fields: impl IntoIterator<Item = &'a str> + Clone, q: &str) -> bool {
    let fields: Vec<String> = fields.into_iter().map(fold).collect();
    q.split_whitespace()
        .map(fold)
        .all(|w| fields.iter().any(|f| f.contains(w.as_str())))
}

/// Знак русской или казахской раскладки — знаком той же клавиши в английской; остальные без изменений. Сканер — клавиатура:
/// метка места «LA1-1» в русской раскладке приходит в поле поиска как «ДФ1-1» (замечания 468, 473).
fn latin_key(c: char) -> char {
    const LOCAL: &str = "йцукенгшщзфывапролдячсмить\"әіңғ,.үұқө";
    const LATIN: &str = "qwertyuiopasdfghjklzxcvbnm1234567890-";
    LOCAL
        .chars()
        .zip(LATIN.chars())
        .find(|(l, _)| *l == c)
        .map_or(c, |(_, k)| k)
}

/// Запрос — отсканированная метка места или её начало («LA1» — и «LA1-1»), при любой раскладке.
pub fn matches_label(label: &str, q: &str) -> bool {
    let q: String = q.trim().chars().flat_map(char::to_lowercase).map(latin_key).collect();
    q.chars().any(|c| c.is_ascii_digit()) && label.to_lowercase().starts_with(&q)
}

/// Код места хранения, если запрос — он сам или метка места («L» и код, ТЗ §7.7): «LA1-1», «A1-1», «А1-1» русскими
/// буквами и метка в русской раскладке «ДФ1-1» — «A1-1» (замечание 821). Иначе `None`.
pub fn place_code(q: &str) -> Option<String> {
    const ALIKE: &str = "асеоркмтхвн";
    const LATIN: &str = "aceopkmtxbh";
    let q = q.trim().to_lowercase();
    let alike = q
        .chars()
        .map(|c| {
            ALIKE
                .chars()
                .zip(LATIN.chars())
                .find(|(a, _)| *a == c)
                .map_or(c, |(_, l)| l)
        })
        .collect();
    let keys = q.chars().map(latin_key).collect();
    [alike, keys].iter().find_map(|s: &String| {
        [s.as_str(), s.strip_prefix('l').unwrap_or_default()]
            .into_iter()
            .find(|c| is_place(c))
            .map(str::to_uppercase)
    })
}

/// Буква зоны, стеллаж и, если есть, полка: «a5», «d1-4».
fn is_place(code: &str) -> bool {
    let number = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit());
    let mut chars = code.chars();
    chars.next().is_some_and(|c| c.is_ascii_lowercase())
        && match chars.as_str().split_once('-') {
            Some((rack, shelf)) => number(rack) && number(shelf),
            None => number(chars.as_str()),
        }
}

/// Запрос в другой раскладке: «neakb» → «туфли», «в-103» → «d-103» (замечание 608). Есть русские буквы — по клавишам в
/// английскую, иначе — в русскую; букв нет — `None`. Поиск пробует его, только когда набранное ничего не нашло.
pub fn other_layout(q: &str) -> Option<String> {
    const RU: &str = "йцукенгшщзхъфывапролджэячсмитьбюё";
    const EN: &str = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
    let q = q.to_lowercase();
    let (from, to) = if q.chars().any(|c| RU.contains(c)) {
        (RU, EN)
    } else if q.chars().any(|c| c.is_ascii_alphabetic()) {
        (EN, RU)
    } else {
        return None;
    };
    let key = |c: char| {
        from.chars()
            .zip(to.chars())
            .find(|(f, _)| *f == c)
            .map_or(c, |(_, t)| t)
    };
    Some(q.chars().map(key).collect())
}

#[cfg(test)]
mod tests {
    use super::{fold, matches_label, matches_words, other_layout, place_code};

    #[test]
    fn layout_both_ways() {
        for (typed, meant) in [
            ("neakb", "туфли"),
            ("Neakb", "туфли"),
            (",jnbyrb 37", "ботинки 37"),
            ("в-103", "d-103"),
        ] {
            assert_eq!(other_layout(typed).as_deref(), Some(meant), "{typed}");
        }
        assert_eq!(other_layout("37 - 2"), None);
    }

    #[test]
    fn place_label_in_any_layout() {
        for q in ["LA1-1", "la1-1", " ДФ1-1 ", "дф1-1", "ДФ\"ө\"", "LA1"] {
            assert!(matches_label("LA1-1", q), "{q}");
        }
        for q in ["LA1-2", "A1-1", "L", "ДФ", "", "ДФ2"] {
            assert!(!matches_label("LA1-1", q), "{q}");
        }
    }

    #[test]
    fn place_by_code_or_label() {
        for (typed, code) in [
            ("A1-1", "A1-1"),
            ("а1-1", "A1-1"),
            (" LA1-1 ", "A1-1"),
            ("ДФ1-1", "A1-1"),
            ("ДФ1ө1", "A1-1"),
            ("LD5", "D5"),
            ("L2-3", "L2-3"),
            ("LL2-3", "L2-3"),
        ] {
            assert_eq!(place_code(typed).as_deref(), Some(code), "{typed}");
        }
        for q in [
            "туфли",
            "BT-001",
            "2000000000015",
            "A1-",
            "A-1",
            "LAB1",
            "A1 1",
            "L",
            "",
        ] {
            assert_eq!(place_code(q), None, "{q}");
        }
    }

    #[test]
    fn words_anywhere_and_yo() {
        assert!(matches_words(["Ботильоны замша, чёрные"], "ботильоны черные"));
        assert!(matches_words(["ТОО «Обувь Опт»", "Алматы"], "опт обувь"));
        assert!(!matches_words(["Ботильоны замша"], "ботильоны черные"));
    }

    #[test]
    fn latin_lookalikes_match_cyrillic() {
        assert_eq!(fold("BOTA Сапоги"), fold("вота сапоги"));
        assert_eq!(fold("A-124"), fold("А-124"));
        assert_ne!(fold("Z"), fold("з"));
    }
}
