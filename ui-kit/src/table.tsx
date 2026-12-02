import { useMemo, useState, type ReactNode } from "react";

export type Align = "left" | "right" | "center";

export interface Column<T> {
  key: string;
  title: string;
  /** Текст — влево, числа и суммы — вправо, статусы — по центру (8.4). */
  align?: Align;
  /** Перенос разрешён только длинным текстовым столбцам (8.4). */
  wrap?: boolean;
  /** Значение для сортировки; без него столбец не сортируется. */
  sortValue?: (row: T) => string | number;
  render: (row: T) => ReactNode;
}

export type SortDir = "asc" | "desc";
export interface SortState {
  key: string;
  dir: SortDir;
}

/** Клик по заголовку: ▲ → ▼ → по умолчанию (8.4). */
export function nextSort(current: SortState | null, key: string): SortState | null {
  if (!current || current.key !== key) return { key, dir: "asc" };
  return current.dir === "asc" ? { key, dir: "desc" } : null;
}

export function sortRows<T>(rows: T[], columns: Column<T>[], sort: SortState | null): T[] {
  if (!sort) return rows;
  const col = columns.find((c) => c.key === sort.key);
  if (!col?.sortValue) return rows;
  const get = col.sortValue;
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    if (typeof x === "number" && typeof y === "number") return (x - y) * sign;
    return String(x).localeCompare(String(y), "ru") * sign;
  });
}

/**
 * Таблица (8.4): шапка в одну строку и закреплена, первый столбец закреплён при прокрутке вбок,
 * сортировка по клику на заголовок. Сортирует то, что передано; для серверных списков
 * вызывающий передаёт `onSortChange` и уже отсортированные строки.
 */
export function DataTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  sort: controlledSort,
  onSortChange,
}: {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  sort?: SortState | null;
  onSortChange?: (s: SortState | null) => void;
}) {
  const [localSort, setLocalSort] = useState<SortState | null>(null);
  const sort = onSortChange ? (controlledSort ?? null) : localSort;
  const setSort = onSortChange ?? setLocalSort;
  const shown = useMemo(() => (onSortChange ? rows : sortRows(rows, columns, sort)), [rows, columns, sort, onSortChange]);

  return (
    <div className="uk-table-wrap">
      <table className="uk-table">
        <caption className="uk-visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key;
              const ariaSort = active ? (sort?.dir === "asc" ? "ascending" : "descending") : undefined;
              return (
                <th key={c.key} data-align={c.align ?? "left"} aria-sort={ariaSort} scope="col">
                  {c.sortValue ? (
                    <button type="button" className="uk-sort" onClick={() => setSort(nextSort(sort, c.key))}>
                      {c.title}
                      <span aria-hidden="true">{active ? (sort?.dir === "asc" ? "▲" : "▼") : ""}</span>
                    </button>
                  ) : (
                    c.title
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={rowKey(r)}>
              {columns.map((c) => (
                <td key={c.key} data-align={c.align ?? "left"} data-wrap={c.wrap ? "true" : undefined}>
                  {c.render(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** «1–50 из 248 ‹ ›» — только если записей больше страницы (8.3). */
export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
}) {
  if (total <= pageSize) return null;
  const from = page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  const last = Math.ceil(total / pageSize) - 1;
  return (
    <nav className="uk-pager" aria-label="Страницы">
      <span>
        {from}–{to} из {total}
      </span>
      <button type="button" className="uk-icon-btn" aria-label="Предыдущая страница" disabled={page === 0} onClick={() => onPage(page - 1)}>
        ‹
      </button>
      <button type="button" className="uk-icon-btn" aria-label="Следующая страница" disabled={page >= last} onClick={() => onPage(page + 1)}>
        ›
      </button>
    </nav>
  );
}
