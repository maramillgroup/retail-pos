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
const none = { status: "", kind: "", from: "", to: "" };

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

  it("«Действуют и запланированы» скрывает только завершённые", () => {
    const live = { ...none, status: "live" };
    expect(["active", "permanent", "planned", "finished"].filter((status) => matches(row({ status }), live, ""))).toEqual(["active", "permanent", "planned"]);
  });

  it("период: акция действует хотя бы один его день, постоянная — всегда после начала", () => {
    expect(matches(row({}), { ...none, from: "2026-11-30", to: "2026-12-31" }, "")).toBe(true);
    expect(matches(row({}), { ...none, from: "2026-12-01", to: "" }, "")).toBe(false);
    expect(matches(row({}), { ...none, from: "", to: "2026-10-31" }, "")).toBe(false);
    expect(matches(row({ ends_on: null }), { ...none, from: "2027-05-01", to: "" }, "")).toBe(true);
  });

  it("поиск — по словам названия", () => {
    expect(matches(row({}), none, "ботил осен")).toBe(true);
    expect(matches(row({}), none, "зима")).toBe(false);
  });
});
