//! Пакет страны (ТЗ §3.9): страновые правила — здесь, не в модулях. Этап 1 — Казахстан.

/// Правила страны магазина для полей ввода.
pub trait CountryPack {
    /// Ошибка налогового номера (БИН/ИИН) или `None`, если номер верный.
    fn tax_id_error(&self, value: &str) -> Option<String>;
    /// Телефон к виду E.164 («+77011234567») или `None`, если это не номер страны.
    fn normalize_phone(&self, digits: &str) -> Option<String>;
    /// Страна и валюта для экрана «Компания» и знака суммы (замечания 35, 36, 64 к b1.6): в экранах «₸» и «тиын»
    /// не вписаны.
    fn region(&self) -> contracts::api::RegionInfo;
    /// Номер в виде E.164 — номер этой страны.
    fn own_phone(&self, e164: &str) -> bool;
    /// Счёт банка этой страны; контрольные цифры проверяет [`iban_ok`].
    fn own_iban(&self, iban: &str) -> bool;
    /// Формы организации: коды `tenants.legal_form`.
    fn legal_forms(&self) -> &'static [&'static str];
}

/// Казахстан.
pub struct Kz;

impl CountryPack for Kz {
    fn legal_forms(&self) -> &'static [&'static str] {
        &["kz_ip", "kz_too"]
    }

    /// Казахстану отданы +7 6… и +7 7…, остальные +7 — Россия (замечание 591).
    fn own_phone(&self, e164: &str) -> bool {
        e164.len() == 12 && (e164.starts_with("+77") || e164.starts_with("+76"))
    }

    fn own_iban(&self, iban: &str) -> bool {
        iban.starts_with("KZ")
    }

    /// БИН/ИИН — 12 цифр и верная контрольная цифра (веса 1–11, при остатке 10 — веса 3–11, 1, 2).
    fn tax_id_error(&self, value: &str) -> Option<String> {
        let d: Vec<u32> = value.chars().filter_map(|c| c.to_digit(10)).collect();
        if d.len() != 12 || value.chars().count() != 12 {
            return Some(i18n::tr("bin-length").into());
        }
        if d.iter().all(|x| *x == 0) {
            return Some(i18n::tr("bin-zeros").into());
        }
        let sum = |w: &dyn Fn(usize) -> u32| (0..11).map(|i| d[i] * w(i)).sum::<u32>() % 11;
        let mut check = sum(&|i| i as u32 + 1);
        if check == 10 {
            check = sum(&|i| ((i as u32 + 2) % 11) + 1);
        }
        if check == 10 || check != d[11] {
            return Some(i18n::tr("bin-check-digit").into());
        }
        None
    }

    fn region(&self) -> contracts::api::RegionInfo {
        contracts::api::RegionInfo {
            country: i18n::tr("country-kz").into(),
            currency_code: "KZT".into(),
            currency_name: i18n::tr("currency-kzt").into(),
            currency_sign: "₸".into(),
            minor_unit: i18n::tr("currency-kzt-minor").into(),
            // С 01.03.2024 по всей стране UTC+5 — выбирать не из чего (замечание 592).
            timezones: vec!["Asia/Almaty".into()],
            vat_rate_bp: 1600,
        }
    }

    /// 8 701…, 7 701… (11 цифр) и 701… (10 цифр) — номер Казахстана.
    fn normalize_phone(&self, digits: &str) -> Option<String> {
        match digits.len() {
            11 if digits.starts_with('8') || digits.starts_with('7') => Some(format!("+7{}", &digits[1..])),
            10 if digits.starts_with('7') => Some(format!("+7{digits}")),
            _ => None,
        }
    }
}

/// Пакет страны магазина. Этап 1 — только Казахстан.
pub fn pack() -> &'static dyn CountryPack {
    &Kz
}

/// Номер счёта IBAN: две буквы страны, контрольные цифры, остаток от деления на 97 — 1 (ISO 13616). В Казахстане —
/// 20 знаков.
pub fn iban_ok(v: &str) -> bool {
    let shape = v.is_ascii()
        && (15..=34).contains(&v.len())
        && v.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_uppercase())
        && v.bytes().take(2).all(|b| b.is_ascii_uppercase())
        && (!v.starts_with("KZ") || v.len() == 20);
    let rest = v.chars().skip(4).chain(v.chars().take(4)).try_fold(0u32, |r, c| {
        let d = c.to_digit(36)?;
        Some(if d < 10 { r * 10 + d } else { r * 100 + d } % 97)
    });
    shape && rest == Some(1)
}

/// Телефон в формате E.164: «+» и 7–15 цифр (ТЗ 6.1). Казахстанские 8 701 … и 701 … приводятся к +7 701 …
/// (замечание 11 к b1.2).
pub fn phone(value: Option<&str>, what: &str) -> Result<Option<String>, platform::AppError> {
    match value.map(str::trim).filter(|v| !v.is_empty()) {
        None => Ok(None),
        Some(p) => {
            let mut digits: String = p
                .chars()
                .filter(|c| !c.is_whitespace() && *c != '-' && *c != '(' && *c != ')')
                .collect();
            // Местный номер — к E.164 по правилам страны (пакет страны, ТЗ §3.9).
            if digits.bytes().all(|b| b.is_ascii_digit())
                && let Some(n) = pack().normalize_phone(&digits)
            {
                digits = n;
            }
            let ok = digits.starts_with('+')
                && (8..=16).contains(&digits.len())
                && digits[1..].bytes().all(|b| b.is_ascii_digit())
                && !digits[1..].starts_with('0');
            if ok {
                Ok(Some(digits))
            } else {
                Err(platform::AppError::Validation(i18n::t!("phone-format", what = what)))
            }
        }
    }
}

/// Цифры телефона для поиска по концу номера: от четырёх последних; у полного номера — без кода страны, потому что
/// «+7» набирают и как «8».
pub fn phone_tail(value: &str) -> Option<String> {
    let digits: String = value.chars().filter(char::is_ascii_digit).collect();
    let tail = digits.get(digits.len().saturating_sub(10)..).unwrap_or(&digits);
    (tail.len() >= 4).then(|| tail.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kz_bin_checksum() {
        // Пример с верной контрольной цифрой и тот же номер с испорченной последней цифрой.
        assert_eq!(Kz.tax_id_error("060240000017"), None);
        assert_eq!(Kz.tax_id_error("123456789013"), None);
        assert!(Kz.tax_id_error("060240000018").is_some());
        assert!(Kz.tax_id_error("000000000000").is_some());
        assert_eq!(Kz.tax_id_error("12345").as_deref(), Some("БИН или ИИН — 12 цифр"));
        assert_eq!(Kz.normalize_phone("87011234567").as_deref(), Some("+77011234567"));
        assert_eq!(Kz.normalize_phone("8701123456789"), None);
    }

    #[test]
    fn phone_tail_ignores_country_code() {
        for q in ["+7 701 555-44-33", "8 (701) 555 44 33", "7015554433"] {
            assert_eq!(phone_tail(q).as_deref(), Some("7015554433"), "{q}");
        }
        assert_eq!(phone_tail("44 33").as_deref(), Some("4433"));
        assert_eq!(phone_tail("433"), None);
    }

    #[test]
    fn iban_checksum() {
        // Примеры из реестра ISO 13616.
        assert!(iban_ok("KZ86125KZT5004100100") && iban_ok("GB29NWBK60161331926819"));
        for bad in [
            "KZ86125KZT5004100101",
            "KZ86125KZT500410010",
            "86125KZT5004100100KZ",
            "",
        ] {
            assert!(!iban_ok(bad), "{bad}");
        }
    }

    #[test]
    fn own_phone_and_iban() {
        assert!(Kz.own_phone("+77011234567") && Kz.own_phone("+77272501234"));
        assert!(!Kz.own_phone("+79161234567") && !Kz.own_phone("+4915112345678"));
        assert!(Kz.own_iban("KZ86125KZT5004100100") && !Kz.own_iban("DE89370400440532013000"));
    }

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
}
