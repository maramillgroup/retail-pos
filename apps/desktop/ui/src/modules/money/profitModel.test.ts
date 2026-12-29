import { describe, expect, it } from "vitest";
import type { ProfitMonth } from "../../api/client";
import { monthChoices, monthTitle, shiftMonth } from "./months";
import { profitLines, profitPeriod, profitTerms } from "./profitModel";

const month = (m: string, over: Partial<ProfitMonth> = {}): ProfitMonth => ({
  month: m,
  sales: 6_480_000,
  returns: 2_160_000,
  revenue: 4_320_000,
  cogs: 2_600_000,
  without_cost: 0,
  gross: 1_720_000,
  gross_margin_bp: 3_981,
  expenses: [],
  expenses_total: 0,
  writeoffs: 2_600_000,
  net: -880_000,
  net_margin_bp: -2_037,
  checks: 1,
  discounts: 720_000,
  avg_check: 4_320_000,
  closed_at: null,
  ...over,
});
const plain = (t: string) => t.replace(/\u00a0/g, " ");

describe("«Прибыль и убытки»", () => {
  it("строки эталона ТЗ §12.4: расходы с минусом, нулевые — «—»", () => {
    const rent = { category_id: "r", name: "Аренда", amount: 100_000 };
    const lines = profitLines([month("2026-11"), month("2026-12", { expenses: [rent] })], "2026-12");
    expect(lines.map((l) => l.title)).toEqual(["Продажи", "Возвраты", "Выручка", "Себестоимость проданного", "Валовая прибыль", "Маржа", "Аренда", "Списания и недостачи", "Чистая прибыль", "Чистая прибыль от выручки", "Чеков", "Средний чек", "Скидки в чеках"]);
    const texts = (key: string) => lines.find((l) => l.key === key)?.texts.map(plain);
    expect(texts("returns")).toEqual(["−21 600 ₸", "−21 600 ₸"]);
    expect(texts("r")).toEqual(["—", "−1 000 ₸"]);
    expect(texts("margin")).toEqual(["39,8 %", "39,8 %"]);
    expect(texts("net")).toEqual(["−8 800 ₸", "−8 800 ₸"]);
    expect(["net_margin", "checks", "avg_check", "discounts"].map((k) => texts(k)?.[0])).toEqual(["−20,4 %", "1", "43 200 ₸", "7 200 ₸"]);
    expect(lines.find((l) => l.key === "r")?.href).toBe("#/money/expenses?category=r&month=2026-12");
  });

  it("товар без закупочной цены — своей строкой и только когда он продан", () => {
    const lines = profitLines([month("2026-12", { without_cost: 500_000 })], "2026-12");
    expect(plain(lines.find((l) => l.key === "without_cost")?.texts[0] ?? "")).toBe("−5 000 ₸");
  });

  it("свои даты (1419): без чистой прибыли, целый месяц календарём — как месяц из списка", () => {
    const keys = profitLines([month("", { net: 0, net_margin_bp: null })], null, "—", true).map((l) => l.key);
    expect(keys).toEqual(["sales", "returns", "revenue", "cogs", "gross", "margin", "writeoffs", "checks", "avg_check", "discounts"]);
    const at = (v: string) => profitPeriod(v, "2026-12-29");
    expect(at("")).toEqual({ ask: "", month: "2026-12", text: "Декабрь 2026" });
    expect(at("7")).toEqual({ ask: "2026-12-23..2026-12-29", month: null, text: "7 дней" });
    expect(at("2026-12-05..2026-12-20")).toEqual({ ask: "2026-12-05..2026-12-20", month: null, text: "05.12 – 20.12.2026" });
    expect(at("2026-11-01..2026-11-30")).toEqual({ ask: "2026-11", month: "2026-11", text: "Ноябрь 2026" });
    expect(at("2023-01").text).toBe("Январь 2023");
    expect(at("quarter").text).toBe("Этот квартал");
    expect(profitTerms("2026-12").slice(0, 2)).toEqual([["", "Декабрь 2026"], ["today", "Сегодня"]]);
  });

  it("месяцы через границу года", () => {
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(monthTitle("2026-02")).toBe("Февраль 2026");
    expect(monthChoices("2027-01", 1, 1).map(([m]) => m)).toEqual(["2027-02", "2027-01", "2026-12"]);
  });
});
