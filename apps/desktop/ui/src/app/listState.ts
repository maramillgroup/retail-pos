import { useCallback, useEffect, useRef, useState } from "react";
import { quickPeriods, todayIso, type SortState } from "@retail/ui-kit";
import { hashParam } from "../modules/stock/kinds";
import { setHashQuietly } from "./nav";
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

/** Параметр адреса `#/stock/products?q=…`; пустой — как отсутствующий. */
const linkParam = (name: string): string | null => hashParam(window.location.hash, name)?.trim() || null;

/** Убрать из адреса то, что уже выполнено: «Назад» не повторит. Записи в истории и перехода нет. */
function dropLinkParams(names: string[]) {
  const [path, query] = window.location.hash.split("?");
  const p = new URLSearchParams(query ?? "");
  for (const n of names) p.delete(n);
  const rest = p.toString();
  setHashQuietly(rest ? `${path}?${rest}` : path);
}

/**
 * Строка, на которую ведёт общий поиск (`&id=…`): как только она загрузилась, открывается её карточка — один раз.
 * Для списков, где карточка — панель поверх списка (поставщики, места).
 */
export function useLinkedRow<T>(rows: T[] | undefined, idOf: (row: T) => string, open: (row: T) => void) {
  const [id, setId] = useState(() => linkParam("id"));
  useEffect(() => {
    const on = () => setId(linkParam("id"));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    const row = id ? rows?.find((r) => idOf(r) === id) : undefined;
    if (!row) return;
    setId(null);
    dropLinkParams(["id"]);
    open(row);
    // Открыть — по строке из адреса, а не при каждой перерисовке.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, rows]);
}

type CardState = { retailCard?: { list: string; id: string } } | null;

/**
 * Карточка поверх списка (поставщик, место, расход) своего адреса не имеет: открытая запоминается в записи истории, и
 * «Назад» из другого раздела возвращает к ней, а не к списку (замечание 556). `id` — открытая сейчас.
 */
export function useKeptCard<T>(list: string, id: string | null, rows: T[] | undefined, idOf: (row: T) => string, open: (row: T) => void) {
  const kept = useRef<string | null | undefined>(undefined);
  if (kept.current === undefined) {
    const card = (window.history.state as CardState)?.retailCard;
    kept.current = card?.list === list && !linkParam("id") ? card.id : null;
  }
  useEffect(() => {
    if (!rows || kept.current === null) return;
    const row = rows.find((r) => idOf(r) === kept.current);
    kept.current = null;
    if (row && id === null) open(row);
    // Открыть — один раз, когда список загрузился.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (last.current === id) return;
    last.current = id;
    const state = { ...((window.history.state as object | null) ?? {}) } as NonNullable<CardState>;
    if (id) state.retailCard = { list, id };
    else delete state.retailCard;
    window.history.replaceState(state, "");
  }, [list, id]);
}

/**
 * Ответ сервера пришёл на нынешние фильтры и поиск или ещё на прежние (замечание 493): `answered()` — с каждым ответом,
 * `stale` — в `ListScreen`.
 */
export function useAnswered(filters: object, search: string): { stale: boolean; answered: () => void } {
  const asked = JSON.stringify([filters, search.trim()]);
  const [last, setLast] = useState(asked);
  return { stale: last !== asked, answered: useCallback(() => setLast(asked), [asked]) };
}

/** Переход «Создать место» (`?new=1`): список загружен — открыть новую запись, один раз (замечание 465). */
export function useLinkedNew(ready: boolean, open: () => void) {
  useEffect(() => {
    if (!ready || !linkParam("new")) return;
    dropLinkParams(["new"]);
    open();
    // Открыть — по адресу, а не при каждой перерисовке.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
}

/**
 * Состояние списка, которое запоминается для сотрудника (решение заказчика, ADR-0031 п. 10): фильтры (и период),
 * поиск и сортировка — как столбцы ⚙, в том числе после перезапуска. `initial` — только при самом первом заходе
 * (период «текущий месяц»); `override` — переход по ссылке («Приходы этого поставщика ›») задаёт фильтры поверх.
 *
 * `wide` — фильтры «показать всё» для перехода из общего поиска (`?q=…`, ТЗ §9.10): найденное не должно прятаться за
 * запомненным периодом. Такой вид временный и не сохраняется; очистили поиск — фильтры снова прежние.
 */
export function useListState<F extends object>(list: string, initial: () => F, override?: Partial<F> | null, wide?: F) {
  const [saved] = useState(() => prefs.listState<Saved<F>>(list));
  // Сохранённый вид списка — без фильтра из ссылки.
  const base = useRef<F>(saved?.filters ? withPeriod({ ...initial(), ...saved.filters }, saved.period, todayIso()) : initial());
  const found = useRef(wide ? linkParam("q") : null);
  const [filters, setFilters] = useState<F>(() => (wide && found.current ? wide : override ? { ...base.current, ...override } : base.current));
  const baseSearch = useRef(typeof saved?.search === "string" ? saved.search : "");
  const [search, setSearch] = useState<string>(() => found.current ?? baseSearch.current);
  const [sort, setSort] = useState<SortState | null>(() => saved?.sort ?? null);
  // Вид по ссылке («Приходы этого поставщика ›») — временный: пока он открыт, ничего не сохраняется; сняли фильтр
  // ссылки — снова сохранённый вид списка, например «Декабрь 2026» (замечание 8 к b1.5).
  const link = useRef(override ?? null);
  // Список уже открыт, а в общем поиске выбрали его же с другим запросом — или вернулись «Назад».
  useEffect(() => {
    if (!wide) return;
    const on = () => {
      const q = linkParam("q");
      if (q === null && found.current === null) return;
      found.current = q;
      setFilters(q === null ? base.current : wide);
      setSearch(q ?? baseSearch.current);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
    // `wide` — постоянный набор фильтров списка.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (found.current !== null) {
      if (search.trim()) return;
      found.current = null;
      dropLinkParams(["q"]);
      setFilters(base.current);
      return;
    }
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
    base.current = filters;
    baseSearch.current = search;
    const period = periodKind(filters as Dated, todayIso()) ?? undefined;
    const kept = period ? (Object.fromEntries(Object.entries(filters).filter(([k]) => k !== "from" && k !== "to")) as F) : filters;
    prefs.saveListState(list, { filters: kept, search, sort, period } satisfies Saved<F>);
  }, [list, filters, search, sort]);
  return { filters, setFilters, search, setSearch, sort, setSort };
}
