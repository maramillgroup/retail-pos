import { itemNames, lineNote, namesCell, stockHref, stockRoute } from "./kinds";

describe("адреса раздела «Склад»", () => {
  it("вкладка и документ из адреса; без вкладки и неизвестное — «Товары» (ADR-0026)", () => {
    expect(stockRoute("#/stock")).toEqual({ tab: "products", id: null });
    // Отдельного экрана этикеток нет — печать в окне «Печать и экспорт» (ADR-0049).
    expect(stockRoute("#/stock/labels")).toEqual({ tab: "products", id: null });
    expect(stockRoute("#/stock/writeoffs")).toEqual({ tab: "writeoffs", id: null });
    expect(stockRoute("#/stock/receipts/abc")).toEqual({ tab: "receipts", id: "abc" });
    expect(stockRoute("#/stock/receipts/abc/excel")).toEqual({ tab: "receipts", id: "abc", sub: "excel" });
    expect(stockRoute("#/stock/inventory/abc")).toEqual({ tab: "inventory", id: "abc" });
    expect(stockRoute("#/stock/inventory?tab=reviews")).toEqual({ tab: "inventory", id: null });
    expect(stockRoute("#/stock/unknown")).toEqual({ tab: "products", id: null });
    expect(stockHref("revaluations", "x")).toBe("#/stock/revaluations/x");
  });
});

describe("сообщение после правки позиций — одно для всех документов (замечание 9)", () => {
  it("добавлено, изменено, убрано", () => {
    expect(lineNote("receipts", "added", "Ботильоны замша", "2 пары")).toBe("Добавлено в приёмку: Ботильоны замша · 2\u00a0пары");
    expect(lineNote("writeoffs", "changed", "Ботильоны замша", "1 пара")).toBe("Изменено в списании: Ботильоны замша · 1\u00a0пара");
    expect(lineNote("revaluations", "removed", "Ботильоны замша")).toBe("Убрано из переоценки: Ботильоны замша");
    // 253: число и единица не разрываются на узком окне.
    expect(lineNote("revaluations", "added", "Сапоги", "4 пары · 2 шт.")).toBe("Добавлено в переоценку: Сапоги · 4\u00a0пары · 2\u00a0шт.");
  });
});

describe("ячейка «Товары» в списке приёмок (макет ReceiptList)", () => {
  it("названия без размеров и количества", () => {
    expect(itemNames(["Сапоги «Вива» · 36 × 2, 37", "Крем"])).toEqual(["Сапоги «Вива»", "Крем"]);
  });

  it("один и два товара — целиком, больше — первый и «и ещё N»", () => {
    expect(namesCell([])).toBe("—");
    expect(namesCell(["Туфли «Лоретта» · 36 × 2"])).toBe("Туфли «Лоретта»");
    expect(namesCell(["Ботинки «Нора» · 38", "Сапоги «Вива» · 37"])).toBe("Ботинки «Нора», сапоги «Вива»");
    expect(namesCell(["Крем", "ABC 12"])).toBe("Крем, ABC 12");
    expect(namesCell(["Кроссовки «Рина» · 40", "Б", "В", "Г", "Д"])).toBe("Кроссовки «Рина» и ещё 4");
  });
});
