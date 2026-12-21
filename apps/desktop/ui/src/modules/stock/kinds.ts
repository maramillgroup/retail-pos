import { plural } from "@retail/ui-kit";
import type { DocKind, UnitView } from "../../api/client";

/** Вкладки раздела «Склад» в вехе В1 (ТЗ 9.4); инвентаризация — веха В4. */
export type StockTab = DocKind | "products" | "labels" | "suppliers" | "places";

export interface KindInfo {
  kind: DocKind;
  docType: string;
  tab: string;
  /** «Приход № 13». */
  title: string;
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
    newLabel: "Новое списание",
    lead: "Списание товара: брак, порча, недостача, использование для нужд магазина. Себестоимость списанного относится на расходы",
    draft: "stock.writeoff.draft",
    post: "stock.writeoff.post",
    forms: ["списание", "списания", "списаний"],
  },
  revaluations: {
    kind: "revaluations",
    docType: "revalue",
    tab: "Переоценка",
    title: "Переоценка",
    newLabel: "Новая переоценка",
    lead: "Изменение цены продажи товара в наличии: уценка, конец сезона, новая закупочная цена. Количество товара не меняется",
    draft: "stock.revalue.draft",
    post: "stock.revalue.post",
    forms: ["переоценка", "переоценки", "переоценок"],
  },
};

/** « № 13» после названия; номера ещё нет (в документе нет товаров) — пусто (замечание 34 к b1.2). */
export function numSuffix(number: number | null): string {
  return number === null ? "" : ` № ${number}`;
}

/** «Приход № 13»; без номера — «Новый приход». */
export function docTitle(info: KindInfo, number: number | null): string {
  return number === null ? info.newLabel : `${info.title} № ${number}`;
}

/** «№ 13» в строке списка; без номера — «без номера». */
export function docNo(number: number | null): string {
  return number === null ? "без номера" : `№ ${number}`;
}

export const KIND_BY_TYPE: Record<string, DocKind> = { receipt: "receipts", writeoff: "writeoffs", revalue: "revaluations" };

export interface StockRoute {
  tab: StockTab;
  /** Документ: id или «new». */
  id: string | null;
  /** Экран внутри документа: `excel` — «Из Excel в приход № N» (ADR-0028). */
  sub?: string;
}

/** `#/stock/receipts/<id>` → вкладка и документ. */
export function stockRoute(hash: string): StockRoute {
  // Параметры после «?» (например, `#/stock/receipts?supplier=…`) — для фильтров списка, не для вкладки.
  const parts = hash.replace(/^#\/?/, "").split("?")[0].split("/");
  // «Склад» без вкладки — «Товары», первая вкладка раздела (макет SectionTabs).
  const tab = (["products", "receipts", "writeoffs", "revaluations", "labels", "suppliers", "places"] as const).find((t) => t === parts[1]) ?? "products";
  return { tab, id: parts[2] || null, sub: parts[3] || undefined };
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

/** Параметр из адреса раздела: `#/stock/receipts?supplier=<id>` → id поставщика. */
export function hashParam(hash: string, name: string): string | null {
  const q = hash.split("?")[1];
  return q ? new URLSearchParams(q).get(name) : null;
}

const DOC_CASES: Record<DocKind, [string, string, string]> = {
  receipts: ["в приход", "в приходе", "из прихода"],
  writeoffs: ["в списание", "в списании", "из списания"],
  revaluations: ["в переоценку", "в переоценке", "из переоценки"],
};

/**
 * Одно сообщение после правки позиций во всех документах (замечание 9 к сборке b1.1): «Добавлено в приход: товар ·
 * 2 пары», «Изменено в списании: …», «Убрано из переоценки: товар».
 */
export function lineNote(kind: DocKind, action: "added" | "changed" | "removed", name: string, qty?: string): string {
  const [to, at, from] = DOC_CASES[kind];
  // «4 пары» не разрывается на узком окне: между числом и словом — неразрывный пробел (замечание 253).
  const tail = qty ? ` · ${qty.replace(/(\d) /g, "$1\u00a0")}` : "";
  if (action === "added") return `Добавлено ${to}: ${name}${tail}`;
  if (action === "changed") return `Изменено ${at}: ${name}${tail}`;
  return `Убрано ${from}: ${name}`;
}

/** Единицы магазина по коду. */
export type Units = Map<string, UnitView>;

/** «8 пар», «2 шт.»: форма слова — по единице. */
export function qtyText(units: Units, qty: number, unit: string): string {
  const u = units.get(unit);
  return u && u.plural_forms.length === 3 ? `${qty} ${plural(qty, u.plural_forms as [string, string, string])}` : `${qty} ${u?.name_short ?? unit}`;
}

/** «8 пар · 2 шт.» — по единицам. */
export function unitsText(units: Units, list: { unit_code: string; qty: number }[]): string {
  return list.map((q) => qtyText(units, q.qty, q.unit_code)).join(" · ");
}

/** «Кол-во» в списках документов — одинаково у прихода, списания и переоценки: «3 товара · 8 пар» (замечание 34 к b1.3). */
export function docQtyText(units: Units, d: { product_count: number; qty_units: { unit_code: string; qty: number }[] }): string {
  return [`${d.product_count} ${plural(d.product_count, ["товар", "товара", "товаров"])}`, unitsText(units, d.qty_units)].filter(Boolean).join(" · ");
}

/**
 * Итог над списком документов — одинаково у прихода, списания и переоценки (замечания 180, 247): «3 прихода
 * (1 черновик) · проведено 44 пары на 582 000 ₸». В количестве и сумме — только проведённые.
 */
export function docListTotals(
  units: Units,
  forms: [string, string, string],
  d: { count: number; draft_count: number; qty: { unit_code: string; qty: number }[] },
  money: string | null,
): { count: string; rest: string[] } {
  const drafts = d.draft_count > 0 ? ` (${d.draft_count} ${plural(d.draft_count, ["черновик", "черновика", "черновиков"])})` : "";
  const qty = unitsText(units, d.qty);
  return {
    count: `${d.count} ${plural(d.count, forms)}${drafts}`,
    rest: qty ? [`проведено ${qty}${money ? (money.startsWith(",") ? money : ` ${money}`) : ""}`] : [],
  };
}
