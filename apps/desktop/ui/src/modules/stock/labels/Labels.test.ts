import { sheetFor, kindOf } from "./kinds";
import { priceText } from "./Labels";

describe("печать этикеток (ADR-0025)", () => {
  it("цена у уценки — с «было», у остальных — просто цена", () => {
    expect(priceText({ price: 1_920_000, old_price: 2_400_000 })).toBe("19\u00a0200\u00a0₸ · было 24\u00a0000\u00a0₸");
    expect(priceText({ price: 2_310_000, old_price: null })).toBe("23\u00a0100\u00a0₸");
  });

  it("лист A4: 58×40 и мельче — 21 наклейка 70 × 42,3, 58×60 — 12 наклеек 70 × 67,7", () => {
    expect(sheetFor(kindOf("classic"))).toMatchObject({ cols: 3, rows: 7, w: 70, h: 42.3 });
    expect(sheetFor(kindOf("mini"))).toMatchObject({ cols: 3, rows: 7 });
    expect(sheetFor(kindOf("showcase"))).toMatchObject({ cols: 3, rows: 4, w: 70, h: 67.7, top: 13.1 });
  });
});
