import { describe, expect, it } from "vitest";
import { sheetPages, type SheetUnit } from "./share";

/** Таблица: шапка 10, строки по 20; после неё — подписи. */
const table = (rows: number, sign = false): SheetUnit[] => {
  const out: SheetUnit[] = Array.from({ length: rows }, (_, i) => ({ piece: 0, at: i, next: i + 1, top: i === 0 ? 0 : 10 + i * 20, bottom: 30 + i * 20, head: 10, glue: false }));
  if (sign) out.push({ piece: 1, at: 0, next: 1, top: 10 + rows * 20, bottom: 40 + rows * 20, head: 0, glue: true });
  return out;
};
const sizes = (p: SheetUnit[][]) => p.map((x) => x.length);

describe("документ страницами A4 (ADR-0148)", () => {
  it("все строки на страницах, на каждой — место под повтор шапки", () => {
    // Страница 110: шапка 10 и пять строк по 20.
    expect(sizes(sheetPages(table(12), 110))).toEqual([5, 5, 2]);
    expect(sheetPages(table(934), 110).flat()).toHaveLength(934);
  });

  it("подписи не уходят на пустую страницу: с ними переходит последняя строка", () => {
    expect(sizes(sheetPages(table(5, true), 110))).toEqual([4, 2]);
  });

  it("строка выше страницы остаётся одна и не зацикливает разбивку", () => {
    const units = table(3);
    units[1].bottom = 500;
    units[2] = { ...units[2], top: 500, bottom: 520 };
    expect(sizes(sheetPages(units, 110))).toEqual([1, 1, 1]);
  });

  it("помещается — одна страница", () => {
    expect(sizes(sheetPages(table(5), 110))).toEqual([5]);
  });
});
