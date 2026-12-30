//! Что изменилось в версиях программы (ADR-0137): кратко — в окне обновления, целиком — на странице по ссылке из него.
//! Тексты для владельца магазина — `changes/<язык>/<сборка>.md`: дата выпуска и строки «- **Название.** Описание».

use i18n::Lang;
use serde_json::{Value, json};

struct Release {
    version: &'static str,
    ru: &'static str,
    kk: &'static str,
}

macro_rules! releases {
    ($($build:literal),+) => {
        &[$(Release {
            version: concat!("0.1.0-", $build),
            ru: include_str!(concat!("../changes/ru/", $build, ".md")),
            kk: include_str!(concat!("../changes/kk/", $build, ".md")),
        }),+]
    };
}

/// Версии, новые — первыми.
const RELEASES: &[Release] = releases!["b1.25", "b1.24", "b1.23"];

/// Страница изменений этого сервера: `/api/*` открыт снаружи всегда.
const PAGE: &str = "/api/v1/core/changes/{version}?lang={lang}";

impl Release {
    fn text(&self, lang: Lang) -> &'static str {
        if lang == Lang::Kk { self.kk } else { self.ru }
    }

    fn date(&self, lang: Lang) -> Option<&'static str> {
        self.text(lang).lines().next()?.strip_prefix("# ")
    }

    /// Название и описание каждого изменения.
    fn items(&self, lang: Lang) -> impl Iterator<Item = (&'static str, &'static str)> {
        self.text(lang)
            .lines()
            .filter_map(|l| l.strip_prefix("- **")?.split_once(".** "))
    }
}

/// Дополнить предлагаемую сборку: `changes` — названия изменений на двух языках, `page` — адрес страницы (`{lang}`
/// подставляет программа). Адрес сайта задаёт `RETAIL_CHANGES_URL`; не задан — страница этого сервера.
pub fn describe(manifest: &mut Value) {
    let version = manifest["version"].as_str().unwrap_or_default().to_owned();
    let site = std::env::var("RETAIL_CHANGES_URL").ok();
    let site = site.as_deref().map(str::trim).filter(|u| u.starts_with("https://"));
    let known = RELEASES.iter().find(|r| r.version == version);
    if let Some(r) = known {
        let titles = |lang| r.items(lang).map(|(title, _)| title).collect::<Vec<_>>();
        manifest["changes"] = json!({ "ru": titles(Lang::Ru), "kk": titles(Lang::Kk) });
    }
    if site.is_some() || known.is_some() {
        manifest["page"] = json!(site.unwrap_or(PAGE).replace("{version}", &version));
    }
}

/// Страница версии и всех прежних; `None` — о такой версии ничего не написано.
pub fn page(version: &str, lang: Lang) -> Option<String> {
    let from = RELEASES.iter().position(|r| r.version == version)?;
    let body: String = RELEASES[from..].iter().map(|r| section(r, lang)).collect();
    let other = if lang == Lang::Kk { Lang::Ru } else { Lang::Kk };
    Some(i18n::with(lang, || {
        include_str!("changes.html")
            .replace("{lang}", lang.code())
            .replace("{other}", other.code())
            .replace("{other_name}", i18n::tr("changes-other-language"))
            .replace("{title}", i18n::tr("changes-title"))
            .replace("{body}", &body)
    }))
}

fn section(r: &Release, lang: Lang) -> String {
    let title = i18n::with(lang, || i18n::t!("changes-version", version = r.version));
    let date = r
        .date(lang)
        .map(|d| format!("<p>{}</p>", escape(d)))
        .unwrap_or_default();
    let items: String = r
        .items(lang)
        .map(|(t, text)| format!("<li><b>{}</b>{}</li>", escape(t), escape(text)))
        .collect();
    format!("<section><h2>{}</h2>{date}<ul>{items}</ul></section>", escape(&title))
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Строка не того вида пропала бы из окна и со страницы молча.
    #[test]
    fn every_line_is_shown_in_both_languages() {
        for r in RELEASES {
            for lang in [Lang::Ru, Lang::Kk] {
                let lines = r.text(lang).lines().filter(|l| !l.trim().is_empty()).count();
                let shown = r.items(lang).count() + usize::from(r.date(lang).is_some());
                assert_eq!(lines, shown, "{} {}", r.version, lang.code());
                assert!(r.items(lang).count() > 0, "{}", r.version);
            }
            assert_eq!(r.items(Lang::Ru).count(), r.items(Lang::Kk).count(), "{}", r.version);
            assert_eq!(r.date(Lang::Ru), r.date(Lang::Kk), "{}", r.version);
        }
    }

    #[test]
    fn the_page_starts_with_the_asked_version() {
        let page = page("0.1.0-b1.24", Lang::Ru).unwrap();
        assert!(!page.contains("0.1.0-b1.25"));
        let (new, old) = (page.find("0.1.0-b1.24").unwrap(), page.find("0.1.0-b1.23").unwrap());
        assert!(new < old);
        assert!(page.contains("<b>История действий</b>"));
        for name in ["{lang}", "{other}", "{other_name}", "{title}", "{body}"] {
            assert!(!page.contains(name), "подстановка осталась: {name}");
        }
        assert!(super::page("0.1.0-b9.99", Lang::Ru).is_none());
    }
}
