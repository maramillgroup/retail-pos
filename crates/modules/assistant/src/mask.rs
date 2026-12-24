//! ИИ не получает личных данных покупателей (ТЗ §4.3): телефоны в тексте закрываются до отправки службе. Имён и дат
//! рождения покупателей в инструментах Помощника нет.

use uuid::Uuid;

/// Длина UUID в тексте.
const UUID_LEN: usize = 36;

/// Телефон Казахстана и России — 11 цифр с 7 или 8, без кода страны — 10 цифр с 7; с пробелами, скобками и дефисами.
/// Штрихкоды (12–13 цифр) и id не трогаются.
pub fn phones(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        if let Some(id) = chars.get(i..i + UUID_LEN)
            && Uuid::parse_str(&id.iter().collect::<String>()).is_ok()
        {
            out.extend(id);
            i += UUID_LEN;
            continue;
        }
        if !chars[i].is_ascii_digit() && chars[i] != '+' {
            out.push(chars[i]);
            i += 1;
            continue;
        }
        let (mut digits, mut end, mut j) = (String::new(), i + 1, i);
        while let Some(c) = chars
            .get(j)
            .filter(|c| c.is_ascii_digit() || " +-()\u{a0}".contains(**c))
        {
            j += 1;
            if c.is_ascii_digit() {
                digits.push(*c);
                end = j;
            }
        }
        let phone =
            (digits.len() == 11 && digits.starts_with(['7', '8'])) || (digits.len() == 10 && digits.starts_with('7'));
        if phone {
            out.push_str("•••");
        } else {
            out.extend(&chars[i..end]);
        }
        i = end;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phones_are_hidden_codes_and_ids_are_not() {
        assert_eq!(phones("Позвонить +7 (701) 234-56-78 завтра"), "Позвонить ••• завтра");
        assert_eq!(phones("87012345678, 7012345678"), "•••, •••");
        assert_eq!(phones("штрихкод 4870012345678"), "штрихкод 4870012345678");
        let id = "019a8701-2345-7678-8123-456789012345";
        assert_eq!(phones(id), id);
        assert_eq!(phones("размеры 36 37 38 39 40"), "размеры 36 37 38 39 40");
        assert_eq!(phones("+ 5 пар"), "+ 5 пар");
    }
}
