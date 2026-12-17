pub mod defaults;
pub mod locations;
pub mod products;
pub mod references;
pub mod suppliers;

/// Пустая строка после обрезки пробелов — «не задано».
pub(crate) fn opt(s: Option<&str>) -> Option<String> {
    s.map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned)
}

/// Проверка длины обязательного текста.
pub(crate) fn required(value: &str, max: usize, what: &str) -> Result<String, platform::AppError> {
    let v = value.trim();
    if v.is_empty() || v.chars().count() > max {
        return Err(platform::AppError::Validation(format!(
            "{what} — от 1 до {max} символов"
        )));
    }
    Ok(v.to_owned())
}

/// Телефон в формате E.164: «+» и 7–15 цифр (ТЗ 6.1). Казахстанские 8 701 … и 701 … приводятся к +7 701 …
/// (замечание 11 к b1.2; до пакета страны — здесь, docs/backlog.md).
pub(crate) fn phone(value: Option<&str>, what: &str) -> Result<Option<String>, platform::AppError> {
    match opt(value) {
        None => Ok(None),
        Some(p) => {
            let mut digits: String = p
                .chars()
                .filter(|c| !c.is_whitespace() && *c != '-' && *c != '(' && *c != ')')
                .collect();
            let local = digits.bytes().all(|b| b.is_ascii_digit());
            if local && digits.len() == 11 && (digits.starts_with('8') || digits.starts_with('7')) {
                digits = format!("+7{}", &digits[1..]);
            } else if local && digits.len() == 10 && digits.starts_with('7') {
                digits = format!("+7{digits}");
            }
            let ok = digits.starts_with('+')
                && (8..=16).contains(&digits.len())
                && digits[1..].bytes().all(|b| b.is_ascii_digit())
                && !digits[1..].starts_with('0');
            if ok {
                Ok(Some(digits))
            } else {
                Err(platform::AppError::Validation(format!(
                    "{what}: номер в формате +7 701 123 45 67"
                )))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phone_normalized_to_e164() {
        assert_eq!(
            phone(Some(" +7 701 123-45-67 "), "Телефон").unwrap().as_deref(),
            Some("+77011234567")
        );
        assert_eq!(phone(Some(""), "Телефон").unwrap(), None);
        for local in ["87011234567", "8 (701) 123-45-67", "7011234567", "77011234567"] {
            assert_eq!(
                phone(Some(local), "Телефон").unwrap().as_deref(),
                Some("+77011234567"),
                "{local}"
            );
        }
        assert!(phone(Some("123"), "Телефон").is_err());
        assert!(phone(Some("+0123456789"), "Телефон").is_err());
    }

    #[test]
    fn required_and_optional_text() {
        assert_eq!(required("  Поставщик  ", 160, "Название").unwrap(), "Поставщик");
        assert!(required("   ", 160, "Название").is_err());
        assert_eq!(opt(Some("  ")), None);
    }
}
