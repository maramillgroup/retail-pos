import { describe, expect, it } from "vitest";
import type { PromoRow } from "../../../api/client";
import { appliesText, discountText, matches, percentText } from "./model";

const row = (p: Partial<PromoRow>): PromoRow => ({
  id: "1",
  name: "Осенние ботильоны",
  kind: "percent",
  percent_bp: 1000,
  money: null,
  check_from: null,
  window_days: null,
  signup_days: null,
  starts_on: "2026-11-01",
  ends_on: "2026-11-30",
  all_products: false,
  products: 4,
  status: "active",
  author: "Дарья С.",
  version: 1,
  ...p,
});
const plain = (s: string) => s.replace(/\s/g, " ");
const none = { period: "", status: "", kind: "" };

describe("акции: тексты и фильтры списка", () => {
  it("скидка — в процентах, суммой или новой ценой", () => {
    expect(percentText(1250)).toBe("12,5 %");
    expect(discountText(row({}))).toBe("−10 %");
    expect(plain(discountText(row({ kind: "amount", percent_bp: null, money: 200_000 })))).toBe("−2 000 ₸");
    expect(plain(discountText(row({ kind: "fixed_price", percent_bp: null, money: 900_000 })))).toBe("9 000 ₸");
  });

  it("к чему применяется", () => {
    const n = (c: number) => `${c} товара`;
    expect(appliesText(row({}), n)).toBe("4 товара");
    expect(appliesText(row({ all_products: true }), n)).toBe("Все товары");
    expect(plain(appliesText(row({ kind: "check_sum", check_from: 3_000_000, all_products: true }), n))).toBe("Чек от 30 000 ₸");
  });

  it("статусов и видов можно выбрать несколько", () => {
    const live = { ...none, status: "active;permanent;planned" };
    expect(["active", "permanent", "planned", "finished"].filter((status) => matches(row({ status }), live, ""))).toEqual(["active", "permanent", "planned"]);
    expect(matches(row({ kind: "percent" }), { ...none, kind: "amount;percent" }, "")).toBe(true);
    expect(matches(row({ kind: "birthday" }), { ...none, kind: "amount;percent" }, "")).toBe(false);
  });

  it("«Действует» показывает и постоянные, «Постоянная» — только их (1030)", () => {
    const shown = (status: string) => ["active", "permanent", "planned", "finished"].filter((s) => matches(row({ status: s }), { ...none, status }, ""));
    expect(shown("active")).toEqual(["active", "permanent"]);
    expect(shown("permanent")).toEqual(["permanent"]);
    expect(shown("finished")).toEqual(["finished"]);
  });

  it("период: акция действует хотя бы один его день, постоянная — всегда после начала", () => {
    expect(matches(row({}), { ...none, period: "2026-11-30..2026-12-31" }, "")).toBe(true);
    expect(matches(row({}), { ...none, period: "month" }, "", "2026-12-04")).toBe(false);
    expect(matches(row({}), { ...none, period: "last_month" }, "", "2026-11-04")).toBe(false);
    expect(matches(row({ ends_on: null }), { ...none, period: "today" }, "", "2027-05-01")).toBe(true);
  });

  it("поиск — по словам названия", () => {
    expect(matches(row({}), none, "ботил осен")).toBe(true);
    expect(matches(row({}), none, "зима")).toBe(false);
  });
});
