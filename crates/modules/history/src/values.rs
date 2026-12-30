//! Значения записи словами: суммы, проценты, даты, «да / нет», коды из перечней. Личные данные — без значений.

use chrono::NaiveDate;
use contracts::Permission;
use contracts::history::HistoryChange;
use platform::Granted;
use serde_json::Value;

const MONEY: [&str; 17] = [
    "unit_cost",
    "sale_price",
    "new_price",
    "amount",
    "total",
    "z_sum",
    "shift_rate",
    "hour_rate",
    "monthly_salary",
    "plan_amount",
    "plan_bonus",
    "money",
    "check_from",
    "revalue_step",
    "cash_next",
    "sum",
    "threshold_money",
];
const PERCENT: [&str; 5] = [
    "percent_bp",
    "plan_percent_bp",
    "goods_percent_bp",
    "discount",
    "vat_rate_bp",
];
const DATES: [&str; 7] = [
    "doc_date",
    "supplier_doc_date",
    "date",
    "valid_from",
    "day",
    "starts_on",
    "ends_on",
];
/// Файл вместо значения: показывают только то, что он есть.
const FILES: [&str; 2] = ["photo", "logo_file_id"];
/// Личные данные сотрудника и покупателя: в истории — только то, что они изменены.
const PRIVATE: [&str; 11] = [
    "phone",
    "whatsapp",
    "personal",
    "birth_date",
    "contact_name",
    "contact_phone",
    "delivery_address",
    "order_comment",
    "email",
    "preferences",
    "first_name_customer",
];

/// «24 000 ₸», с тиынами — «12 500,50 ₸».
pub fn money(v: i64) -> String {
    let sign = &module_core::country::pack().region().currency_sign;
    let whole = (v / 100).abs().to_string();
    let mut grouped = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i).is_multiple_of(3) {
            grouped.push('\u{a0}');
        }
        grouped.push(c);
    }
    let minus = if v < 0 { "−" } else { "" };
    match v.abs() % 100 {
        0 => format!("{minus}{grouped}\u{a0}{sign}"),
        frac => format!("{minus}{grouped},{frac:02}\u{a0}{sign}"),
    }
}

/// «12,5 %» из сотых долей процента.
pub fn percent(bp: i64) -> String {
    let text = format!("{},{:02}", bp / 100, bp % 100);
    let text = text.trim_end_matches('0').trim_end_matches(',');
    format!("{text}\u{a0}%")
}

/// «2 пары», «3 шт.» — в единицах товара.
pub fn quantity(n: i64, unit: &str) -> String {
    let text = match unit {
        "pair" => i18n::t!("qty-pairs", n = n.abs()),
        "set" => i18n::t!("qty-sets", n = n.abs()),
        _ => i18n::t!("qty-pcs", n = n.abs()),
    };
    if n < 0 { format!("−{text}") } else { text }
}

/// «29.12.2026» из `2026-12-29`, «12.2026» из `2026-12`; что не дата — как есть.
pub fn date(v: &str) -> String {
    if let Ok(d) = v.parse::<NaiveDate>() {
        return d.format("%d.%m.%Y").to_string();
    }
    match v.split_once('-') {
        Some((y, m)) if y.len() == 4 && m.len() == 2 => format!("{m}.{y}"),
        _ => v.to_owned(),
    }
}

fn known(key: &str) -> Option<&'static str> {
    Some(i18n::tr(key)).filter(|t| *t != "—")
}

/// Код из перечня словами: `hist-v-<поле>-<код>` или общий для всех полей `hist-v-<код>`.
pub fn word(field: &str, v: &str) -> Option<&'static str> {
    if v.is_empty() || !v.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')) {
        return None;
    }
    let slug = |t: &str| t.to_ascii_lowercase().replace(['_', '.'], "-");
    known(&format!("hist-v-{}-{}", slug(field), slug(v))).or_else(|| known(&format!("hist-v-{}", slug(v))))
}

/// Предложение с заглавной буквы: права в словаре записаны продолжением фразы «может …».
pub fn capital(v: &str) -> String {
    let mut c = v.chars();
    c.next()
        .map(|f| f.to_uppercase().chain(c).collect())
        .unwrap_or_default()
}

fn value(field: &str, v: &str) -> String {
    let last = field.rsplit('.').next().unwrap_or(field);
    let number = v.parse::<i64>().ok();
    match (last, number) {
        _ if v == "true" => return i18n::tr("hist-v-yes").to_owned(),
        _ if v == "false" => return i18n::tr("hist-v-no").to_owned(),
        _ if FILES.contains(&last) => return i18n::tr("hist-v-has").to_owned(),
        (f, Some(n)) if MONEY.contains(&f) => return money(n),
        (f, Some(n)) if PERCENT.contains(&f) => return percent(n),
        ("month", _) | ("hired_at", _) => return date(v),
        (f, _) if DATES.contains(&f) => return date(v),
        ("work", _) if v == "off" => return i18n::tr("hist-v-dayoff").to_owned(),
        ("unit", _) => {
            return quantity(1, v)
                .trim_start_matches(|c: char| c == '1' || c.is_whitespace())
                .to_owned();
        }
        _ => {}
    }
    // «allow 1000»: право сотрудника в кассе и его предел.
    if field.starts_with("right.") {
        let (mode, max) = v.split_once(' ').unwrap_or((v, ""));
        let text = word("", mode).unwrap_or(mode);
        let limit = max.parse::<i64>().ok().map(|n| {
            if field.contains("discount") {
                percent(n)
            } else {
                money(n)
            }
        });
        return [Some(text.to_owned()), limit]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(", ");
    }
    if last == "digest_weekday" {
        return word("weekday", v).unwrap_or(v).to_owned();
    }
    word(last, v).map_or_else(|| v.to_owned(), str::to_owned)
}

/// Подпись поля; у вложенного (`last_name.shown`) — по первому известному имени.
fn label(field: &str) -> String {
    if let Some(code) = field.strip_prefix("right.") {
        return Permission::from_code(code).map_or_else(|| code.to_owned(), |p| capital(p.def().title()));
    }
    let of = |f: &str| known(&format!("hist-f-{}", f.replace(['_', '.'], "-")));
    let name = of(field)
        .or_else(|| of(field.split('.').next().unwrap_or(field)))
        .or_else(|| of(field.rsplit('.').next().unwrap_or(field)));
    name.unwrap_or(field).to_owned()
}

/// Строка «Что, Было, Стало». Закупочные цены — только с правом их видеть.
fn change(c: &Value, granted: &Granted, person: bool) -> Option<HistoryChange> {
    let field = c["field"].as_str()?;
    if field == "unit_cost" && !granted.has(Permission::StockProductsViewCost) {
        return None;
    }
    let raw = |k: &str| c[k].as_str().filter(|v| !v.is_empty());
    let (mut old, mut new) = (raw("old").map(|v| value(field, v)), raw("new").map(|v| value(field, v)));
    if person && PRIVATE.contains(&field) {
        (old, new) = (None, Some(i18n::tr("hist-v-edited").to_owned()));
    }
    let label = match (c["item"].as_str().filter(|i| !i.is_empty()), field) {
        (Some(item), "qty" | "counted" | "added" | "removed") => item.to_owned(),
        (Some(item), _) => format!("{item}: {}", label(field)),
        (None, _) => label(field),
    };
    Some(HistoryChange { label, old, new })
}

/// Изменения записи; у записей до ADR-0135 — пары «было, стало» прямо в полях.
pub fn changes(diff: &Value, granted: &Granted, person: bool) -> Vec<HistoryChange> {
    if let Some(list) = diff["changes"].as_array() {
        return list.iter().filter_map(|c| change(c, granted, person)).collect();
    }
    let plain = |v: &Value| match v {
        Value::Null => Some(None),
        Value::String(s) => Some(Some(s.clone())),
        Value::Number(_) | Value::Bool(_) => Some(Some(v.to_string())),
        _ => None,
    };
    let pair = |(field, v): (&String, &Value)| {
        let [old, new] = v.as_array()?.as_slice() else {
            return None;
        };
        let (old, new) = (plain(old)?, plain(new)?);
        let known = known(&format!("hist-f-{}", field.replace('_', "-"))).is_some();
        (known && old != new).then(|| {
            change(
                &serde_json::json!({ "field": field, "old": old, "new": new }),
                granted,
                person,
            )
        })?
    };
    diff.as_object().into_iter().flatten().filter_map(pair).collect()
}

/// Строка изменения с готовыми значениями.
pub fn line(label: impl Into<String>, old: Option<&str>, new: Option<&str>) -> HistoryChange {
    HistoryChange {
        label: label.into(),
        old: old.map(str::to_owned),
        new: new.map(str::to_owned),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cost() -> Granted {
        Granted {
            permissions: vec![Permission::StockProductsViewCost],
            own: Vec::new(),
        }
    }

    #[test]
    fn values_are_words() {
        assert_eq!(money(2_790_000), "27\u{a0}900\u{a0}₸");
        assert_eq!(money(-50_050), "−500,50\u{a0}₸");
        assert_eq!(percent(1250), "12,5\u{a0}%");
        assert_eq!(percent(1000), "10\u{a0}%");
        assert_eq!(date("2026-12-09"), "09.12.2026");
        assert_eq!(date("2026-11"), "11.2026");
        assert_eq!(value("autolock_min", "10"), "10");
        assert_eq!(value("phone_lock_min", "0"), "сразу");
        assert_eq!(value("phone_lock_min", "5"), "5");
        assert_eq!(value("phone_lock_min", "-1"), "не блокировать");
        assert_eq!(value("right.pos.return", "ask"), "С разрешением");
        assert_eq!(value("right.pos.discount.manual", "allow 1000"), "Разрешено, 10\u{a0}%");
        assert_eq!(value("photo", "0190"), "Есть");
        assert_eq!(value("unit", "pair"), "пара");
    }

    #[test]
    fn purchase_prices_and_personal_data_are_kept_back() {
        let diff = json!({ "changes": [
            { "field": "unit_cost", "item": "Туфли · 38", "old": "1100000", "new": "1150000" },
            { "field": "qty", "item": "Туфли · 38", "old": "2", "new": "3" },
            { "field": "phone", "old": "+77010000001", "new": "+77010000002" },
        ] });
        let seen = changes(&diff, &Granted::default(), true);
        assert_eq!(
            seen,
            [
                line("Туфли · 38", Some("2"), Some("3")),
                line("Телефон", None, Some("Изменён"))
            ]
        );
        assert_eq!(changes(&diff, &cost(), true)[0].label, "Туфли · 38: Закупочная цена");
    }

    #[test]
    fn old_records_with_pairs_are_read() {
        let diff = json!({ "name": ["Продавец", "Кассир"], "sale_price": [100, 100], "added_sizes": 2 });
        assert_eq!(
            changes(&diff, &cost(), false),
            [line("Название", Some("Продавец"), Some("Кассир"))]
        );
    }
}
