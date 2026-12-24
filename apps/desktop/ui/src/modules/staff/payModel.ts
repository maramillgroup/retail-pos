import { dmy, formatMoney, formatPercentBp, plural } from "@retail/ui-kit";
import type { PayEntry, PayLine, PayScheme, Timesheet, TimesheetDay, TimesheetRow } from "../../api/client";
import { tr, trForms } from "../../i18n";
import { methodText } from "../money/methods";
import { monthTitle } from "../money/months";
import { hoursText } from "./model";

const SHIFTS: [string, string, string] = trForms("pay.shift_forms");
const DAYS: [string, string, string] = trForms("pay.day_forms");

/** Условия схемы строками карточки; того, чего в схеме нет, нет и здесь. */
export function schemeFields(s: PayScheme): [string, string][] {
  const of = s.percent_base === "store" ? tr("pay.of_store") : tr("pay.of_own");
  const plan = [
    formatMoney(s.plan_amount ?? 0),
    s.plan_bonus ? tr("pay.plan_bonus_is", { sum: formatMoney(s.plan_bonus) }) : "",
    s.plan_percent_bp ? tr("pay.plan_percent_is", { percent: formatPercentBp(s.plan_percent_bp) }) : "",
  ];
  return [
    ...(s.shift_rate ? [[tr("pay.shift_rate"), formatMoney(s.shift_rate)] as [string, string]] : []),
    ...(s.hour_rate ? [[tr("pay.hour_rate"), formatMoney(s.hour_rate)] as [string, string]] : []),
    ...(s.monthly_salary ? [[tr("pay.monthly_salary"), formatMoney(s.monthly_salary)] as [string, string]] : []),
    ...(s.percent_bp ? [[tr("pay.percent"), `${formatPercentBp(s.percent_bp)} ${of}`] as [string, string]] : []),
    ...(s.plan_amount ? [[tr("pay.plan"), plan.filter(Boolean).join(" · ")] as [string, string]] : []),
    ...(s.goods_percent_bp ? [[tr("pay.goods"), formatPercentBp(s.goods_percent_bp)] as [string, string]] : []),
    [tr("pay.valid_from"), dmy(s.valid_from)],
  ];
}

/** Схема одной строкой для таблиц: «3 000 ₸ за смену + 3 % с личных продаж». */
export function schemeText(s: PayScheme | null): string {
  if (!s) return tr("pay.no_scheme");
  const parts = [
    s.shift_rate ? tr("pay.short_shift", { sum: formatMoney(s.shift_rate) }) : "",
    s.hour_rate ? tr("pay.short_hour", { sum: formatMoney(s.hour_rate) }) : "",
    s.monthly_salary ? tr("pay.short_month", { sum: formatMoney(s.monthly_salary) }) : "",
    s.percent_bp ? `${formatPercentBp(s.percent_bp)} ${s.percent_base === "store" ? tr("pay.of_store") : tr("pay.of_own")}` : "",
    s.plan_amount ? tr("pay.short_plan", { sum: formatMoney(s.plan_amount) }) : "",
    s.goods_percent_bp ? tr("pay.short_goods", { percent: formatPercentBp(s.goods_percent_bp) }) : "",
  ];
  return parts.filter(Boolean).join(" + ");
}

/** Строка расчёта: «За смены: 14 смен × 3 000 ₸». */
export function lineText(l: PayLine): string {
  const sum = formatMoney(l.base);
  const percent = formatPercentBp(l.rate);
  switch (l.kind) {
    case "shifts":
      return tr("pay.line_shifts", { count: `${l.base} ${plural(l.base, SHIFTS)}`, rate: formatMoney(l.rate) });
    case "hours":
      return tr("pay.line_hours", { count: hoursText(l.base), rate: formatMoney(l.rate) });
    case "salary":
      return tr("pay.line_salary", { rate: formatMoney(l.rate), count: `${l.base} ${plural(l.base, DAYS)}` });
    case "sales_percent":
      return tr("pay.line_sales", { percent, sum });
    case "plan_percent":
      return tr("pay.line_plan_percent", { percent, sum });
    case "plan_bonus":
      return tr("pay.line_plan_bonus");
    default:
      return tr("pay.line_goods", { percent, sum });
  }
}

/** «Аванс», «Выплата за ноябрь 2026», «Премия», «Удержание», «Начислено за ноябрь 2026». */
export function entryTitle(e: PayEntry): string {
  const month = monthTitle(e.month).toLowerCase();
  if (e.kind === "advance") return tr("pay.advance_for", { month });
  if (e.kind === "payout") return tr("pay.payout_for", { month });
  if (e.kind === "accrual") return tr("pay.accrual_for", { month });
  return e.kind === "bonus" ? tr("pay.bonus") : tr("pay.deduction");
}

/** Основание: откуда деньги и комментарий. */
export function entryBasis(e: PayEntry): string {
  if (e.kind === "accrual") return tr("pay.month_closed");
  return [e.till ? tr("pay.from_till") : e.method ? methodText(e.method) : "", e.comment].filter(Boolean).join(" · ") || "—";
}

export const isPayment = (e: PayEntry) => e.kind === "advance" || e.kind === "payout";

export interface GridDay {
  key: string;
  title: string;
  weekend: boolean;
  future: boolean;
}

/** Дни месяца для табеля; выходные — суббота и воскресенье. */
export function monthDays(month: string, today: string): GridDay[] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => {
    const key = `${month}-${String(i + 1).padStart(2, "0")}`;
    return { key, title: String(i + 1), weekend: [0, 6].includes(new Date(Date.UTC(y, m - 1, i + 1)).getUTCDay()), future: key > today };
  });
}

/** Дни, где отметка дольше 16 часов: «Дарья С. — 20.12.2026, 70,5 ч»; пусто — проверять нечего. */
export function checkText(rows: TimesheetRow[]): string {
  return rows.flatMap((r) => r.days.filter((d) => d.check).map((d) => `${r.name} — ${dmy(d.date)}, ${tr("pay.hours_short", { count: hoursText(d.minutes) })}`)).join("; ");
}

/** Что в клетке: часы, «Б» — больничный, «О» — отгул. */
export function dayText(d: TimesheetDay | undefined): string {
  if (!d) return "";
  return d.kind === "sick" ? tr("pay.sick_letter") : d.kind === "off" ? tr("pay.off_letter") : hoursText(d.minutes);
}

const dayName = (d: TimesheetDay | undefined) =>
  !d
    ? tr("pay.no_work")
    : d.kind === "sick"
      ? tr("pay.sick")
      : d.kind === "off"
        ? tr("pay.off")
        : [tr("pay.hours_short", { count: hoursText(d.minutes) }), d.open ? tr("staff.on_shift").toLowerCase() : "", d.check ? tr("pay.check_cell") : ""].filter(Boolean).join(", ");

export function gridRow(r: TimesheetRow, days: GridDay[]) {
  const at = new Map(r.days.map((d) => [d.date, d]));
  return {
    key: r.user_id,
    name: r.name,
    cells: days.map((d) => {
      const x = at.get(d.key);
      return {
        text: dayText(x),
        tone: x && (x.check ? ("check" as const) : x.kind === "work" ? ("work" as const) : ("mark" as const)),
        fixed: x?.corrected,
        label: `${r.name}, ${dmy(d.key)}: ${dayName(x)}${x?.corrected ? `, ${tr("pay.corrected")}` : ""}`,
      };
    }),
    totals: [String(r.shifts), hoursText(r.minutes)],
  };
}

/** Лист табеля для печати и Excel. */
export function gridSheet(t: Timesheet, rows: TimesheetRow[]) {
  const days = monthDays(t.month, t.today);
  return {
    head: [tr("common.employee"), ...days.map((d) => d.title), tr("pay.shifts_col"), tr("staff.hours")],
    rows: rows.map((r) => {
      const g = gridRow(r, days);
      return [g.name, ...g.cells.map((c) => c.text), ...g.totals];
    }),
  };
}

/**
 * За какой месяц предложить выплату: есть долг за прошлые месяцы — сначала он, иначе открытый месяц; сумма — сколько
 * за него осталось. Человек может поменять и то и другое.
 */
export function payDefaults(r: { carry: number; due: number }, month: string, prev: string): { month: string; amount: number } {
  if (r.carry > 0) return { month: prev, amount: Math.min(r.carry, Math.max(r.due, 0)) };
  return { month, amount: Math.max(r.due, 0) };
}

/** Время по мере ввода: «930» → «9:30» не угадываем — «0930» → «09:30». */
export function maskTime(v: string): string {
  const d = v.replace(/\D/g, "").slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
}

export const timeOk = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
