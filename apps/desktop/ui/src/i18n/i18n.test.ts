import { alignOfTitle } from "@retail/ui-kit";
import { afterEach, describe, expect, it } from "vitest";
import { STRINGS, tr, trForms } from ".";

const { ru, kk } = STRINGS;
const keys = Object.keys(ru) as (keyof typeof ru)[];
const vars = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();

describe("строки ru и kk (ADR-0039 п. 4, ADR-0048)", () => {
  afterEach(() => {
    document.documentElement.lang = "ru";
  });

  it("все ключи есть в обоих языках, пустых нет", () => {
    expect(Object.keys(kk).sort()).toEqual([...keys].sort());
    expect(keys.filter((k) => !ru[k].trim() || !kk[k].trim())).toEqual([]);
  });

  it("подстановки в переводе — те же", () => {
    expect(keys.filter((k) => vars(ru[k]).join() !== vars(kk[k]).join())).toEqual([]);
  });

  it("формы числа — в каждом языке три или одна", () => {
    const wrong = keys.filter((k) => k.endsWith("_forms") && (ru[k].split("|").length !== 3 || ![1, 3].includes(kk[k].split("|").length)));
    expect(wrong).toEqual([]);
  });

  it("строка с подстановкой и формы — на языке страницы", () => {
    expect(tr("common.shift_no", { shift: 7 })).toBe("Смена № 7");
    expect(trForms("common.check_forms")).toEqual(["чек", "чека", "чеков"]);
    document.documentElement.lang = "kk";
    expect(tr("kit.cancel")).toBe(kk["kit.cancel"]);
    expect(new Set(trForms("common.check_forms")).size).toBe(1);
  });

  it("числовые столбцы вправо на обоих языках (§8.4)", () => {
    for (const k of ["kit.sum", "kit.qty", "kit.price", "kit.in_stock_col", "common.sale_price", "receipt.cost_price", "common.purchase_sum", "common.in_sale_prices", "common.change_col", "products.stock_left", "revalue.was", "revalue.became", "suppliers.receipts_qty", "places.goods_qty"] as const)
      expect([k, alignOfTitle(ru[k]), alignOfTitle(kk[k])]).toEqual([k, "right", "right"]);
    for (const k of ["common.name", "common.date_time", "common.place", "common.supplier"] as const) expect([k, alignOfTitle(ru[k]), alignOfTitle(kk[k])]).toEqual([k, "left", "left"]);
  });

  it("касса — «Касса», не «РМК» (решение владельца 20.12.2026)", () => {
    for (const v of [...Object.values(ru), ...Object.values(kk)]) expect(v).not.toMatch(/РМК/);
    expect(ru["pos.menu"]).toBe("КАССА");
  });
});
