pub mod defaults;
pub mod expense_categories;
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
        return Err(platform::AppError::Validation(i18n::t!(
            "text-length-range",
            what = what,
            max = max
        )));
    }
    Ok(v.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn required_and_optional_text() {
        assert_eq!(required("  Поставщик  ", 160, "Название").unwrap(), "Поставщик");
        assert!(required("   ", 160, "Название").is_err());
        assert_eq!(opt(Some("  ")), None);
    }
}
