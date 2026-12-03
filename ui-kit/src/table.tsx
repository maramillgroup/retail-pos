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
  rowHref,
  onRowClick,
  rowLabel,
  selected,
  onSelect,
  hidden,
  minWidth,
}: {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  sort?: SortState | null;
  onSortChange?: (s: SortState | null) => void;
  /** Вся строка — ссылка (8.4): первая ячейка несёт ссылку, растянутую на строку; в конце «›». */
  rowHref?: (row: T) => string;
  /** То же, но действие на экране (открыть панель строки). */
  onRowClick?: (row: T) => void;
  /** Подпись ссылки строки для чтения с экрана: «Приход № 13». */
  rowLabel?: (row: T) => string;
  /** Выбор строк флажками (8.4): выбранные ключи. */
  selected?: Set<string>;
  onSelect?: (keys: Set<string>) => void;
  /** Скрытые столбцы (⚙ «Столбцы»). */
  hidden?: string[];
  minWidth?: number;
}) {
  const [localSort, setLocalSort] = useState<SortState | null>(null);
  const sort = onSortChange ? (controlledSort ?? null) : localSort;
  const setSort = onSortChange ?? setLocalSort;
  const shown = useMemo(() => (onSortChange ? rows : sortRows(rows, columns, sort)), [rows, columns, sort, onSortChange]);
  const cols = hidden ? columns.filter((c) => !hidden.includes(c.key)) : columns;
  const clickable = Boolean(rowHref || onRowClick);
  const allKeys = shown.map(rowKey);
  const allOn = selected !== undefined && allKeys.length > 0 && allKeys.every((k) => selected.has(k));
  const toggle = (key: string) => {
    if (!selected || !onSelect) return;
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onSelect(next);
  };

  return (
    <div className="uk-table-wrap">
      <table className="uk-table" style={minWidth ? { minWidth } : undefined}>
        <caption className="uk-visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {selected && (
              <th scope="col" className="uk-table__sel">
                <input
                  type="checkbox"
                  aria-label="Выбрать все строки"
                  checked={allOn}
                  onChange={() => onSelect?.(allOn ? new Set() : new Set(allKeys))}
                />
              </th>
            )}
            {cols.map((c) => {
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
            {clickable && <th scope="col" className="uk-table__chev" aria-label="Открыть" />}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const key = rowKey(r);
            return (
              <tr key={key} className={clickable ? "uk-row" : undefined} aria-selected={selected ? selected.has(key) : undefined}>
                {selected && (
                  <td className="uk-table__sel">
                    <input type="checkbox" aria-label="Выбрать строку" checked={selected.has(key)} onChange={() => toggle(key)} />
                  </td>
                )}
                {cols.map((c, i) => (
                  <td key={c.key} data-align={c.align ?? "left"} data-wrap={c.wrap ? "true" : undefined}>
                    {i === 0 && rowHref ? (
                      <a className="uk-rowlink" href={rowHref(r)} aria-label={rowLabel?.(r)}>
                        {c.render(r)}
                      </a>
                    ) : i === 0 && onRowClick ? (
                      <button type="button" className="uk-rowlink" aria-label={rowLabel?.(r)} onClick={() => onRowClick(r)}>
                        {c.render(r)}
                      </button>
                    ) : (
                      c.render(r)
                    )}
                  </td>
                ))}
                {clickable && (
                  <td className="uk-table__chev" aria-hidden="true">
                    ›
                  </td>
                )}
              </tr>
            );
          })}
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
