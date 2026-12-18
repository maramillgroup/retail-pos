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

#[cfg(test)]
mod tests {
    use super::{fold, matches_words};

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
