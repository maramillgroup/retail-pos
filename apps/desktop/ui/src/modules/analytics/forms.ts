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
