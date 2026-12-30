//! Таблица товаров от своего ИИ владельца — в черновик приёмки целиком (ADR-0144). ИИ не переписывает строки: файл
//! приходит по одноразовой ссылке, а разбирает и проверяет его тот же код, что у «Новой приёмки из Excel». Строки и
//! договорённости о них хранит сервер, ИИ получает только итог: столбцы, числа, сгруппированные ошибки и вопросы.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use axum::extract::{FromRequest, Multipart, Path, Request, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use chrono::{Duration, Utc};
use contracts::assistant::AssistantSettings;
use contracts::numbering;
use contracts::stock::{
    AttributeInput, ImportApplyInput, ImportCheck, ImportColumn, ImportFile, ImportRowInput, ImportRowView,
};
use module_stock::services::import::{self, Origin};
use platform::{AppError, AppResult, AppState};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

use super::oauth::{escape, html};
use super::{Link, PATH};
use crate::llm::Tool;
use crate::tools::{self, By, Found, ReceiptHead, money, same};

const REQUEST: &str = "request_table_file";
const RECEIPT: &str = "receipt_from_table";

const UPLOAD: &str = "ai-table";
/// Сколько действует ссылка на загрузку файла.
const UPLOAD_MINUTES: i64 = 60;
/// Таблиц одного подключения хранится не больше: новая вытесняет самую старую.
const KEPT: i64 = 20;
/// Прервалось создание черновика — через столько минут его можно повторить.
const RETRY_MINUTES: i32 = 10;
/// Примеров строк на каждый вопрос и разных ошибок в ответе — не больше: остальное ИИ узнаёт числом.
const EXAMPLES: usize = 10;
/// Знаков в примере ячейки и в сомнении.
const CELL: usize = 60;
const DOUBT: usize = 200;

/// Столбец, в котором ИИ отмечает прочитанное неуверенно.
const DOUBT_HEADERS: [&str; 2] = ["Проверить", "Тексеру"];

const FIELDS: [&str; 18] = [
    "article", "factory", "name", "category", "type", "gender", "season", "color", "brand", "material", "country",
    "sizes", "cost", "price", "barcode", "doubt", "attr", "skip",
];

/// Инструменты, которых нет у Помощника программы: он работает на ПК, где для файла есть свой экран.
pub fn list(link: &Link, set: &AssistantSettings) -> Vec<Tool> {
    if !tools::receipts_allowed(&link.ctx, set) {
        return Vec::new();
    }
    serde_json::from_str(include_str!("../../prompts/link_tools.json")).unwrap_or_default()
}

pub fn has(name: &str) -> bool {
    [REQUEST, RECEIPT].contains(&name)
}

/// Выполнить инструмент. `Err` — текст ошибки для ИИ.
pub async fn run(
    st: &AppState,
    link: &Link,
    set: &AssistantSettings,
    base: &str,
    (name, input): (&str, &Value),
    found: &mut Found,
) -> Result<String, String> {
    if !tools::receipts_allowed(&link.ctx, set) {
        return Err(AppError::Forbidden.to_string());
    }
    let done = match name {
        REQUEST => request(st, link, base).await,
        RECEIPT => receipt(st, link, tools::args(input)?, found).await,
        _ => Err(AppError::NotFound),
    };
    tools::said(name, done)
}

/// Ссылка: таблица, которую по ней загрузят, и срок.
#[derive(Serialize, Deserialize)]
struct Upload {
    tenant: Uuid,
    link: Uuid,
    table: Uuid,
    exp: i64,
}

/// Новая таблица; вчерашние и лишние убираются.
async fn start(st: &AppState, link: &Link, file: Option<&ImportFile>) -> AppResult<Uuid> {
    let id = Uuid::now_v7();
    let mut tx = st.db.tenant_tx(link.ctx.tenant_id).await?;
    sqlx::query(
        "DELETE FROM ai_link_tables WHERE created_at < now() - interval '1 day'
            OR id IN (SELECT id FROM ai_link_tables WHERE link_id = $1 ORDER BY created_at DESC OFFSET $2)",
    )
    .bind(link.id)
    .bind(KEPT - 1)
    .execute(&mut *tx)
    .await?;
    sqlx::query("INSERT INTO ai_link_tables (id, tenant_id, link_id, file, from_photo) VALUES ($1, $2, $3, $4, $5)")
        .bind(id)
        .bind(link.ctx.tenant_id)
        .bind(link.id)
        .bind(file.map(sqlx::types::Json))
        .bind(file.is_some())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(id)
}

async fn request(st: &AppState, link: &Link, base: &str) -> AppResult<Value> {
    let table = start(st, link, None).await?;
    let key = st.sessions.seal(
        UPLOAD,
        &Upload {
            tenant: link.ctx.tenant_id,
            link: link.id,
            table,
            exp: (Utc::now() + Duration::minutes(UPLOAD_MINUTES)).timestamp(),
        },
    )?;
    Ok(json!({
        "table_id": table,
        "url": format!("{base}{PATH}/table/{key}"),
        "valid_minutes": UPLOAD_MINUTES,
        "formats": [".xlsx", ".csv"],
        "max_rows": import::MAX_ROWS,
    }))
}

/// Таблица по ссылке, пока она ждёт файл и подключение ИИ действует. Иначе — текст, почему файл не принят.
async fn waiting(st: &AppState, key: &str) -> AppResult<Result<(Link, Uuid), &'static str>> {
    let Some(u) = st
        .sessions
        .open::<Upload>(UPLOAD, key)
        .filter(|u| u.exp > Utc::now().timestamp())
    else {
        return Ok(Err(i18n::tr("ai-table-expired")));
    };
    let link = match super::link(st, u.tenant, u.link).await {
        Ok(l) => l,
        Err(AppError::Unauthorized) => return Ok(Err(i18n::tr("ai-table-expired"))),
        Err(e) => return Err(e),
    };
    let mut tx = st.db.tenant_tx(u.tenant).await?;
    let empty: Option<bool> =
        sqlx::query_scalar("SELECT file IS NULL AND taken_at IS NULL FROM ai_link_tables WHERE id = $1")
            .bind(u.table)
            .fetch_optional(&mut *tx)
            .await?;
    Ok(match empty {
        Some(true) => Ok((link, u.table)),
        Some(false) => Err(i18n::tr("ai-table-used")),
        None => Err(i18n::tr("ai-table-expired")),
    })
}

/// Страница по ссылке: выбрать файл.
pub async fn page(State(st): State<AppState>, headers: HeaderMap, Path(key): Path<String>) -> AppResult<Response> {
    Ok(match waiting(&st, &key).await? {
        Ok((link, _)) => form(&headers, StatusCode::OK, &link.service, None),
        Err(text) => say(&headers, StatusCode::GONE, text),
    })
}

/// Файл: со страницы или прямо от ИИ. Ссылка проверяется раньше, чем читается тело.
pub async fn upload(State(st): State<AppState>, Path(key): Path<String>, req: Request) -> AppResult<Response> {
    let headers = req.headers().clone();
    let (link, table) = match waiting(&st, &key).await? {
        Ok(x) => x,
        Err(text) => return Ok(say(&headers, StatusCode::GONE, text)),
    };
    let again = |text: &str| form(&headers, StatusCode::BAD_REQUEST, &link.service, Some(text));
    let Some((name, bytes)) = sent_file(req).await else {
        return Ok(again(i18n::tr("ai-table-no-file")));
    };
    let file = match import::read_file(&st.db, &link.ctx, &name, &bytes).await {
        Ok(f) => f,
        // Не тот файл — ссылка остаётся: можно выбрать другой.
        Err(AppError::Validation(text)) => return Ok(again(&text)),
        Err(e) => return Err(e),
    };
    let mut tx = st.db.tenant_tx(link.ctx.tenant_id).await?;
    let saved = sqlx::query("UPDATE ai_link_tables SET file = $2 WHERE id = $1 AND file IS NULL AND taken_at IS NULL")
        .bind(table)
        .bind(sqlx::types::Json(&file))
        .execute(&mut *tx)
        .await?
        .rows_affected();
    tx.commit().await?;
    if saved == 0 {
        return Ok(say(&headers, StatusCode::GONE, i18n::tr("ai-table-used")));
    }
    let text = i18n::t!("ai-table-done", rows = file.rows.len(), name = link.service);
    Ok(say(&headers, StatusCode::OK, &text))
}

/// Первый непустой файл формы: имя и содержимое. Больше предела сервера или не форма — `None`.
async fn sent_file(req: Request) -> Option<(String, axum::body::Bytes)> {
    let mut form = Multipart::from_request(req, &()).await.ok()?;
    while let Some(f) = form.next_field().await.ok()? {
        let Some(name) = f.file_name().map(|n| n.chars().take(DOUBT).collect::<String>()) else {
            continue;
        };
        let bytes = f.bytes().await.ok()?;
        if !bytes.is_empty() {
            return Some((name, bytes));
        }
    }
    None
}

/// Человеку в браузере — страница, программе (curl) — одна строка.
fn answer(headers: &HeaderMap, status: StatusCode, text: &str, body: &str) -> Response {
    let browser = headers
        .get(header::ACCEPT)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|a| a.contains("text/html"));
    if browser {
        html(status, i18n::tr("ai-table-title"), body)
    } else {
        (status, [(header::CACHE_CONTROL, "no-store")], text.to_owned()).into_response()
    }
}

fn say(headers: &HeaderMap, status: StatusCode, text: &str) -> Response {
    answer(
        headers,
        status,
        text,
        &format!(r#"<p role="status">{}</p>"#, escape(text)),
    )
}

fn form(headers: &HeaderMap, status: StatusCode, service: &str, error: Option<&str>) -> Response {
    let note = i18n::t!("ai-table-note", name = service, rows = import::MAX_ROWS);
    let alert = error.map_or(String::new(), |e| {
        format!(r#"<p class="error" role="alert">{}</p>"#, escape(e))
    });
    let body = format!(
        r#"<p>{}</p>{alert}<form method="post" enctype="multipart/form-data">
<label>{}<input type="file" name="file" accept=".xlsx,.csv" required></label>
<button>{}</button></form>"#,
        escape(&note),
        i18n::tr("ai-table-file"),
        i18n::tr("ai-table-send"),
    );
    answer(headers, status, error.unwrap_or(&note), &body)
}

#[derive(Deserialize)]
struct Fix {
    line: i32,
    field: String,
    value: String,
}

#[derive(Deserialize)]
struct Fill {
    field: String,
    value: String,
}

#[derive(Clone, Serialize, Deserialize)]
struct Replace {
    field: String,
    from: String,
    to: String,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Args {
    table_id: Option<Uuid>,
    text: Option<String>,
    columns: Vec<ImportColumn>,
    defaults: Vec<Fill>,
    replace: Vec<Replace>,
    fix: Vec<Fix>,
    skip: Vec<i32>,
    similar: Option<String>,
    in_store: Option<String>,
    merge_duplicates: Option<bool>,
    skip_errors: Option<bool>,
    markup_percent: Option<i64>,
    cost_from_price_markup: Option<i64>,
    supplier: Option<String>,
    supplier_doc_no: Option<String>,
    supplier_doc_date: Option<String>,
    comment: Option<String>,
    document_id: Option<Uuid>,
    create: bool,
}

/// О чём уже договорились: ИИ передаёт только новое.
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Agreed {
    /// Заголовок → поле.
    columns: BTreeMap<String, String>,
    defaults: BTreeMap<String, String>,
    replace: Vec<Replace>,
    /// Строка → поле → значение.
    fix: BTreeMap<i32, BTreeMap<String, String>>,
    skip: BTreeSet<i32>,
    similar: Option<String>,
    in_store: Option<String>,
    merge_duplicates: bool,
    skip_errors: bool,
    markup_percent: Option<i64>,
    cost_from_price_markup: Option<i64>,
    supplier: Option<String>,
    supplier_doc_no: Option<String>,
    supplier_doc_date: Option<String>,
    comment: Option<String>,
    document_id: Option<Uuid>,
}

impl Agreed {
    fn add(&mut self, a: Args) -> AppResult<()> {
        for c in a.columns {
            if !FIELDS.contains(&c.field.as_str()) {
                return Err(no_field(&c.field));
            }
            self.columns.insert(key(&c.header), c.field);
        }
        // `attr` и `skip` — о столбце, а не о значении.
        let cell = |f: &str| match f {
            "choice" => Ok(()),
            "attr" | "skip" => Err(no_field(f)),
            f if FIELDS.contains(&f) => Ok(()),
            f => Err(no_field(f)),
        };
        for d in a.defaults {
            cell(&d.field)?;
            self.defaults.insert(d.field, d.value);
        }
        for r in a.replace {
            cell(&r.field)?;
            self.replace.push(r);
        }
        for f in a.fix {
            cell(&f.field)?;
            self.fix.entry(f.line).or_default().insert(f.field, f.value);
        }
        self.skip.extend(a.skip);
        self.merge_duplicates = a.merge_duplicates.unwrap_or(self.merge_duplicates);
        self.skip_errors = a.skip_errors.unwrap_or(self.skip_errors);
        fn newer<T>(old: &mut Option<T>, new: Option<T>) {
            if new.is_some() {
                *old = new;
            }
        }
        newer(&mut self.similar, a.similar);
        newer(&mut self.in_store, a.in_store);
        newer(&mut self.markup_percent, a.markup_percent);
        newer(&mut self.cost_from_price_markup, a.cost_from_price_markup);
        newer(&mut self.supplier, a.supplier);
        newer(&mut self.supplier_doc_no, a.supplier_doc_no);
        newer(&mut self.supplier_doc_date, a.supplier_doc_date);
        newer(&mut self.comment, a.comment);
        newer(&mut self.document_id, a.document_id);
        Ok(())
    }
}

fn no_field(name: &str) -> AppError {
    AppError::Validation(i18n::t!("ai-table-no-field", name = name))
}

fn key(header: &str) -> String {
    platform::text::fold(header.trim())
}

/// Поле строки; `attr`, `skip` и неизвестное — нет.
fn cell<'a>(r: &'a mut ImportRowInput, doubt: &'a mut String, field: &str) -> Option<&'a mut String> {
    Some(match field {
        "article" => &mut r.article,
        "factory" => &mut r.factory_article,
        "choice" => &mut r.choice,
        "name" => &mut r.name,
        "category" => &mut r.category,
        "type" => &mut r.product_type,
        "gender" => &mut r.gender,
        "season" => &mut r.season,
        "color" => &mut r.color,
        "brand" => &mut r.brand,
        "material" => &mut r.material,
        "country" => &mut r.country,
        "sizes" => &mut r.sizes,
        "cost" => &mut r.cost,
        "price" => &mut r.price,
        "barcode" => &mut r.barcode,
        "doubt" => doubt,
        _ => return None,
    })
}

/// Поле каждого столбца: договорённость, затем то, что программа узнала сама.
fn fields(f: &ImportFile, agreed: &Agreed) -> Vec<Option<String>> {
    f.headers
        .iter()
        .zip(&f.columns)
        .map(|(h, known)| {
            let named = agreed.columns.get(&key(h)).or(known.as_ref()).cloned();
            named.or_else(|| DOUBT_HEADERS.iter().any(|d| same(h, d)).then(|| "doubt".to_owned()))
        })
        .collect()
}

/// Строки файла по полям программы — как на экране «Из Excel», с договорённостями; номер строки → сомнение.
fn rows(f: &ImportFile, fields: &[Option<String>], agreed: &Agreed) -> (Vec<ImportRowInput>, HashMap<i32, String>) {
    let mut doubts = HashMap::new();
    let mut out = Vec::with_capacity(f.rows.len());
    for (line, cells) in (f.first_line..).zip(&f.rows) {
        if agreed.skip.contains(&line) || cells.iter().all(|c| c.trim().is_empty()) {
            continue;
        }
        let mut r = ImportRowInput {
            line,
            ..ImportRowInput::default()
        };
        let mut doubt = String::new();
        for ((header, field), value) in f.headers.iter().zip(fields).zip(cells) {
            match field.as_deref() {
                Some("attr") if !value.trim().is_empty() => r.attributes.push(AttributeInput {
                    name: header.clone(),
                    value: value.clone(),
                }),
                Some(field) => {
                    // Одно поле в двух столбцах: действует первый заполненный.
                    if let Some(to) = cell(&mut r, &mut doubt, field).filter(|to| to.trim().is_empty()) {
                        to.clone_from(value);
                    }
                }
                None => {}
            }
        }
        for x in &agreed.replace {
            if let Some(to) = cell(&mut r, &mut doubt, &x.field).filter(|v| same(v, &x.from)) {
                to.clone_from(&x.to);
            }
        }
        for (field, value) in agreed.fix.get(&line).into_iter().flatten() {
            if let Some(to) = cell(&mut r, &mut doubt, field) {
                to.clone_from(value);
            }
        }
        for (field, value) in &agreed.defaults {
            if let Some(to) = cell(&mut r, &mut doubt, field).filter(|v| v.trim().is_empty()) {
                to.clone_from(value);
            }
        }
        if !doubt.trim().is_empty() {
            doubts.insert(line, short(&doubt, DOUBT));
        }
        out.push(r);
    }
    (out, doubts)
}

fn short(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect()
}

/// «Объединить» с экрана загрузки: размеры дубля — в первую строку, пустая цена берётся из дубля.
fn merge(rows: &mut Vec<ImportRowInput>, check: &ImportCheck) -> usize {
    let into: HashMap<i32, i32> = check
        .rows
        .iter()
        .filter_map(|r| r.duplicate_of.map(|first| (r.line, first)))
        .collect();
    let (dups, mut kept): (Vec<_>, Vec<_>) = std::mem::take(rows)
        .into_iter()
        .partition(|r| into.contains_key(&r.line));
    let at: HashMap<i32, usize> = kept.iter().enumerate().map(|(i, r)| (r.line, i)).collect();
    for d in &dups {
        let Some(first) = into.get(&d.line).and_then(|l| at.get(l)).and_then(|i| kept.get_mut(*i)) else {
            continue;
        };
        if first.sizes.trim().is_empty() {
            first.sizes.clone_from(&d.sizes);
        } else if !d.sizes.trim().is_empty() {
            first.sizes = format!("{}, {}", first.sizes, d.sizes);
        }
        for (to, from) in [(&mut first.cost, &d.cost), (&mut first.price, &d.price)] {
            if to.trim().is_empty() {
                to.clone_from(from);
            }
        }
    }
    *rows = kept;
    dups.len()
}

/// Одинаковые тексты — одной записью: сколько строк и номера первых.
fn grouped<'a>(texts: impl Iterator<Item = (i32, &'a str)>) -> Vec<Value> {
    let mut order: Vec<&str> = Vec::new();
    let mut lines: HashMap<&str, Vec<i32>> = HashMap::new();
    for (line, text) in texts {
        let all = lines.entry(text).or_default();
        if all.is_empty() {
            order.push(text);
        }
        all.push(line);
    }
    order.sort_by_key(|t| std::cmp::Reverse(lines[t].len()));
    order
        .iter()
        .take(EXAMPLES)
        .map(|t| {
            let all = &lines[t];
            json!({ "text": t, "count": all.len(), "lines": all.iter().take(EXAMPLES).collect::<Vec<_>>() })
        })
        .collect()
}

/// Своим артикулом названа карточка из базы: её остаток прибавился бы молча (ADR-0106 п. 6).
fn in_store(row: &ImportRowInput, seen: &ImportRowView) -> bool {
    seen.status == "found" && seen.similar.is_empty() && !row.article.trim().is_empty()
}

type Stored = (
    Option<sqlx::types::Json<ImportFile>>,
    bool,
    sqlx::types::Json<Agreed>,
    Option<Uuid>,
    bool,
);

async fn receipt(st: &AppState, link: &Link, mut a: Args, found: &mut Found) -> AppResult<Value> {
    let (db, ctx) = (&st.db, &link.ctx);
    let id = match (a.table_id, a.text.take().filter(|t| !t.trim().is_empty())) {
        (Some(id), _) => id,
        (None, Some(text)) => start(st, link, Some(&import::read("photo.csv", text.as_bytes())?)).await?,
        (None, None) => return Err(AppError::Validation(i18n::tr("ai-table-nothing").into())),
    };
    let create = a.create;

    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let (file, from_photo, sqlx::types::Json(mut agreed), done, busy): Stored = sqlx::query_as(
        "SELECT file, from_photo, state, document_id, coalesce(taken_at > now() - make_interval(mins => $3), false)
         FROM ai_link_tables WHERE id = $1 AND link_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(link.id)
    .bind(RETRY_MINUTES)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::Validation(i18n::tr("ai-table-gone").into()))?;
    if done.is_some() || busy {
        return Ok(
            json!({ "table_id": id, "already_created": done.is_some(), "in_progress": done.is_none(), "document_id": done }),
        );
    }
    agreed.add(a)?;
    sqlx::query("UPDATE ai_link_tables SET state = $2 WHERE id = $1")
        .bind(id)
        .bind(sqlx::types::Json(&agreed))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let Some(sqlx::types::Json(file)) = file else {
        return Ok(json!({ "table_id": id, "waiting_for_file": true }));
    };

    let fields = fields(&file, &agreed);
    let columns: Vec<(&String, &Option<String>, Option<&String>)> = file
        .headers
        .iter()
        .enumerate()
        .zip(&fields)
        .map(|((i, h), f)| {
            let example = file.rows.iter().filter_map(|r| r.get(i)).find(|v| !v.trim().is_empty());
            (h, f, example)
        })
        .filter(|(h, _, example)| !h.trim().is_empty() || example.is_some())
        .collect();
    let unmapped: Vec<&String> = columns
        .iter()
        .filter(|(_, f, example)| f.is_none() && example.is_some())
        .map(|(h, ..)| *h)
        .collect();

    let (mut rows, doubts) = rows(&file, &fields, &agreed);
    let total = rows.len();
    let mut first = import::check(db, ctx, agreed.document_id, &rows).await?;
    let merged = if agreed.merge_duplicates {
        merge(&mut rows, &first)
    } else {
        0
    };
    if merged > 0 {
        first = import::check(db, ctx, agreed.document_id, &rows).await?;
    }
    let seen: HashMap<i32, &ImportRowView> = first.rows.iter().map(|r| (r.line, r)).collect();
    let mut present = Vec::new();
    let mut kept = Vec::with_capacity(rows.len());
    for mut row in rows {
        let Some(v) = seen.get(&row.line) else { continue };
        if in_store(&row, v) {
            match agreed.in_store.as_deref() {
                Some("add") => {}
                Some("skip") => continue,
                _ => present.push(json!({ "line": row.line, "article": row.article, "name": short(&row.name, CELL) })),
            }
        }
        let card = tools::chosen_card(&mut row, &v.similar);
        if v.status == "choice" && card.is_none() {
            match agreed.similar.as_deref() {
                Some("skip") => continue,
                Some("new") => row.choice = "new".into(),
                _ => {}
            }
        }
        if row.price.trim().is_empty() {
            row.price = match card {
                Some(p) => money(p.sale_price),
                None => tools::sale_price(db, ctx, &row.cost, agreed.markup_percent).await?,
            };
        }
        kept.push(row);
    }
    let mut rows = kept;
    let estimated = tools::estimate_costs(ctx, &mut rows, agreed.cost_from_price_markup)?;
    let check = import::check(db, ctx, agreed.document_id, &rows).await?;

    let errors = check
        .rows
        .iter()
        .flat_map(|r| r.errors.iter().map(|e| (r.line, e.as_str())));
    let warnings = check
        .rows
        .iter()
        .filter_map(|r| r.warning.as_deref().map(|w| (r.line, w)));
    let ready = || check.rows.iter().filter(|r| r.status == "new" || r.status == "found");
    let mut out = json!({
        "table_id": id,
        "rows": total,
        "ready": check.ready,
        "new_products": check.new_count,
        "found_products": check.found_count,
        "qty": check.qty,
        "sale_amount": money(ready().filter_map(|r| r.price?.checked_mul(i64::from(r.qty))).fold(0, i64::saturating_add)),
        "without_cost": ready().filter(|r| r.cost.is_none()).count(),
        "merged_duplicates": merged,
        "duplicates": check.rows.iter().filter(|r| r.duplicate_of.is_some()).count(),
        "estimated_costs": estimated,
        "lines_to_check": rows.iter().filter(|r| doubts.contains_key(&r.line)).count(),
        "rows_with_errors": check.errors,
        "errors": grouped(errors),
        "warnings": grouped(warnings),
    });
    let blocked = !unmapped.is_empty()
        || !present.is_empty()
        || check.choices > 0
        || check.ready == 0
        || (check.errors > 0 && !agreed.skip_errors);
    if !create || blocked {
        out["created"] = json!(false);
        out["columns"] = columns
            .iter()
            .map(|(h, f, example)| json!({ "header": h, "field": f, "example": example.map(|e| short(e, CELL)) }))
            .collect();
        if !unmapped.is_empty() {
            out["unmapped"] = json!(unmapped);
        }
        if !present.is_empty() {
            out["in_store"] = json!({ "count": present.len(), "examples": &present[..present.len().min(EXAMPLES)] });
        }
        if check.choices > 0 {
            out["similar"] = json!({
                "count": check.choices,
                "examples": check.rows.iter().filter(|r| r.status == "choice").take(EXAMPLES).map(question).collect::<Vec<_>>(),
            });
        }
        return Ok(out);
    }

    // Служба могла не дождаться ответа и повторить запрос: черновик создаёт только первый.
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let ours = sqlx::query(
        "UPDATE ai_link_tables SET taken_at = now() WHERE id = $1 AND document_id IS NULL
            AND coalesce(taken_at < now() - make_interval(mins => $2), true)",
    )
    .bind(id)
    .bind(RETRY_MINUTES)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    tx.commit().await?;
    if ours == 0 {
        return Ok(json!({ "table_id": id, "already_created": false, "in_progress": true }));
    }
    let origin = if from_photo {
        Origin::PhotoAi { doubts }
    } else {
        Origin::Excel
    };
    // Выбор столбцов магазин запоминает, как с экрана; заголовки таблицы с фото придумал ИИ.
    let columns = if from_photo {
        vec![]
    } else {
        file.headers
            .iter()
            .zip(&fields)
            .filter_map(|(h, f)| {
                f.as_ref().map(|f| ImportColumn {
                    header: h.clone(),
                    field: f.clone(),
                })
            })
            .collect()
    };
    let input = ImportApplyInput {
        version: 0,
        file_name: if from_photo {
            link.service.clone()
        } else {
            file.file_name
        },
        rows,
        columns,
    };
    let head = ReceiptHead {
        document_id: agreed.document_id,
        supplier: agreed.supplier,
        supplier_doc_no: agreed.supplier_doc_no,
        supplier_doc_date: agreed.supplier_doc_date,
        comment: agreed.comment,
    };
    let by = By::Link {
        id: link.id,
        service: &link.service,
    };
    let markup = agreed.cost_from_price_markup.filter(|_| estimated > 0);
    let saved = tools::save_receipt(db, ctx, by, head, markup, input, &origin, found).await;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let sql = match &saved {
        Ok(_) => "UPDATE ai_link_tables SET document_id = $2, file = NULL WHERE id = $1",
        Err(_) => "UPDATE ai_link_tables SET taken_at = NULL WHERE id = $1 AND $2::uuid IS NULL",
    };
    sqlx::query(sql)
        .bind(id)
        .bind(saved.as_ref().ok().map(|d| d.id))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let d = saved?;
    out["created"] = json!(true);
    out["document_id"] = json!(d.id);
    out["number"] = json!(d.number.map(numbering::text));
    out["supplier_set"] = json!(d.supplier_id.is_some());
    out["document_products"] = json!(tools::products_in(&d));
    out["document_qty"] = json!(d.total_qty);
    out["cost"] = json!(d.total_cost.map(money));
    Ok(out)
}

/// Похожие товары строки: до трёх, самые близкие первыми.
fn question(r: &ImportRowView) -> Value {
    json!({
        "line": r.line, "factory_article": r.factory_article, "name": short(&r.name, CELL),
        "cards": r.similar.iter().take(3).map(|p| json!({
            "article": p.article, "name": p.name, "color": p.color, "qty": p.qty, "price": money(p.sale_price),
            "differs": p.differs.iter()
                .map(|d| json!({ "trait": d.name, "in_card": d.card, "in_table": d.incoming })).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tools_are_described() {
        let all: Vec<Tool> = serde_json::from_str(include_str!("../../prompts/link_tools.json")).unwrap_or_default();
        assert_eq!(
            all.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(),
            [REQUEST, RECEIPT]
        );
        let fields = &all[1].schema["properties"]["columns"]["items"]["properties"]["field"]["enum"];
        assert_eq!(*fields, json!(FIELDS));
    }

    #[test]
    fn agreed_values_go_over_the_file() {
        let f = import::read(
            "x.csv",
            "Название;Категория;Подошва\nТуфли;Обувь жен.;кожа\nБоты;;\nСапоги;Обувь;ТЭП\n".as_bytes(),
        )
        .unwrap_or_else(|_| panic!("csv"));
        let args = json!({
            "columns": [{ "header": " подошва", "field": "attr" }],
            "defaults": [{ "field": "category", "value": "Обувь" }],
            "replace": [{ "field": "category", "from": "обувь жен.", "to": "Обувь" }],
            "fix": [{ "line": 3, "field": "name", "value": "Ботинки" }],
            "skip": [4],
        });
        let mut agreed = Agreed::default();
        assert!(agreed.add(serde_json::from_value(args).unwrap_or_default()).is_ok());
        let (rows, _) = rows(&f, &fields(&f, &agreed), &agreed);
        let got: Vec<_> = rows
            .iter()
            .map(|r| (r.line, r.name.as_str(), r.category.as_str(), r.attributes.len()))
            .collect();
        assert_eq!(got, [(2, "Туфли", "Обувь", 1), (3, "Ботинки", "Обувь", 0)]);
        let bad = json!({ "fix": [{ "line": 2, "field": "остаток", "value": "1" }] });
        assert!(agreed.add(serde_json::from_value(bad).unwrap_or_default()).is_err());
    }
}
