import { useEffect, useRef, useState } from "react";
import { quickPeriods, todayIso, type SortState } from "@retail/ui-kit";
import { prefs } from "./prefs";

interface Saved<F> {
  filters: F;
  search: string;
  sort: SortState | null;
  /** Быстрый период («Месяц», «Неделя»…) — хранится видом, даты считаются заново в день открытия (замечание 28 к b1.2). */
  period?: string;
}

type Dated = { from?: unknown; to?: unknown };

/** Вид периода, если даты совпадают с быстрым периодом на сегодня. */
function periodKind(f: Dated, today: string): string | null {
  return quickPeriods(today).find(([, from, to]) => f.from === from && f.to === to)?.[0] ?? null;
}

/** Даты быстрого периода на сегодня — поверх сохранённых. */
function withPeriod<F extends object>(f: F, kind: string | undefined, today: string): F {
  const p = kind ? quickPeriods(today).find(([label]) => label === kind) : undefined;
  return p && "from" in f && "to" in f ? { ...f, from: p[1], to: p[2] } : f;
}

/**
 * Состояние списка, которое запоминается для сотрудника (решение заказчика, ADR-0031 п. 10): фильтры (и период),
 * поиск и сортировка — как столбцы ⚙, в том числе после перезапуска. `initial` — только при самом первом заходе
 * (период «текущий месяц»); `override` — переход по ссылке («Приходы этого поставщика ›») задаёт фильтры поверх.
 */
export function useListState<F extends object>(list: string, initial: () => F, override?: Partial<F> | null) {
  const [saved] = useState(() => prefs.listState<Saved<F>>(list));
  const [filters, setFilters] = useState<F>(() => {
    const base = saved?.filters ? withPeriod({ ...initial(), ...saved.filters }, saved.period, todayIso()) : initial();
    return override ? { ...base, ...override } : base;
  });
  const [search, setSearch] = useState<string>(() => (typeof saved?.search === "string" ? saved.search : ""));
  const [sort, setSort] = useState<SortState | null>(() => saved?.sort ?? null);
  // Фильтр из ссылки («Приходы этого поставщика ›») — только на этот раз: сохранённый вид списка он не меняет,
  // пока сотрудник сам не тронет фильтры.
  const fromLink = useRef(override ? filters : null);
  useEffect(() => {
    if (fromLink.current === filters) return;
    fromLink.current = null;
    // Быстрый период хранится только видом («Месяц»), без дат — в январе это будет январь (замечание 15 к b1.4).
    const period = periodKind(filters as Dated, todayIso()) ?? undefined;
    const kept = period ? (Object.fromEntries(Object.entries(filters).filter(([k]) => k !== "from" && k !== "to")) as F) : filters;
    prefs.saveListState(list, { filters: kept, search, sort, period } satisfies Saved<F>);
  }, [list, filters, search, sort]);
  return { filters, setFilters, search, setSearch, sort, setSort };
}
