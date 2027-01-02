import { createContext, type ComponentType, type ReactNode } from "react";
import { plural, type IconName, type MoreItem } from "@retail/ui-kit";
import type { HistoryEntry } from "../../api/client";
import { trForms } from "../../i18n";

/**
 * Черновик документа на телефоне: вкладки «Товары» и «Данные» (ADR-0149). Правила, расчёты и окна — те же, что у экрана компьютера; здесь
 * только то, что телефон показывает по-своему: шапка, товары, проверка, история.
 */
export type DocMenuItem = MoreItem & { popup?: "dialog" | "menu" };

export interface DocSteps {
  kind: "receipts" | "writeoffs" | "revaluations";
  editable: boolean;
  /** Поля шапки, сохраняются сами; чужой черновик — только `summary`. */
  head: ReactNode;
  /** «26.12.2026 · поставщик · 12 пар». */
  summary: string;
  /** «8 пар, 148 000 ₸» — под названием документа. */
  total: string;
  saved?: string;
  /** Предупреждения и ошибки сохранения. */
  banners: ReactNode;
  note: string | null;
  undo: ReactNode;
  rows: DocStepRow[];
  /** `find` — сразу поиск в базе. */
  onAdd: (find?: boolean) => void;
  /** «Поделиться» отмеченными товарами: те же формы, только с ними. */
  onShareMany: (keys: string[]) => void;
  /** Убрать отмеченные товары; «Вернуть» — как у одного. */
  onRemoveMany: (keys: string[]) => void;
  /** Общее действие с отмеченными: причина, новая цена; `done` — сделано, выбор закончен. */
  group?: { icon: IconName; label: string; run: (keys: string[], done: () => void) => void };
  /** Отсканированный код — те же правила, что у сканера компьютера. */
  onCode: (code: string) => void;
  /** Открыта панель товара: камера больше не нужна. */
  busy: boolean;
  totals: { label: string; value: string }[];
  menu: DocMenuItem[];
  /** `null` — нет права проводить. */
  post: { blocked: string | null; onClick: () => void } | null;
  history: HistoryEntry[] | null;
  /** Панели и окна поверх экрана. */
  after: ReactNode;
}

/** Товар документа одной строкой: размеры — вместе. */
export interface DocStepRow {
  key: string;
  title: string;
  photo: string | null;
  sizes: string;
  sub: string;
  value: string;
  /** «8 × 18 500», причина. */
  tag?: string;
  warn?: string;
  onOpen: () => void;
  onRemove?: () => void;
}

/** Экран шагов черновика и того, что показать, когда документ проведён; без них документ рисуется как на компьютере. */
export const DocStepsView = createContext<{ Draft: ComponentType<DocSteps>; Posted: ComponentType } | null>(null);

/** «3 товара», «5 пар». */
export const countGoods = (n: number) => `${n} ${plural(n, trForms("common.product_forms"))}`;
export const countPairs = (n: number) => `${n} ${plural(n, trForms("common.pair_forms"))}`;

/** «36, 37×2, 38» — размеры товара с количеством. */
export const sizesText = (lines: { size_label: string | null; qty: number }[]): string => lines.map((l) => (l.qty === 1 ? (l.size_label ?? "—") : `${l.size_label ?? "—"}×${l.qty}`)).join(", ");

/** Строки документа по товарам, в порядке добавления. */
export function byKey<L>(lines: L[], key: (l: L) => string): L[][] {
  const groups = new Map<string, L[]>();
  for (const l of lines) groups.set(key(l), [...(groups.get(key(l)) ?? []), l]);
  return [...groups.values()];
}
