import { shortages } from "./WriteoffDoc";
import { groupKey } from "./WriteoffPanel";

describe("черновик списания (ADR-0019)", () => {
  it("нехватка остатка — по размеру, все строки размера вместе", () => {
    const l = (sku: string, qty: number, available: number | null) => ({ sku_id: sku, qty, available, name: "Дутики", size_label: "37" });
    expect(shortages([l("a", 1, 2), l("a", 1, 2)])).toEqual([]);
    expect(shortages([l("a", 2, 2), l("a", 1, 2), l("b", 1, 0)])).toEqual([
      { sku: "a", name: "Дутики", size: "37", want: 3, have: 2 },
      { sku: "b", name: "Дутики", size: "37", want: 1, have: 0 },
    ]);
    expect(shortages([l("c", 5, null)])).toEqual([]);
  });

  it("группа — товар и причина (и текст «Другое»)", () => {
    expect(groupKey({ product_id: "p", reason_id: "r", reason_text: null })).not.toBe(groupKey({ product_id: "p", reason_id: "r", reason_text: "пятно" }));
  });
});
