import { expect, test } from "vitest";
import { afterPosted } from "./posted";

const cart = (...rows: [string, number][]) => rows.map(([sku_id, qty]) => ({ sku_id, qty, discount: 500, discount_bp: null }));
const check = (...rows: [string, number][]) => ({ lines: rows.map(([sku_id, qty]) => ({ sku_id, qty })) }) as Parameters<typeof afterPosted>[1];
const fresh = (sku_id: string, qty: number) => ({ sku_id, qty, discount: 0, discount_bp: null });

test("1101: тот же чек — остатка нет", () => {
  expect(afterPosted(cart(["a", 1], ["b", 2]), check(["b", 2], ["a", 1]))).toEqual({ rest: [], gone: false });
});

test("1101: добавленное после оплаты остаётся, скидка прежнего чека на него не переходит", () => {
  expect(afterPosted(cart(["a", 3], ["b", 1]), check(["a", 1]))).toEqual({ rest: [fresh("a", 2), fresh("b", 1)], gone: false });
});

test("1101: убранное после оплаты — в проведённом чеке", () => {
  expect(afterPosted([], check(["a", 1]))).toEqual({ rest: [], gone: true });
  expect(afterPosted(cart(["a", 1], ["b", 1]), check(["a", 2]))).toEqual({ rest: [fresh("b", 1)], gone: true });
});
