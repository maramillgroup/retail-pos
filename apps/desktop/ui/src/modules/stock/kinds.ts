import type { DocKind } from "../../api/client";

/** Вкладки раздела «Склад» в вехе В1 (ТЗ 9.4); товары, инвентаризация и места — следующими вехами. */
export type StockTab = DocKind | "labels";

export interface KindInfo {
  kind: DocKind;
  docType: string;
  tab: string;
  /** «Приход № 13». */
  title: string;
  /** «Провести переоценку № 3?» */
  accusative: string;
  newLabel: string;
  lead: string;
  draft: string;
  post: string;
  /** Склонение для «Найдено: 6 приходов». */
  forms: [string, string, string];
}

export const KINDS: Record<DocKind, KindInfo> = {
  receipts: {
    kind: "receipts",
    docType: "receipt",
    tab: "Приход",
    title: "Приход",
    accusative: "приход",
    newLabel: "Новый приход",
    lead: "Поступление товара от поставщиков. Проведённый приход увеличивает остатки и формирует себестоимость товара",
    draft: "stock.receipt.draft",
    post: "stock.receipt.post",
    forms: ["приход", "прихода", "приходов"],
  },
  writeoffs: {
    kind: "writeoffs",
    docType: "writeoff",
    tab: "Списание",
    title: "Списание",
    accusative: "списание",
    newLabel: "Новое списание",
    lead: "Брак, порча, утеря. Проведённое списание уменьшает остатки; себестоимость — по партиям, сначала самые старые",
    draft: "stock.writeoff.draft",
    post: "stock.writeoff.post",
    forms: ["списание", "списания", "списаний"],
  },
  revaluations: {
    kind: "revaluations",
    docType: "revalue",
    tab: "Переоценка",
    title: "Переоценка",
    accusative: "переоценку",
    newLabel: "Новая переоценка",
    lead: "Изменение цены продажи. Проведённая переоценка меняет цену товара; после неё — этикетки с новой ценой",
    draft: "stock.revalue.draft",
    post: "stock.revalue.post",
    forms: ["переоценка", "переоценки", "переоценок"],
  },
};

export const KIND_BY_TYPE: Record<string, DocKind> = { receipt: "receipts", writeoff: "writeoffs", revalue: "revaluations" };

export interface StockRoute {
  tab: StockTab;
  /** Документ: id или «new». */
  id: string | null;
}

/** `#/stock/receipts/<id>` → вкладка и документ. */
export function stockRoute(hash: string): StockRoute {
  const parts = hash.replace(/^#\/?/, "").split("/");
  const tab = (["receipts", "writeoffs", "revaluations", "labels"] as const).find((t) => t === parts[1]) ?? "receipts";
  return { tab, id: parts[2] || null };
}

export function stockHref(tab: StockTab, id?: string): string {
  return id ? `#/stock/${tab}/${id}` : `#/stock/${tab}`;
}

export const STATUS_TEXT: Record<string, string> = { draft: "Черновик", posted: "Проведён", counting: "Идёт счёт" };

export const GENDERS: [string, string][] = [
  ["female", "Женское"],
  ["male", "Мужское"],
  ["unisex", "Унисекс"],
  ["kids", "Детское"],
];

export const SEASONS: [string, string][] = [
  ["winter", "Зима"],
  ["demi", "Осень-весна"],
  ["summer", "Лето"],
  ["all", "Всесезон"],
];
