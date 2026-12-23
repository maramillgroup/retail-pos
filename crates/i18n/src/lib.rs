//! Тексты, которые видит сотрудник: ошибки, уведомления, история, меню программы (ADR-0037 п. 5, ADR-0048).
//! Файлы — `locales/ru/main.ftl` и `locales/kk/main.ftl` с одним набором ключей; русский — основной.

use std::collections::HashMap;
use std::fmt::Display;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU8, Ordering};

use fluent_bundle::concurrent::FluentBundle;
use fluent_bundle::{FluentArgs, FluentResource, FluentValue};

/// Язык текстов.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Lang {
    Ru,
    Kk,
}

impl Lang {
    pub const ALL: [Lang; 2] = [Lang::Ru, Lang::Kk];

    pub fn code(self) -> &'static str {
        match self {
            Lang::Ru => "ru",
            Lang::Kk => "kk",
        }
    }

    /// По заголовку `Accept-Language` или коду языка: первый известный язык, иначе — `None`.
    pub fn parse(header: &str) -> Option<Lang> {
        header.split(',').find_map(|part| {
            let tag = part.split([';', '-']).next().unwrap_or("").trim();
            Lang::ALL.into_iter().find(|l| l.code().eq_ignore_ascii_case(tag))
        })
    }

    fn source(self) -> &'static str {
        match self {
            Lang::Ru => include_str!("../locales/ru/main.ftl"),
            Lang::Kk => include_str!("../locales/kk/main.ftl"),
        }
    }
}

tokio::task_local! {
    static CURRENT: Lang;
}

/// Язык по умолчанию: фоновые задачи сервера и программа на ПК.
static DEFAULT: AtomicU8 = AtomicU8::new(0);

pub fn set_default(lang: Lang) {
    DEFAULT.store(u8::from(lang == Lang::Kk), Ordering::Relaxed);
}

/// Язык текущего запроса, вне запроса — язык по умолчанию.
pub fn current() -> Lang {
    CURRENT
        .try_with(|l| *l)
        .unwrap_or(if DEFAULT.load(Ordering::Relaxed) == 1 {
            Lang::Kk
        } else {
            Lang::Ru
        })
}

/// Выполнить запрос на языке сотрудника.
pub async fn scope<F: Future>(lang: Lang, f: F) -> F::Output {
    CURRENT.scope(lang, f).await
}

/// То же — для обычного кода.
pub fn with<R>(lang: Lang, f: impl FnOnce() -> R) -> R {
    CURRENT.sync_scope(lang, f)
}

struct Texts {
    bundle: FluentBundle<FluentResource>,
    /// Тексты без подстановок — готовые строки: их столько же, сколько ключей, и живут они до конца программы.
    plain: HashMap<String, &'static str>,
}

fn texts(lang: Lang) -> &'static Texts {
    static RU: OnceLock<Texts> = OnceLock::new();
    static KK: OnceLock<Texts> = OnceLock::new();
    match lang {
        Lang::Ru => RU.get_or_init(|| load(Lang::Ru)),
        Lang::Kk => KK.get_or_init(|| load(Lang::Kk)),
    }
}

fn load(lang: Lang) -> Texts {
    let id: unic_langid::LanguageIdentifier = lang.code().parse().unwrap_or_default();
    let mut bundle = FluentBundle::new_concurrent(vec![id]);
    // Без невидимых знаков вокруг подстановок: тексты уходят в ответы API, журнал и на печать.
    bundle.set_use_isolating(false);
    // Ошибки разбора ловит тест `files_parse`; при работе программа берёт то, что разобралось.
    let res = FluentResource::try_new(lang.source().to_owned()).unwrap_or_else(|(r, _)| r);
    let mut plain = HashMap::new();
    let ids: Vec<String> = keys(lang).map(str::to_owned).collect();
    let _ = bundle.add_resource(res);
    for id in ids {
        if let Some(p) = bundle.get_message(&id).and_then(|m| m.value()) {
            let mut errors = Vec::new();
            let text = bundle.format_pattern(p, None, &mut errors);
            if errors.is_empty() {
                let text: &'static str = Box::leak(text.into_owned().into_boxed_str());
                plain.insert(id, text);
            }
        }
    }
    Texts { bundle, plain }
}

/// Ключи файла языка — по порядку.
pub fn keys(lang: Lang) -> impl Iterator<Item = &'static str> {
    lang.source().lines().filter_map(|l| {
        let (key, _) = l.split_once(" = ")?;
        key.starts_with(|c: char| c.is_ascii_lowercase()).then_some(key)
    })
}

/// Текст без подстановок на текущем языке.
pub fn tr(key: &str) -> &'static str {
    texts(current()).plain.get(key).copied().unwrap_or("—")
}

/// Значение для подстановки. Целое число остаётся числом — чтобы выбрать «пара / пары / пар».
pub fn arg(v: &(impl Display + ?Sized)) -> FluentValue<'static> {
    let s = v.to_string();
    match s.parse::<i32>() {
        Ok(n) if n.to_string() == s => FluentValue::from(n),
        _ => FluentValue::from(s),
    }
}

/// Текст с подстановками — через макрос [`t!`].
pub fn tr_args(key: &str, args: Vec<(&'static str, FluentValue<'static>)>) -> String {
    let t = texts(current());
    let Some(pattern) = t.bundle.get_message(key).and_then(|m| m.value()) else {
        return "—".to_owned();
    };
    let args: FluentArgs = args.into_iter().collect();
    let mut errors = Vec::new();
    t.bundle.format_pattern(pattern, Some(&args), &mut errors).into_owned()
}

/// `t!("stock-short", name = p.name, qty = 3)` — текст с подстановками на текущем языке.
#[macro_export]
macro_rules! t {
    ($key:literal $(, $name:ident = $value:expr)* $(,)?) => {
        $crate::tr_args($key, vec![$((stringify!($name), $crate::arg(&$value))),*])
    };
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{BTreeMap, BTreeSet};

    /// Ключ → имена подстановок; текст с формами слов занимает несколько строк.
    fn vars(lang: Lang) -> BTreeMap<String, BTreeSet<String>> {
        let mut out: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        let mut key = String::new();
        for line in lang.source().lines().filter(|l| !l.starts_with('#')) {
            if let Some((k, _)) = line.split_once(" = ")
                && line.starts_with(|c: char| c.is_ascii_lowercase())
            {
                key = k.to_owned();
                assert!(
                    out.insert(key.clone(), BTreeSet::new()).is_none(),
                    "{}: ключ {key} дважды",
                    lang.code()
                );
            }
            for part in line.split('$').skip(1) {
                let name: String = part
                    .chars()
                    .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                    .collect();
                if let Some(s) = out.get_mut(&key) {
                    s.insert(name);
                }
            }
        }
        out
    }

    #[test]
    fn files_parse() {
        for l in Lang::ALL {
            let errors = FluentResource::try_new(l.source().to_owned()).err().map(|(_, e)| e);
            assert_eq!(errors, None, "{}", l.code());
        }
    }

    #[test]
    fn both_languages_have_the_same_keys_and_variables() {
        assert_eq!(vars(Lang::Ru), vars(Lang::Kk));
    }

    #[test]
    fn every_text_opens_in_both_languages() {
        for l in Lang::ALL {
            for (key, names) in vars(l) {
                let t = texts(l);
                if names.is_empty() {
                    assert!(t.plain.get(&key).is_some_and(|s| !s.is_empty()), "{}: {key}", l.code());
                } else {
                    let args: Vec<(String, FluentValue)> = names.iter().map(|n| (n.clone(), arg("я"))).collect();
                    let args: FluentArgs = args.into_iter().collect();
                    let mut errors = Vec::new();
                    let p = t.bundle.get_message(&key).and_then(|m| m.value());
                    let text = p.map(|p| t.bundle.format_pattern(p, Some(&args), &mut errors).into_owned());
                    assert!(
                        text.is_some_and(|s| s.contains('я')) && errors.is_empty(),
                        "{}: {key}",
                        l.code()
                    );
                }
            }
        }
    }

    #[test]
    fn plural_forms() {
        let pairs = |n: i32| t!("qty-pairs", n = n);
        assert_eq!(pairs(1), "1 пара");
        assert_eq!(pairs(3), "3 пары");
        assert_eq!(pairs(12), "12 пар");
        assert_eq!(pairs(21), "21 пара");
        with(Lang::Kk, || assert_eq!(pairs(3), "3 жұп"));
    }

    #[test]
    fn language_of_the_request() {
        assert_eq!(Lang::parse("kk"), Some(Lang::Kk));
        assert_eq!(Lang::parse("en-US,kk-KZ;q=0.8,ru;q=0.5"), Some(Lang::Kk));
        assert_eq!(Lang::parse("en"), None);
        assert_eq!(tr("section-stock"), "Склад");
        with(Lang::Kk, || assert_eq!(tr("section-stock"), "Қойма"));
        assert_eq!(tr("section-stock"), "Склад");
    }

    #[test]
    fn text_values_are_not_changed() {
        // Код места «007» и длинный штрихкод — текст, не число.
        assert_eq!(t!("location-exists", code = "007"), "Место 007 уже есть");
        assert_eq!(
            t!("barcode-taken", code = "4601234567893"),
            "Штрихкод 4601234567893 уже привязан к другому товару"
        );
    }
}
