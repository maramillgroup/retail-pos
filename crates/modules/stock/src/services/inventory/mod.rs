//! Инвентаризация (ТЗ §6.4, §7.1; ADR-0052): счёт по местам, сверка и проведение. Числящееся количество и суммы
//! уходят только с правом сверки: тот, кто считает, их не видит.

mod calc;
mod posting;
mod reviews;

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Utc};
use contracts::Permission;
use contracts::api::Confirmation;
use contracts::inventory::{
    DocLink, InventoryAdd, InventoryBlock, InventoryCurrent, InventoryDiff, InventoryFilter, InventoryFound,
    InventoryHandover, InventoryLine, InventoryList, InventoryMoved, InventoryPlace, InventoryRecount,
    InventoryRegrade, InventoryRelease, InventoryRestart, InventoryReview, InventoryRow, InventorySheetRow,
    InventoryStart, InventoryTurn, InventoryView, PlaceRef,
};
use contracts::stock::{PersonRef, QtyByUnit};
use module_core::audit::{self, Action, Confirmed};
use module_core::links;
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

pub(crate) use calc::TillMove;
pub use posting::post;
pub use reviews::{
    confirm as confirm_reviews, list as review_list, of_product as product_reviews, reject as reject_reviews,
};

use super::drafts::{author, here, now_micros};
use super::{opt, parse_date, record};
use crate::repo::documents as docs;
use crate::repo::inventory::{self as r, Count, Doc, Found, ResultRow, Sku};

const MAX_MANUAL: i32 = 9999;

/// Место магазина в порядке зон, стеллажей и полок.
struct Spot {
    id: Uuid,
    code: String,
    label: String,
    disabled: bool,
}

async fn spots(conn: &mut PgConnection, store: Uuid) -> AppResult<Vec<Spot>> {
    Ok(module_catalog::places_list(conn, store)
        .await?
        .into_iter()
        .flat_map(|z| z.locations)
        .map(|l| Spot {
            id: l.id,
            code: l.code,
            label: l.label_code,
            disabled: l.disabled,
        })
        .collect())
}

fn person(first: &Option<String>, last: &Option<String>) -> String {
    author(first.clone(), last.clone())
}

fn by_unit(rows: impl IntoIterator<Item = (String, i32)>) -> Vec<QtyByUnit> {
    let mut out: Vec<QtyByUnit> = Vec::new();
    for (unit_code, qty) in rows {
        match out.iter_mut().find(|x| x.unit_code == unit_code) {
            Some(x) => x.qty += qty,
            None => out.push(QtyByUnit { unit_code, qty }),
        }
    }
    out
}

/// Сверка, расхождения и решения по инвентаризации этого автора (ADR-0137).
fn decides(ctx: &Ctx, author: Option<Uuid>) -> bool {
    crate::services::may(ctx, Permission::StockInventoryPost, author)
}

fn sees_cost(ctx: &Ctx) -> bool {
    ctx.granted.has(Permission::StockInventoryPost) && ctx.granted.has(Permission::StockProductsViewCost)
}

/// Документ своего магазина; `lock` — до конца транзакции.
async fn own(conn: &mut PgConnection, ctx: &Ctx, id: Uuid, lock: bool) -> AppResult<Doc> {
    let store = ctx.device()?.store_id;
    r::doc(conn, id, lock)
        .await?
        .filter(|d| d.store_id == store)
        .ok_or(AppError::NotFound)
}

/// Документ под блокировкой и в нужном статусе.
async fn in_status(conn: &mut PgConnection, ctx: &Ctx, id: Uuid, status: &str) -> AppResult<Doc> {
    let d = own(conn, ctx, id, true).await?;
    if d.status != status {
        return Err(AppError::Conflict(i18n::tr("inventory-state-changed").to_owned()));
    }
    Ok(d)
}

/// То же для действия по праву проводить инвентаризацию.
async fn deciding(conn: &mut PgConnection, ctx: &Ctx, id: Uuid, status: &str) -> AppResult<Doc> {
    let d = in_status(conn, ctx, id, status).await?;
    crate::services::must(ctx, Permission::StockInventoryPost, d.created_by)?;
    Ok(d)
}

fn places_text(d: &Doc, spots: &[Spot], counted: &HashSet<Uuid>) -> String {
    if d.kind == "full" {
        return i18n::tr("inventory-whole").to_owned();
    }
    let codes: Vec<(String, bool)> = spots
        .iter()
        .map(|s| (s.code.clone(), counted.contains(&s.id)))
        .collect();
    calc::places_text(&codes)
}

/// «На проверке» — не статус документа, а проведённая с нерешёнными расхождениями.
const ON_REVIEW: &str = "reviews";

pub async fn list(db: &Db, ctx: &Ctx, f: &InventoryFilter) -> AppResult<InventoryList> {
    let store = ctx.device()?.store_id;
    let date = |v: &Option<String>, what| opt(v.as_deref()).map(|s| parse_date(&s, what)).transpose();
    let filter = r::Filter {
        from: date(&f.from, i18n::tr("period-from"))?,
        to: date(&f.to, i18n::tr("period-to"))?,
        kinds: f.kind.as_slice(),
        users: f.user_id.as_slice(),
    };
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let found = r::list(&mut tx, store, &filter).await?;
    let ids: Vec<Uuid> = found.iter().map(|d| d.id).collect();
    let spots = spots(&mut tx, store).await?;
    let done = r::latest(&mut tx, &ids).await?;
    let open = r::open_counts(&mut tx, &ids).await?;
    let count_ids: Vec<Uuid> = done.iter().map(|c| c.id).collect();
    let qty = r::count_qty(&mut tx, &count_ids).await?;
    let results = if ctx.granted.has(Permission::StockInventoryPost) {
        r::results(&mut tx, &ids).await?
    } else {
        Vec::new()
    };
    let reviews = if ctx.granted.has(Permission::StockInventoryPost) {
        r::open_reviews(&mut tx, store, None).await?
    } else {
        Vec::new()
    };
    let authors = r::people(&mut tx, store).await?;
    tx.commit().await?;

    let see_cost = sees_cost(ctx);
    let active = spots.iter().filter(|s| !s.disabled).count();
    let q = opt(f.q.as_deref()).map(|s| s.to_lowercase());
    let mut rows = Vec::new();
    for d in &found {
        let mine: Vec<&Count> = done.iter().filter(|c| c.document_id == d.id).collect();
        let going: Vec<&Count> = open.iter().filter(|c| c.document_id == d.id).collect();
        let places: HashSet<Uuid> = mine.iter().chain(&going).map(|c| c.location_id).collect();
        if !f.location_id.any(|l| places.contains(l)) {
            continue;
        }
        let decides = decides(ctx, d.created_by);
        let reviews_open = reviews.iter().filter(|x| decides && x.document_id == d.id).count();
        if !f.status.any(|s| *s == d.status || (s == ON_REVIEW && reviews_open > 0)) {
            continue;
        }
        // Отклонённое расхождением не считается: ни в суммах, ни в фильтре.
        let res: Vec<&ResultRow> = results
            .iter()
            .filter(|x| decides && x.document_id == d.id && !x.rejected)
            .collect();
        let has = |kind: &str| res.iter().any(|x| x.kind == kind);
        let fits = f.diff.any(|kind| match kind.as_str() {
            "none" => d.status == "posted" && !res.iter().any(|x| x.kind != "moved"),
            kind => has(kind),
        });
        let text = places_text(d, &spots, &places);
        let who = person(&d.first_name, &d.last_name);
        if !fits {
            continue;
        }
        if let Some(q) = &q {
            let asked = contracts::numbering::parse(q);
            let hit = asked.is_some_and(|n| contracts::numbering::matches(d.number, n))
                || text.to_lowercase().contains(q)
                || who.to_lowercase().contains(q)
                || mine.iter().chain(&going).any(|c| {
                    c.code.to_lowercase() == *q || person(&c.first_name, &c.last_name).to_lowercase().contains(q)
                });
            if !hit {
                continue;
            }
        }
        let sum = |kind: &str| -> Option<i64> {
            (see_cost && decides && d.status == "posted")
                .then(|| res.iter().filter(|x| x.kind == kind).map(|x| x.cost_diff).sum())
        };
        let places_total = if d.kind == "full" && d.status != "posted" {
            active
        } else {
            places.len()
        };
        rows.push(InventoryRow {
            id: d.id,
            decides,
            number: d.number,
            kind: d.kind.clone(),
            status: d.status.clone(),
            created_at: d.created_at.to_rfc3339(),
            posted_at: d.posted_at.map(|t| t.to_rfc3339()),
            places: text,
            places_done: len32(mine.len()),
            places_total: len32(places_total),
            qty: by_unit(
                qty.iter()
                    .filter(|(c, _, _)| mine.iter().any(|m| m.id == *c))
                    .map(|(_, u, n)| (u.clone(), *n)),
            ),
            has_shortage: has("shortage"),
            has_surplus: has("surplus"),
            shortage: sum("shortage"),
            surplus: sum("surplus"),
            regrade: by_unit(
                res.iter()
                    .filter(|x| x.kind == "regrade" && x.qty_diff > 0)
                    .map(|x| (x.unit_code.clone(), x.qty_diff)),
            ),
            reviews_open: len32(reviews_open),
            author: who,
            comment: d.comment.clone(),
        });
    }
    Ok(InventoryList {
        count: len32(rows.len()),
        shortage: see_cost.then(|| rows.iter().filter_map(|x| x.shortage).sum()),
        rows,
        places: spots.into_iter().map(|s| PlaceRef { id: s.id, code: s.code }).collect(),
        authors: authors
            .into_iter()
            .map(|(id, first, last)| PersonRef {
                id,
                name: author(Some(first), last),
            })
            .collect(),
        reviews: len32(reviews.len()),
    })
}

fn len32(n: usize) -> i32 {
    i32::try_from(n).unwrap_or(i32::MAX)
}

pub async fn view(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<InventoryView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

async fn view_in(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<InventoryView> {
    let d = own(conn, ctx, id, false).await?;
    let spots = spots(conn, d.store_id).await?;
    let done = r::latest(conn, &[id]).await?;
    let open = r::open_counts(conn, &[id]).await?;
    let released = r::released(conn, id).await?;
    let ids: Vec<Uuid> = done.iter().chain(&open).chain(&released).map(|c| c.id).collect();
    let qty = r::count_qty(conn, &ids).await?;
    let qty_of = |count: Uuid| {
        by_unit(
            qty.iter()
                .filter(|(c, _, _)| *c == count)
                .map(|(_, u, n)| (u.clone(), *n)),
        )
    };
    let counting = d.status == "counting";
    let counter = match counting {
        true => r::counter(conn, id, ctx.device()?.device_id, ctx.user()?).await?,
        false => None,
    };
    let mine = counter
        .as_ref()
        .and_then(|c| open.iter().find(|o| o.counted_by == c.user_id));

    let mut places = Vec::new();
    for s in &spots {
        let ready = done.iter().find(|c| c.location_id == s.id);
        let going = open.iter().find(|c| c.location_id == s.id);
        let (state, count) = match (going, ready) {
            (Some(o), _) if mine.is_some_and(|m| m.id == o.id) => ("current", Some(o)),
            (Some(o), _) => ("busy", Some(o)),
            (None, Some(c)) => ("done", Some(c)),
            (None, None) if d.kind == "full" && !s.disabled && d.status != "posted" => ("todo", None),
            // Освобождённое место частичной ждёт следующего сотрудника.
            (None, None) if counting && released.iter().any(|c| c.location_id == s.id) => ("todo", None),
            (None, None) => continue,
        };
        places.push(InventoryPlace {
            location_id: s.id,
            code: s.code.clone(),
            state: state.to_owned(),
            qty: count.map(|c| qty_of(c.id)).unwrap_or_default(),
            by: count.map(|c| person(&c.first_name, &c.last_name)),
            by_id: count.map(|c| c.counted_by),
        });
    }
    let bosses: Vec<Uuid> = released.iter().filter_map(|c| c.released_by).collect();
    let bosses = r::names(conn, &bosses).await?;
    let decides = decides(ctx, d.created_by);
    let turn = |c: &Count| InventoryTurn {
        name: person(&c.first_name, &c.last_name),
        from: c.started_at.to_rfc3339(),
        to: c.finished_at.map(|t| t.to_rfc3339()),
        released: c.released_by.is_some(),
        released_by: c
            .released_by
            .and_then(|u| bosses.get(&u))
            .map(|(first, last)| person(first, last)),
        qty: decides.then(|| qty_of(c.id)),
    };
    let handovers = spots
        .iter()
        .filter(|s| released.iter().any(|c| c.location_id == s.id))
        .map(|s| InventoryHandover {
            location_id: s.id,
            code: s.code.clone(),
            turns: released
                .iter()
                .chain(&done)
                .chain(&open)
                .filter(|c| c.location_id == s.id)
                .map(turn)
                .collect(),
        })
        .collect();
    let current = match mine {
        Some(m) => Some(current(conn, d.store_id, m, qty_of(m.id)).await?),
        None => None,
    };
    let review = match d.status.as_str() {
        _ if !decides => None,
        "review" => Some(review_now(conn, ctx, &d, &spots).await?),
        "posted" => {
            let rows = r::results(conn, &[id]).await?;
            let mut skus: Vec<Uuid> = rows.iter().map(|x| x.sku_id).collect();
            skus.extend(rows.iter().filter_map(|x| x.pair_sku_id));
            let infos = by_sku(r::skus(conn, d.store_id, &skus).await?);
            Some(review_view(ctx, &rows, &HashMap::new(), &[], &infos, &spots))
        }
        _ => None,
    };
    let (reviews_open, reviews_due) = if decides && d.status == "posted" {
        r::reviews_of(conn, id).await?
    } else {
        (0, None)
    };
    let writeoffs = if decides {
        r::children(conn, id).await?
    } else {
        Vec::new()
    };
    let counted: HashSet<Uuid> = places
        .iter()
        .filter(|p| p.state != "todo")
        .map(|p| p.location_id)
        .collect();
    let total = by_unit(
        qty.iter()
            .filter(|(c, _, _)| done.iter().any(|x| x.id == *c))
            .map(|(_, u, n)| (u.clone(), *n)),
    );
    let others = links::also_here(conn, id, ctx.device()?.device_id).await?;
    Ok(InventoryView {
        id,
        decides,
        elsewhere: None,
        others,
        number: d.number,
        created_at: d.created_at.to_rfc3339(),
        started_at: done.iter().map(|c| c.started_at).min().map(|t| t.to_rfc3339()),
        finished_at: done.iter().filter_map(|c| c.finished_at).max().map(|t| t.to_rfc3339()),
        posted_at: d.posted_at.map(|t| t.to_rfc3339()),
        author: person(&d.first_name, &d.last_name),
        places_text: places_text(&d, &spots, &counted),
        places_done: len32(done.len()),
        places_total: len32(places.len()),
        places,
        handovers,
        qty: total,
        counter: counter.map(|c| PersonRef {
            id: c.user_id,
            name: person(&c.first_name, &c.last_name),
        }),
        current,
        review,
        writeoffs: writeoffs
            .into_iter()
            .map(|(id, number)| DocLink { id, number })
            .collect(),
        reviews_open,
        reviews_due: reviews_due.map(|t| t.to_rfc3339()),
        kind: d.kind,
        status: d.status,
    })
}

async fn current(conn: &mut PgConnection, store: Uuid, c: &Count, qty: Vec<QtyByUnit>) -> AppResult<InventoryCurrent> {
    let found = r::found(&mut *conn, &[c.id]).await?;
    let ids: Vec<Uuid> = found.iter().map(|f| f.sku_id).collect();
    let infos = by_sku(r::skus(&mut *conn, store, &ids).await?);
    Ok(InventoryCurrent {
        location_id: c.location_id,
        location_code: c.code.clone(),
        also_in: r::counted_elsewhere(conn, c.document_id, c.location_id).await?,
        last_sku: found.first().map(|f| f.sku_id),
        lines: found
            .iter()
            .filter_map(|f| infos.get(&f.sku_id).map(|i| (f, i)))
            .map(|(f, i)| InventoryLine {
                sku_id: f.sku_id,
                product_id: i.product_id,
                name: i.name.clone(),
                article: i.article.clone(),
                size_label: i.size_label.clone(),
                unit_code: i.unit_code.clone(),
                qty: f.qty,
                manual: f.manual,
            })
            .collect(),
        qty,
    })
}

fn by_sku(rows: Vec<Sku>) -> HashMap<Uuid, Sku> {
    rows.into_iter().map(|s| (s.sku_id, s)).collect()
}

/// Всё, что нужно сверке: посчитанное, остатки на момент «Место готово» и готовый план.
struct Data {
    counts: Vec<Count>,
    /// Размеры в порядке названия и размерной сетки.
    skus: Vec<Sku>,
    found: Vec<Found>,
    plan: calc::Plan,
}

async fn load(conn: &mut PgConnection, d: &Doc) -> AppResult<Data> {
    let counts = r::latest(conn, &[d.id]).await?;
    let ids: Vec<Uuid> = counts.iter().map(|c| c.id).collect();
    let found = r::found(conn, &ids).await?;
    let places: Vec<calc::Place> = counts
        .iter()
        .filter_map(|c| {
            c.finished_at.map(|at| calc::Place {
                id: c.location_id,
                code: c.code.clone(),
                started: c.started_at,
                at,
            })
        })
        .collect();
    let full = d.kind == "full";
    let place_ids: Vec<Uuid> = places.iter().map(|p| p.id).collect();
    let mut wanted: HashSet<Uuid> = found.iter().map(|f| f.sku_id).collect();
    wanted.extend(
        r::stocked(conn, d.store_id, (!full).then_some(place_ids.as_slice()))
            .await?
            .iter()
            .map(|s| s.sku_id),
    );
    let wanted: Vec<Uuid> = wanted.into_iter().collect();
    let skus = r::skus(conn, d.store_id, &wanted).await?;
    let at: HashMap<Uuid, Uuid> = counts.iter().map(|c| (c.id, c.location_id)).collect();
    let items: Vec<calc::Item> = skus
        .iter()
        .map(|s| calc::Item {
            sku: s.sku_id,
            product: s.product_id,
            sort: s.sort,
            main: s.main_id,
            balance: s.qty,
            found: found
                .iter()
                .filter(|f| f.sku_id == s.sku_id)
                .filter_map(|f| at.get(&f.count_id).map(|l| (*l, f.qty)))
                .collect(),
        })
        .collect();
    let moments: Vec<(Uuid, DateTime<Utc>)> = items
        .iter()
        .filter_map(|i| calc::moment(i, &places).map(|t| (i.sku, t)))
        .collect();
    let book = r::book_at(conn, d.store_id, &moments).await?;
    let off = r::regrade_off(conn, d.id).await?;
    let till = match places.iter().map(|p| p.started).min() {
        Some(since) => r::till_moves(conn, d.store_id, since).await?,
        None => HashMap::new(),
    };
    let plan = calc::plan(&calc::Input {
        full,
        places: &places,
        items: &items,
        book: &book,
        off: &off,
        till: &till,
    });
    Ok(Data {
        counts,
        skus,
        found,
        plan,
    })
}

/// Строки расхождений: пересортица — две строки подряд, затем недостача и излишек размера; в конце — перемещения.
fn result_rows(doc: Uuid, data: &Data, costs: &posting::Costs) -> Vec<ResultRow> {
    let checked: HashMap<Uuid, &calc::Checked> = data.plan.checked.iter().map(|c| (c.sku, c)).collect();
    let row = |kind: &str, sku: Uuid, qty: i32, cost: i64, pair: Option<Uuid>| {
        let c = checked.get(&sku);
        ResultRow {
            document_id: doc,
            sku_id: sku,
            pair_sku_id: pair,
            kind: kind.to_owned(),
            qty_book: c.map_or(0, |c| c.book),
            qty_fact: c.map_or(0, |c| c.fact),
            qty_diff: qty,
            cost_diff: cost,
            location_book: c.and_then(|c| c.main),
            location_fact: c.and_then(|c| c.target),
            unit_code: String::new(),
            rejected: false,
        }
    };
    let cost = |m: &HashMap<Uuid, i64>, sku: Uuid| m.get(&sku).copied().unwrap_or(0);
    let mut out = Vec::new();
    for s in &data.skus {
        let id = s.sku_id;
        for x in data.plan.regrades.iter().filter(|x| x.from == id) {
            out.push(row("regrade", x.from, -x.qty, 0, Some(x.to)));
            out.push(row("regrade", x.to, x.qty, 0, Some(x.from)));
        }
        for (_, q) in data.plan.shortages.iter().filter(|x| x.0 == id) {
            out.push(row("shortage", id, -q, -cost(&costs.shortage, id), None));
        }
        for (_, q) in data.plan.surpluses.iter().filter(|x| x.0 == id) {
            out.push(row("surplus", id, *q, cost(&costs.surplus, id), None));
        }
    }
    for (sku, from, to) in &data.plan.moved {
        out.push(ResultRow {
            location_book: *from,
            location_fact: Some(*to),
            ..row("moved", *sku, 0, 0, None)
        });
    }
    out
}

async fn review_now(conn: &mut PgConnection, ctx: &Ctx, d: &Doc, spots: &[Spot]) -> AppResult<InventoryReview> {
    let data = load(conn, d).await?;
    let costs = posting::simulate(conn, ctx, d, &data).await?;
    let rows = result_rows(d.id, &data, &costs);
    let mut off = HashMap::new();
    for x in &data.plan.regrades_off {
        off.entry(x.from).or_insert(x.to);
        off.entry(x.to).or_insert(x.from);
    }
    let suggest: Vec<(Uuid, Option<Uuid>, Option<Uuid>)> = data
        .plan
        .checked
        .iter()
        .filter(|c| c.suggest)
        .map(|c| (c.sku, c.main, c.target))
        .collect();
    let infos = by_sku(data.skus);
    let mut view = review_view(ctx, &rows, &off, &suggest, &infos, spots);
    for x in &mut view.rows {
        x.sold = data.plan.sold.contains(&x.sku_id);
    }
    Ok(view)
}

fn review_view(
    ctx: &Ctx,
    rows: &[ResultRow],
    off: &HashMap<Uuid, Uuid>,
    suggest: &[(Uuid, Option<Uuid>, Option<Uuid>)],
    infos: &HashMap<Uuid, Sku>,
    spots: &[Spot],
) -> InventoryReview {
    let see_cost = sees_cost(ctx);
    let code = |id: Option<Uuid>| {
        id.and_then(|id| spots.iter().find(|s| s.id == id))
            .map(|s| s.code.clone())
    };
    let size = |id: Option<Uuid>| id.and_then(|id| infos.get(&id)).and_then(|i| i.size_label.clone());
    let qty = |kind: &str| {
        by_unit(
            rows.iter()
                .filter(|x| !x.rejected && x.kind == kind && (kind != "regrade" || x.qty_diff > 0))
                .filter_map(|x| infos.get(&x.sku_id).map(|i| (i.unit_code.clone(), x.qty_diff.abs()))),
        )
    };
    let sum = |kind: &str| {
        see_cost.then(|| {
            rows.iter()
                .filter(|x| !x.rejected && x.kind == kind)
                .map(|x| x.cost_diff)
                .sum::<i64>()
        })
    };
    let moved = |sku: Uuid, from: Option<Uuid>, to: Option<Uuid>| {
        infos.get(&sku).map(|i| InventoryMoved {
            sku_id: sku,
            product_id: i.product_id,
            name: i.name.clone(),
            size_label: i.size_label.clone(),
            unit_code: i.unit_code.clone(),
            from_id: from,
            from: code(from),
            to: code(to).unwrap_or_default(),
        })
    };
    InventoryReview {
        shortage_qty: qty("shortage"),
        surplus_qty: qty("surplus"),
        regrade_qty: qty("regrade"),
        shortage: sum("shortage"),
        surplus: sum("surplus"),
        moved: rows
            .iter()
            .filter(|x| x.kind == "moved")
            .filter_map(|x| moved(x.sku_id, x.location_book, x.location_fact))
            .collect(),
        suggest: suggest
            .iter()
            .filter_map(|(s, from, to)| moved(*s, *from, *to))
            .collect(),
        rows: rows
            .iter()
            .filter(|x| x.kind != "moved")
            .filter_map(|x| infos.get(&x.sku_id).map(|i| (x, i)))
            .map(|(x, i)| {
                let removed = if x.kind == "regrade" {
                    None
                } else {
                    off.get(&x.sku_id).copied()
                };
                let pair = x.pair_sku_id.or(removed);
                InventoryDiff {
                    kind: x.kind.clone(),
                    sku_id: x.sku_id,
                    product_id: i.product_id,
                    name: i.name.clone(),
                    article: i.article.clone(),
                    size_label: i.size_label.clone(),
                    unit_code: i.unit_code.clone(),
                    place_code: code(x.location_fact.or(x.location_book)),
                    qty_book: x.qty_book,
                    qty_fact: x.qty_fact,
                    qty_diff: x.qty_diff,
                    cost_diff: see_cost.then_some(x.cost_diff),
                    pair_sku_id: pair,
                    pair_size: size(pair),
                    regrade_off: removed.is_some(),
                    rejected: x.rejected,
                    sold: false,
                }
            })
            .collect(),
    }
}

/// Полная идёт одна: пока она начата, другую начать нельзя, а она сама ждёт окончания частичных.
async fn blocker(
    conn: &mut PgConnection,
    store: Uuid,
    except: Option<Uuid>,
    kind: &str,
) -> AppResult<Option<InventoryBlock>> {
    let running = r::running(conn, store, except).await?;
    let block = |message: String, id: Uuid, number: i32| InventoryBlock {
        message,
        document: Some(DocLink { id, number }),
    };
    if let Some((id, n, _)) = running.iter().find(|(_, _, k)| k.as_deref() == Some("full")) {
        let text = i18n::t!("inventory-full-running", n = contracts::numbering::text(*n));
        return Ok(Some(block(text, *id, *n)));
    }
    if let Some(n) = links::full_elsewhere(conn, store).await? {
        return Ok(Some(InventoryBlock {
            message: i18n::t!("inventory-full-elsewhere", n = contracts::numbering::text(n)),
            document: None,
        }));
    }
    if let (Some((id, n, _)), "full") = (running.first(), kind) {
        let text = i18n::t!("inventory-other-running", n = contracts::numbering::text(*n));
        return Ok(Some(block(text, *id, *n)));
    }
    Ok(None)
}

async fn check_running(conn: &mut PgConnection, store: Uuid, except: Option<Uuid>, kind: &str) -> AppResult<()> {
    r::lock_store(conn, store).await?;
    if let Some(b) = blocker(conn, store, except, kind).await? {
        return Err(AppError::Conflict(b.message));
    }
    if spots(conn, store).await?.iter().all(|s| s.disabled) {
        return Err(AppError::Validation(i18n::tr("inventory-no-places").to_owned()));
    }
    Ok(())
}

/// Можно ли начать счёт сейчас: программа спрашивает до бейджа и PIN-кода (замечание 480). Сам запрет проверяется при
/// начале ещё раз.
pub async fn can_start(db: &Db, ctx: &Ctx, kind: &str, except: Option<Uuid>) -> AppResult<Option<InventoryBlock>> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let found = match blocker(&mut tx, store, except, kind).await? {
        None if kind == "full" && stops_sales(&mut tx).await? && links::cut_off(&mut tx, store).await? => {
            Some(InventoryBlock {
                message: i18n::tr("inventory-offline-here").to_owned(),
                document: None,
            })
        }
        found => found,
    };
    tx.commit().await?;
    Ok(found)
}

/// «Продажи при полной инвентаризации» — «остановлены» (ADR-0147). По умолчанию касса продаёт.
pub(crate) async fn stops_sales(conn: &mut PgConnection) -> AppResult<bool> {
    Ok(module_core::settings::inventory(conn).await?.stop_sales)
}

/// Продажи останавливаются — полную не начать, пока касса без связи: она не узнает, что продажи остановлены (ADR-0062). Владелец начинает и без
/// неё — тогда возвращается отметка для документа. Компьютер в магазине один — связь не нужна.
async fn check_registers(
    conn: &mut PgConnection,
    ctx: &Ctx,
    store: Uuid,
    force: bool,
    by: Confirmed,
) -> AppResult<Option<String>> {
    if !stops_sales(conn).await? {
        return Ok(None);
    }
    if links::cut_off(conn, store).await? {
        return Err(AppError::Conflict(i18n::tr("inventory-offline-here").to_owned()));
    }
    let silent = links::silent_registers(conn, store).await?;
    if silent.is_empty() {
        return Ok(None);
    }
    let names: Vec<String> = silent.into_iter().map(|(name, _)| format!("«{name}»")).collect();
    let names = names.join(", ");
    // Обход кассы без связи — всегда с бейджем или PIN-кодом, даже если счёт начинают без подтверждения (ADR-0062).
    if force && by != Confirmed::None && module_auth::is_owner(conn, ctx.user()?).await? {
        return Ok(Some(i18n::t!("inventory-audit-forced", names = names)));
    }
    Err(AppError::RegistersOffline(i18n::t!(
        "inventory-registers-offline",
        names = names
    )))
}

pub async fn create(db: &Db, ctx: &Ctx, input: &InventoryStart) -> AppResult<InventoryView> {
    let store = ctx.device()?.store_id;
    let by = ctx.user()?;
    if !matches!(input.kind.as_str(), "full" | "partial") {
        return Err(AppError::Validation(i18n::tr("inventory-kind-unknown").to_owned()));
    }
    let confirmed = starting(db, ctx, input.force, input.confirmation.as_ref()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    check_running(&mut tx, store, None, &input.kind).await?;
    let mark = match input.kind.as_str() {
        "full" => check_registers(&mut tx, ctx, store, input.force, confirmed).await?,
        _ => None,
    };
    let id = Uuid::now_v7();
    let number = docs::next_number(&mut tx, ctx.tenant_id, store, "inventory").await?;
    let currency = module_core::tenants::currency(&mut tx, ctx.tenant_id).await?;
    let doc_date = r::today(&mut tx, ctx.tenant_id).await?;
    docs::insert(
        &mut tx,
        docs::DocInsert {
            id,
            tenant_id: ctx.tenant_id,
            store_id: store,
            doc_type: "inventory",
            number: Some(number),
            doc_date,
            currency: &currency,
            by,
        },
    )
    .await?;
    r::set_kind(&mut tx, id, &input.kind).await?;
    r::set_status(&mut tx, id, "counting", by).await?;
    starter_counts(&mut tx, ctx, id, confirmed).await?;
    record(
        &mut tx,
        ctx,
        id,
        Action::Create,
        confirmed,
        serde_json::json!({ "doc_type": "inventory", "kind": input.kind, "number": number }),
        mark.as_deref(),
    )
    .await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Начать счёт — без PIN-кода: остатки ещё не меняются (ADR-0119). Код нужен, только чтобы обойти кассу без связи.
async fn starting(db: &Db, ctx: &Ctx, force: bool, c: Option<&Confirmation>) -> AppResult<Confirmed> {
    if !ctx.granted.has(Permission::StockInventoryPost) {
        return Err(AppError::Forbidden);
    }
    if !force {
        return Ok(Confirmed::None);
    }
    by_owner(db, ctx, c).await
}

/// Обойти кассу без связи может только владелец, со своим бейджем или PIN-кодом (ADR-0062).
async fn by_owner(db: &Db, ctx: &Ctx, c: Option<&Confirmation>) -> AppResult<Confirmed> {
    module_auth::confirm_by_owner(db, ctx, c, i18n::tr("inventory-force-owner"))
        .await
        .map(|who| who.by)
}

async fn confirmed(db: &Db, ctx: &Ctx, c: Option<&Confirmation>) -> AppResult<Confirmed> {
    module_auth::confirm(db, ctx, Permission::StockInventoryPost, c, Utc::now()).await
}

/// Начать заново отменённый счёт.
pub async fn start(db: &Db, ctx: &Ctx, id: Uuid, input: &InventoryRestart, anyway: bool) -> AppResult<InventoryView> {
    let by = starting(db, ctx, input.force, input.confirmation.as_ref()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let d = deciding(&mut tx, ctx, id, "draft").await?;
    here(&mut tx, ctx, id, anyway).await?;
    check_running(&mut tx, d.store_id, Some(id), &d.kind).await?;
    let mark = match d.kind.as_str() {
        "full" => check_registers(&mut tx, ctx, d.store_id, input.force, by).await?,
        _ => None,
    };
    r::set_status(&mut tx, id, "counting", ctx.user()?).await?;
    starter_counts(&mut tx, ctx, id, by).await?;
    note(
        &mut tx,
        ctx,
        id,
        by,
        mark.as_deref().unwrap_or(i18n::tr("inventory-audit-started")),
        serde_json::json!({ "event": "count_start" }),
    )
    .await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Запись в историю документа; с комментарием она не склеивается с соседними.
async fn note(
    conn: &mut PgConnection,
    ctx: &Ctx,
    id: Uuid,
    by: Confirmed,
    text: &str,
    detail: serde_json::Value,
) -> AppResult<()> {
    let text: String = text.chars().take(500).collect();
    record(
        conn,
        ctx,
        id,
        Action::Update,
        by,
        super::joined(serde_json::json!({ "doc_type": "inventory" }), detail),
        Some(&text),
    )
    .await
}

/// Ход подсчёта — в «Склад › История» (ADR-0135); в истории самого документа его нет, строк было бы слишком много.
async fn step(conn: &mut PgConnection, ctx: &Ctx, id: Uuid, by: Confirmed, detail: serde_json::Value) -> AppResult<()> {
    let diff = super::joined(serde_json::json!({ "doc_type": "inventory" }), detail);
    record(conn, ctx, id, Action::Update, by, diff, None).await
}

/// «Ботильоны замша · 38» для записи журнала.
async fn goods_of(conn: &mut PgConnection, sku: Uuid) -> AppResult<String> {
    Ok(module_catalog::sku_infos(conn, &[sku])
        .await?
        .first()
        .map(|i| super::goods_name(&i.name, i.size_label.as_deref()))
        .unwrap_or_default())
}

async fn on_place(conn: &mut PgConnection, count: Uuid, sku: Uuid) -> AppResult<i32> {
    Ok(r::found(conn, &[count])
        .await?
        .iter()
        .find(|f| f.sku_id == sku)
        .map_or(0, |f| f.qty))
}

/// Товар на месте изменён вручную: было и стало.
async fn manual(conn: &mut PgConnection, ctx: &Ctx, id: Uuid, count: &Count, sku: Uuid, was: i32) -> AppResult<()> {
    let now = on_place(conn, count.id, sku).await?;
    let goods = goods_of(conn, sku).await?;
    let changes: Vec<audit::Change> = audit::Change::new("qty", Some(was.to_string()), Some(now.to_string()))
        .map(|c| c.of(&goods))
        .into_iter()
        .collect();
    let detail = serde_json::json!({ "event": "manual", "place": count.code, "changes": changes });
    step(conn, ctx, id, Confirmed::None, detail).await
}

/// «Отменить счёт»: посчитанное стирается, документ — снова черновик.
pub async fn cancel(db: &Db, ctx: &Ctx, id: Uuid, c: Option<&Confirmation>, anyway: bool) -> AppResult<InventoryView> {
    let by = confirmed(db, ctx, c).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let d = own(&mut tx, ctx, id, true).await?;
    crate::services::must(ctx, Permission::StockInventoryPost, d.created_by)?;
    if !matches!(d.status.as_str(), "counting" | "review") {
        return Err(AppError::Conflict(i18n::tr("inventory-state-changed").to_owned()));
    }
    here(&mut tx, ctx, id, anyway).await?;
    r::clear(&mut tx, id).await?;
    r::set_status(&mut tx, id, "draft", ctx.user()?).await?;
    note(
        &mut tx,
        ctx,
        id,
        by,
        i18n::tr("inventory-audit-cancelled"),
        serde_json::json!({ "event": "count_cancel" }),
    )
    .await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

pub async fn delete(db: &Db, ctx: &Ctx, id: Uuid, anyway: bool) -> AppResult<()> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let d = deciding(&mut tx, ctx, id, "draft").await?;
    here(&mut tx, ctx, id, anyway).await?;
    record(
        &mut tx,
        ctx,
        id,
        Action::Delete,
        Confirmed::None,
        serde_json::json!({ "doc_type": "inventory", "number": d.number }),
        None,
    )
    .await?;
    docs::delete(&mut tx, id).await?;
    tx.commit().await?;
    Ok(())
}

/// Кто начал счёт, тот на этом компьютере и считает: он только что подтвердил себя, второй раз не спрашивают
/// (замечание 450). Нет права считать — ответственного за подсчёт выбирают отдельно.
async fn starter_counts(conn: &mut PgConnection, ctx: &Ctx, id: Uuid, by: Confirmed) -> AppResult<()> {
    if !ctx.granted.has(Permission::StockInventoryCount) {
        return Ok(());
    }
    let (user, device) = (ctx.user()?, ctx.device()?.device_id);
    r::set_counter(conn, ctx.tenant_id, id, device, user, user, by.as_str(), now_micros()).await
}

/// Кто считает на этом компьютере: бейдж или PIN-код. Действует, пока в программе тот же сотрудник (замечание 471).
pub async fn counter(db: &Db, ctx: &Ctx, id: Uuid, c: Option<&Confirmation>) -> AppResult<InventoryView> {
    let who = module_auth::confirm_by_any(db, ctx, Permission::StockInventoryCount, c, Utc::now()).await?;
    let device = ctx.device()?.device_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    in_status(&mut tx, ctx, id, "counting").await?;
    let was = r::last_counter(&mut tx, id, device).await?;
    r::set_counter(
        &mut tx,
        ctx.tenant_id,
        id,
        device,
        ctx.user()?,
        who.user_id,
        who.by.as_str(),
        now_micros(),
    )
    .await?;
    if was.as_ref().map(|w| w.user_id) != Some(who.user_id) {
        let now = r::last_counter(&mut tx, id, device).await?;
        let name = |c: Option<r::Counter>| c.map(|c| person(&c.first_name, &c.last_name));
        let change = audit::Change::new("counter", name(was), name(now));
        let detail =
            serde_json::json!({ "event": "counter", "changes": change.as_slice(), "approved_by": who.user_id });
        step(&mut tx, ctx, id, who.by, detail).await?;
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

async fn need_counter(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<r::Counter> {
    r::counter(conn, id, ctx.device()?.device_id, ctx.user()?)
        .await?
        .ok_or_else(|| AppError::Validation(i18n::tr("inventory-badge-first").to_owned()))
}

/// Место, которое считают на этом компьютере.
async fn need_current(conn: &mut PgConnection, ctx: &Ctx, id: Uuid) -> AppResult<Count> {
    let who = need_counter(conn, ctx, id).await?;
    r::open_counts(conn, &[id])
        .await?
        .into_iter()
        .find(|c| c.counted_by == who.user_id)
        .ok_or_else(|| AppError::Validation(i18n::tr("inventory-place-first").to_owned()))
}

async fn open_place(conn: &mut PgConnection, ctx: &Ctx, d: &Doc, location: Uuid) -> AppResult<()> {
    let who = need_counter(conn, ctx, d.id).await?;
    let all = spots(conn, d.store_id).await?;
    let spot = all
        .iter()
        .find(|s| s.id == location)
        .ok_or_else(|| AppError::Validation(i18n::tr("location-not-found").to_owned()))?;
    if spot.disabled {
        return Err(AppError::Validation(i18n::tr("location-unused-choose").to_owned()));
    }
    let busy = |name: String| AppError::Conflict(i18n::t!("inventory-place-busy", place = spot.code, name = name));
    if let Some(o) = r::open_at(conn, location).await? {
        if o.document_id == d.id && o.counted_by == who.user_id {
            return Ok(());
        }
        return Err(busy(person(&o.first_name, &o.last_name)));
    }
    // Своё начатое место: пустое — закрывается само, с товаром — сначала «Место готово».
    for o in r::open_counts(conn, &[d.id]).await? {
        if o.counted_by != who.user_id {
            continue;
        }
        if !r::found(conn, &[o.id]).await?.is_empty() {
            return Err(AppError::Validation(i18n::t!("inventory-finish-place", place = o.code)));
        }
        r::delete_count(conn, o.id).await?;
    }
    let started = r::insert_count(
        conn,
        r::CountInsert {
            tenant_id: ctx.tenant_id,
            document_id: d.id,
            location_id: location,
            counted_by: who.user_id,
            confirmed_by: &who.confirmed_by,
            at: now_micros(),
            voided: false,
        },
    )
    .await?;
    if !started {
        return Err(busy(String::new()));
    }
    let detail = serde_json::json!({ "event": "place", "place": spot.code });
    step(conn, ctx, d.id, Confirmed::None, detail).await
}

/// `keep` — «Исправить» посчитанное: новый счёт начинается с прежнего. Прежний действует, пока новый не закончен.
pub async fn place(db: &Db, ctx: &Ctx, id: Uuid, location: Uuid, keep: bool) -> AppResult<InventoryView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let d = in_status(&mut tx, ctx, id, "counting").await?;
    open_place(&mut tx, ctx, &d, location).await?;
    if keep {
        let count = need_current(&mut tx, ctx, id).await?;
        let last = r::latest(&mut tx, &[id])
            .await?
            .into_iter()
            .find(|c| c.location_id == location);
        // Своё начатое место с товаром уже исправляют — второй раз прежний счёт не добавляется.
        if let Some(last) = last
            && r::found(&mut tx, &[count.id]).await?.is_empty()
        {
            r::copy_scans(&mut tx, last.id, count.id).await?;
        }
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// «Очистить» места: посчитанное не учитывается, место снова «не начато». Место, которое считает другой сотрудник,
/// очистить нельзя — его освобождают (`release`).
pub async fn clear_places(db: &Db, ctx: &Ctx, id: Uuid, places: &[Uuid]) -> AppResult<InventoryView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    in_status(&mut tx, ctx, id, "counting").await?;
    let who = need_counter(&mut tx, ctx, id).await?;
    let mut codes: Vec<String> = Vec::new();
    for o in r::open_counts(&mut tx, &[id]).await? {
        if !places.contains(&o.location_id) {
            continue;
        }
        if o.counted_by != who.user_id {
            let name = person(&o.first_name, &o.last_name);
            return Err(AppError::Conflict(i18n::t!(
                "inventory-place-busy",
                place = o.code,
                name = name
            )));
        }
        r::delete_count(&mut tx, o.id).await?;
        codes.push(o.code);
    }
    let done: Vec<Count> = r::latest(&mut tx, &[id])
        .await?
        .into_iter()
        .filter(|c| places.contains(&c.location_id))
        .collect();
    let voided: Vec<Uuid> = done.iter().map(|c| c.id).collect();
    r::void_counts(&mut tx, &voided).await?;
    codes.extend(done.into_iter().map(|c| c.code));
    codes.sort();
    codes.dedup();
    if !codes.is_empty() {
        let text = i18n::t!("inventory-audit-recount", places = codes.join(", "));
        let detail = serde_json::json!({ "event": "recount" });
        note(&mut tx, ctx, id, Confirmed::None, &text, detail).await?;
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Освободить место: сотрудник ушёл, не закончив счёт. Посчитанное им не учитывается, но остаётся в отметке о смене
/// сотрудника; место снова «не начато». Ничего не отсканировано — попытка просто снимается, прежний счёт места в силе.
pub async fn release(db: &Db, ctx: &Ctx, id: Uuid, input: &InventoryRelease) -> AppResult<InventoryView> {
    let by = confirmed(db, ctx, input.confirmation.as_ref()).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    deciding(&mut tx, ctx, id, "counting").await?;
    let count = r::open_counts(&mut tx, &[id])
        .await?
        .into_iter()
        .find(|c| c.location_id == input.location_id && c.counted_by == input.user_id)
        .ok_or_else(|| AppError::Conflict(i18n::tr("inventory-place-not-busy").to_owned()))?;
    if r::found(&mut tx, &[count.id]).await?.is_empty() {
        r::delete_count(&mut tx, count.id).await?;
    } else {
        r::release_count(&mut tx, count.id, ctx.user()?, now_micros()).await?;
    }
    let name = person(&count.first_name, &count.last_name);
    let text = i18n::t!("inventory-audit-released", place = count.code, name = name);
    let detail = serde_json::json!({ "event": "released", "place": count.code });
    note(&mut tx, ctx, id, by, &text, detail).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Сканер: метка места открывает место, штрихкод товара добавляет одну единицу.
pub async fn scan(db: &Db, ctx: &Ctx, id: Uuid, code: &str) -> AppResult<InventoryView> {
    let code = code.trim();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let d = in_status(&mut tx, ctx, id, "counting").await?;
    // Метка места или её код, набранный вручную: «LA1-1», «A1-1», «а1-1».
    let typed = platform::text::place_code(code).map(|c| format!("L{c}"));
    let label = spots(&mut tx, d.store_id)
        .await?
        .into_iter()
        .find(|s| s.label.eq_ignore_ascii_case(code) || typed.as_deref() == Some(&s.label));
    if let Some(s) = label {
        open_place(&mut tx, ctx, &d, s.id).await?;
    } else {
        let count = need_current(&mut tx, ctx, id).await?;
        let found = module_catalog::lookup_barcode(&mut tx, code)
            .await?
            .ok_or_else(|| AppError::Validation(i18n::t!("inventory-code-unknown", code = code)))?;
        r::insert_scan(&mut tx, ctx.tenant_id, count.id, found.sku_id, 1, false, now_micros()).await?;
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Товар без штрихкода: размер и количество вручную.
pub async fn add(db: &Db, ctx: &Ctx, id: Uuid, input: &InventoryAdd) -> AppResult<InventoryView> {
    if input.qty <= 0 {
        return Err(AppError::Validation(i18n::tr("qty-above-zero").to_owned()));
    }
    if input.qty > MAX_MANUAL {
        return Err(AppError::Validation(i18n::tr("qty-too-big").to_owned()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    in_status(&mut tx, ctx, id, "counting").await?;
    let count = need_current(&mut tx, ctx, id).await?;
    if module_catalog::sku_infos(&mut tx, &[input.sku_id]).await?.is_empty() {
        return Err(AppError::Validation(i18n::tr("product-not-found").to_owned()));
    }
    let was = on_place(&mut tx, count.id, input.sku_id).await?;
    r::insert_scan(
        &mut tx,
        ctx.tenant_id,
        count.id,
        input.sku_id,
        input.qty,
        true,
        now_micros(),
    )
    .await?;
    manual(&mut tx, ctx, id, &count, input.sku_id, was).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Убрать размер с места: `qty` штук или весь.
pub async fn remove(db: &Db, ctx: &Ctx, id: Uuid, sku: Uuid, qty: Option<i32>) -> AppResult<InventoryView> {
    if qty.is_some_and(|n| n <= 0) {
        return Err(AppError::Validation(i18n::tr("qty-above-zero").to_owned()));
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    in_status(&mut tx, ctx, id, "counting").await?;
    let count = need_current(&mut tx, ctx, id).await?;
    let was = on_place(&mut tx, count.id, sku).await?;
    r::remove_sku(&mut tx, count.id, sku).await?;
    let left = qty.map_or(0, |n| was.saturating_sub(n));
    if left > 0 {
        r::insert_scan(&mut tx, ctx.tenant_id, count.id, sku, left, true, now_micros()).await?;
    }
    if was > 0 {
        manual(&mut tx, ctx, id, &count, sku, was).await?;
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

pub async fn undo(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<InventoryView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    in_status(&mut tx, ctx, id, "counting").await?;
    let count = need_current(&mut tx, ctx, id).await?;
    if !r::undo_scan(&mut tx, count.id).await? {
        return Err(AppError::Validation(i18n::tr("inventory-nothing-undo").to_owned()));
    }
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Посчитанное место открыли исправить и ничего не поменяли: прежний счёт остаётся со своим временем, иначе
/// старое количество сравнилось бы с нынешним остатком.
async fn corrected_same(conn: &mut PgConnection, id: Uuid, count: &Count) -> AppResult<bool> {
    let last = r::latest(conn, &[id])
        .await?
        .into_iter()
        .find(|c| c.location_id == count.location_id);
    let Some(last) = last.filter(|c| c.started_at == count.started_at) else {
        return Ok(false);
    };
    let found = r::found(conn, &[last.id, count.id]).await?;
    let of = |count: Uuid| -> HashMap<Uuid, i32> {
        found
            .iter()
            .filter(|f| f.count_id == count)
            .map(|f| (f.sku_id, f.qty))
            .collect()
    };
    Ok(of(last.id) == of(count.id))
}

/// «Место готово»: с этого момента берётся остаток для сравнения.
pub async fn done(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<InventoryView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    in_status(&mut tx, ctx, id, "counting").await?;
    let count = need_current(&mut tx, ctx, id).await?;
    if corrected_same(&mut tx, id, &count).await? {
        r::delete_count(&mut tx, count.id).await?;
        let v = view_in(&mut tx, ctx, id).await?;
        tx.commit().await?;
        return Ok(v);
    }
    r::finish_count(&mut tx, count.id, now_micros()).await?;
    let qty: i32 = r::found(&mut tx, &[count.id]).await?.iter().map(|f| f.qty).sum();
    let detail = serde_json::json!({ "event": "place_done", "place": count.code, "qty": qty });
    step(&mut tx, ctx, id, Confirmed::None, detail).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// «Завершить счёт → сверка».
pub async fn finish(db: &Db, ctx: &Ctx, id: Uuid, anyway: bool) -> AppResult<InventoryView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let d = deciding(&mut tx, ctx, id, "counting").await?;
    here(&mut tx, ctx, id, anyway).await?;
    for o in r::open_counts(&mut tx, &[id]).await? {
        if !r::found(&mut tx, &[o.id]).await?.is_empty() {
            let name = person(&o.first_name, &o.last_name);
            return Err(AppError::Validation(i18n::t!(
                "inventory-place-open",
                place = o.code,
                name = name
            )));
        }
        r::delete_count(&mut tx, o.id).await?;
    }
    let counts = r::latest(&mut tx, &[id]).await?;
    if counts.is_empty() {
        return Err(AppError::Validation(i18n::tr("inventory-nothing-counted").to_owned()));
    }
    if d.kind == "full" {
        let left = spots(&mut tx, d.store_id)
            .await?
            .iter()
            .filter(|s| !s.disabled && !counts.iter().any(|c| c.location_id == s.id))
            .count();
        if left > 0 {
            return Err(AppError::Validation(i18n::t!("inventory-places-left", n = left)));
        }
    }
    r::set_status(&mut tx, id, "review", ctx.user()?).await?;
    let mut who: Vec<(String, Vec<String>)> = Vec::new();
    for c in &counts {
        let name = person(&c.first_name, &c.last_name);
        match who.iter_mut().find(|(n, _)| *n == name) {
            Some((_, codes)) => codes.push(c.code.clone()),
            None => who.push((name, vec![c.code.clone()])),
        }
    }
    let text: Vec<String> = who
        .into_iter()
        .map(|(n, mut codes)| {
            codes.sort();
            format!("{n} — {}", codes.join(", "))
        })
        .collect();
    let text = i18n::t!("inventory-audit-counted", who = text.join(" · "));
    let detail = serde_json::json!({ "event": "count_end" });
    note(&mut tx, ctx, id, Confirmed::None, &text, detail).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// От сверки — снова к счёту. «Пересчитать выбранные»: места строк — и где нашли, и где числятся — снова «не начато»;
/// без строк и мест посчитанное остаётся.
pub async fn recount(db: &Db, ctx: &Ctx, id: Uuid, input: &InventoryRecount, anyway: bool) -> AppResult<InventoryView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let d = deciding(&mut tx, ctx, id, "review").await?;
    here(&mut tx, ctx, id, anyway).await?;
    let data = load(&mut tx, &d).await?;
    let wanted: HashSet<Uuid> = input.skus.iter().copied().collect();
    let mut places: HashSet<Uuid> = data
        .skus
        .iter()
        .filter(|s| wanted.contains(&s.sku_id))
        .filter_map(|s| s.main_id)
        .collect();
    let counts: HashSet<Uuid> = data
        .found
        .iter()
        .filter(|f| wanted.contains(&f.sku_id))
        .map(|f| f.count_id)
        .collect();
    places.extend(
        data.counts
            .iter()
            .filter(|c| counts.contains(&c.id))
            .map(|c| c.location_id),
    );
    let known = spots(&mut tx, d.store_id).await?;
    places.extend(&input.places);
    places.retain(|p| known.iter().any(|s| s.id == *p && !s.disabled));
    if places.is_empty() && !(input.skus.is_empty() && input.places.is_empty()) {
        return Err(AppError::Validation(i18n::tr("inventory-recount-none").to_owned()));
    }
    let voided: Vec<Uuid> = data
        .counts
        .iter()
        .filter(|c| places.contains(&c.location_id))
        .map(|c| c.id)
        .collect();
    r::void_counts(&mut tx, &voided).await?;
    r::set_status(&mut tx, id, "counting", ctx.user()?).await?;
    let mut codes: Vec<&str> = known
        .iter()
        .filter(|s| places.contains(&s.id))
        .map(|s| s.code.as_str())
        .collect();
    codes.dedup();
    let text = match codes.is_empty() {
        true => i18n::tr("inventory-audit-back").to_owned(),
        false => i18n::t!("inventory-audit-recount", places = codes.join(", ")),
    };
    let detail = serde_json::json!({ "event": "recount" });
    note(&mut tx, ctx, id, Confirmed::None, &text, detail).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Снять или вернуть зачёт между размерами.
pub async fn regrade(db: &Db, ctx: &Ctx, id: Uuid, input: &InventoryRegrade) -> AppResult<InventoryView> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    deciding(&mut tx, ctx, id, "review").await?;
    r::set_regrade_off(&mut tx, ctx.tenant_id, id, input.sku_from, input.sku_to, input.off).await?;
    let (from, to) = (
        goods_of(&mut tx, input.sku_from).await?,
        goods_of(&mut tx, input.sku_to).await?,
    );
    let detail = serde_json::json!({ "event": "regrade", "off": input.off, "from": from, "to": to });
    step(&mut tx, ctx, id, Confirmed::None, detail).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Поиск товара без штрихкода при счёте: без остатков.
pub async fn goods(db: &Db, ctx: &Ctx, q: &str) -> AppResult<Vec<InventoryFound>> {
    let q = q.trim();
    if q.chars().count() < 2 {
        return Ok(Vec::new());
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let found = module_catalog::search_products(&mut tx, q, 20).await?;
    tx.commit().await?;
    Ok(found
        .into_iter()
        .flat_map(|p| {
            p.skus
                .into_iter()
                .map(|s| InventoryFound {
                    sku_id: s.sku_id,
                    name: p.name.clone(),
                    article: p.article.clone(),
                    size_label: s.size_label,
                    unit_code: p.unit_code.clone(),
                })
                .collect::<Vec<_>>()
        })
        .collect())
}

/// «Лист счёта»: что искать на местах, без числящегося количества.
pub async fn sheet(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<Vec<InventorySheetRow>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let d = own(&mut tx, ctx, id, false).await?;
    let spots = spots(&mut tx, d.store_id).await?;
    let goods = r::stocked(&mut tx, d.store_id, None).await?;
    tx.commit().await?;
    let order: HashMap<Uuid, usize> = spots.iter().enumerate().map(|(i, s)| (s.id, i)).collect();
    let mut goods: Vec<Sku> = goods.into_iter().filter(|s| s.qty > 0).collect();
    goods.sort_by_key(|s| s.main_id.and_then(|m| order.get(&m)).copied().unwrap_or(usize::MAX));
    Ok(goods
        .into_iter()
        .map(|s| sheet_row(&s, s.main_code.clone(), None))
        .collect())
}

fn sheet_row(s: &Sku, place: Option<String>, qty: Option<i32>) -> InventorySheetRow {
    InventorySheetRow {
        place: place.unwrap_or_default(),
        name: s.name.clone(),
        article: s.article.clone(),
        size_label: s.size_label.clone(),
        unit_code: s.unit_code.clone(),
        qty,
        sale_price: qty.map(|_| s.sale_price),
    }
}

/// «Инвентаризационная опись»: посчитанный товар по местам.
pub async fn act(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<Vec<InventorySheetRow>> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let d = own(&mut tx, ctx, id, false).await?;
    crate::services::must(ctx, Permission::StockInventoryPost, d.created_by)?;
    let spots = spots(&mut tx, d.store_id).await?;
    let counts = r::latest(&mut tx, &[id]).await?;
    let ids: Vec<Uuid> = counts.iter().map(|c| c.id).collect();
    let found = r::found(&mut tx, &ids).await?;
    let skus: Vec<Uuid> = found.iter().map(|f| f.sku_id).collect();
    let skus = r::skus(&mut tx, d.store_id, &skus).await?;
    tx.commit().await?;
    let mut out = Vec::new();
    for spot in &spots {
        let Some(c) = counts.iter().find(|c| c.location_id == spot.id) else {
            continue;
        };
        for s in &skus {
            if let Some(f) = found.iter().find(|f| f.count_id == c.id && f.sku_id == s.sku_id) {
                out.push(sheet_row(s, Some(spot.code.clone()), Some(f.qty)));
            }
        }
    }
    Ok(out)
}
