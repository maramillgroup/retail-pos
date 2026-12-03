import { stockHref, stockRoute } from "./kinds";

describe("адреса раздела «Склад»", () => {
  it("вкладка и документ из адреса; неизвестное — приход", () => {
    expect(stockRoute("#/stock")).toEqual({ tab: "receipts", id: null });
    expect(stockRoute("#/stock/writeoffs")).toEqual({ tab: "writeoffs", id: null });
    expect(stockRoute("#/stock/receipts/abc")).toEqual({ tab: "receipts", id: "abc" });
    expect(stockRoute("#/stock/labels/doc1")).toEqual({ tab: "labels", id: "doc1" });
    expect(stockRoute("#/stock/unknown")).toEqual({ tab: "receipts", id: null });
    expect(stockHref("revaluations", "x")).toBe("#/stock/revaluations/x");
  });
});
