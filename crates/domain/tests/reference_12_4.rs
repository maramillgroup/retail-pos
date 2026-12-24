//! Эталонный набор данных для приёмки (ТЗ 12.4): каждый шаг и итоговый P&L — точными числами ТЗ.

#![allow(clippy::unwrap_used)]

use domain::money::{Currency, Money};
use domain::pnl::{PeriodTotals, compute};
use domain::pricing::{line_amount, percent_discount, refund_amount};
use domain::stock::{Ledger, ReceiptLine, SkuId, Source, StockError};

const KZT: Currency = Currency::KZT;
/// Шаг округления цены и скидки в чеке для Казахстана — целый тенге (ТЗ 7.3).
const STEP: i64 = 100;
const SIZE_37: SkuId = SkuId(37);
const SIZE_38: SkuId = SkuId(38);

fn t(tenge: i64) -> Money {
    Money::new(tenge * 100, KZT)
}

#[test]
fn reference_data_set_12_4() {
    let mut ledger = Ledger::new(KZT);

    // 1. Приход № 1: Ботильоны, 37 × 2, 38 × 2, закуп 12 000 ₸, цена 24 000 ₸ → остаток 4 пары, себестоимость 48 000 ₸.
    ledger
        .receive(
            1,
            &[
                ReceiptLine {
                    line: 1,
                    sku: SIZE_37,
                    qty: 2,
                    unit_cost: t(12_000),
                },
                ReceiptLine {
                    line: 2,
                    sku: SIZE_38,
                    qty: 2,
                    unit_cost: t(12_000),
                },
            ],
        )
        .unwrap();
    let stock = |l: &Ledger| -> (i64, Money) {
        let (q37, c37) = l.balance(SIZE_37).unwrap();
        let (q38, c38) = l.balance(SIZE_38).unwrap();
        (q37 + q38, c37.checked_add(c38).unwrap())
    };
    assert_eq!(stock(&ledger), (4, t(48_000)), "шаг 1");

    // 2. Расход «Доставка» 4 000 ₸, привязан к приходу № 1 → unit_extra = 1 000 ₸; себестоимость остатка 52 000 ₸;
    //    расходы месяца не изменились (вся сумма ушла в партии).
    let delivery = ledger.allocate_delivery(1, t(4_000)).unwrap();
    assert!(
        ledger.batches().iter().all(|b| b.unit_extra == t(1_000)),
        "шаг 2: unit_extra"
    );
    assert_eq!(stock(&ledger).1, t(52_000), "шаг 2: себестоимость остатка");
    assert_eq!(
        (delivery.capitalized, delivery.to_cogs, delivery.rounding_residual),
        (t(4_000), t(0), t(0))
    );
    let month_expenses = t(0);

    // 3. Приход № 2: те же Ботильоны 37 × 1 по 14 000 ₸ → две партии размера 37.
    ledger
        .receive(
            2,
            &[ReceiptLine {
                line: 1,
                sku: SIZE_37,
                qty: 1,
                unit_cost: t(14_000),
            }],
        )
        .unwrap();
    assert_eq!(ledger.batches().iter().filter(|b| b.sku == SIZE_37).count(), 2, "шаг 3");

    // 4. Продажа 3 пар размера 37 (последняя — из партии № 2) со скидкой 10 % → выручка 64 800 ₸;
    //    COGS 13 000 + 13 000 + 14 000 = 40 000 ₸.
    let sale = Source { doc: 100, line: 1 };
    let discount = percent_discount(t(24_000), 3, 1_000, STEP).unwrap();
    let sale_amount = line_amount(t(24_000), 3, discount).unwrap();
    assert_eq!(sale_amount, t(64_800), "шаг 4: выручка");
    let issue = ledger.issue(sale, SIZE_37, 3, false).unwrap();
    let unit_costs: Vec<Money> = issue
        .parts
        .iter()
        .flat_map(|p| std::iter::repeat_n(p.unit_cost, p.qty as usize))
        .collect();
    assert_eq!(
        unit_costs,
        vec![t(13_000), t(13_000), t(14_000)],
        "шаг 4: FIFO по партиям"
    );
    let sale_cost = issue.cost(KZT).unwrap();
    assert_eq!(sale_cost, t(40_000), "шаг 4: COGS");

    // 5. Возврат 1 пары размера 37 из чека шага 4 → выручка 43 200 ₸; пара вернулась в свою партию (№ 2).
    let refund = refund_amount(sale_amount, 3, 0, 1).unwrap();
    let return_cost = ledger.restore(sale, Source { doc: 101, line: 1 }, 1).unwrap();
    assert_eq!(sale_amount.checked_sub(refund).unwrap(), t(43_200), "шаг 5: выручка");
    assert_eq!(return_cost, t(14_000), "шаг 5: себестоимость возврата — партия № 2");
    let batch2 = ledger.batches().iter().find(|b| b.receipt.doc == 2).unwrap();
    assert_eq!(batch2.qty_left, 1, "шаг 5: пара в своей партии");

    // 6. Списание 1 пары 38 (брак) → расход «Списания» 13 000 ₸.
    let writeoff = ledger
        .issue(Source { doc: 200, line: 1 }, SIZE_38, 1, false)
        .unwrap()
        .cost(KZT)
        .unwrap();
    assert_eq!(writeoff, t(13_000), "шаг 6");

    // 7. Инвентаризация: размер 38 — учёт 1, факт 0 → автоматическое списание, недостача по себестоимости.
    let book = ledger.balance(SIZE_38).unwrap().0;
    let fact = 0;
    assert_eq!(book - fact, 1, "шаг 7: недостача 1 пара");
    let shortage = ledger
        .issue(Source { doc: 201, line: 1 }, SIZE_38, book - fact, false)
        .unwrap()
        .cost(KZT)
        .unwrap();
    assert_eq!(shortage, t(13_000), "шаг 7: недостача по себестоимости");

    // 8. Отмена проведения прихода № 1 → отказ: партия уже расходовалась.
    assert_eq!(ledger.unpost_receipt(1), Err(StockError::BatchConsumed), "шаг 8");

    // 9. P&L месяца: выручка 43 200; себестоимость 26 000; валовая прибыль 17 200; списания 26 000
    //    (брак 13 000 + недостача 13 000); чистая прибыль −8 800; доставка в расходы не попала.
    let pnl = compute(&PeriodTotals {
        sales: sale_amount,
        returns: refund,
        sales_cost: sale_cost,
        returns_cost: return_cost,
        without_cost: Money::zero(Currency::KZT),
        delivery_to_cogs: delivery.to_cogs,
        expenses: month_expenses,
        writeoffs: writeoff.checked_add(shortage).unwrap(),
    })
    .unwrap();
    assert_eq!(pnl.revenue, t(43_200), "шаг 9: выручка");
    assert_eq!(pnl.cogs, t(26_000), "шаг 9: себестоимость");
    assert_eq!(pnl.gross_profit, t(17_200), "шаг 9: валовая прибыль");
    assert_eq!(pnl.writeoffs, t(26_000), "шаг 9: списания");
    assert_eq!(pnl.expenses, t(0), "шаг 9: доставка в расходы не попала");
    assert_eq!(pnl.net_profit, t(-8_800), "шаг 9: чистая прибыль");
    assert_eq!(pnl.gross_margin_bp, Some(3_981), "валовая маржа 39,81 %");

    // Остатки после всех шагов: 37 — одна пара партии № 2 (14 000 ₸), 38 — ноль.
    assert_eq!(ledger.balance(SIZE_37).unwrap(), (1, t(14_000)));
    assert_eq!(ledger.balance(SIZE_38).unwrap(), (0, t(0)));
}
