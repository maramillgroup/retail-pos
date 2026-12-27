import type { ReactNode } from "react";
import { ColumnsMenu, type Column } from "@retail/ui-kit";
import { useListView } from "./listView";
import type { ListView } from "./prefs";

/**
 * Столбец списка: `text` — для печати и Excel, `render` — если на экране не просто текст. Состав и порядок столбцов —
 * одним перечнем на список (ТЗ, решение 23.12.2026 «столбцы списков»), столбцы по праву вызывающий экран убирает сам.
 */
export interface ListColumn<T> extends Omit<Column<T>, "render"> {
  text: (row: T) => string;
  /** `photo` — показывать ли миниатюру товара («Фото товара» в ⚙). */
  render?: (row: T, photo: boolean) => ReactNode;
  /** В столбце есть миниатюра товара — в ⚙ появляется «Фото товара». */
  photo?: boolean;
  /** По умолчанию выключен. */
  off?: boolean;
  /** Число для Excel. */
  cell?: (row: T) => string | number;
}

export interface ListColumns<T> {
  /** Для таблицы и `sortRows`. */
  columns: Column<T>[];
  view: ListView;
  saveView: (v: ListView | null) => void;
  /** Видимые столбцы в порядке ⚙ — для печати и Excel. */
  shown: ListColumn<T>[];
  /** Кнопка ⚙ с окном. */
  menu: ReactNode;
  /** Лист печати и Excel: столбцы и порядок — как на экране. */
  sheet: (rows: T[]) => { head: string[]; rows: string[][]; cells: (string | number)[][] };
}

/** Лист печати и Excel из показанных столбцов. */
export function sheetOf<T>(shown: ListColumn<T>[], rows: T[]) {
  return {
    head: shown.map((c) => c.title),
    rows: rows.map((r) => shown.map((c) => c.text(r))),
    cells: rows.map((r) => shown.map((c) => (c.cell ? c.cell(r) : c.text(r)))),
  };
}

/** Столбцы списка: вид сотрудника, окно ⚙, лист для печати. Первый столбец перечня всегда виден. */
export function useListColumns<T>(list: string, known: ListColumn<T>[], onChange?: () => void): ListColumns<T> {
  const [view, save] = useListView(list, known.map((c) => c.key), known.filter((c) => c.off).map((c) => c.key));
  const saveView = (v: ListView | null) => {
    save(v);
    onChange?.();
  };
  const ordered = view.order.flatMap((k) => known.filter((c) => c.key === k));
  const shown = ordered.filter((c) => !view.hidden.includes(c.key));
  const photo = view.photo !== false;
  return {
    columns: known.map((c) => ({ ...c, render: (r: T) => (c.render ? c.render(r, photo) : c.text(r)) })),
    view,
    saveView,
    shown,
    menu: (
      <ColumnsMenu
        columns={ordered.map((c) => ({ key: c.key, title: c.title, locked: c.key === known[0]?.key }))}
        order={view.order}
        hidden={view.hidden}
        perPage={view.perPage}
        photo={known.some((c) => c.photo) ? { shown: photo, onChange: (on) => saveView({ ...view, photo: on }) } : undefined}
        onChange={(n) => saveView({ ...view, order: n.order, hidden: n.hidden, perPage: n.perPage ?? view.perPage })}
        onReset={() => saveView(null)}
      />
    ),
    sheet: (rows) => sheetOf(shown, rows),
  };
}
