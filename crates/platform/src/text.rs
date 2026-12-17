//! Текст для поиска.

/// Строка для сравнения при поиске: нижний регистр, похожие латинские буквы — русскими
/// (А/A, С/C, Е/E, О/O, Р/P, К/K, М/M, Т/T, Х/X, В/B, Н/H; замечание 25 к b1.2). Как `app_fold` в базе.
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
            c => c,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::fold;

    #[test]
    fn latin_lookalikes_match_cyrillic() {
        assert_eq!(fold("BOTA Сапоги"), fold("вота сапоги"));
        assert_eq!(fold("A-124"), fold("А-124"));
        assert_ne!(fold("Z"), fold("з"));
    }
}
