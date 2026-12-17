import { useEffect, useState } from "react";
import type { SortState } from "@retail/ui-kit";
import { prefs } from "./prefs";

interface Saved<F> {
  filters: F;
  search: string;
  sort: SortState | null;
}

/**
 * Состояние списка, которое запоминается для сотрудника (решение заказчика, ADR-0031 п. 10): фильтры (и период),
 * поиск и сортировка — как столбцы ⚙, в том числе после перезапуска. `initial` — только при самом первом заходе
 * (период «текущий месяц»); `override` — переход по ссылке («Приходы этого поставщика ›») задаёт фильтры поверх.
 */
export function useListState<F extends object>(list: string, initial: () => F, override?: Partial<F> | null) {
  const [saved] = useState(() => prefs.listState<Saved<F>>(list));
  const [filters, setFilters] = useState<F>(() => {
    const base = saved?.filters ? { ...initial(), ...saved.filters } : initial();
    return override ? { ...base, ...override } : base;
  });
  const [search, setSearch] = useState<string>(() => (typeof saved?.search === "string" ? saved.search : ""));
  const [sort, setSort] = useState<SortState | null>(() => saved?.sort ?? null);
  useEffect(() => {
    prefs.saveListState(list, { filters, search, sort } satisfies Saved<F>);
  }, [list, filters, search, sort]);
  return { filters, setFilters, search, setSearch, sort, setSort };
}
