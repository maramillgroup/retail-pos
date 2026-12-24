import { expect, test } from "vitest";
import type { PayEntry, PayScheme, TimesheetRow } from "../../api/client";
import { entryBasis, entryTitle, gridRow, lineText, maskTime, monthDays, payDefaults, schemeFields, schemeText, timeOk } from "./payModel";

const flat = (s: string) => s.replace(/\s/g, " ");
const scheme: PayScheme = {
  id: "s",
  valid_from: "2026-12-01",
  shift_rate: 300_000,
  hour_rate: null,
  monthly_salary: null,
  percent_bp: 300,
  percent_base: "own",
  plan_amount: null,
  plan_bonus: null,
  plan_percent_bp: null,
  goods_percent_bp: null,
  goods_categories: [],
};
const entry: PayEntry = { id: "e", date: "2026-12-10", month: "2026-11", kind: "payout", amount: -5_000_000, method: "bank", comment: "остаток", author: null, till: false };

test("схема: план и бонус за сопутствующие видны, только когда включены", () => {
  expect(flat(schemeText(scheme))).toBe("3 000 ₸ за смену + 3 % с личных продаж");
  expect(schemeFields(scheme).map(([k]) => k)).toEqual(["За смену", "Процент", "Действует с"]);
  const full = { ...scheme, plan_amount: 300_000_000, plan_percent_bp: 400, goods_percent_bp: 1000 };
  expect(flat(schemeFields(full).map(([, v]) => v).join(" | "))).toContain("3 000 000 ₸ · сверх плана 4 %");
  expect(schemeText(null)).toBe("не задана");
});

test("строки расчёта и записи", () => {
  expect(flat(lineText({ kind: "shifts", rate: 300_000, base: 14, amount: 4_200_000 }))).toBe("За смены: 14 смен × 3 000 ₸");
  expect(flat(lineText({ kind: "hours", rate: 100_000, base: 1_170, amount: 1_950_000 }))).toBe("За часы: 19,5 × 1 000 ₸");
  expect(flat(lineText({ kind: "sales_percent", rate: 300, base: 219_000_000, amount: 6_570_000 }))).toBe("3 % с продаж 2 190 000 ₸");
  expect([entryTitle(entry), entryBasis(entry)]).toEqual(["Выплата за ноябрь 2026", "Банковский счёт · остаток"]);
  expect(entryBasis({ ...entry, kind: "advance", till: true, comment: null })).toBe("изъятие из кассы");
});

test("табель: число дней, выходные, будущие дни, исправленная клетка", () => {
  const days = monthDays("2026-02", "2026-02-10");
  expect(days).toHaveLength(28);
  expect(days.filter((d) => d.weekend).map((d) => d.title)).toEqual(["1", "7", "8", "14", "15", "21", "22", "28"]);
  expect(days.find((d) => !d.future)?.title).toBe("1");
  expect(days[10]?.future).toBe(true);
  const row = {
    user_id: "u",
    name: "Айгерим",
    shifts: 1,
    minutes: 570,
    days: [
      { date: "2026-02-02", kind: "work", minutes: 570, open: false, corrected: true, check: false },
      { date: "2026-02-03", kind: "sick", minutes: 0, open: false, corrected: true, check: false },
    ],
  } as unknown as TimesheetRow;
  const g = gridRow(row, days);
  expect(g.cells.slice(0, 3).map((c) => c.text)).toEqual(["", "9,5", "Б"]);
  expect(g.cells[1]).toMatchObject({ tone: "work", fixed: true });
  expect(g.totals).toEqual(["1", "9,5"]);
});

test("выплата: сначала долг за прошлый месяц, переплату не предлагаем", () => {
  expect(payDefaults({ carry: 500, due: 700 }, "2026-12", "2026-11")).toEqual({ month: "2026-11", amount: 500 });
  expect(payDefaults({ carry: 500, due: 200 }, "2026-12", "2026-11")).toEqual({ month: "2026-11", amount: 200 });
  expect(payDefaults({ carry: 0, due: 700 }, "2026-12", "2026-11")).toEqual({ month: "2026-12", amount: 700 });
  expect(payDefaults({ carry: -100, due: -100 }, "2026-12", "2026-11").amount).toBe(0);
});

test("время по мере ввода", () => {
  expect([maskTime("09"), maskTime("093"), maskTime("09:305")]).toEqual(["09", "09:3", "09:30"]);
  expect([timeOk("09:30"), timeOk("24:00"), timeOk("9:30")]).toEqual([true, false, false]);
});
