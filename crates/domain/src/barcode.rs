//! Штрихкоды (ТЗ 6.3 `barcodes`, 7.7): внутренний EAN-13 «2» + 11 цифр счётчика магазина + контрольная.

/// Контрольная цифра EAN по первым 12 (EAN-13) или 7 (EAN-8) цифрам.
pub fn ean_check_digit(digits: &str) -> Option<u8> {
    if !(digits.len() == 12 || digits.len() == 7) || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    // Справа налево: вес 3, 1, 3, …
    let sum: u32 = digits
        .bytes()
        .rev()
        .enumerate()
        .map(|(i, b)| u32::from(b - b'0') * if i % 2 == 0 { 3 } else { 1 })
        .sum();
    Some(((10 - sum % 10) % 10) as u8)
}

/// Действительный EAN-13 или EAN-8 (верная контрольная цифра).
pub fn is_valid_ean(code: &str) -> bool {
    if !(code.len() == 13 || code.len() == 8) {
        return false;
    }
    let (body, check) = code.split_at(code.len() - 1);
    match (ean_check_digit(body), check.bytes().next()) {
        (Some(c), Some(b)) => b.is_ascii_digit() && c == b - b'0',
        _ => false,
    }
}

/// Верная контрольная цифра GTIN любой длины (EAN-8, UPC-A 12, EAN-13, GTIN-14): веса справа налево 3, 1, 3, …
pub fn is_valid_gtin(code: &str) -> bool {
    if code.len() < 8 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let (body, check) = code.split_at(code.len() - 1);
    let sum: u32 = body
        .bytes()
        .rev()
        .enumerate()
        .map(|(i, b)| u32::from(b - b'0') * if i % 2 == 0 { 3 } else { 1 })
        .sum();
    u32::from(check.as_bytes()[0] - b'0') == (10 - sum % 10) % 10
}

/// Заводской штрихкод размера (замечание 5 к b1.3, ответ заказчика): цифровой длиной 8, 12, 13, 14 — с верной
/// контрольной цифрой; начинается с «2» — только EAN-13 (свои коды); латиница, цифры и «-» длиной 4–32 — код
/// Code 128 с коробки, хранится заглавными. Кириллица и пробелы — нельзя.
pub fn factory_code(code: &str) -> Result<String, &'static str> {
    let c = code.trim();
    if c.chars().any(|ch| !(ch.is_ascii_alphanumeric() || ch == '-')) {
        return Err("Штрихкод — латинские буквы, цифры и «-», без пробелов");
    }
    if c.bytes().all(|b| b.is_ascii_digit()) {
        if c.starts_with('2') && c.len() != 13 {
            return Err("Код с «2» — свой EAN-13 из 13 цифр");
        }
        if matches!(c.len(), 8 | 12 | 13 | 14) && !is_valid_gtin(c) {
            return Err("Штрихкод с ошибкой: не сходится контрольная цифра — отсканируйте ещё раз");
        }
    }
    if !(4..=32).contains(&c.len()) {
        return Err("Штрихкод — от 4 до 32 знаков");
    }
    Ok(c.to_ascii_uppercase())
}

/// Внутренний штрихкод по номеру счётчика магазина: «2» + 11 цифр + контрольная.
pub fn internal_ean13(counter: u64) -> Option<String> {
    if counter == 0 || counter > 99_999_999_999 {
        return None;
    }
    let body = format!("2{counter:011}");
    let check = ean_check_digit(&body)?;
    Some(format!("{body}{check}"))
}

/// Номер счётчика из внутреннего штрихкода (для следующего номера).
pub fn internal_counter(code: &str) -> Option<u64> {
    if code.len() == 13 && code.starts_with('2') && is_valid_ean(code) {
        code[1..12].parse().ok()
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn factory_codes() {
        assert_eq!(
            factory_code("4600000000017"),
            Err("Штрихкод с ошибкой: не сходится контрольная цифра — отсканируйте ещё раз")
        );
        assert!(factory_code("2000000000017").is_err());
        assert_eq!(factory_code("2000000012346").as_deref(), Ok("2000000012346"));
        assert!(is_valid_gtin("96385074"));
        assert!(is_valid_gtin("036000291452"));
        assert!(is_valid_gtin("10012345678902"));
        assert_eq!(factory_code("abc-1234").as_deref(), Ok("ABC-1234"));
        assert!(factory_code("абв-1234").is_err());
        assert!(factory_code("12 34").is_err());
        assert!(factory_code("ab").is_err());
    }

    use super::*;

    #[test]
    fn example_from_tz_7_7() {
        assert_eq!(internal_ean13(1234).as_deref(), Some("2000000012346"));
        assert!(is_valid_ean("2000000012346"));
        assert!(!is_valid_ean("2000000012347"));
        assert_eq!(internal_counter("2000000012346"), Some(1234));
    }

    #[test]
    fn real_world_codes_and_limits() {
        assert!(is_valid_ean("4006381333931"));
        assert!(is_valid_ean("96385074"));
        assert!(!is_valid_ean("4006381333932"));
        assert!(!is_valid_ean("40063813339a1"));
        assert!(!is_valid_ean("123"));
        assert_eq!(ean_check_digit("12345"), None);
        assert_eq!(internal_ean13(0), None);
        assert_eq!(internal_ean13(100_000_000_000), None);
        assert_eq!(internal_counter("4006381333931"), None);
        assert_eq!(internal_counter("2000000012347"), None);
    }
}
