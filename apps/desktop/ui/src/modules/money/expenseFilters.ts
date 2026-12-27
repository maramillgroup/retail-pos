import { periodDates, todayIso } from "@retail/ui-kit";
import type { ExpenseList } from "../../api/client";
import type { FilterDef } from "../../app/filters";
import { tr } from "../../i18n";
import { METHODS } from "./methods";
import { monthTitle } from "./months";

/** Фильтры «Расходов» — одни на компьютере и на телефоне (ADR-0102). */
export interface ExpenseFilters {
  period: string;
  /** Месяц, в расходы которого входит, — по ссылке из «Прибыли». */
  month: string;
  category: string;
  method: string;
}

export const NO_EXPENSE_FILTERS: ExpenseFilters = { period: "", month: "", category: "", method: "" };

export function expenseQuery({ period, ...rest }: ExpenseFilters, q: string) {
  return { ...rest, ...periodDates(period, todayIso()), q: q.trim() };
}

export const expenseFilters = (categories: ExpenseList["categories"]): FilterDef<ExpenseFilters>[] => [
  { key: "period", label: tr("common.period"), at: "period", type: "period" },
  // Месяц, в расходы которого входит, — только по ссылке из «Прибыли».
  { key: "month", label: tr("money.for_month"), at: "period", type: "own", text: (f) => (f.month ? monthTitle(f.month) : ""), none: { month: "" } },
  { key: "category", label: tr("money.category"), at: "kind", type: "many", options: categories.map((c) => [c.id, c.name]) },
  { key: "method", label: tr("money.paid_from"), at: "money", type: "many", options: METHODS },
];
