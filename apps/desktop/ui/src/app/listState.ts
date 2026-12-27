import { useCallback, useEffect, useRef, useState } from "react";
import { filtersDiffer, type SortState } from "@retail/ui-kit";
import { hashParam } from "../modules/stock/kinds";
import { setHashQuietly } from "./nav";
import { prefs } from "./prefs";

interface Saved<F> {
  /** Вид фильтров. Сохранённые до ADR-0102 (без него) не берутся: там период и отбор по умолчанию выбрал не сотрудник. */
  v: typeof FILTERS_V;
  filters: F;
  search: string;
  sort: SortState | null;
}
const FILTERS_V = 2;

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
 * поиск и сортировка — как столбцы ⚙, в том числе после перезапуска. `none` — без фильтров: так список открывается,
 * пока сотрудник ничего не выбрал (ADR-0102). `override` — переход по ссылке («Приёмки этого поставщика ›») задаёт
 * фильтры поверх.
 *
 * Переход из общего поиска (`?q=…`, ТЗ §9.10) — без фильтров: найденное не должно прятаться за запомненным отбором.
 * Такой вид временный и не сохраняется; очистили поиск — фильтры снова прежние.
 */
export function useListState<F extends object>(list: string, none: F, override?: Partial<F> | null) {
  const [saved] = useState(() => prefs.listState<Saved<F>>(list));
  // Сохранённый вид списка — без фильтра из ссылки.
  const base = useRef<F>(saved?.filters && saved.v === FILTERS_V ? { ...none, ...saved.filters } : none);
  const found = useRef(linkParam("q"));
  const [filters, setFilters] = useState<F>(() => (found.current ? none : override ? { ...none, ...override } : base.current));
  const baseSearch = useRef(typeof saved?.search === "string" ? saved.search : "");
  const [search, setSearch] = useState<string>(() => found.current ?? baseSearch.current);
  const [sort, setSort] = useState<SortState | null>(() => saved?.sort ?? null);
  // Вид по ссылке («Приходы этого поставщика ›») — временный: пока он открыт, ничего не сохраняется; сняли фильтр
  // ссылки — снова сохранённый вид списка, например «Декабрь 2026» (замечание 8 к b1.5).
  const link = useRef(override ?? null);
  // Список уже открыт, а в общем поиске выбрали его же с другим запросом — или вернулись «Назад».
  useEffect(() => {
    const on = () => {
      const q = linkParam("q");
      if (q === null && found.current === null) return;
      found.current = q;
      setFilters(q === null ? base.current : none);
      setSearch(q ?? baseSearch.current);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
    // `none` — постоянный набор списка.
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
      // Осталось что-то другое — это выбор сотрудника, а не снятый отбор.
      if (!filtersDiffer(filters, none)) {
        setFilters(base.current);
        return;
      }
    }
    base.current = filters;
    baseSearch.current = search;
    prefs.saveListState(list, { v: FILTERS_V, filters, search, sort } satisfies Saved<F>);
    // `none` — постоянный набор списка.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, filters, search, sort]);
  /** Снять все фильтры, и сохранённые: вид по ссылке после этого к прежнему отбору не возвращается. */
  const clearFilters = useCallback(() => {
    base.current = none;
    link.current = null;
    setFilters(none);
    // `none` — постоянный набор списка.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** Ссылка на уже открытый список: её фильтры поверх, вид временный. */
  const openLink = useCallback((part: Partial<F>) => {
    link.current = part;
    setFilters({ ...none, ...part });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { filters, setFilters, clearFilters, openLink, search, setSearch, sort, setSort };
}
