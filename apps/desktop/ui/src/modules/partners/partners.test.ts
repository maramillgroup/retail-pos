import { describe, expect, it } from "vitest";
import { movedHash } from "./links";
import { partnersTabs } from "./PartnersSection";

describe("«Контрагенты» (ADR-0143)", () => {
  it("прежние адреса покупателей и поставщиков ведут в новый раздел, остальные не меняются", () => {
    const id = "0b8b2f0e-1111-4222-8333-444455556666";
    expect(movedHash("#/sales/customers")).toBe("#/partners/customers");
    expect(movedHash(`#/sales/customers/${id}`)).toBe(`#/partners/customers/${id}`);
    expect(movedHash("#/sales/customers?new=1")).toBe("#/partners/customers?new=1");
    expect(movedHash(`#/stock/suppliers?id=${id}`)).toBe(`#/partners/suppliers?id=${id}`);
    for (const other of ["#/sales/checks", "#/stock/customers", "#/sales/suppliers", "#/stock/suppliersx", "#/settings/customers", "#/partners/customers"]) expect(movedHash(other), other).toBeNull();
  });

  it("вкладки — по прежним правам: права ролей не меняются", () => {
    const keys = (...permissions: string[]) => partnersTabs({ permissions }).map((t) => t.key);
    expect(keys("sales.customers.view", "stock.suppliers.manage")).toEqual(["customers", "suppliers", "history"]);
    expect(keys("sales.customers.view")).toEqual(["customers", "history"]);
    // Кто принимает товар, видел поставщиков и в «Складе».
    expect(keys("stock.receipt.draft")).toEqual(["suppliers", "history"]);
    expect(keys("stock.products.view", "sales.receipts.view")).toEqual([]);
  });
});
