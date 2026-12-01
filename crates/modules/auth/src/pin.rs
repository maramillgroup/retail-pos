//! Правила PIN-кода (ТЗ 4.3, 9.7): ровно 4 цифры; запрещены 0000, 1234 и подобные.

use platform::secret;

pub const PIN_ATTEMPTS: i16 = 5;
pub const PIN_PAUSE_MINUTES: i64 = 5;

pub fn is_well_formed(pin: &str) -> bool {
    pin.len() == 4 && pin.bytes().all(|b| b.is_ascii_digit())
}

/// Простой PIN: все цифры одинаковые или идут подряд по возрастанию или убыванию.
pub fn is_trivial(pin: &str) -> bool {
    let d: Vec<i16> = pin.bytes().map(|b| i16::from(b) - i16::from(b'0')).collect();
    let steps: Vec<i16> = d.windows(2).map(|w| w[1] - w[0]).collect();
    steps.iter().all(|&s| s == 0) || steps.iter().all(|&s| s == 1) || steps.iter().all(|&s| s == -1)
}

/// Проверка нового PIN; `None` — подходит, иначе — текст для сотрудника.
pub fn reject_reason(pin: &str) -> Option<&'static str> {
    if !is_well_formed(pin) {
        Some("PIN-код — ровно 4 цифры")
    } else if is_trivial(pin) {
        Some("Слишком простой PIN-код: не используйте одинаковые цифры или цифры подряд")
    } else {
        None
    }
}

/// Временный PIN для нового сотрудника или после сброса: 4 случайные цифры, не простой.
pub fn temporary() -> String {
    loop {
        let pin = format!("{:04}", secret::random_below(10_000));
        if !is_trivial(&pin) {
            return pin;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_rules() {
        assert!(is_well_formed("4821"));
        assert!(!is_well_formed("482"));
        assert!(!is_well_formed("48a1"));
        assert!(!is_well_formed("48211"));
    }

    #[test]
    fn trivial_pins_are_rejected() {
        for p in ["0000", "1111", "1234", "4321", "6789", "9876"] {
            assert!(is_trivial(p), "{p}");
            assert!(reject_reason(p).is_some());
        }
        for p in ["4821", "1235", "0102", "9081"] {
            assert!(!is_trivial(p), "{p}");
            assert_eq!(reject_reason(p), None);
        }
        assert_eq!(reject_reason("12"), Some("PIN-код — ровно 4 цифры"));
    }

    #[test]
    fn temporary_pin_is_valid() {
        for _ in 0..200 {
            let p = temporary();
            assert_eq!(reject_reason(&p), None);
        }
    }
}
