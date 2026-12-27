//! Правила общего поиска (ТЗ §9.10, решение владельца 23.12.2026; ADR-0056). Права проверяются здесь: вид, которого
//! сотрудник не увидит в разделе, не ищется.

use contracts::Permission;
use contracts::search::{SearchGroup, SearchHit, SearchMore, SearchResult};
use platform::text::{fold, matches_label, matches_words, other_layout};
use platform::{AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::query::{self, Kind, Parsed};
use crate::repo;

/// Строк в группе (ТЗ §9.10: 3–5).
const SHOWN: usize = 5;
const LIMIT: i64 = 5;
/// Короче — не ищем: найдётся всё подряд. Номер чека или документа — с одной цифры.
const MIN_TEXT: usize = 2;

const DOCS: [Kind; 4] = [Kind::Receipt, Kind::Writeoff, Kind::Revalue, Kind::Inventory];
const CHECKS: [Kind; 2] = [Kind::Sale, Kind::Return];

pub async fn search(db: &Db, ctx: &Ctx, q: &str) -> AppResult<SearchResult> {
    let found = search_as_typed(db, ctx, q).await?;
    // Ничего нет — возможно, набрано не в той раскладке (замечание 608).
    match other_layout(q).filter(|_| found.groups.is_empty()) {
        Some(other) => search_as_typed(db, ctx, &other).await,
        None => Ok(found),
    }
}

async fn search_as_typed(db: &Db, ctx: &Ctx, q: &str) -> AppResult<SearchResult> {
    let p = query::parse(
        q,
        &[
            (i18n::tr("doc-receipt"), &[Kind::Receipt]),
            // Прежнее название приёмки (ADR-0064): по нему тоже находим.
            (i18n::tr("search-receipt-former"), &[Kind::Receipt]),
            (i18n::tr("doc-writeoff"), &[Kind::Writeoff]),
            (i18n::tr("doc-revaluation"), &[Kind::Revalue]),
            (i18n::tr("search-inventory"), &[Kind::Inventory]),
            (i18n::tr("search-check"), &CHECKS),
            (i18n::tr("doc-sale"), &[Kind::Sale]),
            (i18n::tr("doc-return"), &[Kind::Return]),
            (i18n::tr("search-order"), &[Kind::Order]),
        ],
    );
    if p.text.is_empty() {
        return Ok(SearchResult::default());
    }
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if let Some(code) = &p.code
        && let Some(found) = by_code(&mut tx, ctx, store, code).await?
    {
        tx.commit().await?;
        return Ok(SearchResult {
            groups: vec![found],
            open: true,
        });
    }
    let long = p.text.chars().count() >= MIN_TEXT;
    let mut groups = Vec::new();
    let products = match long && ctx.granted.has(Permission::StockProductsView) {
        true => Some(products(&mut tx, store, &p.text).await?),
        false => None,
    };
    let checks = checks(&mut tx, ctx, store, &p).await?;
    let documents = documents(&mut tx, ctx, store, &p, long).await?;
    let orders = orders(&mut tx, ctx, store, &p, long).await?;
    // Число — это номер: сначала чеки и документы с ним (ТЗ §9.10).
    match p.number.is_some() {
        true => groups.extend([Some(checks), Some(orders), Some(documents), products]),
        false => groups.extend([products, Some(checks), Some(orders), Some(documents)]),
    }
    if long && sees_receipts(ctx) {
        groups.push(Some(suppliers(&mut tx, &p).await?));
        groups.push(Some(places(&mut tx, store, &p).await?));
    }
    if long && ctx.granted.has(Permission::SalesCustomersView) {
        groups.push(Some(customers(&mut tx, &p).await?));
    }
    if long && ctx.granted.has(Permission::StaffView) {
        groups.push(Some(staff(&mut tx, &p).await?));
    }
    tx.commit().await?;
    Ok(SearchResult {
        groups: groups.into_iter().flatten().filter(|g| !g.hits.is_empty()).collect(),
        open: false,
    })
}

/// «Приход», «Поставщики» и «Места хранения» в меню «Склада» — с правом на приход.
fn sees_receipts(ctx: &Ctx) -> bool {
    ctx.granted.has(Permission::StockProductsView) && sees(ctx, Kind::Receipt)
}

fn sees(ctx: &Ctx, kind: Kind) -> bool {
    let any = |list: &[Permission]| list.iter().any(|p| ctx.granted.has(*p));
    match kind {
        Kind::Receipt => any(&[Permission::StockReceiptDraft, Permission::StockReceiptPost]),
        Kind::Writeoff => any(&[Permission::StockWriteoffDraft, Permission::StockWriteoffPost]),
        Kind::Revalue => any(&[Permission::StockRevalueDraft, Permission::StockRevaluePost]),
        Kind::Inventory => any(&[Permission::StockInventoryCount, Permission::StockInventoryPost]),
        Kind::Sale | Kind::Return => any(&[Permission::SalesReceiptsView]),
        Kind::Order => any(&[Permission::SalesOrdersManage]),
    }
}

fn total(found: Option<i64>) -> usize {
    found.and_then(|n| usize::try_from(n).ok()).unwrap_or(0)
}

/// Группа с «Показать все ›», если найдено больше, чем показано.
fn group(kind: &str, hits: Vec<SearchHit>, found: usize, q: &str) -> SearchGroup {
    let more = (found > hits.len()).then(|| SearchMore {
        list: kind.to_owned(),
        q: q.to_owned(),
    });
    SearchGroup {
        kind: kind.to_owned(),
        hits,
        more: more.into_iter().collect(),
    }
}

/// Штрихкод товара или чека продажи (`99` + номер, ADR-0040).
async fn by_code(conn: &mut PgConnection, ctx: &Ctx, store: Uuid, code: &str) -> AppResult<Option<SearchGroup>> {
    if ctx.granted.has(Permission::StockProductsView)
        && let Some(b) = module_catalog::lookup_barcode(conn, code).await?
    {
        let hits: Vec<SearchHit> = repo::products(conn, store, "", Some(b.product_id), 1)
            .await?
            .into_iter()
            .map(|r| SearchHit {
                sku_id: Some(b.sku_id),
                ..product(r)
            })
            .collect();
        return Ok((!hits.is_empty()).then(|| group("products", hits, 1, code)));
    }
    if code.len() == 12
        && code.starts_with("99")
        && let Some(number) = module_pos::services::check_number_from_code(code)
    {
        let p = Parsed {
            number: Some(number),
            kinds: vec![Kind::Sale],
            ..Parsed::default()
        };
        let g = checks(conn, ctx, store, &p).await?;
        return Ok((!g.hits.is_empty()).then_some(g));
    }
    Ok(None)
}

fn product(r: repo::ProductDb) -> SearchHit {
    SearchHit {
        kind: "product".to_owned(),
        id: r.id,
        name: r.name,
        notes: [Some(r.article), r.product_type]
            .into_iter()
            .flatten()
            .filter(|s| !s.is_empty())
            .collect(),
        sizes: r.sizes,
        qty: Some(i32::try_from(r.qty).unwrap_or(i32::MAX)),
        places: r.places,
        amount: Some(r.sale_price),
        ..SearchHit::default()
    }
}

async fn products(conn: &mut PgConnection, store: Uuid, q: &str) -> AppResult<SearchGroup> {
    let rows = repo::products(conn, store, q, None, LIMIT).await?;
    let found = total(rows.first().map(|r| r.found));
    Ok(group("products", rows.into_iter().map(product).collect(), found, q))
}

fn full_name(first: Option<String>, last: Option<String>) -> String {
    [first, last].into_iter().flatten().collect::<Vec<_>>().join(" ")
}

/// Чеки — по номеру или по слову «чек», «возврат»; одни слова без них ищут товар, а не чек.
async fn checks(conn: &mut PgConnection, ctx: &Ctx, store: Uuid, p: &Parsed) -> AppResult<SearchGroup> {
    let asked: Vec<&str> = p.kinds.iter().filter_map(|k| k.check_kind()).collect();
    let by_number = p.kinds.is_empty() && p.number.is_some() && p.words.is_none();
    if !sees(ctx, Kind::Sale) || (asked.is_empty() && !by_number) {
        return Ok(group("checks", Vec::new(), 0, ""));
    }
    let kinds = if by_number { vec!["sale", "return"] } else { asked };
    let own = match ctx.granted.all(Permission::SalesReceiptsView) {
        true => None,
        false => Some(ctx.user()?),
    };
    let filter = repo::CheckFilter {
        kinds: &kinds,
        number: p.number,
        words: p.words.as_deref(),
        own,
    };
    let rows = repo::checks(conn, store, &filter, LIMIT).await?;
    let found = total(rows.first().map(|r| r.found));
    let hits = rows
        .into_iter()
        .map(|r| SearchHit {
            kind: r.kind,
            id: r.id,
            number: r.number,
            notes: Some(if r.shared {
                i18n::tr("shared-sale").to_owned()
            } else {
                full_name(r.first_name, r.last_name)
            })
            .filter(|n| !n.is_empty())
            .into_iter()
            .collect(),
            amount: Some(r.total),
            at: Some(r.at.to_rfc3339()),
            ..SearchHit::default()
        })
        .collect();
    let q = p.number.map(contracts::numbering::text).unwrap_or_default();
    Ok(group("checks", hits, found, &q))
}

/// Заказы: по номеру, слову «заказ», имени и телефону получателя (замечание 1009).
async fn orders(conn: &mut PgConnection, ctx: &Ctx, store: Uuid, p: &Parsed, long: bool) -> AppResult<SearchGroup> {
    let asked = p.kinds.is_empty() || p.kinds.contains(&Kind::Order);
    if !asked || !sees(ctx, Kind::Order) || (p.number.is_none() && !long) {
        return Ok(group("orders", Vec::new(), 0, ""));
    }
    let filter = repo::OrderFilter {
        number: p.number,
        words: p.words.as_deref(),
        phone: p.phone.as_deref(),
    };
    let rows = repo::orders(conn, store, &filter, LIMIT).await?;
    let found = total(rows.first().map(|r| r.found));
    let hits = rows
        .into_iter()
        .map(|r| SearchHit {
            kind: "order".to_owned(),
            id: r.id,
            number: Some(r.number),
            notes: r.contact_name.into_iter().collect(),
            amount: Some(r.total),
            at: Some(r.created_at.to_rfc3339()),
            status: Some(r.status),
            ..SearchHit::default()
        })
        .collect();
    let q = match (p.number, &p.phone, &p.words) {
        (_, Some(phone), _) => phone.clone(),
        (Some(n), ..) => contracts::numbering::text(n),
        (.., words) => words.clone().unwrap_or_default(),
    };
    Ok(group("orders", hits, found, &q))
}

/// Документы склада: по номеру, виду, поставщику и причине.
async fn documents(conn: &mut PgConnection, ctx: &Ctx, store: Uuid, p: &Parsed, long: bool) -> AppResult<SearchGroup> {
    let mut out = group("documents", Vec::new(), 0, "");
    let types: Vec<&str> = DOCS
        .into_iter()
        .filter(|k| p.kinds.is_empty() || p.kinds.contains(k))
        .filter(|k| sees(ctx, *k))
        .filter_map(Kind::doc_type)
        .collect();
    if types.is_empty() || (p.number.is_none() && !long) || !ctx.granted.has(Permission::StockProductsView) {
        return Ok(out);
    }
    let rows = repo::documents(conn, store, &types, p.number, p.words.as_deref(), LIMIT).await?;
    let q = p
        .number
        .map(contracts::numbering::text)
        .or_else(|| p.words.clone())
        .unwrap_or_default();
    for t in types {
        let shown = rows.iter().take(SHOWN).filter(|r| r.doc_type == t).count();
        if total(rows.iter().find(|r| r.doc_type == t).map(|r| r.found)) > shown {
            out.more.push(SearchMore {
                list: t.to_owned(),
                q: q.clone(),
            });
        }
    }
    out.hits = rows
        .into_iter()
        .take(SHOWN)
        .map(|r| SearchHit {
            kind: r.doc_type,
            id: r.id,
            number: r.number,
            notes: [r.supplier, r.reason].into_iter().flatten().collect(),
            at: Some(r.doc_date.to_string()),
            status: Some(r.status),
            ..SearchHit::default()
        })
        .collect();
    Ok(out)
}

/// Слова запроса есть в полях или номер телефона совпадает. Одно-три числа без букв — не признак человека.
fn person_fits(p: &Parsed, fields: &[Option<&str>], phone: Option<&str>) -> bool {
    if let Some(tail) = &p.phone {
        let digits: String = phone.unwrap_or("").chars().filter(char::is_ascii_digit).collect();
        if digits.contains(tail.as_str()) {
            return true;
        }
    } else if p.digits_only {
        return false;
    }
    matches_words(fields.iter().copied().flatten().collect::<Vec<_>>(), &p.text)
}

/// Запрос для списка: телефон там ищется цифрами подряд.
fn person_query(p: &Parsed) -> &str {
    p.phone.as_deref().unwrap_or(&p.text)
}

async fn suppliers(conn: &mut PgConnection, p: &Parsed) -> AppResult<SearchGroup> {
    let mut rows = module_catalog::suppliers_list(conn).await?;
    // Поля — те же, что в поиске списка «Поставщики».
    rows.retain(|s| {
        let fields = [Some(s.name.as_str()), s.tax_id.as_deref(), s.contact_name.as_deref()];
        person_fits(p, &fields, s.phone.as_deref())
    });
    let found = rows.len();
    let hits = rows
        .into_iter()
        .take(SHOWN)
        .map(|s| SearchHit {
            kind: "supplier".to_owned(),
            id: s.id,
            name: s.name,
            notes: [s.contact_name, s.city].into_iter().flatten().collect(),
            ..SearchHit::default()
        })
        .collect();
    Ok(group("suppliers", hits, found, person_query(p)))
}

async fn places(conn: &mut PgConnection, store: Uuid, p: &Parsed) -> AppResult<SearchGroup> {
    let mut hits = Vec::new();
    // Одни цифры — номер документа, а не место: код места начинается с буквы зоны.
    if !p.digits_only {
        for z in module_catalog::places_list(conn, store).await? {
            for l in z.locations.into_iter().filter(|l| !l.disabled) {
                let fields = [Some(l.code.as_str()), l.description.as_deref()];
                if matches_label(&l.label_code, &p.text) || matches_words(fields.into_iter().flatten(), &p.text) {
                    hits.push(SearchHit {
                        kind: "place".to_owned(),
                        id: l.id,
                        name: l.code,
                        notes: [Some(z.name.clone()), l.description].into_iter().flatten().collect(),
                        ..SearchHit::default()
                    });
                }
            }
        }
    }
    // «A1» — сначала само место, потом A10 и A11.
    let code = fold(&p.text);
    hits.sort_by_key(|h| fold(&h.name) != code);
    let found = hits.len();
    hits.truncate(SHOWN);
    Ok(group("places", hits, found, &p.text))
}

async fn customers(conn: &mut PgConnection, p: &Parsed) -> AppResult<SearchGroup> {
    let mut rows = module_sales::customers::people(conn).await?;
    rows.retain(|c| {
        let fields = [Some(c.first_name.as_str()), c.last_name.as_deref()];
        person_fits(p, &fields, Some(&c.phone))
    });
    let found = rows.len();
    let hits = rows
        .into_iter()
        .take(SHOWN)
        .map(|c| SearchHit {
            kind: "customer".to_owned(),
            id: c.id,
            name: full_name(Some(c.first_name), c.last_name),
            notes: vec![c.phone],
            ..SearchHit::default()
        })
        .collect();
    Ok(group("customers", hits, found, person_query(p)))
}

async fn staff(conn: &mut PgConnection, p: &Parsed) -> AppResult<SearchGroup> {
    let mut rows = repo::employees(conn).await?;
    rows.retain(|u| {
        let fields = [
            Some(u.first_name.as_str()),
            u.last_name.as_deref(),
            u.position.as_deref(),
        ];
        person_fits(p, &fields, u.phone.as_deref())
    });
    let found = rows.len();
    let hits = rows
        .into_iter()
        .take(SHOWN)
        .map(|u| SearchHit {
            kind: "employee".to_owned(),
            id: u.id,
            name: full_name(Some(u.first_name), u.last_name),
            notes: vec![u.position.unwrap_or(u.role)],
            status: u.closed.then(|| "closed".to_owned()),
            ..SearchHit::default()
        })
        .collect();
    Ok(group("staff", hits, found, person_query(p)))
}
