//! Складской учёт по партиям (ТЗ 6.5, 7.2, 7.3): приход, FIFO, возврат в партии,
//! распределение доставки, излишки и недостачи, отмена проведения.
//!
//! [`Ledger`] — чистое состояние партий и движений одного магазина: без БД и сети.
//! Сервер загружает партии нужных вариантов, применяет операцию и сохраняет результат в той же
//! транзакции; офлайн-касса считает тем же кодом.

use crate::money::{Currency, Money, MoneyError};

/// Вариант товара (SKU). Сервер передаёт сюда UUID как число.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct SkuId(pub u128);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct BatchId(pub u128);

/// Документ-основание движения: приход, чек, списание, инвентаризация (строка документа).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Source {
    pub doc: u128,
    pub line: u128,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum StockError {
    #[error(transparent)]
    Money(#[from] MoneyError),
    #[error("{}", i18n::tr("domain-qty-must-be-positive"))]
    QtyNotPositive,
    #[error("{}", i18n::tr("domain-cost-negative"))]
    NegativeCost,
    #[error("{}", i18n::t!("domain-stock-short", available = .available, requested = .requested))]
    Insufficient { available: i64, requested: i64 },
    #[error("{}", i18n::tr("domain-batch-not-found"))]
    UnknownBatch,
    #[error("{}", i18n::tr("domain-batch-spent"))]
    BatchConsumed,
    #[error("{}", i18n::tr("domain-no-batches"))]
    NoCostBasis,
    #[error("{}", i18n::tr("domain-issue-not-found"))]
    UnknownIssue,
    #[error("{}", i18n::t!("domain-return-too-many", sold = .sold, returned = .returned, requested = .requested))]
    ReturnExceedsSold { sold: i64, returned: i64, requested: i64 },
    #[error("{}", i18n::tr("domain-delivery-no-lines"))]
    NothingToAllocate,
}

pub type StockResult<T> = Result<T, StockError>;

/// Партия закупа (таблица `batches`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Batch {
    pub id: BatchId,
    pub sku: SkuId,
    /// Порядок FIFO (`received_at`); одинаковое время — по порядку строк прихода.
    pub seq: u64,
    pub qty_in: i64,
    pub qty_left: i64,
    pub unit_cost: Money,
    /// Доставка, распределённая на единицу (ТЗ 7.3).
    pub unit_extra: Money,
    pub receipt: Source,
}

impl Batch {
    /// Себестоимость единицы: `unit_cost + unit_extra`.
    pub fn unit_cost_total(&self) -> StockResult<Money> {
        Ok(self.unit_cost.checked_add(self.unit_extra)?)
    }
}

/// Движение товара (таблица `stock_moves`): + приход, − расход.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Move {
    pub sku: SkuId,
    pub qty: i64,
    /// `None` — продажа при нулевом остатке, ещё не отнесённая к партии (ТЗ 7.3).
    pub batch: Option<BatchId>,
    /// Себестоимость движения, знак как у количества.
    pub cost: Money,
    pub source: Source,
    pub is_reversal: bool,
}

/// Часть выдачи из одной партии.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IssuePart {
    pub batch: Option<BatchId>,
    pub qty: i64,
    /// Себестоимость единицы на момент выдачи.
    pub unit_cost: Money,
    pub returned: i64,
}

/// Выдача по FIFO для одной строки документа (продажа, списание, недостача).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Issue {
    pub source: Source,
    pub sku: SkuId,
    pub parts: Vec<IssuePart>,
}

impl Issue {
    pub fn qty(&self) -> i64 {
        self.parts.iter().map(|p| p.qty).sum()
    }
    pub fn cost(&self, currency: Currency) -> StockResult<Money> {
        let mut total = Money::zero(currency);
        for p in &self.parts {
            total = total.checked_add(p.unit_cost.checked_mul_qty(p.qty)?)?;
        }
        Ok(total)
    }
    pub fn returned(&self) -> i64 {
        self.parts.iter().map(|p| p.returned).sum()
    }
}

/// Строка прихода.
#[derive(Clone, Copy, Debug)]
pub struct ReceiptLine {
    pub line: u128,
    pub sku: SkuId,
    pub qty: i64,
    pub unit_cost: Money,
}

/// Итог распределения доставки, привязанной к приходу (ТЗ 7.3).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeliveryAllocation {
    /// Сколько легло в себестоимость остатка (через `unit_extra`).
    pub capitalized: Money,
    /// Доля на уже проданные или списанные единицы — в себестоимость продаж месяца расхода.
    pub to_cogs: Money,
    /// Остаток внутри строки (`extra_line − unit_extra × qty`, меньше qty тиын): не делится на единицы поровну.
    /// Относится в расход «Доставка» месяца прихода (ТЗ 7.3, решение Г1 от 02.12.2026).
    pub rounding_residual: Money,
}

/// Партии и движения магазина.
#[derive(Clone, Debug)]
pub struct Ledger {
    currency: Currency,
    batches: Vec<Batch>,
    moves: Vec<Move>,
    issues: Vec<Issue>,
    next_seq: u64,
    next_batch: u128,
}

impl Ledger {
    pub fn new(currency: Currency) -> Self {
        Ledger {
            currency,
            batches: Vec::new(),
            moves: Vec::new(),
            issues: Vec::new(),
            next_seq: 1,
            next_batch: 1,
        }
    }

    /// Партии из базы. Порядок FIFO — порядок в `batches` (сервер читает их по `received_at`);
    /// новые партии получают номера после наибольшего загруженного.
    pub fn with_batches(currency: Currency, batches: Vec<Batch>) -> Self {
        let next_batch = batches.iter().map(|b| b.id.0).max().map_or(1, |m| m.saturating_add(1));
        let batches: Vec<Batch> = batches
            .into_iter()
            .zip(1u64..)
            .map(|(b, seq)| Batch { seq, ..b })
            .collect();
        Ledger {
            currency,
            next_seq: batches.len() as u64 + 1,
            batches,
            moves: Vec::new(),
            issues: Vec::new(),
            next_batch,
        }
    }

    /// Выдача из базы (движения строки документа) — для возврата и отмены проведения.
    pub fn load_issue(&mut self, issue: Issue) {
        self.issues.push(issue);
    }

    pub fn currency(&self) -> Currency {
        self.currency
    }

    pub fn batches(&self) -> &[Batch] {
        &self.batches
    }

    pub fn moves(&self) -> &[Move] {
        &self.moves
    }

    pub fn batch(&self, id: BatchId) -> Option<&Batch> {
        self.batches.iter().find(|b| b.id == id)
    }

    /// Остаток варианта: количество — сумма движений; себестоимость — по партиям
    /// (с доставкой), минус ещё не отнесённые к партии продажи при нулевом остатке.
    pub fn balance(&self, sku: SkuId) -> StockResult<(i64, Money)> {
        let qty: i64 = self.moves.iter().filter(|m| m.sku == sku).map(|m| m.qty).sum();
        let mut cost = Money::zero(self.currency);
        for b in self.batches.iter().filter(|b| b.sku == sku) {
            cost = cost.checked_add(b.unit_cost_total()?.checked_mul_qty(b.qty_left)?)?;
        }
        for m in self.moves.iter().filter(|m| m.sku == sku && m.batch.is_none()) {
            cost = cost.checked_add(m.cost)?;
        }
        Ok((qty, cost))
    }

    /// Приход: новая партия на каждую строку, движение + qty по закупочной цене (ТЗ 7.2).
    pub fn receive(&mut self, doc: u128, lines: &[ReceiptLine]) -> StockResult<Vec<BatchId>> {
        for l in lines {
            if l.qty <= 0 {
                return Err(StockError::QtyNotPositive);
            }
            if l.unit_cost.amount() < 0 {
                return Err(StockError::NegativeCost);
            }
        }
        let mut ids = Vec::with_capacity(lines.len());
        for l in lines {
            let id = BatchId(self.next_batch);
            self.next_batch += 1;
            let source = Source { doc, line: l.line };
            self.batches.push(Batch {
                id,
                sku: l.sku,
                seq: self.next_seq,
                qty_in: l.qty,
                qty_left: l.qty,
                unit_cost: l.unit_cost,
                unit_extra: Money::zero(self.currency),
                receipt: source,
            });
            self.next_seq += 1;
            self.moves.push(Move {
                sku: l.sku,
                qty: l.qty,
                batch: Some(id),
                cost: l.unit_cost.checked_mul_qty(l.qty)?,
                source,
                is_reversal: false,
            });
            ids.push(id);
        }
        Ok(ids)
    }

    /// Отмена проведения прихода: только если ни одна его партия не расходовалась (ТЗ 7.1).
    /// Добавляет сторно-движения, партии удаляются.
    pub fn unpost_receipt(&mut self, doc: u128) -> StockResult<()> {
        let own: Vec<&Batch> = self.batches.iter().filter(|b| b.receipt.doc == doc).collect();
        if own.is_empty() {
            return Err(StockError::UnknownBatch);
        }
        if own.iter().any(|b| b.qty_left != b.qty_in) {
            return Err(StockError::BatchConsumed);
        }
        let mut reversals = Vec::new();
        for b in &own {
            reversals.push(Move {
                sku: b.sku,
                qty: -b.qty_in,
                batch: Some(b.id),
                cost: b.unit_cost.checked_mul_qty(b.qty_in)?.checked_neg()?,
                source: b.receipt,
                is_reversal: true,
            });
        }
        self.moves.extend(reversals);
        self.batches.retain(|b| b.receipt.doc != doc);
        Ok(())
    }

    /// Доставка, привязанная к приходу: делится пропорционально сумме закупа строк (ТЗ 7.3).
    /// На уже израсходованные единицы — в себестоимость продаж, на остаток — в `unit_extra`.
    pub fn allocate_delivery(&mut self, receipt_doc: u128, amount: Money) -> StockResult<DeliveryAllocation> {
        let idx: Vec<usize> = (0..self.batches.len())
            .filter(|&i| self.batches[i].receipt.doc == receipt_doc)
            .collect();
        if idx.is_empty() {
            return Err(StockError::NothingToAllocate);
        }
        let sums: Vec<Money> = idx
            .iter()
            .map(|&i| self.batches[i].unit_cost.checked_mul_qty(self.batches[i].qty_in))
            .collect::<Result<_, _>>()?;
        let shares = split_proportionally(amount, &sums)?;

        let mut capitalized = Money::zero(self.currency);
        let mut to_cogs = Money::zero(self.currency);
        for (&i, share) in idx.iter().zip(shares) {
            let b = &mut self.batches[i];
            let used = b.qty_in - b.qty_left;
            let sold_part = share.mul_div_round(used, b.qty_in)?;
            to_cogs = to_cogs.checked_add(sold_part)?;
            if b.qty_left > 0 {
                let rest = share.checked_sub(sold_part)?;
                let per_unit = rest.mul_div_round(1, b.qty_left)?;
                b.unit_extra = b.unit_extra.checked_add(per_unit)?;
                capitalized = capitalized.checked_add(per_unit.checked_mul_qty(b.qty_left)?)?;
            }
        }
        let rounding_residual = amount.checked_sub(capitalized)?.checked_sub(to_cogs)?;
        Ok(DeliveryAllocation {
            capitalized,
            to_cogs,
            rounding_residual,
        })
    }

    /// Выдача по FIFO (продажа, списание, недостача): по возрастанию порядка прихода (ТЗ 7.3).
    /// `allow_negative` — только для продажи без связи с сервером или с подтверждением (ТЗ 9.1):
    /// недостающее количество оценивается по последней партии и ждёт пересчёта после прихода.
    pub fn issue(&mut self, source: Source, sku: SkuId, qty: i64, allow_negative: bool) -> StockResult<Issue> {
        if qty <= 0 {
            return Err(StockError::QtyNotPositive);
        }
        let mut order: Vec<usize> = (0..self.batches.len())
            .filter(|&i| self.batches[i].sku == sku)
            .collect();
        order.sort_by_key(|&i| self.batches[i].seq);
        let available: i64 = order.iter().map(|&i| self.batches[i].qty_left).sum();
        if available < qty && !allow_negative {
            return Err(StockError::Insufficient {
                available,
                requested: qty,
            });
        }
        let last_cost = match order.last() {
            Some(&i) => Some(self.batches[i].unit_cost_total()?),
            None => None,
        };

        let mut need = qty;
        let mut parts = Vec::new();
        for &i in &order {
            if need == 0 {
                break;
            }
            let b = &mut self.batches[i];
            let take = need.min(b.qty_left);
            if take == 0 {
                continue;
            }
            b.qty_left -= take;
            need -= take;
            parts.push(IssuePart {
                batch: Some(b.id),
                qty: take,
                unit_cost: b.unit_cost_total()?,
                returned: 0,
            });
        }
        if need > 0 {
            let unit_cost = last_cost.ok_or(StockError::NoCostBasis)?;
            parts.push(IssuePart {
                batch: None,
                qty: need,
                unit_cost,
                returned: 0,
            });
        }
        for p in &parts {
            self.moves.push(Move {
                sku,
                qty: -p.qty,
                batch: p.batch,
                cost: p.unit_cost.checked_mul_qty(p.qty)?.checked_neg()?,
                source,
                is_reversal: false,
            });
        }
        let issue = Issue { source, sku, parts };
        self.issues.push(issue.clone());
        Ok(issue)
    }

    /// Возврат части выдачи: единицы восстанавливаются в обратном порядке списания —
    /// сначала последняя партия; себестоимость — как при продаже (ТЗ 7.2, 7.3).
    /// Возвращает себестоимость возвращённых единиц.
    pub fn restore(&mut self, issued: Source, return_source: Source, qty: i64) -> StockResult<Money> {
        if qty <= 0 {
            return Err(StockError::QtyNotPositive);
        }
        let pos = self
            .issues
            .iter()
            .position(|i| i.source == issued)
            .ok_or(StockError::UnknownIssue)?;
        let (sold, returned) = (self.issues[pos].qty(), self.issues[pos].returned());
        if returned + qty > sold {
            return Err(StockError::ReturnExceedsSold {
                sold,
                returned,
                requested: qty,
            });
        }
        self.give_back(pos, return_source, qty, false)
    }

    /// Отмена проведения выдачи (списание): все невозвращённые единицы — в свои партии,
    /// сторно-движения (ТЗ 7.1). Возвращает себестоимость восстановленных единиц.
    pub fn unpost_issue(&mut self, issued: Source) -> StockResult<Money> {
        let pos = self
            .issues
            .iter()
            .position(|i| i.source == issued)
            .ok_or(StockError::UnknownIssue)?;
        let rest = self.issues[pos].qty() - self.issues[pos].returned();
        if rest == 0 {
            return Ok(Money::zero(self.currency));
        }
        self.give_back(pos, issued, rest, true)
    }

    fn give_back(&mut self, pos: usize, return_source: Source, qty: i64, is_reversal: bool) -> StockResult<Money> {
        let sku = self.issues[pos].sku;
        let mut need = qty;
        let mut cost = Money::zero(self.currency);
        let mut new_moves = Vec::new();
        for part in self.issues[pos].parts.iter_mut().rev() {
            if need == 0 {
                break;
            }
            let take = need.min(part.qty - part.returned);
            if take == 0 {
                continue;
            }
            part.returned += take;
            need -= take;
            let part_cost = part.unit_cost.checked_mul_qty(take)?;
            cost = cost.checked_add(part_cost)?;
            if let Some(bid) = part.batch {
                let b = self
                    .batches
                    .iter_mut()
                    .find(|b| b.id == bid)
                    .ok_or(StockError::UnknownBatch)?;
                b.qty_left += take;
            }
            new_moves.push(Move {
                sku,
                qty: take,
                batch: part.batch,
                cost: part_cost,
                source: return_source,
                is_reversal,
            });
        }
        self.moves.extend(new_moves);
        Ok(cost)
    }

    /// Излишек по инвентаризации: новая партия по себестоимости последней партии варианта (ТЗ 7.2).
    pub fn surplus(&mut self, source: Source, sku: SkuId, qty: i64) -> StockResult<BatchId> {
        if qty <= 0 {
            return Err(StockError::QtyNotPositive);
        }
        let unit_cost = self
            .batches
            .iter()
            .filter(|b| b.sku == sku)
            .max_by_key(|b| b.seq)
            .map(Batch::unit_cost_total)
            .transpose()?
            .ok_or(StockError::NoCostBasis)?;
        let ids = self.receive(
            source.doc,
            &[ReceiptLine {
                line: source.line,
                sku,
                qty,
                unit_cost,
            }],
        )?;
        ids.first().copied().ok_or(StockError::UnknownBatch)
    }
}

/// Делит сумму пропорционально весам; остаток округления — в строку с наибольшим весом (ТЗ 7.3, 7.5).
pub fn split_proportionally(amount: Money, weights: &[Money]) -> StockResult<Vec<Money>> {
    let total = Money::sum(amount.currency(), weights.iter().copied())?;
    if weights.is_empty() || total.is_zero() {
        return Err(StockError::NothingToAllocate);
    }
    let mut parts: Vec<Money> = weights
        .iter()
        .map(|w| amount.mul_div_round(w.amount(), total.amount()))
        .collect::<Result<_, _>>()?;
    let distributed = Money::sum(amount.currency(), parts.iter().copied())?;
    let diff = amount.checked_sub(distributed)?;
    if !diff.is_zero() {
        let largest = weights
            .iter()
            .enumerate()
            .max_by_key(|(i, w)| (w.amount(), std::cmp::Reverse(*i)))
            .map(|(i, _)| i)
            .unwrap_or(0);
        parts[largest] = parts[largest].checked_add(diff)?;
    }
    Ok(parts)
}

/// Партия варианта: сколько пришло и сколько осталось по её движениям (приход минус выдачи плюс возвраты).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CountedBatch {
    pub qty_in: i64,
    pub by_moves: i64,
}

/// Остатки партий одного варианта по движениям нескольких компьютеров, в порядке FIFO (ADR-0063). Два компьютера без
/// связи могли продать одну и ту же пару: перерасход партии берётся из следующих, как если бы продажи шли на одном
/// компьютере; чего не хватило совсем — остаётся минусом в остатке варианта.
pub fn left_by_moves(batches: &[CountedBatch]) -> Vec<i64> {
    let mut over: i64 = batches.iter().map(|b| (-b.by_moves).max(0)).sum();
    batches
        .iter()
        .map(|b| {
            let left = b.by_moves.clamp(0, b.qty_in);
            let take = over.min(left);
            over -= take;
            left - take
        })
        .collect()
}

/// Проданное без остатка — по пришедшим позже партиям (ТЗ §7.3): `open` — единицы без партии, от ранней продажи к
/// поздней, `left` — остатки партий в порядке FIFO. Ответ: номер продажи, номер партии, сколько единиц.
pub fn assign_open(open: &[i64], left: &[i64]) -> Vec<(usize, usize, i64)> {
    let mut out = Vec::new();
    let mut batch = 0;
    let mut have = left.first().copied().unwrap_or(0);
    for (i, &qty) in open.iter().enumerate() {
        let mut need = qty;
        while need > 0 && batch < left.len() {
            let take = need.min(have);
            if take > 0 {
                out.push((i, batch, take));
                need -= take;
                have -= take;
            }
            if have <= 0 {
                batch += 1;
                have = left.get(batch).copied().unwrap_or(0);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const K: Currency = Currency::KZT;
    fn t(tenge: i64) -> Money {
        Money::new(tenge * 100, K)
    }
    fn src(doc: u128, line: u128) -> Source {
        Source { doc, line }
    }
    const A: SkuId = SkuId(1);
    const B: SkuId = SkuId(2);

    #[test]
    fn receipt_creates_a_batch_per_line_and_positive_moves() {
        let mut l = Ledger::new(K);
        let ids = l
            .receive(
                1,
                &[
                    ReceiptLine {
                        line: 1,
                        sku: A,
                        qty: 2,
                        unit_cost: t(12_000),
                    },
                    ReceiptLine {
                        line: 2,
                        sku: B,
                        qty: 3,
                        unit_cost: t(5_000),
                    },
                ],
            )
            .unwrap();
        assert_eq!(ids.len(), 2);
        assert_eq!(l.balance(A).unwrap(), (2, t(24_000)));
        assert_eq!(l.balance(B).unwrap(), (3, t(15_000)));
        assert_eq!(l.moves().len(), 2);
        assert_eq!(l.currency(), K);
        assert_eq!(l.batch(ids[0]).map(|b| b.qty_in), Some(2));
    }

    #[test]
    fn ledger_from_stored_batches_keeps_fifo_order_and_new_ids() {
        let stored = |id: u128, qty_left: i64, cost: i64| Batch {
            id: BatchId(id),
            sku: A,
            seq: 0,
            qty_in: 2,
            qty_left,
            unit_cost: t(cost),
            unit_extra: t(0),
            receipt: src(id, id),
        };
        // Порядок из базы: сначала партия 900 (старше), затем 500.
        let mut l = Ledger::with_batches(K, vec![stored(900, 1, 100), stored(500, 2, 150)]);
        assert_eq!(l.balance(A).unwrap().1, t(400));
        let issue = l.issue(src(7, 1), A, 2, false).unwrap();
        assert_eq!(issue.parts[0].batch, Some(BatchId(900)));
        assert_eq!(issue.parts[1].batch, Some(BatchId(500)));
        assert_eq!(issue.cost(K).unwrap(), t(250));
        let ids = l
            .receive(
                8,
                &[ReceiptLine {
                    line: 1,
                    sku: A,
                    qty: 1,
                    unit_cost: t(1),
                }],
            )
            .unwrap();
        assert_eq!(ids, vec![BatchId(901)]);
    }

    #[test]
    fn unposting_a_writeoff_returns_units_to_their_batches() {
        let mut l = Ledger::new(K);
        for (doc, cost) in [(1, 100), (2, 150)] {
            l.receive(
                doc,
                &[ReceiptLine {
                    line: 1,
                    sku: A,
                    qty: 2,
                    unit_cost: t(cost),
                }],
            )
            .unwrap();
        }
        let issued = l.issue(src(9, 1), A, 3, false).unwrap();
        // Сервер загружает выдачу из движений в новый Ledger.
        let mut fresh = Ledger::with_batches(K, l.batches().to_vec());
        fresh.load_issue(issued);
        assert_eq!(fresh.unpost_issue(src(9, 1)).unwrap(), t(350));
        assert!(fresh.batches().iter().all(|b| b.qty_left == 2));
        assert!(fresh.moves().iter().all(|m| m.is_reversal && m.qty > 0));
        assert_eq!(fresh.moves().iter().map(|m| m.qty).sum::<i64>(), 3);
        // Повторная отмена ничего не меняет; неизвестная выдача — ошибка.
        assert_eq!(fresh.unpost_issue(src(9, 1)).unwrap(), t(0));
        assert_eq!(fresh.unpost_issue(src(9, 2)), Err(StockError::UnknownIssue));
    }

    #[test]
    fn receipt_validates_lines() {
        let mut l = Ledger::new(K);
        assert_eq!(
            l.receive(
                1,
                &[ReceiptLine {
                    line: 1,
                    sku: A,
                    qty: 0,
                    unit_cost: t(1)
                }]
            ),
            Err(StockError::QtyNotPositive)
        );
        assert_eq!(
            l.receive(
                1,
                &[ReceiptLine {
                    line: 1,
                    sku: A,
                    qty: 1,
                    unit_cost: t(-1)
                }]
            ),
            Err(StockError::NegativeCost)
        );
        assert!(l.batches().is_empty());
    }

    #[test]
    fn fifo_takes_oldest_batches_first_across_several_batches() {
        let mut l = Ledger::new(K);
        l.receive(
            1,
            &[ReceiptLine {
                line: 1,
                sku: A,
                qty: 2,
                unit_cost: t(100),
            }],
        )
        .unwrap();
        l.receive(
            2,
            &[ReceiptLine {
                line: 1,
                sku: A,
                qty: 2,
                unit_cost: t(150),
            }],
        )
        .unwrap();
        let i = l.issue(src(10, 1), A, 3, false).unwrap();
        assert_eq!(
            i.parts.iter().map(|p| (p.qty, p.unit_cost)).collect::<Vec<_>>(),
            vec![(2, t(100)), (1, t(150))]
        );
        assert_eq!(i.cost(K).unwrap(), t(350));
        assert_eq!(l.balance(A).unwrap(), (1, t(150)));
    }

    #[test]
    fn issue_beyond_stock_is_refused_unless_allowed_then_costed_by_last_batch() {
        let mut l = Ledger::new(K);
        l.receive(
            1,
            &[ReceiptLine {
                line: 1,
                sku: A,
                qty: 1,
                unit_cost: t(100),
            }],
        )
        .unwrap();
        assert_eq!(
            l.issue(src(10, 1), A, 2, false),
            Err(StockError::Insufficient {
                available: 1,
                requested: 2
            })
        );
        let i = l.issue(src(10, 1), A, 2, true).unwrap();
        assert_eq!(
            i.parts.last().map(|p| (p.batch, p.qty, p.unit_cost)),
            Some((None, 1, t(100)))
        );
        assert_eq!(l.balance(A).unwrap(), (-1, t(-100)));
        assert_eq!(l.issue(src(11, 1), B, 1, true), Err(StockError::NoCostBasis));
        assert_eq!(l.issue(src(11, 1), A, 0, true), Err(StockError::QtyNotPositive));
    }

    #[test]
    fn return_restores_last_batch_first_with_sale_cost_and_not_more_than_sold() {
        let mut l = Ledger::new(K);
        l.receive(
            1,
            &[ReceiptLine {
                line: 1,
                sku: A,
                qty: 2,
                unit_cost: t(100),
            }],
        )
        .unwrap();
        let b2 = l
            .receive(
                2,
                &[ReceiptLine {
                    line: 1,
                    sku: A,
                    qty: 1,
                    unit_cost: t(150),
                }],
            )
            .unwrap()[0];
        l.issue(src(10, 1), A, 3, false).unwrap();
        assert_eq!(l.restore(src(10, 1), src(20, 1), 1).unwrap(), t(150));
        assert_eq!(l.batch(b2).map(|b| b.qty_left), Some(1));
        assert_eq!(l.restore(src(10, 1), src(21, 1), 2).unwrap(), t(200));
        assert_eq!(
            l.restore(src(10, 1), src(22, 1), 1),
            Err(StockError::ReturnExceedsSold {
                sold: 3,
                returned: 3,
                requested: 1
            })
        );
        assert_eq!(l.restore(src(99, 1), src(22, 1), 1), Err(StockError::UnknownIssue));
        assert_eq!(l.restore(src(10, 1), src(22, 1), 0), Err(StockError::QtyNotPositive));
        assert_eq!(l.balance(A).unwrap(), (3, t(350)));
    }

    #[test]
    fn unpost_receipt_only_while_untouched() {
        let mut l = Ledger::new(K);
        l.receive(
            1,
            &[ReceiptLine {
                line: 1,
                sku: A,
                qty: 2,
                unit_cost: t(100),
            }],
        )
        .unwrap();
        l.receive(
            2,
            &[ReceiptLine {
                line: 1,
                sku: B,
                qty: 1,
                unit_cost: t(100),
            }],
        )
        .unwrap();
        l.issue(src(10, 1), A, 1, false).unwrap();
        assert_eq!(l.unpost_receipt(1), Err(StockError::BatchConsumed));
        l.unpost_receipt(2).unwrap();
        assert_eq!(l.balance(B).unwrap(), (0, t(0)));
        assert!(l.moves().iter().any(|m| m.is_reversal && m.sku == B && m.qty == -1));
        assert_eq!(l.unpost_receipt(2), Err(StockError::UnknownBatch));
    }

    #[test]
    fn delivery_is_split_by_purchase_sum_and_partly_sold_share_goes_to_cogs() {
        let mut l = Ledger::new(K);
        l.receive(
            1,
            &[
                ReceiptLine {
                    line: 1,
                    sku: A,
                    qty: 2,
                    unit_cost: t(300),
                },
                ReceiptLine {
                    line: 2,
                    sku: B,
                    qty: 1,
                    unit_cost: t(400),
                },
            ],
        )
        .unwrap();
        l.issue(src(10, 1), A, 1, false).unwrap();
        // Сумма закупа 600 и 400 → доставка 100 делится 60 / 40; у A продана половина → 30 в COGS.
        let r = l.allocate_delivery(1, t(100)).unwrap();
        assert_eq!(
            r,
            DeliveryAllocation {
                capitalized: t(70),
                to_cogs: t(30),
                rounding_residual: t(0)
            }
        );
        assert_eq!(l.balance(A).unwrap(), (1, t(330)));
        assert_eq!(l.balance(B).unwrap(), (1, t(440)));
        assert_eq!(l.allocate_delivery(9, t(1)), Err(StockError::NothingToAllocate));
    }

    #[test]
    fn delivery_rounding_residual_is_reported_not_lost() {
        let mut l = Ledger::new(K);
        l.receive(
            1,
            &[ReceiptLine {
                line: 1,
                sku: A,
                qty: 3,
                unit_cost: t(100),
            }],
        )
        .unwrap();
        let r = l.allocate_delivery(1, Money::new(100, K)).unwrap();
        assert_eq!(r.capitalized, Money::new(99, K));
        assert_eq!(r.rounding_residual, Money::new(1, K));
    }

    #[test]
    fn surplus_is_a_new_batch_at_the_last_batch_cost() {
        let mut l = Ledger::new(K);
        l.receive(
            1,
            &[ReceiptLine {
                line: 1,
                sku: A,
                qty: 1,
                unit_cost: t(100),
            }],
        )
        .unwrap();
        l.receive(
            2,
            &[ReceiptLine {
                line: 1,
                sku: A,
                qty: 1,
                unit_cost: t(120),
            }],
        )
        .unwrap();
        let id = l.surplus(src(30, 1), A, 2).unwrap();
        assert_eq!(l.batch(id).map(|b| (b.qty_in, b.unit_cost)), Some((2, t(120))));
        assert_eq!(l.surplus(src(30, 2), B, 1), Err(StockError::NoCostBasis));
        assert_eq!(l.surplus(src(30, 2), A, 0), Err(StockError::QtyNotPositive));
    }

    #[test]
    fn split_gives_remainder_to_the_largest_weight() {
        let parts = split_proportionally(
            Money::new(100, K),
            &[Money::new(1, K), Money::new(1, K), Money::new(1, K)],
        )
        .unwrap();
        assert_eq!(parts.iter().map(|m| m.amount()).collect::<Vec<_>>(), vec![34, 33, 33]);
        let parts = split_proportionally(Money::new(10, K), &[Money::new(1, K), Money::new(3, K)]).unwrap();
        assert_eq!(parts.iter().map(|m| m.amount()).collect::<Vec<_>>(), vec![3, 7]);
        assert_eq!(
            split_proportionally(Money::new(10, K), &[]),
            Err(StockError::NothingToAllocate)
        );
        assert_eq!(
            split_proportionally(Money::new(10, K), &[Money::new(0, K)]),
            Err(StockError::NothingToAllocate)
        );
    }

    #[test]
    fn batches_counted_from_moves_of_several_computers() {
        let left = |b: &[(i64, i64)]| {
            left_by_moves(
                &b.iter()
                    .map(|&(qty_in, by_moves)| CountedBatch { qty_in, by_moves })
                    .collect::<Vec<_>>(),
            )
        };
        assert_eq!(left(&[(5, 2), (3, 3)]), [2, 3], "обычный остаток");
        assert_eq!(left(&[(5, -1), (3, 3)]), [0, 2], "перерасход первой партии — из второй");
        assert_eq!(left(&[(1, -1)]), [0], "последняя пара продана дважды");
        assert_eq!(
            left(&[(5, 6)]),
            [5],
            "вернули дважды: больше пришедшего в партии не бывает"
        );
    }

    #[test]
    fn open_sales_take_later_batches_in_order() {
        // Без партии продано 2, затем 3; пришло 1 и 3 — последняя единица ждёт следующей приёмки.
        assert_eq!(assign_open(&[2, 3], &[1, 0, 3]), vec![(0, 0, 1), (0, 2, 1), (1, 2, 2)]);
        assert_eq!(assign_open(&[1], &[5]), vec![(0, 0, 1)]);
        assert!(assign_open(&[1], &[]).is_empty());
        assert!(assign_open(&[], &[4]).is_empty());
    }
}
