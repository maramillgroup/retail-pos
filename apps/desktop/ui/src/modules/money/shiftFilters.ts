import { periodDates, todayIso } from "@retail/ui-kit";
import type { FilterDef } from "../../app/filters";
import { tr } from "../../i18n";

/** Фильтры «Смен» — одни на компьютере и на телефоне (ADR-0102). */
export interface ShiftFilters {
  /** Когда смена открыта. */
  period: string;
}
export const NO_SHIFT_FILTERS: ShiftFilters = { period: "" };

export const shiftQuery = (f: ShiftFilters, q: string) => ({ ...periodDates(f.period, todayIso()), q: q.trim() });

export const shiftFilters = (): FilterDef<ShiftFilters>[] => [{ key: "period", label: tr("common.period"), at: "period", type: "period" }];
