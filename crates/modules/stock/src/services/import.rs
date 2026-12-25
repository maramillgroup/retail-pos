//! Загрузка прихода из Excel (макет ImportExcel, ТЗ 9.4 и 10.5, ADR-0028): чтение файла (.xlsx, .csv, до 5 000 строк),
//! поля по заголовкам, проверка строк (новый товар / найден по артикулу / ошибка) и добавление готовых строк в
//! черновик прихода одной транзакцией. Строка файла — товар (модель + цвет), размеры — в одной ячейке.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::io::Cursor;

use calamine::{Reader, Xlsx};
use contracts::permissions::Permission;
use contracts::stock::{
    DocumentView, ImportApplyInput, ImportCheck, ImportColumn, ImportFile, ImportRowInput, ImportRowView, TraitDiff,
};
use domain::sizes::{self, SizeQty};
use domain::{Currency, Money};
use encoding_rs::{UTF_8, WINDOWS_1251};
use module_catalog::{NewProduct, NewSku, ProductFillIn};
use module_core::audit::{Action, Confirmed};
use platform::{AppError, AppResult, Ctx, Db};
use serde::{Deserialize, Serialize};
use sqlx::PgConnection;
use uuid::Uuid;

use super::drafts::{lock_draft, view_in};
use super::posting::money_text;
use super::similar::{self, Traits};
use super::{DocType, record};
use crate::repo::{documents as docs, import as r};

/// Строк данных в файле — не больше (ТЗ 10.5).
pub const MAX_ROWS: usize = 5_000;

/// Поле «Заводской артикул» (ADR-0083).
const FACTORY: &str = "factory";

/// Поля программы и заголовки, по которым они узнаются (без учёта регистра, пробелов и «ё»); казахские — как в
/// шаблоне на казахском.
const FIELDS: [(&str, &[&str]); 15] = [
    ("article", &["артикул", "арт", "код товара", "тауар коды"]),
    (
        FACTORY,
        &[
            "заводской артикул",
            "артикул завода",
            "артикул производителя",
            "артикул поставщика",
            "артикул фабрики",
            "зауыт артикулы",
        ],
    ),
    (
        "name",
        &["название", "наименование", "товар", "модель", "атауы", "тауар"],
    ),
    ("category", &["категория", "санаты", "санат"]),
    ("type", &["тип", "тип товара", "вид", "түрі"]),
    ("gender", &["пол", "жынысы"]),
    ("season", &["сезон", "маусымы", "маусым"]),
    ("color", &["цвет", "түсі"]),
    ("brand", &["бренд", "производитель", "марка"]),
    ("material", &["материал", "материал верха", "материалы"]),
    ("country", &["страна", "страна производства", "елі"]),
    ("sizes", &["размеры", "размер", "размерный ряд", "өлшемдер", "өлшем"]),
    (
        "cost",
        &[
            "закупочная цена",
            "закупка",
            "цена закупки",
            "закупочная",
            "себестоимость",
            "сатып алу бағасы",
        ],
    ),
    (
        "price",
        &[
            "цена продажи",
            "цена",
            "розничная цена",
            "продажная цена",
            "сату бағасы",
            "бағасы",
        ],
    ),
    ("barcode", &["штрихкод", "штрих-код", "штрих код", "ean", "баркод"]),
];

/// Ключ настроек магазина: запомненное сопоставление «заголовок → поле» (ADR-0028 п. 11).
const COLUMNS_KEY: &str = "stock.import.columns";

/// Запомненных заголовков — не больше.
const MAX_SAVED: usize = 300;

/// Поле можно выбрать в окне: поле шаблона, своя характеристика или «пропустить».
fn known_field(f: &str) -> bool {
    f == "attr" || f == "skip" || FIELDS.iter().any(|(k, _)| *k == f)
}

/// Файл и сопоставление столбцов, запомненное магазином: оно важнее узнавания по заголовку.
pub async fn read_file(db: &Db, ctx: &Ctx, file_name: &str, bytes: &[u8]) -> AppResult<ImportFile> {
    let mut f = read(file_name, bytes)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let saved = module_core::settings::get(&mut tx, COLUMNS_KEY).await?;
    tx.commit().await?;
    if let Some(serde_json::Value::Object(m)) = saved {
        for (h, c) in f.headers.iter().zip(f.columns.iter_mut()) {
            if let Some(field) = m
                .get(&norm(h))
                .and_then(|v| v.as_str())
                .filter(|v| known_field(v))
                // До появления поля заводской артикул писали своей характеристикой: этот выбор больше не действует.
                .filter(|v| !(*v == "attr" && field_of(h) == Some(FACTORY)))
            {
                *c = Some(field.to_owned());
            }
        }
    }
    Ok(f)
}

/// Запоминает выбор: заголовок, который программа узнаёт сама так же, из списка убирается.
async fn remember(conn: &mut PgConnection, ctx: &Ctx, by: Uuid, columns: &[ImportColumn]) -> AppResult<()> {
    if columns.is_empty() {
        return Ok(());
    }
    let mut m = match module_core::settings::get(conn, COLUMNS_KEY).await? {
        Some(serde_json::Value::Object(m)) => m,
        _ => serde_json::Map::new(),
    };
    let headers: Vec<&str> = columns.iter().map(|c| c.header.as_str()).collect();
    for c in columns {
        let h = norm(&c.header);
        if h.is_empty() || h.chars().count() > 60 || !known_field(&c.field) {
            continue;
        }
        if default_field(&c.header, &headers) == Some(c.field.as_str()) {
            m.remove(&h);
        } else {
            m.insert(h, serde_json::Value::String(c.field.clone()));
        }
    }
    if m.len() > MAX_SAVED {
        return Ok(());
    }
    module_core::settings::put(conn, ctx.tenant_id, COLUMNS_KEY, &serde_json::Value::Object(m), by).await
}

pub(crate) fn norm(s: &str) -> String {
    s.trim()
        .to_lowercase()
        .replace('ё', "е")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Артикул без разделителей: «0045 (B-7)» и «0045b7» — один и тот же.
fn code(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}

/// Поле программы по заголовку столбца файла.
pub fn field_of(header: &str) -> Option<&'static str> {
    let h = norm(header);
    FIELDS
        .iter()
        .find(|(_, names)| names.iter().any(|n| *n == h))
        .map(|(f, _)| *f)
}

/// Поле столбца в этом файле. «Артикул» без столбца «Заводской артикул» — артикул поставщика, то есть заводской; свой
/// номер назначит программа (ADR-0083). Есть оба столбца — «Артикул» свой.
fn default_field(header: &str, all: &[&str]) -> Option<&'static str> {
    match field_of(header) {
        Some("article") if !all.iter().any(|h| field_of(h) == Some(FACTORY)) => Some(FACTORY),
        f => f,
    }
}

/// Чтение файла: первая непустая строка — заголовки, пустые строки пропускаются.
pub fn read(file_name: &str, bytes: &[u8]) -> AppResult<ImportFile> {
    let lower = file_name.trim().to_lowercase();
    // Только .xlsx и .csv: старые форматы (.xls, .xlsb, .ods) не читаем — их разбор небезопасен (ADR-0028 п. 9).
    let old = [0xD0, 0xCF, 0x11, 0xE0];
    if !(lower.ends_with(".xlsx") || lower.ends_with(".csv")) || bytes.starts_with(&old) {
        return Err(AppError::Validation(i18n::tr("import-save-xlsx").into()));
    }
    let table = if lower.ends_with(".csv") {
        csv(&csv_text(bytes))
    } else {
        let mut wb: Xlsx<_> = Xlsx::new(Cursor::new(bytes.to_vec()))
            .map_err(|_| AppError::Validation(i18n::tr("import-not-xlsx").into()))?;
        let range = wb
            .worksheet_range_at(0)
            .ok_or_else(|| AppError::Validation(i18n::tr("import-no-sheets").into()))?
            .map_err(|_| AppError::Validation(i18n::tr("import-sheet-unreadable").into()))?;
        range
            .rows()
            .map(|row| row.iter().map(|c| c.to_string().trim().to_owned()).collect::<Vec<_>>())
            .collect::<Vec<_>>()
    };
    let mut rows = table
        .into_iter()
        .enumerate()
        .filter(|(_, r)| r.iter().any(|c| !c.is_empty()));
    let Some((_, headers)) = rows.next() else {
        return Err(AppError::Validation(i18n::tr("import-empty").into()));
    };
    let mut data = Vec::new();
    let mut first_line = 0;
    for (i, r) in rows {
        if first_line == 0 {
            first_line = i32::try_from(i + 1).unwrap_or(i32::MAX);
        }
        data.push(r);
    }
    if data.is_empty() {
        return Err(AppError::Validation(i18n::tr("import-headers-only").into()));
    }
    if data.len() > MAX_ROWS {
        return Err(AppError::Validation(i18n::t!(
            "import-too-many",
            rows = data.len(),
            max = MAX_ROWS
        )));
    }
    let width = headers.len().max(data.iter().map(Vec::len).max().unwrap_or(0));
    let mut headers = headers;
    headers.resize(width, String::new());
    for r in &mut data {
        r.resize(width, String::new());
    }
    let mut used = HashSet::new();
    let names: Vec<&str> = headers.iter().map(String::as_str).collect();
    let columns = names
        .iter()
        .map(|h| default_field(h, &names).filter(|f| used.insert(*f)).map(str::to_owned))
        .collect();
    Ok(ImportFile {
        file_name: file_name.to_owned(),
        headers,
        columns,
        rows: data,
        first_line: if first_line == 0 { 2 } else { first_line },
    })
}

/// Текст CSV: UTF-8 (или то, что указано в начале файла), иначе Windows-1251 — так «CSV» сохраняет Excel на Windows
/// (замечание 609).
fn csv_text(bytes: &[u8]) -> Cow<'_, str> {
    let (text, used, broken) = UTF_8.decode(bytes);
    if broken && used == UTF_8 {
        WINDOWS_1251.decode_without_bom_handling(bytes).0
    } else {
        text
    }
}

/// CSV: разделитель — «;» или «,» (что чаще в строке заголовков), кавычки по правилам CSV.
fn csv(text: &str) -> Vec<Vec<String>> {
    let text = text.trim_start_matches('\u{feff}');
    let head = text.lines().next().unwrap_or_default();
    let sep = if head.matches(';').count() >= head.matches(',').count() {
        ';'
    } else {
        ','
    };
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut cell = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                cell.push('"');
                chars.next();
            }
            '"' => quoted = !quoted,
            c if c == sep && !quoted => row.push(std::mem::take(&mut cell).trim().to_owned()),
            '\n' if !quoted => {
                row.push(std::mem::take(&mut cell).trim().to_owned());
                rows.push(std::mem::take(&mut row));
            }
            '\r' if !quoted => {}
            c => cell.push(c),
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell.trim().to_owned());
        rows.push(row);
    }
    rows
}

/// Сумма из ячейки: «22 000», «22000 ₸», «22000,50» → тиын; пусто — `None`.
/// Цена — до 100 000 000 ₸ в тиынах (ADR-0032).
const MAX_PRICE: i64 = 100_000_000 * 100;
/// Количество по размеру в строке файла.
const MAX_QTY: u32 = 999;

/// Строка файла без единого значения (одни пробелы).
fn blank(r: &ImportRowInput) -> bool {
    [
        &r.article,
        &r.factory_article,
        &r.name,
        &r.category,
        &r.product_type,
        &r.gender,
        &r.season,
        &r.color,
        &r.brand,
        &r.material,
        &r.country,
        &r.sizes,
        &r.cost,
        &r.price,
        &r.barcode,
    ]
    .iter()
    .all(|v| v.trim().is_empty())
        && r.attributes.iter().all(|a| a.value.trim().is_empty())
}

/// Сумма из текста — как в ячейке файла: «12 500», «12500,50»; пусто — нет суммы.
pub fn amount(s: &str) -> AppResult<Option<i64>> {
    money(s).map_err(|()| AppError::Validation(i18n::tr("ai-bad-price").into()))
}

/// Со знаком «-» или «−» — число меньше нуля: ошибка строки — «больше нуля», а не «не число» (замечание 441).
fn money(s: &str) -> Result<Option<i64>, ()> {
    let s = s.trim();
    if let Some(rest) = s.strip_prefix(['-', '−', '–']) {
        return match money_abs(rest)? {
            Some(v) => Ok(Some(-v)),
            None => Err(()),
        };
    }
    money_abs(s)
}

fn money_abs(s: &str) -> Result<Option<i64>, ()> {
    let clean: String = s
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '₸' && *c != '\u{a0}')
        .collect::<String>()
        .trim_end_matches("тг")
        .trim_end_matches("тенге")
        .replace(',', ".");
    if clean.is_empty() {
        return Ok(None);
    }
    let mut it = clean.splitn(2, '.');
    let whole = it.next().unwrap_or_default();
    let frac = it.next().unwrap_or("");
    if whole.is_empty()
        || !whole.chars().all(|c| c.is_ascii_digit())
        || frac.len() > 2
        || !frac.chars().all(|c| c.is_ascii_digit())
    {
        return Err(());
    }
    let tenge: i64 = whole.parse().map_err(|_| ())?;
    let tiyn: i64 = format!("{frac:0<2}").parse().map_err(|_| ())?;
    tenge
        .checked_mul(100)
        .and_then(|t| t.checked_add(tiyn))
        .map(Some)
        .ok_or(())
}

fn gender(s: &str) -> Option<Option<&'static str>> {
    match norm(s).as_str() {
        "" => Some(None),
        "женское" | "женский" | "жен" | "әйелдерге" | "ж" | "женская" => {
            Some(Some("female"))
        }
        "мужское" | "мужской" | "муж" | "ерлерге" | "м" | "мужская" => {
            Some(Some("male"))
        }
        "унисекс" => Some(Some("unisex")),
        "детское" | "детский" | "дет" | "балаларға" | "детская" => Some(Some("kids")),
        _ => None,
    }
}

fn season(s: &str) -> Option<Option<&'static str>> {
    match norm(s).as_str() {
        "" => Some(None),
        "зима" | "қыс" | "зимний" | "зимняя" | "зимние" => Some(Some("winter")),
        "осень-весна"
        | "осень/весна"
        | "весна-осень"
        | "демисезон"
        | "демисезонный"
        | "деми"
        | "күз-көктем"
        | "о/в" => Some(Some("demi")),
        "лето" | "жаз" | "летний" | "летняя" | "летние" => Some(Some("summer")),
        "всесезон" | "всесезонный" | "барлық маусым" | "круглый год" => {
            Some(Some("all"))
        }
        _ => None,
    }
}

/// Что дописать в карточку найденного товара (ADR-0028 п. 12) — хранится в черновике до проведения.
#[derive(Debug, Default, Serialize, Deserialize)]
struct Fill {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    type_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    gender: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    season: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    material: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    brand: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    country: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    factory_article: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    attributes: Vec<(String, String)>,
}

impl Fill {
    /// Только заполненные ячейки: пустая ничего не стирает.
    fn of(r: &Ready) -> Self {
        let cell = |s: &str| Some(s.trim().to_owned()).filter(|s| !s.is_empty());
        Fill {
            type_name: cell(&r.row.product_type),
            gender: r.gender.map(str::to_owned),
            season: r.season.map(str::to_owned),
            color: cell(&r.row.color),
            material: cell(&r.row.material),
            brand: cell(&r.row.brand),
            country: cell(&r.row.country),
            factory_article: cell(&r.row.factory_article),
            attributes: r
                .row
                .attributes
                .iter()
                .filter(|a| !a.name.trim().is_empty() && !a.value.trim().is_empty())
                .map(|a| (a.name.trim().to_owned(), a.value.trim().to_owned()))
                .collect(),
        }
    }

    /// Карточку выбрали среди похожих: дописывается только незаполненное — спорная характеристика из накладной не
    /// заменяет ту, что в карточке (ADR-0083).
    fn only_missing(mut self, card: &r::SimilarRow) -> Self {
        let blank = |v: &Option<String>| v.as_deref().is_none_or(|v| v.trim().is_empty());
        self.type_name = self.type_name.filter(|_| card.product_type.is_empty());
        self.gender = self.gender.filter(|_| card.gender.is_empty());
        self.season = self.season.filter(|_| card.season.is_empty());
        self.color = self.color.filter(|_| blank(&card.color));
        self.material = self.material.filter(|_| blank(&card.material));
        self.brand = self.brand.filter(|_| blank(&card.brand));
        self.country = self.country.filter(|_| blank(&card.country));
        let have = similar::attributes(card);
        self.attributes
            .retain(|(n, _)| !have.iter().any(|(h, _)| norm(h) == norm(n)));
        self
    }

    fn is_empty(&self) -> bool {
        self.type_name.is_none()
            && self.gender.is_none()
            && self.season.is_none()
            && self.color.is_none()
            && self.material.is_none()
            && self.brand.is_none()
            && self.country.is_none()
            && self.factory_article.is_none()
            && self.attributes.is_empty()
    }
}

/// При проведении прихода: дописать в карточки найденных товаров заполненные ячейки файла (ADR-0028 п. 12).
pub(crate) async fn fill_cards(conn: &mut PgConnection, ctx: &Ctx, doc: Uuid, number: Option<i32>) -> AppResult<()> {
    let no = number
        .map(|n| format!(" № {}", contracts::numbering::text(n)))
        .unwrap_or_default();
    let comment = i18n::t!("audit-import-filled", no = no);
    for f in r::take_fills(conn, doc).await? {
        let Ok(fill) = serde_json::from_value::<Fill>(f.fields) else {
            continue;
        };
        module_catalog::fill_product(
            conn,
            ctx,
            f.product_id,
            &ProductFillIn {
                type_name: fill.type_name,
                gender: fill.gender,
                season: fill.season,
                color: fill.color,
                material: fill.material,
                brand: fill.brand,
                country: fill.country,
                factory_article: fill.factory_article,
                attributes: fill.attributes,
            },
            &comment,
        )
        .await?;
    }
    Ok(())
}

/// Готовая строка: что создать или найти и какие строки прихода добавить.
struct Ready {
    line: i32,
    found: Option<Uuid>,
    /// Карточка найдена по заводскому артикулу, а не по своему.
    card: Option<r::SimilarRow>,
    category_id: Uuid,
    sizes: Vec<(Option<Uuid>, i32)>,
    cost: Option<i64>,
    price: i64,
    gender: Option<&'static str>,
    season: Option<&'static str>,
    barcode: Option<String>,
    row: ImportRowInput,
}

struct Checked {
    view: ImportCheck,
    ready: Vec<Ready>,
}

/// Первая строка артикула в файле: с ней объединяются дубли.
#[derive(Clone)]
struct FirstRow {
    line: i32,
    cost: Option<i64>,
    price: Option<i64>,
}

impl FirstRow {
    /// Цены дубля другие — какие останутся после объединения (замечание 441): цены первой строки.
    fn kept_prices(&self, dup: &ImportRowInput) -> Option<String> {
        let differ = |mine: Option<i64>, other: &str| match (mine, money(other)) {
            (Some(a), Ok(Some(b))) if a != b => Some((money_text(a), money_text(b))),
            _ => None,
        };
        let price = differ(self.price, &dup.price)
            .map(|(kept, other)| i18n::t!("import-duplicate-price", line = self.line, kept = kept, other = other));
        let cost = differ(self.cost, &dup.cost)
            .map(|(kept, other)| i18n::t!("import-duplicate-cost", line = self.line, kept = kept, other = other));
        let all: Vec<String> = price.into_iter().chain(cost).collect();
        (!all.is_empty()).then(|| all.join(" "))
    }
}

/// По чему искать похожие карточки: заводской артикул, а если его столбца нет — то, что вписано в «Артикул».
fn factory_of(row: &ImportRowInput) -> &str {
    match row.factory_article.trim() {
        "" => row.article.trim(),
        f => f,
    }
}

/// Одинаковые строки новых товаров: совпали заводской артикул и все характеристики.
fn same_goods(row: &ImportRowInput) -> String {
    let mut attributes: Vec<String> = row
        .attributes
        .iter()
        .filter(|a| !a.value.trim().is_empty())
        .map(|a| format!("{}\u{1}{}", norm(&a.name), norm(&a.value)))
        .collect();
    attributes.sort_unstable();
    [
        &row.factory_article,
        &row.name,
        &row.category,
        &row.product_type,
        &row.gender,
        &row.season,
        &row.color,
        &row.brand,
        &row.material,
        &row.country,
    ]
    .iter()
    .map(|v| norm(v))
    .chain(attributes)
    .collect::<Vec<_>>()
    .join("\u{0}")
}

/// Проверка строк (ADR-0028): ничего не записывает.
pub async fn check(db: &Db, ctx: &Ctx, doc: Option<Uuid>, rows: &[ImportRowInput]) -> AppResult<ImportCheck> {
    if rows.len() > MAX_ROWS {
        return Err(AppError::Validation(i18n::t!("rows-max", max = MAX_ROWS)));
    }
    let rows = without_cost(ctx, rows);
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let c = check_in(&mut tx, ctx.device()?.store_id, doc, &rows).await?;
    tx.commit().await?;
    Ok(c.view)
}

/// Без права «видеть себестоимость» закупка из файла не читается и не показывается в проверке (замечание 132
/// к b1.6): строки идут как «закупка не указана».
fn without_cost(ctx: &Ctx, rows: &[ImportRowInput]) -> Vec<ImportRowInput> {
    let see_cost = ctx.granted.has(Permission::StockProductsViewCost);
    rows.iter()
        .cloned()
        .map(|mut r| {
            if !see_cost {
                r.cost = String::new();
            }
            r
        })
        .collect()
}

/// Товар из базы, к которому относится строка.
struct Known {
    id: Uuid,
    name: String,
    category_id: Uuid,
}

async fn check_in(
    conn: &mut PgConnection,
    store: Uuid,
    doc: Option<Uuid>,
    rows: &[ImportRowInput],
) -> AppResult<Checked> {
    let categories = r::categories(conn).await?;
    let scales: Vec<Uuid> = categories.iter().filter_map(|c| c.size_scale_id).collect();
    let values = r::scale_values(conn, &scales).await?;
    let articles: Vec<String> = rows
        .iter()
        .map(|r| norm(&r.article))
        .filter(|a| !a.is_empty())
        .collect();
    let found = r::products_by_articles(conn, &articles).await?;
    let mut asked: Vec<String> = rows
        .iter()
        .map(|r| factory_of(r).to_owned())
        .filter(|a| !a.is_empty())
        .collect();
    asked.sort_unstable();
    asked.dedup();
    let mut cards: HashMap<String, Vec<r::SimilarRow>> = HashMap::new();
    for c in r::similar(conn, store, &asked).await? {
        cards.entry(c.asked.clone()).or_default().push(c);
    }
    let codes: Vec<String> = rows
        .iter()
        .map(|r| r.barcode.trim().to_owned())
        .filter(|c| !c.is_empty())
        .collect();
    let owners = r::barcode_owners(conn, &codes).await?;

    let mut seen: HashMap<String, FirstRow> = HashMap::new();
    let mut lines: HashMap<i32, FirstRow> = HashMap::new();
    let mut seen_codes: HashMap<String, i32> = HashMap::new();
    let mut seen_products: HashMap<Uuid, i32> = HashMap::new();
    let mut views = Vec::with_capacity(rows.len());
    let mut ready = Vec::new();
    for row in rows {
        // Строка из пробелов — пропускается молча (замечание 217).
        if blank(row) {
            continue;
        }
        let mut v = ImportRowView {
            line: row.line,
            article: row.article.trim().to_owned(),
            factory_article: row.factory_article.trim().to_owned(),
            name: row.name.trim().to_owned(),
            sizes_text: row.sizes.trim().to_owned(),
            qty: 0,
            cost: None,
            price: None,
            status: "error".into(),
            similar: Vec::new(),
            error: None,
            error_field: None,
            errors: Vec::new(),
            warning: None,
            duplicate_of: None,
        };
        // Все ошибки строки — списком; первая — ещё и `error` (поле для исправления в таблице).
        let fail = |v: &mut ImportRowView, field: &str, text: String| {
            if v.error.is_none() {
                v.error = Some(text.clone());
                v.error_field = Some(field.to_owned());
            }
            v.errors.push(text);
        };
        let art = norm(&row.article);
        let g = gender(&row.gender);
        let s = season(&row.season);
        let named = categories.iter().find(|c| norm(&c.name) == norm(&row.category));
        if row.article.trim().chars().count() > 40 {
            fail(&mut v, "article", i18n::tr("article-length").into());
        }
        if row.factory_article.trim().chars().count() > 100 {
            fail(&mut v, "factory", i18n::tr("factory-article-length").into());
        }

        // Свой артикул — всегда одна карточка; без него — по заводскому: сама складывается только та карточка, у
        // которой совпали и он, и все характеристики, иначе решает сотрудник (ADR-0083).
        let own = found.iter().find(|p| norm(&p.article) == art && !art.is_empty());
        if own.is_some_and(|p| p.draft_doc_id.is_some() && p.draft_doc_id != doc) {
            fail(&mut v, "article", i18n::tr("import-article-in-draft").into());
        }
        let mut card = None;
        let mut asking = false;
        if own.is_none() {
            let traits = Traits {
                name: &row.name,
                category: &row.category,
                type_name: &row.product_type,
                gender: g.flatten().unwrap_or(&row.gender),
                season: s.flatten().unwrap_or(&row.season),
                color: &row.color,
                brand: &row.brand,
                material: &row.material,
                country: &row.country,
                attributes: &row.attributes,
            };
            let factory = factory_of(row);
            let all = cards.get(factory).map(Vec::as_slice).unwrap_or_default();
            let near: Vec<(&r::SimilarRow, Vec<TraitDiff>)> = all
                .iter()
                .filter(|c| c.draft_doc_id.is_none() || c.draft_doc_id == doc)
                // В файле только свой артикул, такого в базе нет: спрашивать — лишь о карточке с таким заводским.
                .filter(|c| !row.factory_article.trim().is_empty() || c.factory_article.is_some())
                .map(|c| (c, similar::differs(c, &traits)))
                .collect();
            // Файл сам назначил новый номер — это новая карточка.
            let numbered = !art.is_empty() && !row.factory_article.trim().is_empty();
            let same: Vec<&r::SimilarRow> = near
                .iter()
                .filter(|(c, d)| d.is_empty() && c.factory_article.is_some())
                .map(|(c, _)| *c)
                .collect();
            card = match row.choice.trim() {
                "new" => None,
                id => near
                    .iter()
                    .map(|(c, _)| *c)
                    .find(|c| c.id.to_string() == id)
                    .or(match same.as_slice() {
                        [only] if !numbered => Some(only),
                        _ => None,
                    }),
            };
            asking = card.is_none() && !near.is_empty() && !numbered && row.choice.trim() != "new";
            if numbered && let Some((c, _)) = near.first() {
                v.warning = Some(i18n::t!("import-factory-exists", article = c.article));
            } else if near.is_empty() && !all.is_empty() && !row.factory_article.trim().is_empty() {
                v.warning = Some(i18n::tr("import-factory-in-draft").into());
            }
            v.similar = near.into_iter().map(|(c, d)| similar::view(c, d)).collect();
            v.similar.sort_by_key(|p| p.differs.len());
        } else if let Some(other) = own.and_then(|p| p.factory_article.as_deref())
            && !row.factory_article.trim().is_empty()
            && code(other) != code(&row.factory_article)
        {
            v.warning = Some(i18n::t!("import-factory-differs", article = other));
        }
        let product = own
            .map(|p| Known {
                id: p.id,
                name: p.name.clone(),
                category_id: p.category_id,
            })
            .or_else(|| {
                card.map(|c| Known {
                    id: c.id,
                    name: c.name.clone(),
                    category_id: c.category_id,
                })
            });

        // Дубль: тот же свой артикул, та же карточка или — у новых товаров — всё, кроме размеров и цен.
        let key = if !art.is_empty() {
            Some(art.clone())
        } else if row.factory_article.trim().is_empty() || asking {
            None
        } else {
            Some(same_goods(row))
        };
        let first = key.as_ref().and_then(|k| seen.get(k)).or_else(|| {
            product
                .as_ref()
                .and_then(|p| seen_products.get(&p.id))
                .and_then(|k| lines.get(k))
        });
        if let Some(first) = first {
            v.duplicate_of = Some(first.line);
            fail(&mut v, "article", i18n::t!("import-duplicate", first = first.line));
            v.warning = first.kept_prices(row);
        } else {
            let first = FirstRow {
                line: row.line,
                cost: money(&row.cost).ok().flatten(),
                price: money(&row.price).ok().flatten(),
            };
            if let Some(p) = &product {
                seen_products.insert(p.id, row.line);
            }
            lines.insert(row.line, first.clone());
            if let Some(k) = key {
                seen.insert(k, first);
            }
        }
        // Найденный товар остаётся в своей категории (карточка не меняется, ADR-0028 п. 8). Пока не выбрали — размеры
        // читаются по категории строки, а нет её — ближайшей из похожих карточек.
        let near_category = || {
            let near = v.similar.first()?.product_id;
            let c = cards.get(factory_of(row))?.iter().find(|c| c.id == near)?;
            categories.iter().find(|x| x.id == c.category_id)
        };
        let category = match &product {
            Some(p) => categories.iter().find(|c| c.id == p.category_id),
            None if asking => named.or_else(near_category),
            None => named,
        };
        if product.is_none() && !asking {
            if row.name.trim().is_empty() {
                fail(&mut v, "name", i18n::tr("import-no-name").into());
            } else if row.name.trim().chars().count() > 120 {
                fail(&mut v, "name", i18n::tr("import-name-length").into());
            }
            if row.category.trim().is_empty() {
                fail(&mut v, "category", i18n::tr("import-no-category").into());
            } else if category.is_none() {
                fail(
                    &mut v,
                    "category",
                    i18n::t!("import-category-unknown", name = row.category.trim()),
                );
            }
        } else if let Some(p) = &product
            && !row.name.trim().is_empty()
            && norm(&row.name) != norm(&p.name)
            && v.warning.is_none()
        {
            v.warning = Some(i18n::t!("import-from-catalog", name = p.name));
        }
        // Пол и сезон проверяются и у найденного товара: заполненная ячейка дописывается в карточку (п. 12).
        if g.is_none() {
            fail(
                &mut v,
                "gender",
                i18n::t!("import-gender-values", value = row.gender.trim()),
            );
        }
        if s.is_none() {
            fail(
                &mut v,
                "season",
                i18n::t!("import-season-values", value = row.season.trim()),
            );
        }

        for (field, title, value) in [
            ("color", i18n::tr("color"), &row.color),
            ("brand", i18n::tr("brand"), &row.brand),
            ("material", i18n::tr("material"), &row.material),
            ("country", i18n::tr("country"), &row.country),
        ] {
            if value.trim().chars().count() > 60 {
                fail(&mut v, field, i18n::t!("import-field-length", title = title));
            }
        }
        if let Some(a) = row
            .attributes
            .iter()
            .find(|a| a.name.trim().chars().count() > 60 || a.value.trim().chars().count() > 200)
        {
            fail(
                &mut v,
                "attr",
                i18n::t!("import-attribute-length", name = a.name.trim()),
            );
        }

        // Размеры: по сетке категории; у категории без сетки — количество («3»).
        let mut parsed: Vec<(Option<Uuid>, i32)> = Vec::new();
        if row.sizes.trim().is_empty() {
            fail(&mut v, "sizes", i18n::tr("sizes-none").into());
        } else if let Some(cat) = category {
            match cat.size_scale_id {
                None => match row
                    .sizes
                    .trim()
                    .trim_start_matches(['×', 'x', 'х', '*'])
                    .trim()
                    .parse::<i32>()
                {
                    Ok(n) if n > 0 => {
                        parsed.push((None, n));
                        v.sizes_text = i18n::t!("import-no-size", n = n);
                    }
                    _ => fail(&mut v, "sizes", i18n::tr("import-category-no-sizes").into()),
                },
                Some(scale) => match sizes::parse(&row.sizes) {
                    Err(e) => fail(&mut v, "sizes", e.to_string()),
                    Ok(list) => {
                        v.sizes_text = sizes::describe(&list);
                        // «37×0», «38×1000» — количество от 1 до 999 (замечание 216).
                        for SizeQty { label, qty } in &list {
                            if *qty == 0 || *qty > MAX_QTY {
                                fail(
                                    &mut v,
                                    "sizes",
                                    i18n::t!("import-size-qty-range", label = label, max = MAX_QTY),
                                );
                            }
                        }
                        for SizeQty { label, qty } in &list {
                            match values.iter().find(|x| x.scale_id == scale && x.label == *label) {
                                Some(x) => parsed.push((Some(x.id), i32::try_from(*qty).unwrap_or(i32::MAX))),
                                None => {
                                    let scale_name = cat.scale_name.clone().unwrap_or_default();
                                    fail(
                                        &mut v,
                                        "sizes",
                                        i18n::t!("import-size-unknown", label = label, scale_name = scale_name),
                                    );
                                }
                            }
                        }
                    }
                },
            }
        }
        v.qty = parsed.iter().map(|(_, q)| *q).sum();

        let cost = money(&row.cost);
        let price = money(&row.price);
        match cost {
            Err(()) => fail(
                &mut v,
                "cost",
                i18n::t!("import-cost-not-number", value = row.cost.trim()),
            ),
            Ok(Some(..=0)) => fail(&mut v, "cost", i18n::tr("import-cost-above-zero").into()),
            Ok(Some(c)) if c > MAX_PRICE => fail(&mut v, "cost", i18n::tr("import-cost-max").into()),
            Ok(c) => v.cost = c,
        }
        match price {
            Err(()) => fail(
                &mut v,
                "price",
                i18n::t!("import-price-not-number", value = row.price.trim()),
            ),
            // Цену найденного товара подскажет карточка — сначала выбор.
            Ok(None) if asking => {}
            Ok(None) => fail(&mut v, "price", i18n::tr("import-no-price").into()),
            // Цена 0 и больше 100 млн — ошибка, а не «готово» (замечания 214, 215).
            Ok(Some(..=0)) => fail(&mut v, "price", i18n::tr("import-price-above-zero").into()),
            Ok(Some(p)) if p > MAX_PRICE => fail(&mut v, "price", i18n::tr("import-price-max").into()),
            Ok(p) => v.price = p,
        }
        if let (Some(c), Some(p)) = (v.cost, v.price)
            && p < c
            && v.warning.is_none()
        {
            v.warning = Some(i18n::tr("import-price-below-cost").into());
        }

        let code = row.barcode.trim();
        if !code.is_empty() {
            if parsed.len() > 1 {
                fail(&mut v, "barcode", i18n::tr("import-barcode-one-size").into());
            } else if let Err(e) = domain::barcode::factory_code(code) {
                fail(
                    &mut v,
                    "barcode",
                    i18n::t!("import-barcode-bad", code = code, error = e.to_lowercase()),
                );
            } else if let Some(o) = owners
                .iter()
                .find(|o| o.code == code && Some(o.product_id) != product.as_ref().map(|p| p.id))
            {
                fail(
                    &mut v,
                    "barcode",
                    i18n::t!("import-barcode-taken", code = code, name = o.name),
                );
            } else if let Some(first) = seen_codes.get(code) {
                fail(
                    &mut v,
                    "barcode",
                    i18n::t!("import-barcode-repeated", code = code, first = first),
                );
            } else {
                seen_codes.insert(code.to_owned(), row.line);
            }
        }

        if v.error.is_none() && asking {
            v.status = "choice".into();
        } else if v.error.is_none() {
            v.status = if product.is_some() {
                "found".into()
            } else {
                "new".into()
            };
            if let (Some(cat), Some(price)) = (category, v.price) {
                ready.push(Ready {
                    line: row.line,
                    found: product.map(|p| p.id),
                    card: card.cloned(),
                    category_id: cat.id,
                    sizes: parsed,
                    cost: v.cost,
                    price,
                    gender: g.flatten(),
                    season: s.flatten(),
                    barcode: (!code.is_empty()).then(|| code.to_owned()),
                    row: row.clone(),
                });
            }
        }
        views.push(v);
    }
    let count = |s: &str| i32::try_from(views.iter().filter(|v| v.status == s).count()).unwrap_or(i32::MAX);
    let view = ImportCheck {
        ready: count("new") + count("found"),
        errors: count("error"),
        choices: count("choice"),
        new_count: count("new"),
        found_count: count("found"),
        qty: views
            .iter()
            .filter(|v| v.status == "new" || v.status == "found")
            .map(|v| v.qty)
            .sum(),
        rows: views,
    };
    Ok(Checked { view, ready })
}

/// Откуда строки: файл Excel или фото накладной, распознанное Помощником (ADR-0069), — тогда ещё и сомнения
/// распознавания: номер строки → что проверить.
pub enum Origin {
    Excel,
    PhotoAi { doubts: HashMap<i32, String> },
}

/// «Добавить N строк в приход»: готовые строки — в черновик прихода одной транзакцией; строки с ошибками пропускаются.
pub async fn apply(db: &Db, ctx: &Ctx, id: Uuid, input: &ImportApplyInput) -> AppResult<DocumentView> {
    apply_from(db, ctx, id, input, &Origin::Excel).await
}

pub async fn apply_from(
    db: &Db,
    ctx: &Ctx,
    id: Uuid,
    input: &ImportApplyInput,
    origin: &Origin,
) -> AppResult<DocumentView> {
    let see_cost = ctx.granted.has(Permission::StockProductsViewCost);
    let by = ctx.user()?;
    if input.rows.len() > MAX_ROWS {
        return Err(AppError::Validation(i18n::t!("rows-max", max = MAX_ROWS)));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let h = lock_draft(&mut tx, ctx, DocType::Receipt, id, Some(input.version)).await?;
    let rows = without_cost(ctx, &input.rows);
    let checked = check_in(&mut tx, h.store_id, Some(id), &rows).await?;
    if checked.ready.is_empty() {
        return Err(AppError::Validation(i18n::tr("import-nothing-ready").into()));
    }
    let currency = Currency::new(&h.currency).map_err(|e| AppError::Internal(e.to_string()))?;
    let found_ids: Vec<Uuid> = checked.ready.iter().filter_map(|r| r.found).collect();
    let existing = r::skus_of(&mut tx, &found_ids).await?;
    let mut line_no = docs::max_line_no(&mut tx, id).await?;
    let mut pairs = 0;
    for r in &checked.ready {
        // Размеры строки → варианты товара: новый товар — создаётся с ними; найденный — недостающие добавляются.
        let skus: Vec<(Uuid, i32)> = match r.found {
            None => {
                let created = module_catalog::create_product(
                    &mut tx,
                    ctx,
                    NewProduct {
                        name: r.row.name.trim().to_owned(),
                        article: r.row.article.trim().to_owned(),
                        factory_article: Some(r.row.factory_article.trim().to_owned()),
                        category_id: r.category_id,
                        type_name: r.row.product_type.trim().to_owned(),
                        gender: r.gender.unwrap_or_default().to_owned(),
                        season: r.season.unwrap_or_default().to_owned(),
                        color: Some(r.row.color.trim().to_owned()).filter(|c| !c.is_empty()),
                        material: Some(r.row.material.trim().to_owned()).filter(|c| !c.is_empty()),
                        brand: Some(r.row.brand.trim().to_owned()).filter(|c| !c.is_empty()),
                        country: Some(r.row.country.trim().to_owned()).filter(|c| !c.is_empty()),
                        // Пустая ячейка — характеристика не создаётся (ADR-0028 п. 10).
                        attributes: r
                            .row
                            .attributes
                            .iter()
                            .filter(|a| !a.value.trim().is_empty())
                            .map(|a| (a.name.trim().to_owned(), a.value.trim().to_owned()))
                            .collect(),
                        description: None,
                        sale_price: Money::new(r.price, currency),
                        location_id: None,
                        supplier_id: h.supplier_id,
                        draft_doc_id: Some(id),
                        photo_file_ids: Vec::new(),
                        sizes: r
                            .sizes
                            .iter()
                            .map(|(v, _)| NewSku {
                                size_value_id: *v,
                                factory_barcode: r.barcode.clone(),
                                ntin: None,
                                gtin: None,
                            })
                            .collect(),
                        unit_code: None,
                    },
                )
                .await
                .map_err(|e| row_error(r.line, e))?;
                created
                    .skus
                    .iter()
                    .zip(&r.sizes)
                    .map(|(s, (_, q))| (s.sku_id, *q))
                    .collect()
            }
            Some(pid) => {
                // Заполненные ячейки — в карточку при проведении; название и цена товара не меняются (п. 12).
                let fill = match &r.card {
                    Some(card) => Fill::of(r).only_missing(card),
                    None => Fill::of(r),
                };
                if !fill.is_empty() {
                    let fields = serde_json::to_value(&fill).map_err(|e| AppError::Internal(e.to_string()))?;
                    r::add_fill(&mut tx, ctx.tenant_id, id, pid, &fields).await?;
                }
                let have: Vec<&r::ProductSku> = existing.iter().filter(|s| s.product_id == pid).collect();
                let missing: Vec<Uuid> = r
                    .sizes
                    .iter()
                    .filter_map(|(v, _)| *v)
                    .filter(|v| !have.iter().any(|s| s.size_value_id == Some(*v)))
                    .collect();
                let added = if missing.is_empty() {
                    Vec::new()
                } else {
                    module_catalog::add_product_sizes(&mut tx, ctx, pid, &missing, id)
                        .await
                        .map_err(|e| row_error(r.line, e))?
                };
                r.sizes
                    .iter()
                    .filter_map(|(v, q)| {
                        have.iter()
                            .find(|s| s.size_value_id == *v)
                            .map(|s| s.sku_id)
                            .or_else(|| added.iter().find(|a| a.size_value_id == *v).map(|a| a.sku_id))
                            .map(|sku| (sku, *q))
                    })
                    .collect()
            }
        };
        let doubt = match origin {
            Origin::PhotoAi { doubts } => doubts.get(&r.line).map(|d| d.trim()).filter(|d| !d.is_empty()),
            Origin::Excel => None,
        };
        for (sku, qty) in skus {
            if let Some(note) = doubt {
                r::add_doubt(&mut tx, ctx.tenant_id, id, sku, note).await?;
            }
            line_no = line_no
                .checked_add(1)
                .ok_or_else(|| AppError::Validation(i18n::tr("import-receipt-too-many").into()))?;
            pairs += qty;
            docs::insert_line(
                &mut tx,
                docs::LineInsert {
                    id: Uuid::now_v7(),
                    tenant_id: ctx.tenant_id,
                    document_id: id,
                    line_no,
                    sku_id: sku,
                    qty,
                    // Закупку из файла берут только с правом «видеть себестоимость» (замечание 132 к b1.6).
                    unit_cost: r.cost.filter(|_| see_cost),
                    sale_price: r.price,
                    new_price: None,
                    location_id: None,
                    reason_id: None,
                    reason_text: None,
                    comment: None,
                    photo_file_ids: &[],
                },
            )
            .await?;
        }
    }
    remember(&mut tx, ctx, by, &input.columns).await?;
    let (source, comment) = match origin {
        Origin::Excel => ("excel", i18n::t!("import-loaded", rows = checked.ready.len())),
        Origin::PhotoAi { .. } => ("photo_ai", i18n::t!("import-photo-loaded", rows = checked.ready.len())),
    };
    r::set_source(&mut tx, id, source).await?;
    docs::recalc_totals(&mut tx, id).await?;
    docs::touch(&mut tx, id, by).await?;
    let rows = checked.ready.len();
    record(
        &mut tx,
        ctx,
        id,
        Action::Update,
        Confirmed::None,
        serde_json::json!({ source: input.file_name, "rows": rows, "skipped": checked.view.errors, "qty": pairs }),
        Some(&comment),
    )
    .await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

fn row_error(line: i32, e: AppError) -> AppError {
    match e {
        AppError::Validation(m) => AppError::Validation(i18n::t!("import-line-message", line = line, m = m)),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_formats_are_refused() {
        let msg = |r: AppResult<ImportFile>| match r {
            Err(AppError::Validation(m)) => m,
            _ => String::new(),
        };
        for name in ["приход.xls", "приход.xlsb", "приход.ods", "приход"] {
            assert_eq!(msg(read(name, b"PK")), "Сохраните файл в формате .xlsx", "{name}");
        }
        // Старый Excel, переименованный в .xlsx, — тоже.
        assert_eq!(
            msg(read("приход.xlsx", &[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1])),
            "Сохраните файл в формате .xlsx"
        );
    }

    #[test]
    fn headers_are_recognized_loosely() {
        assert_eq!(field_of(" АРТИКУЛ "), Some("article"));
        assert_eq!(field_of("Цена  продажи"), Some("price"));
        assert_eq!(field_of("Штрих-код"), Some("barcode"));
        assert_eq!(field_of("Размеры"), Some("sizes"));
        assert_eq!(field_of("Материал"), Some("material"));
        assert_eq!(field_of("Страна производства"), Some("country"));
        assert_eq!(field_of("Подошва"), None);
        assert!(known_field("attr") && known_field("skip") && known_field("price") && !known_field("photo"));
        assert_eq!(field_of("Примечание"), None);
    }

    #[test]
    fn money_cells() {
        assert_eq!(money(""), Ok(None));
        assert_eq!(money("22 000"), Ok(Some(2_200_000)));
        assert_eq!(money("22000 ₸"), Ok(Some(2_200_000)));
        assert_eq!(money("22000,5"), Ok(Some(2_200_050)));
        assert_eq!(money("22000.50"), Ok(Some(2_200_050)));
        assert_eq!(money("22 000тг"), Ok(Some(2_200_000)));
        assert_eq!(money("дорого"), Err(()));
        assert_eq!(money("-5"), Ok(Some(-500)));
        assert_eq!(money("−15 000 ₸"), Ok(Some(-1_500_000)));
        assert_eq!(money("--5"), Err(()));
        assert_eq!(money("-"), Err(()));
    }

    #[test]
    fn csv_with_semicolons_and_quotes() {
        let t = csv("Артикул;Размеры;Цена\n3712;\"36, 36,5\";22000\r\n3713;37×2;\n");
        assert_eq!(t[0], ["Артикул", "Размеры", "Цена"]);
        assert_eq!(t[1], ["3712", "36, 36,5", "22000"]);
        assert_eq!(t[2], ["3713", "37×2", ""]);
    }

    #[test]
    fn csv_in_windows_1251_reads_like_utf8() {
        let text = "Артикул;Название;Размеры;Цена продажи\n3712;Туфли «Ёлка»;36, 37;22000\n";
        let (win, _, lost) = WINDOWS_1251.encode(text);
        assert!(!lost);
        let of = |bytes: &[u8]| read("приход.csv", bytes).unwrap_or_else(|_| panic!("csv"));
        let (a, b) = (of(text.as_bytes()), of(&win));
        assert_eq!(b.headers, ["Артикул", "Название", "Размеры", "Цена продажи"]);
        assert_eq!(b.rows[0][1], "Туфли «Ёлка»");
        assert_eq!((a.headers, a.columns, a.rows), (b.headers, b.columns, b.rows));
    }

    #[test]
    fn csv_file_is_read_with_columns() {
        let f = read(
            "приход.csv",
            "Артикул;Название;Примечание\n3712;Ботильоны;x\n\n3713;Туфли;\n".as_bytes(),
        );
        let f = f.unwrap_or_else(|_| panic!("csv"));
        // Один столбец «Артикул» — заводской (ADR-0083); с «Заводским артикулом» рядом — свой.
        assert_eq!(f.columns, [Some("factory".to_owned()), Some("name".to_owned()), None]);
        let both = read("приход.csv", "Артикул;Заводской артикул\n7354;AB 12 (3)\n".as_bytes());
        let both = both.unwrap_or_else(|_| panic!("csv"));
        assert_eq!(both.columns, [Some("article".to_owned()), Some("factory".to_owned())]);
        assert_eq!(f.rows.len(), 2);
        assert_eq!(f.first_line, 2);
        assert!(read("пусто.csv", b"").is_err());
        assert!(read("только.csv", "Артикул\n".as_bytes()).is_err());
    }

    #[test]
    fn gender_and_season_words() {
        assert_eq!(gender("Жен"), Some(Some("female")));
        assert_eq!(gender(""), Some(None));
        assert_eq!(gender("кот"), None);
        assert_eq!(season("Осень/весна"), Some(Some("demi")));
        assert_eq!(season("о/в"), Some(Some("demi")));
        assert_eq!(season(""), Some(None));
    }

    #[test]
    fn kazakh_template_is_recognized() {
        for (header, field) in [
            ("Артикул", "article"),
            ("Атауы", "name"),
            ("Санаты", "category"),
            ("Түрі", "type"),
            ("Жынысы", "gender"),
            ("Маусымы", "season"),
            ("Түсі", "color"),
            ("Материалы", "material"),
            ("Елі", "country"),
            ("Өлшемдер", "sizes"),
            ("Сатып алу бағасы", "cost"),
            ("Сату бағасы", "price"),
            ("Штрихкод", "barcode"),
        ] {
            assert_eq!(field_of(header), Some(field), "{header}");
        }
        assert_eq!(gender("Әйелдерге"), Some(Some("female")));
        assert_eq!(season("Күз-көктем"), Some(Some("demi")));
    }
}
