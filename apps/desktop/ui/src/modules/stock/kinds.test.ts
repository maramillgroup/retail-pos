import { stockHref, stockRoute } from "./kinds";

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
