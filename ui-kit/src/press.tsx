import type { ButtonHTMLAttributes } from "react";

/**
 * Виды кнопок ui-kit, которые не `Button` / `IconButton` / `ToolButton`: ссылка-кнопка, «+ Добавить…», «×» у строки,
 * сегменты, таблетки размеров, шаги, кнопки панели. Экран выбирает вид по имени, а не класс оформления (§8;
 * решение заказчика к b1.7: своих кнопок в коде экранов нет). Все виды показаны на витрине.
 */
const LOOKS = {
  /** Внутри блока, который сам задаёт вид кнопок («Отменить» в полосе отмены, «свои / все» в ролях). */
  plain: "",
  /** Ссылка-кнопка: «Сопоставление столбцов». */
  link: "uk-imp-link",
  /** Ошибка строки, нажимается: «Повтор строки 4 — объединить». */
  "error-link": "uk-imp-error uk-imp-link",
  /** «Сбросить фильтры», «Развернуть все». */
  reset: "uk-fp__reset",
  /** Действие в строке «Выбрано»: «Печать этикеток», «Снять выбор». */
  act: "uk-found__act",
  /** «+ Добавить характеристику», «+ Новый поставщик». */
  add: "uk-sp__addchar",
  /** «Очистить список». */
  clear: "uk-lbls__clear",
  /** «×» — убрать строку. */
  "row-remove": "uk-rowx",
  /** Сегмент выбора (роль radio): тема, масштаб, меню. */
  seg: "uk-seg2__opt",
  /** Вкладка над таблицей (роль radio): «С ошибками / Все строки». */
  tab: "uk-imp-tab",
  /** Вариант цены на этикетке. */
  mode: "uk-lbls__mode",
  /** Вид этикетки — плитка с названием, размером и описанием. */
  tile: "uk-lbls__kind",
  /** Причина списания или переоценки. */
  reason: "uk-wo-reason",
  /** Таблетка размера в найденном товаре. */
  size: "uk-wo-size",
  /** Таблетка размера в выборе остатка. */
  "size-pill": "uk-szp__p uk-wo-size",
  /** Размер в фильтре (нажат / нет — `on`). */
  "size-pick": "uk-prod-size-pick__b",
  /** Шаг загрузки: «Шаг 1 · Скачайте шаблон». */
  step: "uk-imp-step",
  /** Кнопка внизу панели или окна, 48 px. */
  "panel-primary": "uk-btn48 uk-btn48--primary",
  "panel-grey": "uk-btn48 uk-btn48--grey",
  "panel-warn": "uk-btn48 uk-btn48--warn",
  /** Строка под заголовком документа, нажимается: открывает шапку. */
  "doc-meta": "uk-dh__meta-btn uk-dh__meta-btn--edit",
  /** Заголовок раздела прав (свернуть / развернуть). */
  "section-toggle": "uk-roles__sec-title",
  /** Флажок «весь раздел» с третьим состоянием. */
  "tri-check": "uk-roles__all",
} as const;

export type PressLook = keyof typeof LOOKS;

/** Кнопка ui-kit по виду `look`; `on` — нажатое состояние у видов с ним (`size-pick`). */
export function Press({ look, on, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "style"> & { look: PressLook; on?: boolean }) {
  const base = LOOKS[look];
  const cls = on ? `${base} ${base.split(" ")[0]}--on` : base;
  return <button type="button" className={cls || undefined} {...rest} />;
}

/** Все виды — для витрины. */
export const PRESS_LOOKS = Object.keys(LOOKS) as PressLook[];
