//! Свойства расчётов (ТЗ 12.3): «остаток = Σ движений», «провести + отменить = исходное состояние»,
//! себестоимость остатка равна сумме по партиям, FIFO не создаёт и не теряет денег.

#![allow(clippy::unwrap_used)]

use domain::money::{Currency, Money};
use domain::stock::{Ledger, ReceiptLine, SkuId, Source};
use proptest::prelude::*;

const KZT: Currency = Currency::KZT;

#[derive(Clone, Debug)]
enum Op {
    Receive { sku: u8, qty: i64, cost: i64 },
    Issue { sku: u8, qty: i64 },
    Return { nth: usize, qty: i64 },
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        (0u8..3, 1i64..10, 0i64..5_000_000).prop_map(|(sku, qty, cost)| Op::Receive { sku, qty, cost }),
        (0u8..3, 1i64..8).prop_map(|(sku, qty)| Op::Issue { sku, qty }),
        (0usize..20, 1i64..4).prop_map(|(nth, qty)| Op::Return { nth, qty }),
    ]
}

fn run(ops: &[Op]) -> (Ledger, i64, Money) {
    let mut l = Ledger::new(KZT);
    let mut issued: Vec<Source> = Vec::new();
    let mut issued_cost = Money::zero(KZT);
    let mut received = 0i64;
    for (n, o) in ops.iter().enumerate() {
        let n = n as u128 + 1;
        match *o {
            Op::Receive { sku, qty, cost } => {
                l.receive(
                    n,
                    &[ReceiptLine {
                        line: 1,
                        sku: SkuId(sku.into()),
                        qty,
                        unit_cost: Money::new(cost, KZT),
                    }],
                )
                .unwrap();
                received += qty;
            }
            Op::Issue { sku, qty } => {
                let src = Source { doc: n, line: 1 };
                if let Ok(i) = l.issue(src, SkuId(sku.into()), qty, false) {
                    issued_cost = issued_cost.checked_add(i.cost(KZT).unwrap()).unwrap();
                    issued.push(src);
                }
            }
            Op::Return { nth, qty } => {
                if let Some(src) = issued.get(nth).copied()
                    && let Ok(c) = l.restore(src, Source { doc: n, line: 1 }, qty)
                {
                    issued_cost = issued_cost.checked_sub(c).unwrap();
                }
            }
        }
    }
    (l, received, issued_cost)
}

proptest! {
    #[test]
    fn balance_equals_sum_of_moves_and_cost_is_conserved(ops in prop::collection::vec(op(), 1..40)) {
        let (l, _, issued_cost) = run(&ops);
        let mut received_cost = Money::zero(KZT);
        for sku in 0u128..3 {
            let s = SkuId(sku);
            let (qty, cost) = l.balance(s).unwrap();
            let moves_qty: i64 = l.moves().iter().filter(|m| m.sku == s).map(|m| m.qty).sum();
            let left: i64 = l.batches().iter().filter(|b| b.sku == s).map(|b| b.qty_left).sum();
            prop_assert_eq!(qty, moves_qty);
            prop_assert_eq!(qty, left);
            prop_assert!(qty >= 0, "без разрешения остаток не уходит в минус");
            let by_moves = Money::sum(KZT, l.moves().iter().filter(|m| m.sku == s).map(|m| m.cost)).unwrap();
            prop_assert_eq!(cost, by_moves, "без доставки себестоимость остатка = Σ движений");
        }
        for b in l.batches() {
            received_cost = received_cost.checked_add(b.unit_cost.checked_mul_qty(b.qty_in).unwrap()).unwrap();
        }
        let left_cost = Money::sum(KZT, (0u128..3).map(|s| l.balance(SkuId(s)).unwrap().1)).unwrap();
        prop_assert_eq!(left_cost.checked_add(issued_cost).unwrap(), received_cost, "FIFO не создаёт и не теряет денег");
    }

    #[test]
    fn post_then_unpost_returns_to_the_initial_state(
        lines in prop::collection::vec((0u8..3, 1i64..10, 0i64..5_000_000), 1..6)
    ) {
        let mut l = Ledger::new(KZT);
        let rl: Vec<ReceiptLine> = lines.iter().enumerate()
            .map(|(i, &(sku, qty, cost))| ReceiptLine { line: i as u128, sku: SkuId(sku.into()), qty, unit_cost: Money::new(cost, KZT) })
            .collect();
        l.receive(7, &rl).unwrap();
        l.unpost_receipt(7).unwrap();
        prop_assert!(l.batches().is_empty());
        for sku in 0u128..3 {
            prop_assert_eq!(l.balance(SkuId(sku)).unwrap(), (0, Money::zero(KZT)));
        }
    }
}
