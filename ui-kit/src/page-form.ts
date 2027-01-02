import { useSyncExternalStore } from "react";

/**
 * Документ страницей (ADR-0088): форма открывается на месте списка в рабочей области окна, а не панелью сбоку. Экран
 * под ней остаётся загруженным, но скрыт. Каркас окна сообщает рабочую область, верхняя полоса — берёт отсюда название
 * для пути и действие «Назад».
 */
export interface PageForm {
  title: string;
  /** Строкой под названием: итог формы («8 пар»). */
  sub?: string;
  /** Страница документа на телефоне: `edit` — заполняют, в шапке крестик и галочка; `view` — смотрят, стрелка «Назад» (ADR-0149). */
  doc?: "edit" | "view";
  /** Уйти со страницы: при несохранённых изменениях — с вопросом. */
  exit: () => void;
}

let host: HTMLElement | null = null;
let open: { key: symbol; form: PageForm }[] = [];
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const setPageHost = (el: HTMLElement | null) => {
  host = el;
};
export const pageHost = () => host;

/** Страница открыта: сообщить название и выход; возвращает «закрыта». */
export function openPageForm(form: PageForm): () => void {
  const key = Symbol("page");
  open = [...open, { key, form }];
  notify();
  return () => {
    open = open.filter((x) => x.key !== key);
    notify();
  };
}

/** Верхняя из открытых страниц-форм; `null` — на экране сам список или документ. */
export function usePageForm(): PageForm | null {
  return useSyncExternalStore(subscribe, () => open[open.length - 1]?.form ?? null);
}
