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

/** «3 месяца» — период списка инвентаризаций по умолчанию (макет Inventory): этот месяц и два прошлых. */
export function threeMonths(today: string): { from: string; to: string } {
  const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 3, 1));
  return { from: d.toISOString().slice(0, 10), to: today };
}

/** Периоды, которые хранятся видом: быстрые и «3 месяца». */
function periods(today: string): [string, string, string][] {
  const m = threeMonths(today);
  return [...quickPeriods(today), ["3m", m.from, m.to]];
}

type Dated = { from?: unknown; to?: unknown };

/** Вид периода, если даты совпадают с быстрым периодом на сегодня. */
function periodKind(f: Dated, today: string): string | null {
  return periods(today).find(([, from, to]) => f.from === from && f.to === to)?.[0] ?? null;
}

/** Даты быстрого периода на сегодня — поверх сохранённых. */
function withPeriod<F extends object>(f: F, kind: string | undefined, today: string): F {
  const p = kind ? periods(today).find(([label]) => label === kind) : undefined;
  return p && "from" in f && "to" in f ? { ...f, from: p[1], to: p[2] } : f;
}

/**
 * Состояние списка, которое запоминается для сотрудника (решение заказчика, ADR-0031 п. 10): фильтры (и период),
 * поиск и сортировка — как столбцы ⚙, в том числе после перезапуска. `initial` — только при самом первом заходе
 * (период «текущий месяц»); `override` — переход по ссылке («Приходы этого поставщика ›») задаёт фильтры поверх.
 */
export function useListState<F extends object>(list: string, initial: () => F, override?: Partial<F> | null) {
  const [saved] = useState(() => prefs.listState<Saved<F>>(list));
  // Сохранённый вид списка — без фильтра из ссылки.
  const base = useRef<F>(saved?.filters ? withPeriod({ ...initial(), ...saved.filters }, saved.period, todayIso()) : initial());
  const [filters, setFilters] = useState<F>(() => (override ? { ...base.current, ...override } : base.current));
  const [search, setSearch] = useState<string>(() => (typeof saved?.search === "string" ? saved.search : ""));
  const [sort, setSort] = useState<SortState | null>(() => saved?.sort ?? null);
  // Вид по ссылке («Приходы этого поставщика ›») — временный: пока он открыт, ничего не сохраняется; сняли фильтр
  // ссылки — снова сохранённый вид списка, например «Декабрь 2026» (замечание 8 к b1.5).
  const link = useRef(override ?? null);
  useEffect(() => {
    if (link.current) {
      const o = link.current as Record<string, unknown>;
      const f = filters as Record<string, unknown>;
      // Фильтр ссылки (поставщик) ещё стоит — вид временный, не сохраняется.
      if (Object.keys(o).every((k) => !o[k] || f[k] === o[k])) return;
      link.current = null;
      setFilters(base.current);
      return;
    }
    // Быстрый период хранится только видом («Месяц»), без дат — в январе это будет январь (замечание 15 к b1.4).
    const period = periodKind(filters as Dated, todayIso()) ?? undefined;
    const kept = period ? (Object.fromEntries(Object.entries(filters).filter(([k]) => k !== "from" && k !== "to")) as F) : filters;
    prefs.saveListState(list, { filters: kept, search, sort, period } satisfies Saved<F>);
  }, [list, filters, search, sort]);
  return { filters, setFilters, search, setSearch, sort, setSort };
}
