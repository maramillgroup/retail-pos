import { useState } from "react";
import { sortRows, type SortState } from "@retail/ui-kit";
import { sheetOf, useListColumns, type ListColumn } from "../../app/listColumns";
import { mergeView } from "../../app/listView";
import { prefs } from "../../app/prefs";
import { listForm, type PrintForm, type PrintTable } from "../print/PrintExport";

/** Готовые формы печати и Excel: данные те же, что на экране. */
export type ReportForms = (title: string, subtitle: string, fileName: string) => PrintForm[];

/** Таблицы отчёта — каждая отдельной формой; пустые не печатаются. */
export function reportForms(tables: { name: string; table: PrintTable }[]): ReportForms {
  return (title, subtitle, fileName) =>
    tables
      .filter((t, i) => i === 0 || t.table.rows.length > 0)
      .map((t, i) => ({
        ...listForm({ title: tables.length > 1 ? `${title} · ${t.name}` : title, name: t.name, subtitle, selected: false, table: t.table, fileName }),
        key: `table${i}`,
        title: t.name,
      }));
}

/** Сортировка таблиц отчёта, как её оставили на экране: печать открывается с полосы отчёта, а не из самой таблицы. */
const sorts = new Map<string, SortState | null>();

/** Столбцы и сортировка таблицы отчёта. */
export function useReportColumns<T>(list: string, known: ListColumn<T>[], onChange?: () => void) {
  const [sort, set] = useState<SortState | null>(() => sorts.get(list) ?? null);
  const setSort = (s: SortState | null) => {
    sorts.set(list, s);
    set(s);
  };
  const c = useListColumns(list, known, onChange);
  return { ...c, sort, setSort, sorted: (rows: T[]) => sortRows(rows, c.columns, sort) };
}

/** Лист печати и Excel: столбцы, их порядок и сортировка — как на экране (замечание 538). */
export function reportSheet<T>(list: string, known: ListColumn<T>[], rows: T[]): PrintTable {
  const view = mergeView(prefs.listView(list), known.map((c) => c.key), known.filter((c) => c.off).map((c) => c.key));
  const shown = view.order.flatMap((k) => known.filter((c) => c.key === k && !view.hidden.includes(k)));
  return sheetOf(shown, sortRows(rows, known.map((c) => ({ ...c, render: c.text })), sorts.get(list) ?? null));
}
