//! База знаний (ТЗ §9.8): статьи программы лежат в ней самой (`kb/<язык>/<код>.md`, первая строка — заголовок),
//! магазин может написать свои или заменить статью программы своей версией.

use chrono::{DateTime, Utc};
use contracts::Permission;
use contracts::assistant::{KbArticle, KbArticleInput, KbList, KbRow, KbSection};
use module_core::audit::{self, Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

pub const SECTIONS: [&str; 8] = ["start", "sales", "stock", "money", "staff", "settings", "kkm", "news"];

struct BuiltIn {
    code: &'static str,
    section: &'static str,
    ru: &'static str,
    kk: &'static str,
}

macro_rules! articles {
    ($($section:literal: $($code:literal),+;)+) => {
        &[$($(BuiltIn {
            code: $code,
            section: $section,
            ru: include_str!(concat!("../kb/ru/", $code, ".md")),
            kk: include_str!(concat!("../kb/kk/", $code, ".md")),
        }),+),+]
    };
}

/// Статьи программы по порядку показа.
const BUILT_IN: &[BuiltIn] = articles! {
    "start": "first-day", "phone", "filters", "history", "analytics", "login-pin", "offline", "assistant", "own-ai";
    "sales": "open-shift", "sale", "discount", "return", "park-check", "close-shift", "find-check",
        "online-orders", "customers", "promotions";
    "stock": "receipt", "receipt-photo", "receipt-excel", "product-card", "labels", "writeoff", "revaluation", "inventory",
        "places";
    "money": "cash-operations", "expenses", "profit";
    "staff": "new-employee", "roles", "timesheet-pay";
    "settings": "notifications", "printing", "numbers", "security", "backups", "program-update";
    "kkm": "fiscal-number";
    "news": "whats-new";
};

impl BuiltIn {
    /// Заголовок и текст на языке программы.
    fn text(&self) -> (&'static str, &'static str) {
        let md = if i18n::current() == i18n::Lang::Kk {
            self.kk
        } else {
            self.ru
        };
        let (title, body) = md.split_once('\n').unwrap_or((md, ""));
        (title.trim_start_matches('#').trim(), body.trim())
    }
}

#[derive(FromRow)]
struct OwnRow {
    id: Uuid,
    code: Option<String>,
    section: String,
    title: String,
    body_md: String,
    video_url: Option<String>,
    hidden_at: Option<DateTime<Utc>>,
    updated_at: DateTime<Utc>,
}

/// Статья, как её видит магазин.
pub struct Article {
    pub key: String,
    pub section: String,
    pub title: String,
    pub body_md: String,
    video_url: Option<String>,
    /// Написана или изменена магазином.
    own: Option<DateTime<Utc>>,
    built_in: bool,
}

impl Article {
    fn row(&self) -> KbRow {
        KbRow {
            key: self.key.clone(),
            section: self.section.clone(),
            title: self.title.clone(),
            lead: lead(&self.body_md),
            own: self.own.is_some(),
        }
    }
}

/// Первая строка статьи без разметки: ссылка — её текст, без знаков списка, жирного и кода (замечание 545).
fn lead(md: &str) -> String {
    let line = md
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with('#'))
        .unwrap_or_default()
        .replace("**", "")
        .replace('`', "");
    let digits = line.trim_start_matches(|c: char| c.is_ascii_digit());
    let line = match digits.strip_prefix(". ") {
        Some(rest) if digits.len() < line.len() => rest,
        _ => ["- ", "* ", "> "]
            .iter()
            .find_map(|m| line.strip_prefix(m))
            .unwrap_or(&line),
    };
    unlink(line)
}

/// «[текст](адрес)» → «текст».
fn unlink(line: &str) -> String {
    let mut out = String::new();
    let mut rest = line;
    while let Some(open) = rest.find('[') {
        let link = &rest[open + 1..];
        let found = link
            .find("](")
            .and_then(|mid| link[mid..].find(')').map(|end| (mid, mid + end)));
        let Some((mid, end)) = found else { break };
        out.push_str(&rest[..open]);
        out.push_str(&link[..mid]);
        rest = &link[end + 1..];
    }
    out.push_str(rest);
    out
}

async fn load(conn: &mut PgConnection) -> AppResult<Vec<Article>> {
    let rows: Vec<OwnRow> = sqlx::query_as(
        "SELECT id, code, section, title, body_md, video_url, hidden_at, updated_at FROM kb_articles
         WHERE lang = $1 ORDER BY updated_at DESC, id",
    )
    .bind(i18n::current().code())
    .fetch_all(conn)
    .await?;
    let mut all = Vec::new();
    for b in BUILT_IN {
        // На двух компьютерах статью могли заменить дважды — действует последняя.
        let own = rows.iter().find(|r| r.code.as_deref() == Some(b.code));
        if own.is_some_and(|r| r.hidden_at.is_some()) {
            continue;
        }
        let (title, body) = b.text();
        all.push(Article {
            key: b.code.into(),
            section: own.map_or(b.section, |r| r.section.as_str()).into(),
            title: own.map_or(title, |r| r.title.as_str()).into(),
            body_md: own.map_or(body, |r| r.body_md.as_str()).into(),
            video_url: own.and_then(|r| r.video_url.clone()),
            own: own.map(|r| r.updated_at),
            built_in: true,
        });
    }
    all.extend(
        rows.into_iter()
            .filter(|r| r.code.is_none() && r.hidden_at.is_none())
            .map(|r| Article {
                key: r.id.to_string(),
                section: r.section,
                title: r.title,
                body_md: r.body_md,
                video_url: r.video_url,
                own: Some(r.updated_at),
                built_in: false,
            }),
    );
    Ok(all)
}

/// Слова запроса по началу слова («возвраты» находит «возврат»): у длинных слов отбрасывается окончание.
fn stems(q: &str) -> Vec<String> {
    q.split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() > 2)
        .map(|w| {
            let n = w.chars().count();
            let keep = if n > 5 { n - 2 } else { n };
            platform::text::fold(&w.chars().take(keep).collect::<String>())
        })
        .collect()
}

/// Сколько слов запроса нашлось; в заголовке — втрое весомее.
fn score(a: &Article, words: &[String]) -> usize {
    let (title, body) = (platform::text::fold(&a.title), platform::text::fold(&a.body_md));
    words
        .iter()
        .map(|w| usize::from(title.contains(w)) * 3 + usize::from(body.contains(w)))
        .sum()
}

fn ranked(all: Vec<Article>, q: &str) -> Vec<Article> {
    let words = stems(q);
    let mut found: Vec<(usize, Article)> = all
        .into_iter()
        .map(|a| (score(&a, &words), a))
        .filter(|(n, _)| *n > 0)
        .collect();
    found.sort_by_key(|(n, _)| std::cmp::Reverse(*n));
    found.into_iter().map(|(_, a)| a).collect()
}

/// Статьи для Помощника.
pub async fn search(db: &Db, ctx: &Ctx, q: &str, limit: usize) -> AppResult<Vec<Article>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let all = load(&mut tx).await?;
    tx.commit().await?;
    let mut found = ranked(all, q);
    found.truncate(limit);
    Ok(found)
}

fn section_title(code: &str) -> &'static str {
    i18n::tr(&format!("kb-section-{code}"))
}

pub async fn list(db: &Db, ctx: &Ctx, q: Option<&str>) -> AppResult<KbList> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let all = load(&mut tx).await?;
    tx.commit().await?;
    let sections = SECTIONS
        .iter()
        .map(|c| KbSection {
            code: (*c).into(),
            title: section_title(c).into(),
            sub: i18n::tr(&format!("kb-section-{c}-sub")).into(),
            count: i32::try_from(all.iter().filter(|a| a.section == *c).count()).unwrap_or(i32::MAX),
        })
        .collect();
    let q = q.unwrap_or_default().trim();
    let found = if q.is_empty() { all } else { ranked(all, q) };
    Ok(KbList {
        sections,
        articles: found.iter().map(Article::row).collect(),
        can_edit: ctx.granted.has(Permission::AiKbEdit),
    })
}

pub async fn article(db: &Db, ctx: &Ctx, key: &str) -> AppResult<KbArticle> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let all = load(&mut tx).await?;
    let i = all.iter().position(|a| a.key == key).ok_or(AppError::NotFound)?;
    let votes: Vec<(Uuid, bool)> = sqlx::query_as("SELECT user_id, helpful FROM kb_votes WHERE article = $1")
        .bind(key)
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let a = &all[i];
    let count = |yes: bool| i32::try_from(votes.iter().filter(|v| v.1 == yes).count()).unwrap_or(i32::MAX);
    let words = a.body_md.split_whitespace().count();
    Ok(KbArticle {
        key: a.key.clone(),
        section: a.section.clone(),
        section_title: section_title(&a.section).into(),
        title: a.title.clone(),
        body_md: a.body_md.clone(),
        video_url: a.video_url.clone(),
        updated_at: a.own.map(|t| t.to_rfc3339()),
        // Спокойное чтение с проверкой в программе — около 120 слов в минуту.
        minutes: i32::try_from(words.div_ceil(120).max(1)).unwrap_or(i32::MAX),
        own: a.own.is_some(),
        restorable: a.built_in && a.own.is_some(),
        can_edit: ctx.granted.has(Permission::AiKbEdit),
        my_vote: votes.iter().find(|v| Some(v.0) == ctx.user_id).map(|v| v.1),
        helpful_yes: count(true),
        helpful_no: count(false),
        next: all[i + 1..].iter().find(|n| n.section == a.section).map(Article::row),
    })
}

fn checked(a: &KbArticleInput) -> AppResult<KbArticleInput> {
    let a = KbArticleInput {
        section: a.section.clone(),
        title: a.title.trim().to_owned(),
        body_md: a.body_md.trim().to_owned(),
        video_url: a
            .video_url
            .as_deref()
            .map(str::trim)
            .filter(|u| !u.is_empty())
            .map(str::to_owned),
    };
    let video_ok = a
        .video_url
        .as_ref()
        .is_none_or(|u| u.starts_with("https://") && u.chars().count() <= 500);
    if !SECTIONS.contains(&a.section.as_str())
        || !(1..=160).contains(&a.title.chars().count())
        || !(1..=20_000).contains(&a.body_md.chars().count())
    {
        return Err(AppError::Validation(i18n::tr("kb-article-fields").into()));
    }
    if !video_ok {
        return Err(AppError::Validation(i18n::tr("kb-video-link").into()));
    }
    Ok(a)
}

fn built_in(key: &str) -> Option<&'static BuiltIn> {
    BUILT_IN.iter().find(|b| b.code == key)
}

/// Новая статья магазина (`key` пуст) или правка существующей; у статьи программы создаётся своя версия.
pub async fn save(db: &Db, ctx: &Ctx, key: Option<&str>, input: &KbArticleInput) -> AppResult<String> {
    let a = checked(input)?;
    let lang = i18n::current().code();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let (id, code): (Option<Uuid>, Option<&str>) = match key {
        None => (None, None),
        Some(k) if built_in(k).is_some() => (
            sqlx::query_scalar(
                "SELECT id FROM kb_articles WHERE code = $1 AND lang = $2 ORDER BY updated_at DESC, id LIMIT 1",
            )
            .bind(k)
            .bind(lang)
            .fetch_optional(&mut *tx)
            .await?,
            Some(k),
        ),
        Some(k) => (Some(Uuid::parse_str(k).map_err(|_| AppError::NotFound)?), None),
    };
    let new_id = id.unwrap_or_else(Uuid::now_v7);
    let state =
        "SELECT jsonb_build_object('title', title, 'section', section, 'video_url', video_url, 'body', md5(body_md))
                 FROM kb_articles WHERE id = $1";
    let was: Option<serde_json::Value> = sqlx::query_scalar(state).bind(new_id).fetch_optional(&mut *tx).await?;
    let sql = if id.is_some() {
        "UPDATE kb_articles SET section = $5, title = $6, body_md = $7, video_url = $8, updated_by = $9,
                updated_at = now(), hidden_at = NULL
         WHERE id = $1 AND tenant_id = $2 AND code IS NOT DISTINCT FROM $3 AND lang = $4"
    } else {
        "INSERT INTO kb_articles (id, tenant_id, code, lang, section, title, body_md, video_url, updated_by, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())"
    };
    let done = sqlx::query(sql)
        .bind(new_id)
        .bind(ctx.tenant_id)
        .bind(code)
        .bind(lang)
        .bind(&a.section)
        .bind(&a.title)
        .bind(&a.body_md)
        .bind(&a.video_url)
        .bind(ctx.user()?)
        .execute(&mut *tx)
        .await?;
    if done.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    let now: serde_json::Value = sqlx::query_scalar(state).bind(new_id).fetch_one(&mut *tx).await?;
    // Текст статьи длинный: в журнале — только то, что он изменён.
    let mut changes = match &was {
        Some(was) => audit::changes(was, &now)?,
        None => Vec::new(),
    };
    for c in changes.iter_mut().filter(|c| c.field == "body") {
        (c.old, c.new) = (None, Some("edited".into()));
    }
    let action = if was.is_none() && code.is_none() {
        Action::Create
    } else {
        Action::Update
    };
    if was.is_none() || !changes.is_empty() {
        log(&mut tx, ctx, new_id, action, &a.title, changes).await?;
    }
    tx.commit().await?;
    Ok(code.map_or_else(|| new_id.to_string(), str::to_owned))
}

async fn log(
    conn: &mut sqlx::PgConnection,
    ctx: &Ctx,
    id: Uuid,
    action: Action,
    title: &str,
    changes: Vec<audit::Change>,
) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: ctx.user_id,
            device_id: ctx.device_id,
            entity: "kb_articles",
            entity_id: id,
            action,
            confirmed_by: Confirmed::None,
            diff: Some(serde_json::json!({ "name": title, "changes": changes })),
            comment: None,
        },
    )
    .await
}

/// Удалить статью магазина или вернуть исходную статью программы.
pub async fn remove(db: &Db, ctx: &Ctx, key: &str) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let gone: Option<(Uuid, String)> = if built_in(key).is_some() {
        sqlx::query_as("DELETE FROM kb_articles WHERE code = $1 AND lang = $2 RETURNING id, title")
            .bind(key)
            .bind(i18n::current().code())
            .fetch_all(&mut *tx)
            .await?
            .into_iter()
            .next()
    } else {
        sqlx::query_as("DELETE FROM kb_articles WHERE id = $1 AND code IS NULL RETURNING id, title")
            .bind(Uuid::parse_str(key).map_err(|_| AppError::NotFound)?)
            .fetch_optional(&mut *tx)
            .await?
    };
    let (id, title) = gone.ok_or(AppError::NotFound)?;
    log(&mut tx, ctx, id, Action::Delete, &title, Vec::new()).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn vote(db: &Db, ctx: &Ctx, key: &str, helpful: Option<bool>) -> AppResult<()> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if !load(&mut tx).await?.iter().any(|a| a.key == key) {
        return Err(AppError::NotFound);
    }
    match helpful {
        Some(h) => {
            sqlx::query(
                "INSERT INTO kb_votes (tenant_id, article, user_id, helpful) VALUES ($1, $2, $3, $4)
                 ON CONFLICT (tenant_id, article, user_id) DO UPDATE SET helpful = EXCLUDED.helpful, at = now()",
            )
            .bind(ctx.tenant_id)
            .bind(key)
            .bind(user)
            .bind(h)
            .execute(&mut *tx)
            .await?;
        }
        None => {
            sqlx::query("DELETE FROM kb_votes WHERE article = $1 AND user_id = $2")
                .bind(key)
                .bind(user)
                .execute(&mut *tx)
                .await?;
        }
    }
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_article_has_a_title_and_text_in_both_languages() {
        for b in BUILT_IN {
            assert!(SECTIONS.contains(&b.section));
            for lang in [i18n::Lang::Ru, i18n::Lang::Kk] {
                i18n::with(lang, || {
                    let (title, body) = b.text();
                    assert!(!title.is_empty() && body.len() > 200, "{} {}", b.code, lang.code());
                    assert!(!lead(body).is_empty(), "{}", b.code);
                });
            }
        }
    }

    #[test]
    fn lead_is_plain_text() {
        let first = |md: &str| lead(&format!("# Заголовок\n\n{md}\n\nДальше"));
        assert_eq!(
            first("1. Откройте [«Склад»](#/stock) и [«Приёмку»](#/stock/receipts)."),
            "Откройте «Склад» и «Приёмку»."
        );
        assert_eq!(first("- **Важно:** нажмите `F2`"), "Важно: нажмите F2");
        assert_eq!(first("**Важно:** 2 шага [без ссылки]"), "Важно: 2 шага [без ссылки]");
        assert_eq!(first("2026 год"), "2026 год");
        for b in BUILT_IN {
            for lang in [i18n::Lang::Ru, i18n::Lang::Kk] {
                let text = i18n::with(lang, || lead(b.text().1));
                assert!(!text.contains("](") && !text.contains("**"), "{}: {text}", b.code);
            }
        }
    }

    #[test]
    fn search_finds_the_right_article_first() {
        let all = || {
            BUILT_IN
                .iter()
                .map(|b| {
                    let (title, body) = b.text();
                    Article {
                        key: b.code.into(),
                        section: b.section.into(),
                        title: title.into(),
                        body_md: body.into(),
                        video_url: None,
                        own: None,
                        built_in: true,
                    }
                })
                .collect::<Vec<_>>()
        };
        for (q, code) in [
            ("возврат", "return"),
            ("как сделать возврат без чека", "return"),
            ("этикетки", "labels"),
            ("накладная по фото", "receipt-photo"),
            ("закрыть смену", "close-shift"),
        ] {
            assert_eq!(ranked(all(), q).first().map(|a| a.key.as_str()), Some(code), "{q}");
        }
        assert!(ranked(all(), "абракадабра").is_empty());
    }
}
