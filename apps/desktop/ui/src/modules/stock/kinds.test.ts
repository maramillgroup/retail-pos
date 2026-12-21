import { lineNote, stockHref, stockRoute } from "./kinds";

describe("адреса раздела «Склад»", () => {
  it("вкладка и документ из адреса; без вкладки и неизвестное — «Товары» (ADR-0026)", () => {
    expect(stockRoute("#/stock")).toEqual({ tab: "products", id: null });
    expect(stockRoute("#/stock/labels?from=products&skus=a,b")).toEqual({ tab: "labels", id: null });
    expect(stockRoute("#/stock/writeoffs")).toEqual({ tab: "writeoffs", id: null });
    expect(stockRoute("#/stock/receipts/abc")).toEqual({ tab: "receipts", id: "abc" });
    expect(stockRoute("#/stock/labels/doc1")).toEqual({ tab: "labels", id: "doc1" });
    expect(stockRoute("#/stock/receipts/abc/excel")).toEqual({ tab: "receipts", id: "abc", sub: "excel" });
    expect(stockRoute("#/stock/unknown")).toEqual({ tab: "products", id: null });
    expect(stockHref("revaluations", "x")).toBe("#/stock/revaluations/x");
  });
});

describe("сообщение после правки позиций — одно для всех документов (замечание 9)", () => {
  it("добавлено, изменено, убрано", () => {
    expect(lineNote("receipts", "added", "Ботильоны замша", "2 пары")).toBe("Добавлено в приход: Ботильоны замша · 2\u00a0пары");
    expect(lineNote("writeoffs", "changed", "Ботильоны замша", "1 пара")).toBe("Изменено в списании: Ботильоны замша · 1\u00a0пара");
    expect(lineNote("revaluations", "removed", "Ботильоны замша")).toBe("Убрано из переоценки: Ботильоны замша");
    // 253: число и единица не разрываются на узком окне.
    expect(lineNote("revaluations", "added", "Сапоги", "4 пары · 2 шт.")).toBe("Добавлено в переоценку: Сапоги · 4\u00a0пары · 2\u00a0шт.");
  });
});
