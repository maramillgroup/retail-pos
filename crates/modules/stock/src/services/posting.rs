//! Проведение и отмена проведения (ТЗ 7.1–7.3). Партии и движения считает `domain::stock::Ledger`:
//! сервер загружает партии нужных вариантов с блокировкой, применяет операцию и сохраняет новые
//! движения, остатки партий и `stock_balances` в той же транзакции.

use std::collections::HashMap;

use chrono::{DateTime, Utc};
use contracts::Permission;
use contracts::stock::{DocumentView, PostRequest, UnpostCheck, UnpostRequest};
use domain::stock::{Batch, BatchId, Issue, IssuePart, Ledger, ReceiptLine, SkuId, Source, StockError};
use domain::{Currency, Money};
use module_core::audit::Action;
use platform::{AppError, AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use super::drafts::{here, lock_doc, now_micros, view_in};
use super::{DocType, record};
use crate::repo::documents::{self as docs, LineRow};
use crate::repo::inventory as inv;
use crate::repo::ledger as reg;

pub async fn post(
    db: &Db,
    ctx: &Ctx,
    t: DocType,
    id: Uuid,
    req: &PostRequest,
    anyway: bool,
) -> AppResult<DocumentView> {
    let confirmed = module_auth::confirm(db, ctx, t.post_permission(), req.confirmation.as_ref(), now_micros()).await?;
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let h = lock_doc(&mut tx, ctx, t, id).await?;
    super::must(ctx, t.post_permission(), h.created_by)?;
    // Время документа — после проверки PIN-кода: по нему история товара находит запись журнала об этом же проведении.
    let at = now_micros();
    if h.status != "draft" {
        return Err(AppError::Validation(i18n::tr("document-already-posted").into()));
    }
    here(&mut tx, ctx, id, anyway).await?;
    // Переоценка: количество и суммы — по остатку на момент проведения (ADR-0022 п. 2).
    if t == DocType::Revalue {
        docs::revalue_sync(&mut tx, h.store_id, Some(id)).await?;
    }
    ensure_month_open(&mut tx, id).await?;
    let lines = docs::lines(&mut tx, id).await?;
    if lines.is_empty() {
        return Err(AppError::Validation(i18n::tr("document-no-lines").into()));
    }
    let currency = currency(&h.currency)?;
    let p = Posting {
        ctx,
        doc: id,
        store: h.store_id,
        currency,
        at,
        by,
        source_type: "document",
    };
    match t {
        DocType::Receipt => {
            p.receipt(&mut tx, &lines).await?;
            super::import::fill_cards(&mut tx, ctx, id, h.number).await?;
        }
        DocType::Writeoff => p.writeoff(&mut tx, &lines).await?,
        DocType::Revalue => {
            // Причина — у каждой строки (ADR-0021 п. 1).
            if let Some(l) = lines.iter().find(|l| l.reason_id.is_none()) {
                let name = module_catalog::sku_infos(&mut tx, &[l.sku_id])
                    .await?
                    .into_iter()
                    .next()
                    .map(|i| format!("«{}»: ", i.name))
                    .unwrap_or_default();
                return Err(AppError::Validation(i18n::t!("line-revaluation-reason", name = name)));
            }
            p.prices(&mut tx, &lines, "revalue", |l| l.new_price).await?
        }
    }
    docs::set_posted(&mut tx, id, by, at).await?;
    docs::recalc_totals(&mut tx, id).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    let mut detail = super::logged_items(&mut tx, &lines).await?;
    if t == DocType::Revalue {
        // Цена каждого товара до и после: у товара размеров несколько, строка — одна.
        let mut changes: Vec<module_core::audit::Change> = Vec::new();
        let skus: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
        for i in module_catalog::sku_infos(&mut tx, &skus).await? {
            let Some(l) = lines.iter().find(|l| l.sku_id == i.sku_id) else {
                continue;
            };
            if changes.iter().any(|c| c.item.as_deref() == Some(&i.name)) {
                continue;
            }
            let (old, new) = (l.sale_price.to_string(), l.new_price.map(|p| p.to_string()));
            changes.extend(module_core::audit::Change::new("sale_price", Some(old), new).map(|c| c.of(&i.name)));
        }
        detail["changes"] = serde_json::json!(changes);
    }
    record(
        &mut tx,
        ctx,
        id,
        Action::Post,
        confirmed,
        super::joined(
            serde_json::json!({ "title": t.title(h.number), "total_qty": v.total_qty, "total_sale": v.total_sale }),
            detail,
        ),
        None,
    )
    .await?;
    // Событие — в той же транзакции (ТЗ §12.2; замечание 226).
    publish(
        &mut tx,
        ctx,
        contracts::events::STOCK_DOCUMENT_POSTED,
        t,
        id,
        h.number,
        h.store_id,
        &lines,
    )
    .await?;
    tx.commit().await?;
    Ok(v)
}

/// Событие проведения или отмены документа склада в outbox (замечание 226).
#[allow(clippy::too_many_arguments)]
pub(super) async fn publish(
    conn: &mut PgConnection,
    ctx: &Ctx,
    event: &str,
    t: DocType,
    id: Uuid,
    number: Option<i32>,
    store: Uuid,
    lines: &[LineRow],
) -> AppResult<()> {
    let lines: Vec<serde_json::Value> = lines
        .iter()
        .map(|l| serde_json::json!({ "sku_id": l.sku_id, "qty": l.qty }))
        .collect();
    module_core::outbox::publish(
        conn,
        ctx.tenant_id,
        event,
        serde_json::json!({ "doc_id": id, "doc_type": t.code(), "number": number, "store_id": store, "lines": lines }),
    )
    .await?;
    Ok(())
}

/// Цена товара при отмене проведения: сменить на `back` или оставить текущую, и что сказать в окне отмены.
struct PricePlan {
    product_id: Uuid,
    back: Option<i64>,
    note: String,
}

/// Цена товаров документа после его отмены — последняя из документов и правок карточки, которые не отменены
/// (замечание 439; заменяет «прежнюю цену» ADR-0036 п. 5). Окно отмены говорит, что вернётся или почему цена останется.
async fn price_plan(conn: &mut PgConnection, t: DocType, id: Uuid) -> AppResult<Vec<PricePlan>> {
    let Some(posted_at) = docs::posted_at(conn, id).await? else {
        return Ok(Vec::new());
    };
    let what = if t == DocType::Revalue {
        i18n::tr("unpost-this-revaluation")
    } else {
        i18n::tr("unpost-this-receipt")
    };
    let mut plan = Vec::new();
    for d in reg::price_basis(conn, id).await? {
        match d.price {
            Some(back) if back != d.current => plan.push(PricePlan {
                product_id: d.product_id,
                back: Some(back),
                note: i18n::t!(
                    "unpost-price-back",
                    name = d.name,
                    now = money_text(d.current),
                    old = money_text(back)
                ),
            }),
            _ if d.changed && d.at.is_some_and(|at| at > posted_at) => {
                let by = match (d.doc_type.as_deref().and_then(DocType::from_code), d.number) {
                    (Some(t), Some(n)) => t.title(Some(n)),
                    _ => i18n::tr("price-edited-in-card").to_owned(),
                };
                plan.push(PricePlan {
                    product_id: d.product_id,
                    back: None,
                    note: i18n::t!(
                        "unpost-price-stays",
                        name = d.name,
                        what = what,
                        by = by,
                        price = money_text(d.current)
                    ),
                });
            }
            _ => {}
        }
    }
    Ok(plan)
}

/// «24 000 ₸» — тенге без тиынов, с тиынами — «12 500,50 ₸».
pub(super) fn money_text(v: i64) -> String {
    let whole = (v / 100).abs().to_string();
    let mut grouped = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i).is_multiple_of(3) {
            grouped.push('\u{a0}');
        }
        grouped.push(c);
    }
    let frac = v.abs() % 100;
    let sign = if v < 0 { "−" } else { "" };
    if frac == 0 {
        format!("{sign}{grouped}\u{a0}₸")
    } else {
        format!("{sign}{grouped},{frac:02}\u{a0}₸")
    }
}

/// Можно ли отменить проведение — без изменений в базе. Окно отмены спрашивает это при открытии
/// и, если нельзя, показывает причину без поля PIN (ADR-0017).
pub async fn unpost_check(db: &Db, ctx: &Ctx, id: Uuid) -> AppResult<UnpostCheck> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let t = doc_type(&mut tx, id).await?;
    let h = lock_doc(&mut tx, ctx, t, id).await?;
    super::must(ctx, Permission::StockUnpost, h.created_by)?;
    let reason = if h.status != "posted" {
        Some(i18n::tr("document-not-posted").to_owned())
    } else if t == DocType::Receipt
        && reg::batches_of_receipt(&mut tx, id)
            .await?
            .iter()
            .any(|b| b.qty_left != b.qty_in)
    {
        Some(i18n::tr("unpost-receipt-spent").to_owned())
    } else if t == DocType::Writeoff && inv::has_parent(&mut tx, id).await? {
        Some(i18n::tr("unpost-writeoff-inventory").to_owned())
    } else if t == DocType::Receipt && reg::has_delivery(&mut tx, id).await? {
        Some(i18n::tr("unpost-receipt-delivery").to_owned())
    } else if t == DocType::Writeoff && reg::delivery_after_writeoff(&mut tx, id).await? {
        Some(i18n::tr("unpost-writeoff-delivery").to_owned())
    } else if let Err(AppError::Validation(closed)) = ensure_month_open(&mut tx, id).await {
        Some(closed)
    } else {
        None
    };
    let notes = if reason.is_none() && t != DocType::Writeoff {
        price_plan(&mut tx, t, id).await?.into_iter().map(|p| p.note).collect()
    } else {
        Vec::new()
    };
    tx.rollback().await?;
    Ok(UnpostCheck {
        allowed: reason.is_none(),
        reason,
        notes,
    })
}

/// Отмена проведения: документ снова черновик, движения сторнируются (ТЗ 7.1).
pub async fn unpost(db: &Db, ctx: &Ctx, id: Uuid, req: &UnpostRequest, anyway: bool) -> AppResult<DocumentView> {
    let reason = req.reason.trim();
    if reason.is_empty() || reason.chars().count() > 500 {
        return Err(AppError::Validation(i18n::tr("unpost-reason-required").into()));
    }
    let confirmed = module_auth::confirm(
        db,
        ctx,
        Permission::StockUnpost,
        req.confirmation.as_ref(),
        now_micros(),
    )
    .await?;
    let by = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let t = doc_type(&mut tx, id).await?;
    let h = lock_doc(&mut tx, ctx, t, id).await?;
    super::must(ctx, Permission::StockUnpost, h.created_by)?;
    // Время документа — после проверки PIN-кода: по нему история товара находит запись журнала об этом же проведении.
    let at = now_micros();
    if h.status != "posted" {
        return Err(AppError::Validation(i18n::tr("document-not-posted").into()));
    }
    here(&mut tx, ctx, id, anyway).await?;
    if t == DocType::Writeoff && inv::has_parent(&mut tx, id).await? {
        return Err(AppError::Validation(i18n::tr("unpost-writeoff-inventory").into()));
    }
    ensure_month_open(&mut tx, id).await?;
    if t == DocType::Receipt && reg::has_delivery(&mut tx, id).await? {
        return Err(AppError::Validation(i18n::tr("unpost-receipt-delivery").into()));
    }
    if t == DocType::Writeoff && reg::delivery_after_writeoff(&mut tx, id).await? {
        return Err(AppError::Validation(i18n::tr("unpost-writeoff-delivery").into()));
    }
    let posted_at = docs::posted_at(&mut tx, id).await?.ok_or(AppError::NotFound)?;
    let lines = docs::lines(&mut tx, id).await?;
    let p = Posting {
        ctx,
        doc: id,
        store: h.store_id,
        currency: currency(&h.currency)?,
        at,
        by,
        source_type: "document",
    };
    // Цены — к последним из неотменённых документов и правок карточки (замечание 439).
    let plan = if t == DocType::Writeoff {
        Vec::new()
    } else {
        price_plan(&mut tx, t, id).await?
    };
    match t {
        DocType::Receipt => p.unpost_receipt(&mut tx, &lines).await?,
        DocType::Writeoff => p.unpost_writeoff(&mut tx, &lines, posted_at).await?,
        DocType::Revalue => {}
    }
    p.revert_prices(&mut tx, t, &plan).await?;
    docs::set_unposted(&mut tx, id, by, reason, at).await?;
    docs::recalc_totals(&mut tx, id).await?;
    let v = view_in(&mut tx, ctx, id).await?;
    record(
        &mut tx,
        ctx,
        id,
        Action::Unpost,
        confirmed,
        serde_json::json!({ "title": t.title(h.number) }),
        Some(reason),
    )
    .await?;
    publish(
        &mut tx,
        ctx,
        contracts::events::STOCK_DOCUMENT_UNPOSTED,
        t,
        id,
        h.number,
        h.store_id,
        &lines,
    )
    .await?;
    tx.commit().await?;
    Ok(v)
}

/// Документы закрытого месяца не проводятся и не отменяются (ТЗ §7.1).
async fn ensure_month_open(conn: &mut PgConnection, id: Uuid) -> AppResult<()> {
    let d = docs::view(&mut *conn, id).await?.ok_or(AppError::NotFound)?;
    if reg::month_closed(conn, d.store_id, d.doc_date).await? {
        return Err(AppError::Validation(i18n::t!(
            "month-closed-document",
            month = d.doc_date.format("%m.%Y").to_string()
        )));
    }
    Ok(())
}

async fn doc_type(conn: &mut PgConnection, id: Uuid) -> AppResult<DocType> {
    docs::lock(conn, id)
        .await?
        .and_then(|h| DocType::from_code(&h.doc_type))
        .ok_or(AppError::NotFound)
}

pub(super) fn currency(code: &str) -> AppResult<Currency> {
    Currency::new(code).map_err(|e| AppError::Internal(e.to_string()))
}

pub(super) fn sku(id: Uuid) -> SkuId {
    SkuId(id.as_u128())
}

pub(super) fn batch_uuid(id: BatchId) -> Uuid {
    Uuid::from_u128(id.0)
}

pub(super) fn domain_err(e: StockError) -> AppError {
    AppError::Internal(e.to_string())
}

pub(super) fn qty32(q: i64) -> AppResult<i32> {
    i32::try_from(q).map_err(|_| AppError::Validation(i18n::tr("qty-too-big").into()))
}

pub(super) struct Posting<'a> {
    pub(super) ctx: &'a Ctx,
    pub(super) doc: Uuid,
    pub(super) store: Uuid,
    pub(super) currency: Currency,
    pub(super) at: DateTime<Utc>,
    pub(super) by: Uuid,
    /// Тип источника движений: `document`, `pos_sale`, `pos_return`.
    pub(super) source_type: &'static str,
}

impl Posting<'_> {
    /// Партии вариантов из базы в `Ledger` (порядок FIFO).
    pub(super) async fn ledger(
        &self,
        conn: &mut PgConnection,
        skus: &[Uuid],
    ) -> AppResult<(Ledger, HashMap<Uuid, i32>)> {
        let rows = reg::batches_for_skus(conn, self.store, skus).await?;
        Ok(self.ledger_from(rows))
    }

    pub(super) fn ledger_from(&self, rows: Vec<reg::BatchRow>) -> (Ledger, HashMap<Uuid, i32>) {
        let before = rows.iter().map(|b| (b.id, b.qty_left)).collect();
        let batches = rows
            .into_iter()
            .map(|b| Batch {
                id: BatchId(b.id.as_u128()),
                sku: sku(b.sku_id),
                seq: 0,
                qty_in: i64::from(b.qty_in),
                qty_left: i64::from(b.qty_left),
                unit_cost: Money::new(b.unit_cost, self.currency),
                unit_extra: Money::new(b.unit_extra, self.currency),
                receipt: Source {
                    doc: b.receipt_doc_id.as_u128(),
                    line: b.receipt_line_id.as_u128(),
                },
            })
            .collect();
        (Ledger::with_batches(self.currency, batches), before)
    }

    /// Новые движения `Ledger` начиная с `from` — в `stock_moves` и `stock_balances`.
    pub(super) async fn save_moves(
        &self,
        conn: &mut PgConnection,
        ledger: &Ledger,
        from: usize,
        locations: &HashMap<Uuid, Option<Uuid>>,
        batch_ids: &HashMap<BatchId, Uuid>,
    ) -> AppResult<()> {
        for m in &ledger.moves()[from..] {
            let line = Uuid::from_u128(m.source.line);
            reg::insert_move(
                conn,
                reg::MoveInsert {
                    tenant_id: self.ctx.tenant_id,
                    store_id: self.store,
                    at: self.at,
                    sku_id: Uuid::from_u128(m.sku.0),
                    location_id: locations.get(&line).copied().flatten(),
                    qty: qty32(m.qty)?,
                    batch_id: m
                        .batch
                        .map(|b| batch_ids.get(&b).copied().unwrap_or_else(|| batch_uuid(b))),
                    cost_amount: m.cost.amount(),
                    source_id: self.doc,
                    source_line_id: line,
                    is_reversal: m.is_reversal,
                    source_type: self.source_type,
                },
            )
            .await?;
        }
        Ok(())
    }

    /// Остатки партий, изменённые операцией.
    pub(super) async fn save_batches(
        &self,
        conn: &mut PgConnection,
        ledger: &Ledger,
        before: &HashMap<Uuid, i32>,
    ) -> AppResult<()> {
        for b in ledger.batches() {
            let id = batch_uuid(b.id);
            if let Some(&old) = before.get(&id) {
                let left = qty32(b.qty_left)?;
                if left != old {
                    reg::set_qty_left(conn, id, left).await?;
                }
            }
        }
        Ok(())
    }

    /// Приход: партия на строку, движение + qty по закупочной цене; цена и место — товару (ТЗ 7.2).
    async fn receipt(&self, conn: &mut PgConnection, lines: &[LineRow]) -> AppResult<()> {
        let mut ledger = Ledger::new(self.currency);
        let input: Vec<ReceiptLine> = lines
            .iter()
            .map(|l| ReceiptLine {
                line: l.id.as_u128(),
                sku: sku(l.sku_id),
                qty: i64::from(l.qty),
                unit_cost: Money::new(l.unit_cost.unwrap_or(0), self.currency),
            })
            .collect();
        let new_ids = ledger.receive(self.doc.as_u128(), &input).map_err(domain_err)?;
        let mut batch_ids = HashMap::new();
        for (l, bid) in lines.iter().zip(new_ids) {
            let id = Uuid::now_v7();
            batch_ids.insert(bid, id);
            reg::insert_batch(
                conn,
                reg::BatchInsert {
                    id,
                    tenant_id: self.ctx.tenant_id,
                    store_id: self.store,
                    sku_id: l.sku_id,
                    receipt_doc_id: self.doc,
                    receipt_line_id: l.id,
                    received_at: self.at,
                    qty: l.qty,
                    unit_cost: l.unit_cost.unwrap_or(0),
                    cost_known: l.unit_cost.is_some(),
                },
            )
            .await?;
            let cost = Money::new(l.unit_cost.unwrap_or(0), self.currency)
                .checked_mul_qty(i64::from(l.qty))
                .map_err(|e| AppError::Validation(e.to_string()))?;
            docs::set_line_cost(conn, l.id, Some(id), Some(cost.amount())).await?;
        }
        let locations = lines.iter().map(|l| (l.id, l.location_id)).collect();
        self.save_moves(conn, &ledger, 0, &locations, &batch_ids).await?;
        self.prices(conn, lines, "receipt_doc", |l| Some(l.sale_price)).await?;
        // Место строки — у её размера (ADR-0036 п. 7).
        let places: Vec<(Uuid, Uuid)> = lines
            .iter()
            .filter_map(|l| l.location_id.map(|p| (l.sku_id, p)))
            .collect();
        module_catalog::set_sku_locations(conn, self.ctx, &places).await?;
        // Черновые товары без строк (убраны «×») — не в справочник; остальные становятся действующими (ТЗ 9.4).
        let skus: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
        let used: Vec<Uuid> = module_catalog::sku_infos(&mut *conn, &skus)
            .await?
            .into_iter()
            .map(|i| i.product_id)
            .collect();
        module_catalog::drop_unused_draft_products(conn, self.ctx, self.doc, &used).await?;
        module_catalog::activate_draft_products(conn, self.doc).await?;
        // Черновые размеры товаров из базы: со строками — действующие, без строк — удаляются (замечание 229).
        let draft_skus = module_catalog::draft_sku_ids(&mut *conn, self.doc).await?;
        let mut keep = docs::skus_in_other_docs(&mut *conn, &draft_skus, self.doc).await?;
        keep.extend(skus.iter().copied());
        module_catalog::settle_draft_skus(conn, self.ctx, self.doc, &keep).await?;
        Ok(())
    }

    /// Отмена прихода — только если ни одна партия не расходовалась (ТЗ 7.1).
    async fn unpost_receipt(&self, conn: &mut PgConnection, lines: &[LineRow]) -> AppResult<()> {
        let rows = reg::batches_of_receipt(conn, self.doc).await?;
        let (mut ledger, _) = self.ledger_from(rows);
        ledger.unpost_receipt(self.doc.as_u128()).map_err(|e| match e {
            StockError::BatchConsumed => AppError::Validation(i18n::tr("unpost-receipt-spent").into()),
            other => domain_err(other),
        })?;
        let locations = lines.iter().map(|l| (l.id, l.location_id)).collect();
        self.save_moves(conn, &ledger, 0, &locations, &HashMap::new()).await?;
        reg::delete_batches_of_receipt(conn, self.doc).await?;
        for l in lines {
            docs::set_line_cost(conn, l.id, None, None).await?;
        }
        Ok(())
    }

    /// Списание: расход по FIFO, остаток не уходит в минус (ТЗ 7.1–7.3).
    pub(super) async fn writeoff(&self, conn: &mut PgConnection, lines: &[LineRow]) -> AppResult<()> {
        let skus: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
        let (mut ledger, before) = self.ledger(conn, &skus).await?;
        let infos: HashMap<Uuid, module_catalog::SkuInfo> = module_catalog::sku_infos(conn, &skus)
            .await?
            .into_iter()
            .map(|i| (i.sku_id, i))
            .collect();
        for l in lines {
            let source = Source {
                doc: self.doc.as_u128(),
                line: l.id.as_u128(),
            };
            let issue = ledger
                .issue(source, sku(l.sku_id), i64::from(l.qty), false)
                .map_err(|e| match e {
                    StockError::Insufficient { available, requested } => {
                        let name = infos.get(&l.sku_id).map(|i| {
                            let size = i
                                .size_label
                                .as_deref()
                                .map(|s| i18n::t!("size-suffix", s = s))
                                .unwrap_or_default();
                            format!("«{}»{size}", i.name)
                        });
                        AppError::Validation(i18n::t!(
                            "writeoff-short",
                            name = name.unwrap_or_default(),
                            available = available,
                            requested = requested
                        ))
                    }
                    other => domain_err(other),
                })?;
            let cost = issue.cost(self.currency).map_err(domain_err)?;
            let first = issue.parts.first().and_then(|p| p.batch).map(batch_uuid);
            docs::set_line_cost(conn, l.id, first, Some(cost.amount())).await?;
        }
        let locations = lines.iter().map(|l| (l.id, l.location_id)).collect();
        self.save_moves(conn, &ledger, 0, &locations, &HashMap::new()).await?;
        self.save_batches(conn, &ledger, &before).await
    }

    /// Отмена списания: единицы возвращаются в свои партии по движениям проведения.
    async fn unpost_writeoff(
        &self,
        conn: &mut PgConnection,
        lines: &[LineRow],
        posted_at: DateTime<Utc>,
    ) -> AppResult<()> {
        let skus: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
        let (mut ledger, before) = self.ledger(conn, &skus).await?;
        for l in lines {
            let source = Source {
                doc: self.doc.as_u128(),
                line: l.id.as_u128(),
            };
            let mut parts = Vec::new();
            for p in reg::issued_parts(conn, self.doc, l.id, posted_at).await? {
                let qty = i64::from(p.qty);
                parts.push(IssuePart {
                    batch: p.batch_id.map(|b| BatchId(b.as_u128())),
                    qty,
                    unit_cost: Money::new(p.cost_amount / qty.max(1), self.currency),
                    returned: 0,
                });
            }
            ledger.load_issue(Issue {
                source,
                sku: sku(l.sku_id),
                parts,
            });
            ledger.unpost_issue(source).map_err(domain_err)?;
            docs::set_line_cost(conn, l.id, None, None).await?;
        }
        let locations = lines.iter().map(|l| (l.id, l.location_id)).collect();
        self.save_moves(conn, &ledger, 0, &locations, &HashMap::new()).await?;
        self.save_batches(conn, &ledger, &before).await
    }

    /// Отмена проведения: цены по плану (место товара не меняется), в историю цен — запись этой отмены.
    async fn revert_prices(&self, conn: &mut PgConnection, t: DocType, plan: &[PricePlan]) -> AppResult<()> {
        let source_type = if t == DocType::Revalue {
            "revalue"
        } else {
            "receipt_doc"
        };
        for p in plan {
            let Some(back) = p.back else { continue };
            let old =
                module_catalog::set_sale_price(conn, self.ctx, p.product_id, Money::new(back, self.currency), None)
                    .await?;
            if old != back {
                reg::insert_price_history(
                    conn,
                    reg::PriceChange {
                        tenant_id: self.ctx.tenant_id,
                        product_id: p.product_id,
                        at: self.at,
                        old_price: old,
                        new_price: back,
                        source_type,
                        source_id: self.doc,
                        user_id: self.by,
                    },
                )
                .await?;
            }
        }
        Ok(())
    }

    /// Цена продажи товара (и место — при приходе) из строк; изменение — в `price_history`.
    async fn prices(
        &self,
        conn: &mut PgConnection,
        lines: &[LineRow],
        source_type: &'static str,
        price_of: impl Fn(&LineRow) -> Option<i64>,
    ) -> AppResult<()> {
        let skus: Vec<Uuid> = lines.iter().map(|l| l.sku_id).collect();
        let products: HashMap<Uuid, Uuid> = module_catalog::sku_infos(conn, &skus)
            .await?
            .into_iter()
            .map(|i| (i.sku_id, i.product_id))
            .collect();
        let mut done = Vec::new();
        for l in lines {
            let (Some(&product), Some(price)) = (products.get(&l.sku_id), price_of(l)) else {
                continue;
            };
            if done.contains(&product) {
                continue;
            }
            done.push(product);
            let location = if source_type == "receipt_doc" {
                l.location_id
            } else {
                None
            };
            let old =
                module_catalog::set_sale_price(conn, self.ctx, product, Money::new(price, self.currency), location)
                    .await?;
            if old != price {
                reg::insert_price_history(
                    conn,
                    reg::PriceChange {
                        tenant_id: self.ctx.tenant_id,
                        product_id: product,
                        at: self.at,
                        old_price: old,
                        new_price: price,
                        source_type,
                        source_id: self.doc,
                        user_id: self.by,
                    },
                )
                .await?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn money_text_for_unpost_notes() {
        assert_eq!(money_text(2_400_000), "24\u{a0}000\u{a0}₸");
        assert_eq!(money_text(1_250_050), "12\u{a0}500,50\u{a0}₸");
        assert_eq!(money_text(50_000), "500\u{a0}₸");
    }

    #[test]
    fn ids_round_trip_through_domain() {
        let id = Uuid::now_v7();
        assert_eq!(batch_uuid(BatchId(id.as_u128())), id);
        assert_eq!(sku(id), SkuId(id.as_u128()));
        assert!(qty32(i64::from(i32::MAX) + 1).is_err());
        assert!(currency("KZT").is_ok());
        assert!(matches!(domain_err(StockError::NoCostBasis), AppError::Internal(_)));
    }
}
