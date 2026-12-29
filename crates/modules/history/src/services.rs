//! «История» раздела: список с фильтрами и карточка операции.

use std::collections::HashMap;

use chrono::NaiveDate;
use contracts::history::{
    HistoryCard, HistoryItem, HistoryList, HistoryOpGroup, HistoryOption, HistoryOptions, HistoryQuery, HistoryRow,
};
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::sql::{self, Filter, Rec};
use crate::values::quantity;
use crate::words::{self, Names, Said};

const PAGE: i64 = 100;
/// Больше — только для «Поделиться»: лист печати и Excel.
const MAX_PAGE: i64 = 1_000;
/// Поиск идёт по словам на экране, поэтому записи сначала складываются словами: больше за раз не читаем.
const SEARCH: i64 = 5_000;
const RELATED: i64 = 20;

fn day(v: Option<&str>) -> AppResult<Option<NaiveDate>> {
    let Some(v) = v.filter(|v| !v.is_empty()) else {
        return Ok(None);
    };
    v.parse()
        .map(Some)
        .map_err(|_| AppError::Validation(i18n::t!("date-iso-format", what = i18n::tr("hist-x-period"))))
}

/// Подразделы, открытые сотруднику; ни одного — раздела для него нет.
fn open(ctx: &Ctx, part: &str) -> AppResult<(Vec<&'static str>, Vec<&'static str>)> {
    let (sections, own) = sql::visible(part, &ctx.granted);
    if sections.is_empty() {
        return Err(AppError::Forbidden);
    }
    Ok((sections, own))
}

fn owned(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| (*s).to_owned()).collect()
}

async fn names(conn: &mut PgConnection, recs: &[Rec]) -> AppResult<Names> {
    let mut ids: Vec<Uuid> = recs.iter().flat_map(words::mentioned).collect();
    ids.sort_unstable();
    ids.dedup();
    let objects = sql::objects(conn, &ids).await?.into_iter().map(|o| (o.id, o)).collect();
    let devices: Vec<(Uuid, String, String)> = sqlx::query_as("SELECT id, name, platform FROM devices")
        .fetch_all(conn)
        .await?;
    let devices: HashMap<_, _> = devices
        .into_iter()
        .map(|(id, name, platform)| (id, (name, platform)))
        .collect();
    Ok(Names { objects, devices })
}

fn section_name(code: &str) -> &'static str {
    i18n::tr(&format!("hist-sec-{code}"))
}

fn op_name(code: &str) -> &'static str {
    i18n::tr(&format!("hist-op-{}", code.replace('_', "-")))
}

fn row(r: &Rec, said: &Said, names: &Names) -> HistoryRow {
    HistoryRow {
        id: r.id,
        at: r.at.to_rfc3339(),
        op: op_name(&r.op).to_owned(),
        title: said.title.clone(),
        note: said.note.clone(),
        amount: said.amount,
        section: section_name(&r.section).to_owned(),
        section_code: r.section.clone(),
        user: r
            .user_id
            .and_then(|u| names.objects.get(&u))
            .and_then(|o| o.name.clone()),
        confirm: r.confirm.clone(),
        device: r.device_id.and_then(|d| names.devices.get(&d)).map(|(n, _)| n.clone()),
        important: r.important,
    }
}

fn search_words(q: &str) -> Vec<String> {
    plain(q).split_whitespace().map(str::to_owned).collect()
}

/// Для поиска: без регистра, «ё» = «е», неразрывные пробелы и дефисы — обычные.
fn plain(v: &str) -> String {
    v.to_lowercase()
        .replace('ё', "\u{435}")
        .replace('\u{a0}', " ")
        .replace('\u{2011}', "-")
}

fn found(row: &HistoryRow, said: &Said, items: &[HistoryItem], wanted: &[String]) -> bool {
    let mut all = vec![row.title.as_str(), &row.op, &row.section];
    all.extend(
        [&row.note, &row.user, &row.device, &said.object, &said.reason]
            .into_iter()
            .flatten()
            .map(String::as_str),
    );
    all.extend(said.facts.iter().flat_map(|f| [f.label.as_str(), f.value.as_str()]));
    all.extend(items.iter().map(|i| i.name.as_str()));
    all.extend(said.changes.iter().flat_map(|c| {
        [Some(c.label.as_str()), c.old.as_deref(), c.new.as_deref()]
            .into_iter()
            .flatten()
    }));
    let all = plain(&all.join(" "));
    wanted.iter().all(|w| all.contains(w.as_str()))
}

async fn options(conn: &mut PgConnection, part: &str, sections: &[&str], everyone: bool) -> AppResult<HistoryOptions> {
    let named = |rows: Vec<(Uuid, String)>| {
        rows.into_iter()
            .map(|(id, name)| HistoryOption {
                code: id.to_string(),
                name,
            })
            .collect::<Vec<_>>()
    };
    let users = if everyone {
        let sql = "SELECT id, concat_ws(' ', first_name, last_name) FROM users ORDER BY 2, id";
        named(sqlx::query_as(sql).fetch_all(&mut *conn).await?)
    } else {
        Vec::new()
    };
    let devices = named(
        sqlx::query_as("SELECT id, name FROM devices ORDER BY name, id")
            .fetch_all(conn)
            .await?,
    );
    let option = |code: &str, name: &str| HistoryOption {
        code: code.to_owned(),
        name: name.to_owned(),
    };
    Ok(HistoryOptions {
        sections: sections.iter().map(|s| option(s, section_name(s))).collect(),
        ops: sql::ops(part)
            .iter()
            .map(|(code, ops)| HistoryOpGroup {
                code: (*code).to_owned(),
                name: i18n::tr(&format!("hist-group-{code}")).to_owned(),
                ops: ops.iter().map(|o| option(o, op_name(o))).collect(),
            })
            .collect(),
        users,
        devices,
    })
}

pub async fn list(db: &Db, ctx: &Ctx, part: &str, q: &HistoryQuery) -> AppResult<HistoryList> {
    let (sections, own) = open(ctx, part)?;
    let wanted: Vec<&str> = sections.iter().copied().filter(|s| q.section.allows_code(s)).collect();
    let words = search_words(q.q.as_deref().unwrap_or_default());
    let offset = i64::from(q.offset.unwrap_or(0).max(0));
    let page = q.limit.map_or(PAGE, i64::from).clamp(1, MAX_PAGE);
    let filter = Filter {
        from: day(q.from.as_deref())?,
        to: day(q.to.as_deref())?,
        sections: owned(&wanted),
        own: owned(&own),
        me: ctx.user()?,
        ops: q.op.as_slice().to_vec(),
        users: q.user.as_slice().to_vec(),
        confirm: q.confirm.as_slice().to_vec(),
        devices: q.device.as_slice().to_vec(),
        important: q.important.unwrap_or(false),
        limit: if words.is_empty() { page } else { SEARCH },
        offset: if words.is_empty() { offset } else { 0 },
        ..Filter::default()
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let recs = sql::select(&mut tx, &filter).await?;
    let names = names(&mut tx, &recs).await?;
    let options = options(&mut tx, part, &sections, own.len() < sections.len()).await?;
    tx.commit().await?;
    let all = recs.first().map_or(0, |r| r.total);
    let mut rows: Vec<HistoryRow> = recs
        .iter()
        .filter_map(|r| {
            let said = words::say(r, &names, &ctx.granted);
            let row = row(r, &said, &names);
            (words.is_empty() || found(&row, &said, &words::items(r).0, &words)).then_some(row)
        })
        .collect();
    let mut total = all;
    if !words.is_empty() {
        total = i64::try_from(rows.len()).unwrap_or(i64::MAX);
        let from = usize::try_from(offset).unwrap_or(usize::MAX).min(rows.len());
        rows = rows.split_off(from);
        rows.truncate(usize::try_from(page).unwrap_or(usize::MAX));
    }
    Ok(HistoryList {
        rows,
        total: i32::try_from(total).unwrap_or(i32::MAX),
        partial: !words.is_empty() && all > SEARCH,
        options,
    })
}

/// Товар, размер, количество, единица, сумма.
type LineRow = (String, Option<String>, i32, String, Option<i64>);

/// Товары чека или проведённого документа: у записей до ADR-0135 их в журнале нет.
async fn lines(conn: &mut PgConnection, r: &Rec) -> AppResult<Vec<HistoryItem>> {
    let sql = match (r.entity.as_str(), r.op.as_str()) {
        ("pos_checks", "sale" | "refund") => {
            "SELECT p.name, v.label, l.qty, p.unit_code, l.amount FROM pos_check_lines l
             JOIN skus s ON s.id = l.sku_id JOIN products p ON p.id = s.product_id
             LEFT JOIN size_values v ON v.id = s.size_value_id WHERE l.check_id = $1 ORDER BY l.line_no"
        }
        ("documents", "post") if r.doc_type.as_deref() != Some("inventory") => {
            "SELECT p.name, v.label, l.qty, p.unit_code, COALESCE(l.new_price, l.sale_price) * l.qty FROM document_lines l
             JOIN documents d ON d.id = l.document_id AND d.status = 'posted'
             JOIN skus s ON s.id = l.sku_id JOIN products p ON p.id = s.product_id
             LEFT JOIN size_values v ON v.id = s.size_value_id WHERE l.document_id = $1 ORDER BY l.line_no"
        }
        _ => return Ok(Vec::new()),
    };
    let rows: Vec<LineRow> = sqlx::query_as(sql).bind(r.entity_id).fetch_all(conn).await?;
    Ok(rows
        .into_iter()
        .map(|(name, size, qty, unit, sum)| HistoryItem {
            name: size.map_or(name.clone(), |s| format!("{name} · {s}")),
            qty: quantity(i64::from(qty), &unit),
            sum,
        })
        .collect())
}

/// Чем заплатили — у чека; данные копии — на какой день.
async fn more_facts(conn: &mut PgConnection, r: &Rec, said: &mut Said) -> AppResult<()> {
    let mut add = |label: &str, value: Option<String>| {
        if let Some(value) = value.filter(|v| !v.is_empty()) {
            let label = i18n::tr(label).to_owned();
            said.facts.push(contracts::history::HistoryFact { label, value });
        }
    };
    if r.entity == "pos_checks" && matches!(r.op.as_str(), "sale" | "refund") {
        let sql = "SELECT DISTINCT method FROM pos_check_payments WHERE check_id = $1 ORDER BY method DESC";
        let methods: Vec<String> = sqlx::query_scalar(sql).bind(r.entity_id).fetch_all(conn).await?;
        let words: Vec<&str> = methods.iter().filter_map(|m| crate::values::word("", m)).collect();
        add("hist-x-method", Some(words.join(", ")));
        return Ok(());
    }
    if r.entity == "backup"
        && let Some(at) = r.text("data_at").or(r.text("restored_to"))
        && let Ok(at) = chrono::DateTime::parse_from_rfc3339(at)
    {
        let sql =
            "SELECT to_char($1 AT TIME ZONE timezone, 'DD.MM.YYYY, HH24:MI') FROM tenants WHERE id = app_tenant()";
        add(
            "hist-x-data-at",
            sqlx::query_scalar(sql).bind(at).fetch_optional(conn).await?,
        );
    }
    Ok(())
}

pub async fn card(db: &Db, ctx: &Ctx, part: &str, id: Uuid) -> AppResult<HistoryCard> {
    let (sections, own) = open(ctx, part)?;
    let base = |id, object| Filter {
        sections: owned(&sections),
        own: owned(&own),
        me: ctx.user().unwrap_or_default(),
        id,
        object,
        limit: RELATED + 1,
        ..Filter::default()
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let r = sql::select(&mut tx, &base(Some(id), None))
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    // У настроек объект — сам магазин: связаны только записи о той же настройке.
    let shared = matches!(
        r.entity.as_str(),
        "settings" | "stores" | "month_closings" | "notify_settings" | "payroll_closings"
    );
    let same = if shared {
        r.text("event").map(|e| Some(e.to_owned()))
    } else {
        Some(None)
    };
    let mut related = match same {
        Some(event) => {
            let object = r.uuid("object_id").unwrap_or(r.entity_id);
            sql::select(&mut tx, &base(None, Some((object, event)))).await?
        }
        None => Vec::new(),
    };
    related.retain(|x| x.id != r.id);
    related.truncate(RELATED as usize);
    let mut recs = vec![r];
    recs.extend(related);
    let names = names(&mut tx, &recs).await?;
    let r = &recs[0];
    let mut said = words::say(r, &names, &ctx.granted);
    let (mut items, items_more) = words::items(r);
    if items.is_empty() {
        items = lines(&mut tx, r).await?;
    }
    more_facts(&mut tx, r, &mut said).await?;
    tx.commit().await?;
    let none = if r.action == "create" {
        "hist-none-new"
    } else {
        "hist-none-same"
    };
    Ok(HistoryCard {
        row: row(r, &said, &names),
        path: format!(
            "{} › {}",
            i18n::tr(&format!("hist-part-{part}")),
            section_name(&r.section)
        ),
        no_changes: said.changes.is_empty().then(|| i18n::tr(none).to_owned()),
        object: said.object,
        reason: said.reason,
        facts: said.facts,
        items,
        items_more,
        changes: said.changes,
        role: r.text("role").map(str::to_owned),
        confirmed_user: words::confirmed_by(r, &names),
        platform: r.device_id.and_then(|d| names.devices.get(&d)).map(|(_, p)| p.clone()),
        received_at: r.text("received_at").map(str::to_owned),
        related: recs[1..]
            .iter()
            .map(|x| row(x, &words::say(x, &names, &ctx.granted), &names))
            .collect(),
        link: said.link,
    })
}
