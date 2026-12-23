import { describe, expect, it } from "vitest";
import { eventComment, eventHref } from "./ProductCard";

describe("история товара (замечание 404)", () => {
  it("комментарий: причина, цена «было → стало», при отмене — и то и другое", () => {
    expect(eventComment({ old_price: null, new_price: null, comment: "брак" })).toBe("брак");
    expect(eventComment({ old_price: 2_400_000, new_price: 2_200_000, comment: null })).toBe("24\u00a0000 → 22\u00a0000\u00a0₸");
    expect(eventComment({ old_price: 2_175_000, new_price: 2_400_000, comment: "ошибка в цене" })).toBe("21\u00a0750 → 24\u00a0000\u00a0₸ · ошибка в цене");
    expect(eventComment({ old_price: null, new_price: null, comment: null })).toBe("—");
  });

  it("строка открывает документ, инвентаризацию или чек; чек без права не открывается", () => {
    expect(eventHref({ doc_id: "a", doc_type: "receipt" }, false)).toBe("#/stock/receipts/a");
    expect(eventHref({ doc_id: "a", doc_type: "inventory" }, false)).toBe("#/stock/inventory/a");
    expect(eventHref({ doc_id: "a", doc_type: "pos_return" }, true)).toBe("#/sales/checks/a");
    expect(eventHref({ doc_id: "a", doc_type: "pos_sale" }, false)).toBeNull();
    expect(eventHref({ doc_id: null, doc_type: null }, true)).toBeNull();
  });
});
