import { describe, expect, it } from "vitest";
import { historyQuery, linkHref, NO_HISTORY_FILTERS, placeOf } from "./model";

const ID = "0f0e0d0c-0b0a-4908-8706-050403020100";

describe("«История» раздела (ADR-0135)", () => {
  it("печать и выгрузка относятся к подразделу и документу открытого экрана", () => {
    expect(placeOf(`#/stock/receipts/${ID}`)).toEqual({ section: "receipts", object_id: ID });
    expect(placeOf(`#/money/expenses?id=${ID}`)).toEqual({ section: "expenses", object_id: ID });
    expect(placeOf("#/sales")).toEqual({ section: "checks", object_id: null });
    expect(placeOf("#/home")).toEqual({ section: null, object_id: null });
    expect(placeOf("")).toEqual({ section: null, object_id: null });
  });
  it("«Открыть» ведёт к документу; удалённое и незнакомое не открывается", () => {
    expect(linkHref({ kind: "receipt", id: ID })).toBe(`#/stock/receipts/${ID}`);
    expect(linkHref(null)).toBeNull();
    expect(linkHref({ kind: "new-kind", id: ID })).toBeNull();
  });
  it("запрос: даты, «важные», поиск без пробелов", () => {
    const q = historyQuery({ ...NO_HISTORY_FILTERS, period: "2026-12-01..2026-12-05", op: "post;unpost", important: "1" }, "  № 2 ");
    expect(q).toMatchObject({ from: "2026-12-01", to: "2026-12-05", op: "post;unpost", important: true, q: "№ 2" });
    expect(historyQuery(NO_HISTORY_FILTERS, "").important).toBeNull();
  });
});
