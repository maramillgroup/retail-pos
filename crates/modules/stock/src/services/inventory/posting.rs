//! Проведение инвентаризации (ТЗ §7.1–7.3; ADR-0052). Полная исправляет остатки: недостача — автоматическим
//! списанием, излишек и пересортица — строками самого документа. Частичная меняет только места.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Duration, Utc};
use contracts::inventory::{InventoryPost, InventoryView};
use domain::stock::{BatchId, Ledger, ReceiptLine, Source, StockError};
use domain::{Currency, Money};
use module_core::audit::{Action, Confirmed};
use module_core::links;
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use super::calc::Regrade;
use super::{Data, by_owner, confirmed, deciding, load, result_rows, stops_sales, view_in};
use crate::repo::documents as docs;
use crate::repo::inventory::{self as r, Doc, ResultRow};
use crate::repo::ledger as reg;
use crate::services::DocType;
use crate::services::drafts::{here, now_micros};
use crate::services::posting::{Posting, currency, domain_err, publish, qty32, sku};
use crate::services::record;

/// Системная причина справочника списаний.
const REASON: &str = "недостача по инвентаризации";
/// Срок решения строк «На проверке».
const REVIEW_DAYS: i64 = 14;

/// Себестоимость расхождений по размерам, обе — положительные.
#[derive(Default)]
pub(super) struct Costs {
    pub(super) shortage: HashMap<Uuid, i64>,
    pub(super) surplus: HashMap<Uuid, i64>,
}

/// Недостача размера: количество и место, с которого она списывается.
pub(super) struct Short {
    pub(super) sku: Uuid,
    pub(super) qty: i32,
    pub(super) location: Option<Uuid>,
}

/// Автоматическое списание недостачи.
pub(super) struct Writeoff {
    pub(super) id: Uuid,
    pub(super) costs: HashMap<Uuid, i64>,
}

/// Закупочные цены, которых нет в `Ledger`: указана ли она у партии и последняя у товара.
struct Basis {
    known: HashMap<Uuid, bool>,
    last: HashMap<Uuid, i64>,
}

struct NewBatch {
    id: BatchId,
    unit_cost: i64,
    known: bool,
}

struct NewLine {
    id: Uuid,
    sku: Uuid,
    qty: i64,
    cost: i64,
    batch: Option<NewBatch>,
}

async fn basis(conn: &mut PgConnection, store: Uuid, skus: &[Uuid]) -> AppResult<Basis> {
    let infos = module_catalog::sku_infos(&mut *conn, skus).await?;
    let mut products: Vec<Uuid> = infos.iter().map(|i| i.product_id).collect();
    products.sort_unstable();
    products.dedup();
    let costs = reg::last_costs(&mut *conn, store, &products).await?;
    Ok(Basis {
        known: r::cost_known(conn, store, skus).await?,
        last: infos
            .iter()
            .filter_map(|i| costs.get(&i.product_id).map(|c| (i.sku_id, *c)))
            .collect(),
    })
}

/// Излишек — партия по себестоимости последней партии размера; размера ещё не было — по последней закупке товара.
fn surplus(
    ledger: &mut Ledger,
    doc: Uuid,
    sku_id: Uuid,
    qty: i64,
    currency: Currency,
    basis: &Basis,
) -> AppResult<NewLine> {
    let id = Uuid::now_v7();
    let source = Source {
        doc: doc.as_u128(),
        line: id.as_u128(),
    };
    let last = ledger
        .batches()
        .iter()
        .filter(|b| b.sku == sku(sku_id))
        .max_by_key(|b| b.seq)
        .map(|b| b.id);
    let (batch, known) = match ledger.surplus(source, sku(sku_id), qty) {
        Ok(b) => (
            b,
            last.is_none_or(|l| basis.known.get(&Uuid::from_u128(l.0)).copied().unwrap_or(true)),
        ),
        Err(StockError::NoCostBasis) => {
            let cost = basis.last.get(&sku_id).copied();
            (
                receive(ledger, doc, id, sku_id, qty, Money::new(cost.unwrap_or(0), currency))?,
                cost.is_some(),
            )
        }
        Err(e) => return Err(domain_err(e)),
    };
    line(ledger, id, sku_id, qty, batch, known)
}

fn receive(ledger: &mut Ledger, doc: Uuid, line: Uuid, to: Uuid, qty: i64, unit_cost: Money) -> AppResult<BatchId> {
    ledger
        .receive(
            doc.as_u128(),
            &[ReceiptLine {
                line: line.as_u128(),
                sku: sku(to),
                qty,
                unit_cost,
            }],
        )
        .map_err(domain_err)?
        .first()
        .copied()
        .ok_or_else(|| AppError::Internal("inventory: batch not created".into()))
}

fn line(ledger: &Ledger, id: Uuid, sku: Uuid, qty: i64, batch: BatchId, known: bool) -> AppResult<NewLine> {
    let unit = ledger
        .batch(batch)
        .ok_or_else(|| AppError::Internal("inventory: batch not found".into()))?
        .unit_cost_total()
        .map_err(domain_err)?;
    let cost = unit
        .checked_mul_qty(qty)
        .map_err(|e| AppError::Validation(e.to_string()))?;
    Ok(NewLine {
        id,
        sku,
        qty,
        cost: cost.amount(),
        batch: Some(NewBatch {
            id: batch,
            unit_cost: unit.amount(),
            known,
        }),
    })
}

/// Пересортица: единицы уходят из своих партий и приходят другому размеру по той же себестоимости.
fn regrade(ledger: &mut Ledger, doc: Uuid, x: &Regrade, currency: Currency, basis: &Basis) -> AppResult<Vec<NewLine>> {
    let out = Uuid::now_v7();
    let source = Source {
        doc: doc.as_u128(),
        line: out.as_u128(),
    };
    let issue = ledger
        .issue(source, sku(x.from), i64::from(x.qty), false)
        .map_err(domain_err)?;
    let cost = issue.cost(currency).map_err(domain_err)?;
    let mut lines = vec![NewLine {
        id: out,
        sku: x.from,
        qty: -i64::from(x.qty),
        cost: -cost.amount(),
        batch: None,
    }];
    for p in &issue.parts {
        let id = Uuid::now_v7();
        let known = p
            .batch
            .is_none_or(|b| basis.known.get(&Uuid::from_u128(b.0)).copied().unwrap_or(true));
        let batch = receive(ledger, doc, id, x.to, p.qty, p.unit_cost)?;
        lines.push(line(ledger, id, x.to, p.qty, batch, known)?);
    }
    Ok(lines)
}

fn posting<'a>(ctx: &'a Ctx, doc: Uuid, store: Uuid, currency: Currency, at: DateTime<Utc>, by: Uuid) -> Posting<'a> {
    Posting {
        ctx,
        doc,
        store,
        currency,
        at,
        by,
        source_type: "document",
    }
}

/// Во что обойдутся расхождения, если провести сейчас; в базу ничего не пишется.
pub(super) async fn simulate(conn: &mut PgConnection, ctx: &Ctx, d: &Doc, data: &Data) -> AppResult<Costs> {
    let plan = &data.plan;
    let skus: Vec<Uuid> = plan.shortages.iter().chain(&plan.surpluses).map(|x| x.0).collect();
    let mut out = Costs::default();
    if skus.is_empty() {
        return Ok(out);
    }
    let currency = currency(&d.currency)?;
    let p = posting(ctx, d.id, d.store_id, currency, Utc::now(), ctx.user()?);
    let (mut ledger, _) = p.ledger(conn, &skus).await?;
    let basis = basis(conn, d.store_id, &skus).await?;
    for (id, qty) in &plan.shortages {
        let source = Source {
            doc: d.id.as_u128(),
            line: id.as_u128(),
        };
        let cost = match ledger.issue(source, sku(*id), i64::from(*qty), true) {
            Ok(issue) => issue.cost(currency).map_err(domain_err)?.amount(),
            Err(StockError::NoCostBasis) => 0,
            Err(e) => return Err(domain_err(e)),
        };
        out.shortage.insert(*id, cost);
    }
    for (id, qty) in &plan.surpluses {
        let l = surplus(&mut ledger, d.id, *id, i64::from(*qty), currency, &basis)?;
        out.surplus.insert(*id, l.cost);
    }
    Ok(out)
}

/// Списание недостачи: обычный документ со ссылкой на инвентаризацию и системной причиной.
pub(super) async fn write_off(
    conn: &mut PgConnection,
    ctx: &Ctx,
    d: &Doc,
    rows: &[Short],
    confirmed: Confirmed,
    at: DateTime<Utc>,
) -> AppResult<Option<Writeoff>> {
    if rows.is_empty() {
        return Ok(None);
    }
    let by = ctx.user()?;
    let t = DocType::Writeoff;
    let id = Uuid::now_v7();
    let number = docs::next_number(&mut *conn, ctx.tenant_id, d.store_id, t.code()).await?;
    let doc_date = r::today(&mut *conn, ctx.tenant_id).await?;
    docs::insert(
        &mut *conn,
        docs::DocInsert {
            id,
            tenant_id: ctx.tenant_id,
            store_id: d.store_id,
            doc_type: t.code(),
            number: Some(number),
            doc_date,
            currency: &d.currency,
            by,
        },
    )
    .await?;
    r::set_parent(&mut *conn, id, d.id).await?;
    let reason = r::writeoff_reason(&mut *conn, ctx.tenant_id, REASON).await?;
    let prices = prices(&mut *conn, rows.iter().map(|x| x.sku)).await?;
    for (n, x) in rows.iter().enumerate() {
        docs::insert_line(
            &mut *conn,
            docs::LineInsert {
                id: Some(Uuid::now_v7()),
                tenant_id: ctx.tenant_id,
                document_id: id,
                line_no: i16::try_from(n + 1).map_err(|e| AppError::Internal(e.to_string()))?,
                sku_id: x.sku,
                qty: x.qty,
                unit_cost: None,
                sale_price: prices.get(&x.sku).copied().unwrap_or(0),
                new_price: None,
                location_id: x.location,
                reason_id: Some(reason),
                reason_text: None,
                comment: None,
                photo_file_ids: &[],
            },
        )
        .await?;
    }
    let lines = docs::lines(&mut *conn, id).await?;
    posting(ctx, id, d.store_id, currency(&d.currency)?, at, by)
        .writeoff(&mut *conn, &lines)
        .await?;
    docs::set_posted(&mut *conn, id, by, at).await?;
    docs::recalc_totals(&mut *conn, id).await?;
    let title = t.title(Some(number));
    let source = i18n::t!("inventory-title", n = contracts::numbering::text(d.number));
    record(
        &mut *conn,
        ctx,
        id,
        Action::Post,
        confirmed,
        serde_json::json!({ "title": title }),
        Some(&source),
    )
    .await?;
    publish(
        &mut *conn,
        ctx,
        contracts::events::STOCK_DOCUMENT_POSTED,
        t,
        id,
        Some(number),
        d.store_id,
        &lines,
    )
    .await?;
    let costs = docs::lines(conn, id)
        .await?
        .into_iter()
        .map(|l| (l.sku_id, l.cost_amount.unwrap_or(0)))
        .collect();
    Ok(Some(Writeoff { id, costs }))
}

async fn prices(conn: &mut PgConnection, skus: impl Iterator<Item = Uuid>) -> AppResult<HashMap<Uuid, i64>> {
    let skus: Vec<Uuid> = skus.collect();
    Ok(module_catalog::sku_infos(conn, &skus)
        .await?
        .into_iter()
        .map(|i| (i.sku_id, i.sale_price))
        .collect())
}

/// Излишки и пересортица — строки, партии и движения самой инвентаризации. Возвращает себестоимость излишков.
pub(super) async fn adjust(
    conn: &mut PgConnection,
    ctx: &Ctx,
    d: &Doc,
    surpluses: &[(Uuid, i32)],
    regrades: &[Regrade],
    places: &HashMap<Uuid, Option<Uuid>>,
    at: DateTime<Utc>,
) -> AppResult<HashMap<Uuid, i64>> {
    let mut out = HashMap::new();
    let mut skus: Vec<Uuid> = surpluses.iter().map(|x| x.0).collect();
    skus.extend(regrades.iter().flat_map(|x| [x.from, x.to]));
    skus.sort_unstable();
    skus.dedup();
    if skus.is_empty() {
        return Ok(out);
    }
    let currency = currency(&d.currency)?;
    let p = posting(ctx, d.id, d.store_id, currency, at, ctx.user()?);
    let (mut ledger, before) = p.ledger(&mut *conn, &skus).await?;
    let basis = basis(&mut *conn, d.store_id, &skus).await?;
    // Сначала излишки: их цена — последней партии размера, а не той, что придёт пересортицей.
    let mut lines = Vec::new();
    for (id, qty) in surpluses {
        let l = surplus(&mut ledger, d.id, *id, i64::from(*qty), currency, &basis)?;
        out.insert(*id, l.cost);
        lines.push(l);
    }
    for x in regrades {
        lines.extend(regrade(&mut ledger, d.id, x, currency, &basis)?);
    }
    let prices = prices(&mut *conn, skus.iter().copied()).await?;
    let mut line_no = r::next_line_no(&mut *conn, d.id).await?;
    let mut batch_ids = HashMap::new();
    let mut locations = HashMap::new();
    for l in &lines {
        let location = places.get(&l.sku).copied().flatten();
        locations.insert(l.id, location);
        docs::insert_line(
            &mut *conn,
            docs::LineInsert {
                id: Some(l.id),
                tenant_id: ctx.tenant_id,
                document_id: d.id,
                line_no,
                sku_id: l.sku,
                qty: qty32(l.qty)?,
                unit_cost: l.batch.as_ref().filter(|b| b.known).map(|b| b.unit_cost),
                sale_price: prices.get(&l.sku).copied().unwrap_or(0),
                new_price: None,
                location_id: location,
                reason_id: None,
                reason_text: None,
                comment: None,
                photo_file_ids: &[],
            },
        )
        .await?;
        line_no = line_no
            .checked_add(1)
            .ok_or_else(|| AppError::Internal("inventory: too many lines".into()))?;
        let mut first = None;
        if let Some(b) = &l.batch {
            let id = Uuid::now_v7();
            first = Some(id);
            batch_ids.insert(b.id, id);
            reg::insert_batch(
                &mut *conn,
                reg::BatchInsert {
                    id,
                    tenant_id: ctx.tenant_id,
                    store_id: d.store_id,
                    sku_id: l.sku,
                    receipt_doc_id: d.id,
                    receipt_line_id: l.id,
                    received_at: at,
                    qty: qty32(l.qty)?,
                    unit_cost: b.unit_cost,
                    cost_known: b.known,
                },
            )
            .await?;
        }
        docs::set_line_cost(&mut *conn, l.id, first, Some(l.cost)).await?;
    }
    p.save_moves(&mut *conn, &ledger, 0, &locations, &batch_ids).await?;
    p.save_batches(conn, &ledger, &before).await?;
    Ok(out)
}

/// Полную проводят, когда кассы передали продажи за время счёта (ADR-0147): иначе проданное без связи станет недостачей и
/// спишется ещё раз. Связь не вернуть — владелец проводит без этой кассы, отметка остаётся в документе. Продажи были
/// остановлены — передавать нечего.
async fn sales_arrived(conn: &mut PgConnection, d: &Doc, data: &Data, force: bool) -> AppResult<Option<String>> {
    let started = data.counts.iter().map(|c| c.started_at).min();
    if let Some((number, posted)) = r::other_full(conn, d.store_id, d.id, started).await? {
        let n = contracts::numbering::text(number);
        return Err(AppError::Conflict(if posted {
            i18n::t!("inventory-full-already", n = n)
        } else {
            i18n::t!("inventory-full-second", n = n)
        }));
    }
    if stops_sales(conn).await? {
        return Ok(None);
    }
    if links::cut_off(conn, d.store_id).await? {
        return Err(AppError::Conflict(i18n::tr("inventory-post-offline").to_owned()));
    }
    let Some(counted) = data.counts.iter().filter_map(|c| c.finished_at).max() else {
        return Ok(None);
    };
    let names = links::unsent_registers(conn, d.store_id, counted).await?;
    if names.is_empty() {
        return Ok(None);
    }
    let names: Vec<String> = names.into_iter().map(|n| format!("«{n}»")).collect();
    let names = names.join(", ");
    if force {
        return Ok(Some(i18n::t!("inventory-audit-posted-without", names = names)));
    }
    Err(AppError::RegistersOffline(i18n::t!(
        "inventory-sales-unsent",
        names = names
    )))
}

pub async fn post(db: &Db, ctx: &Ctx, id: Uuid, input: &InventoryPost, anyway: bool) -> AppResult<InventoryView> {
    let c = input.confirmation.as_ref();
    let by = match input.force {
        true => by_owner(db, ctx, c).await?,
        false => confirmed(db, ctx, c).await?,
    };
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let store = ctx.device()?.store_id;
    r::lock_store(&mut tx, store).await?;
    let d = deciding(&mut tx, ctx, id, "review").await?;
    here(&mut tx, ctx, id, anyway).await?;
    let data = load(&mut tx, &d).await?;
    let mark = match d.kind.as_str() {
        "full" => sales_arrived(&mut tx, &d, &data, input.force).await?,
        _ => None,
    };
    let at = now_micros();
    r::lock_reviews(&mut tx, store).await?;
    let rows = if d.kind == "full" {
        post_full(&mut tx, ctx, &d, &data, by, at).await?
    } else {
        post_partial(&mut tx, ctx, &d, &data, at).await?
    };
    for x in &rows {
        r::insert_result(&mut tx, ctx.tenant_id, x).await?;
    }
    let places: Vec<(Uuid, Uuid)> = data.plan.moved.iter().map(|(sku, _, to)| (*sku, *to)).collect();
    module_catalog::set_sku_locations(&mut tx, ctx, &places).await?;
    let counted: Vec<Uuid> = data.counts.iter().map(|c| c.location_id).collect();
    module_catalog::mark_places_counted(&mut tx, &counted, at).await?;
    docs::set_posted(&mut tx, id, user, at).await?;
    record(
        &mut tx,
        ctx,
        id,
        Action::Post,
        by,
        serde_json::json!({ "title": i18n::t!("inventory-title", n = contracts::numbering::text(d.number)), "doc_type": "inventory" }),
        mark.as_deref(),
    )
    .await?;
    let about = serde_json::json!({ "doc_id": id, "doc_type": "inventory", "number": d.number, "store_id": d.store_id,
        "lines": [] });
    module_core::outbox::publish(&mut tx, ctx.tenant_id, contracts::events::STOCK_DOCUMENT_POSTED, about).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    tx.commit().await?;
    Ok(v)
}

/// Полная: остатки становятся посчитанными, открытые строки «На проверке» закрываются. Размеры, проданные во время
/// счёта и не пересчитанные, не списываются и не приходуются: их расхождения ждут решения «На проверке» (ADR-0147).
async fn post_full(
    conn: &mut PgConnection,
    ctx: &Ctx,
    d: &Doc,
    data: &Data,
    by: Confirmed,
    at: DateTime<Utc>,
) -> AppResult<Vec<ResultRow>> {
    let plan = &data.plan;
    let main: HashMap<Uuid, Option<Uuid>> = plan.checked.iter().map(|c| (c.sku, c.main)).collect();
    let found: HashMap<Uuid, Option<Uuid>> = plan.checked.iter().map(|c| (c.sku, c.target.or(c.main))).collect();
    let short: Vec<Short> = plan
        .shortages
        .iter()
        .filter(|(sku, _)| !plan.sold.contains(sku))
        .map(|(sku, qty)| Short {
            sku: *sku,
            qty: *qty,
            location: main.get(sku).copied().flatten(),
        })
        .collect();
    let waiting = match plan.sold.is_empty() {
        true => Costs::default(),
        false => simulate(&mut *conn, ctx, d, data).await?,
    };
    let extra: Vec<(Uuid, i32)> = plan
        .surpluses
        .iter()
        .filter(|(sku, _)| !plan.sold.contains(sku))
        .copied()
        .collect();
    let writeoff = write_off(&mut *conn, ctx, d, &short, by, at).await?;
    let surplus = adjust(&mut *conn, ctx, d, &extra, &plan.regrades, &found, at).await?;
    let open: Vec<Uuid> = r::open_reviews(&mut *conn, d.store_id, None)
        .await?
        .iter()
        .map(|x| x.id)
        .collect();
    r::close_reviews(&mut *conn, &open, "full", ctx.user()?, at, Some(d.id)).await?;
    let mut costs = Costs {
        shortage: writeoff.map(|w| w.costs).unwrap_or_default(),
        surplus,
    };
    let sold = |m: HashMap<Uuid, i64>| m.into_iter().filter(|(sku, _)| plan.sold.contains(sku));
    costs.shortage.extend(sold(waiting.shortage));
    costs.surplus.extend(sold(waiting.surplus));
    let rows = result_rows(d.id, data, &costs);
    let wait = rows
        .iter()
        .filter(|x| x.kind != "moved" && plan.sold.contains(&x.sku_id));
    insert_reviews(conn, ctx, d, data, wait, at).await?;
    Ok(rows)
}

/// Расхождения ждут решения «На проверке» — с тем, кто считал их место.
async fn insert_reviews(
    conn: &mut PgConnection,
    ctx: &Ctx,
    d: &Doc,
    data: &Data,
    rows: impl Iterator<Item = &ResultRow>,
    at: DateTime<Utc>,
) -> AppResult<()> {
    let due = at + Duration::days(REVIEW_DAYS);
    let last = data.counts.iter().max_by_key(|c| c.finished_at).map(|c| c.counted_by);
    for x in rows {
        let place = x.location_fact.or(x.location_book);
        let who = data
            .counts
            .iter()
            .find(|c| Some(c.location_id) == place)
            .map(|c| c.counted_by)
            .or(last);
        let mut row = x.clone();
        if row.kind == "regrade" {
            row.qty_diff = -row.qty_diff;
        }
        r::insert_review(&mut *conn, ctx.tenant_id, d.store_id, &row, who, at, due).await?;
    }
    Ok(())
}

/// Частичная: остатки прежние, расхождения ждут решения в «На проверке». Прежние строки посчитанных размеров
/// закрываются: товар нашёлся или расхождение посчитано заново.
async fn post_partial(
    conn: &mut PgConnection,
    ctx: &Ctx,
    d: &Doc,
    data: &Data,
    at: DateTime<Utc>,
) -> AppResult<Vec<ResultRow>> {
    let costs = simulate(&mut *conn, ctx, d, data).await?;
    let rows = result_rows(d.id, data, &costs);
    let differ: HashSet<Uuid> = rows.iter().filter(|x| x.kind != "moved").map(|x| x.sku_id).collect();
    let settled: HashSet<Uuid> = data
        .plan
        .checked
        .iter()
        .filter(|c| !c.suggest && (c.main.is_some() || c.fact >= c.book))
        .map(|c| c.sku)
        .collect();
    let (mut again, mut gone) = (Vec::new(), Vec::new());
    for x in r::open_reviews(&mut *conn, d.store_id, None).await? {
        let touches = |set: &HashSet<Uuid>| set.contains(&x.sku_id) || x.pair_sku_id.is_some_and(|p| set.contains(&p));
        if touches(&differ) {
            again.push(x.id);
        } else if touches(&settled) {
            gone.push(x.id);
        }
    }
    let by = ctx.user()?;
    r::close_reviews(&mut *conn, &again, "recount", by, at, Some(d.id)).await?;
    r::close_reviews(&mut *conn, &gone, "found", by, at, Some(d.id)).await?;
    // Пересортица — одна строка: недостающий размер и его пара.
    let wait = rows
        .iter()
        .filter(|x| x.kind != "moved" && (x.kind != "regrade" || x.qty_diff < 0));
    insert_reviews(conn, ctx, d, data, wait, at).await?;
    Ok(rows)
}
