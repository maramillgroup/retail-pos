import { shortages, takenFromOrders } from "./WriteoffDoc";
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

  it("отложенное для заказов — предупреждение, когда свободных не хватает (замечание 708)", () => {
    const l = (qty: number, available: number, reserved: number) => ({ sku_id: "a", qty, available, name: "Дутики", size_label: "37", reserved, reserved_for: ["5"] });
    expect(takenFromOrders([l(1, 2, 1)])).toEqual([]);
    expect(takenFromOrders([l(1, 2, 1), l(1, 2, 1)])).toEqual([{ name: "Дутики", size: "37", want: 2, have: 2, reserved: 1, orders: ["5"] }]);
    // Не хватает самого остатка — об этом своя плашка.
    expect(takenFromOrders([l(3, 2, 1)])).toEqual([]);
  });

  it("группа — товар и причина (и текст «Другое»)", () => {
    expect(groupKey({ product_id: "p", reason_id: "r", reason_text: null })).not.toBe(groupKey({ product_id: "p", reason_id: "r", reason_text: "пятно" }));
  });
});
