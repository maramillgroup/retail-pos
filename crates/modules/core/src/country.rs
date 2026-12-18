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
}

/// Казахстан.
pub struct Kz;

impl CountryPack for Kz {
    /// БИН/ИИН — 12 цифр и верная контрольная цифра (веса 1–11, при остатке 10 — веса 3–11, 1, 2).
    fn tax_id_error(&self, value: &str) -> Option<String> {
        let d: Vec<u32> = value.chars().filter_map(|c| c.to_digit(10)).collect();
        if d.len() != 12 || value.chars().count() != 12 {
            return Some("БИН или ИИН — 12 цифр".into());
        }
        if d.iter().all(|x| *x == 0) {
            return Some("БИН из одних нулей не бывает — проверьте по документам".into());
        }
        let sum = |w: &dyn Fn(usize) -> u32| (0..11).map(|i| d[i] * w(i)).sum::<u32>() % 11;
        let mut check = sum(&|i| i as u32 + 1);
        if check == 10 {
            check = sum(&|i| ((i as u32 + 2) % 11) + 1);
        }
        if check == 10 || check != d[11] {
            return Some("БИН с ошибкой: не сходится контрольная цифра — проверьте по документам".into());
        }
        None
    }

    fn region(&self) -> contracts::api::RegionInfo {
        contracts::api::RegionInfo {
            country: "Казахстан".into(),
            currency_code: "KZT".into(),
            currency_name: "тенге".into(),
            currency_sign: "₸".into(),
            minor_unit: "тиын".into(),
            timezones: [
                "Asia/Almaty",
                "Asia/Aqtobe",
                "Asia/Aqtau",
                "Asia/Atyrau",
                "Asia/Oral",
                "Asia/Qostanay",
                "Asia/Qyzylorda",
            ]
            .map(String::from)
            .to_vec(),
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
}
