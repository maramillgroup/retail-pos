import { plural } from "@retail/ui-kit";
import type { DocKind, StockSku, UnitView } from "../../api/client";
import { noText } from "../../app/docNumber";
import { tr, trForms } from "../../i18n";

/** Названия товаров документа без размеров: «Туфли «Лоретта» · 36, 37» → «Туфли «Лоретта»». */
export function itemNames(items: string[]): string[] {
  return items.map((t) => (t.includes(" · ") ? t.slice(0, t.lastIndexOf(" · ")) : t));
}

/** Ячейка «Товары» (макет ReceiptList): один или два названия целиком, больше — первое и «и ещё N». */
export function namesCell(items: string[]): string {
  const [first, second, ...more] = itemNames(items);
  if (first === undefined) return "—";
  if (second === undefined) return first;
  if (more.length) return `${first} ${tr("common.and_more", { more: more.length + 1 })}`;
  // Второе название — внутри строки: «Ботинки «Нора», сапоги «Вива»»; «ABC» и «Б/р» не трогаем.
  return `${first}, ${/^\p{Lu}\p{Ll}/u.test(second) ? second[0].toLowerCase() + second.slice(1) : second}`;
}

/** Вкладки раздела «Склад» (ТЗ 9.4). */
export type StockTab = DocKind | "products" | "suppliers" | "places" | "inventory" | "history";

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
  /** Статус в роде документа: «Проведена», «Проведено» (замечание 1302). */
  posted: string;
  /** Склонение для «Найдено: 6 приходов». */
  forms: [string, string, string];
}

export const KINDS: Record<DocKind, KindInfo> = {
  receipts: {
    kind: "receipts",
    docType: "receipt",
    tab: tr("common.receipt"),
    title: tr("common.receipt"),
    newLabel: tr("stock.new_receipt"),
    lead: tr("stock.receipt_lead"),
    draft: "stock.receipt.draft",
    post: "stock.receipt.post",
    posted: tr("stock.posted_f"),
    forms: trForms("stock.receipt_forms"),
  },
  writeoffs: {
    kind: "writeoffs",
    docType: "writeoff",
    tab: tr("common.writeoff"),
    title: tr("common.writeoff"),
    newLabel: tr("stock.new_writeoff"),
    lead: tr("stock.writeoff_lead"),
    draft: "stock.writeoff.draft",
    post: "stock.writeoff.post",
    posted: tr("stock.posted_n"),
    forms: trForms("stock.writeoff_forms"),
  },
  revaluations: {
    kind: "revaluations",
    docType: "revalue",
    tab: tr("common.revaluation"),
    title: tr("common.revaluation"),
    newLabel: tr("stock.new_revaluation"),
    lead: tr("stock.revalue_lead"),
    draft: "stock.revalue.draft",
    post: "stock.revalue.post",
    posted: tr("stock.posted_f"),
    forms: trForms("stock.revalue_forms"),
  },
};

/** « № 13» после названия; номера ещё нет (в документе нет товаров) — пусто (замечание 34 к b1.2). */
export function numSuffix(number: number | null): string {
  return number === null ? "" : ` № ${noText(number)}`;
}

/** «Приход № 13»; без номера — «Новый приход». */
export function docTitle(info: KindInfo, number: number | null): string {
  return number === null ? info.newLabel : `${info.title} № ${noText(number)}`;
}

/** «№ 13» в строке списка; без номера — «без номера». */
export function docNo(number: number | null): string {
  return number === null ? tr("stock.no_number") : `№ ${noText(number)}`;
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
  const tab = (["products", "receipts", "writeoffs", "revaluations", "suppliers", "places", "inventory", "history"] as const).find((t) => t === parts[1]) ?? "products";
  return { tab, id: parts[2] || null, sub: parts[3] || undefined };
}

export function stockHref(tab: StockTab, id?: string): string {
  return id ? `#/stock/${tab}/${id}` : `#/stock/${tab}`;
}

export const STATUS_TEXT: Record<string, string> = { draft: tr("kit.draft"), posted: tr("kit.posted"), counting: tr("stock.counting") };

export const GENDERS: [string, string][] = [
  ["female", tr("common.gender_female")],
  ["male", tr("stock.gender_male")],
  ["unisex", tr("stock.gender_unisex")],
  ["kids", tr("stock.gender_kids")],
];

/** Сколько размера можно продать: остаток без отложенного для заказов онлайн (ТЗ §7.2). */
export const freeOf = (s: Pick<StockSku, "qty" | "reserved">) => Math.max(0, s.qty - s.reserved);

export const SEASONS: [string, string][] = [
  ["winter", tr("stock.season_winter")],
  ["demi", tr("common.season_demi")],
  ["summer", tr("stock.season_summer")],
  ["all", tr("stock.season_all")],
];

/** Параметр из адреса раздела: `#/stock/receipts?supplier=<id>` → id поставщика. */
export function hashParam(hash: string, name: string): string | null {
  const q = hash.split("?")[1];
  return q ? new URLSearchParams(q).get(name) : null;
}

const DOC_CASES: Record<DocKind, [string, string, string]> = {
  receipts: trForms("stock.receipt_cases"),
  writeoffs: trForms("stock.writeoff_cases"),
  revaluations: trForms("stock.revalue_cases"),
};

/**
 * Одно сообщение после правки позиций во всех документах (замечание 9 к сборке b1.1): «Добавлено в приход: товар ·
 * 2 пары», «Изменено в списании: …», «Убрано из переоценки: товар».
 */
export function lineNote(kind: DocKind, action: "added" | "changed" | "removed", name: string, qty?: string): string {
  const [to, at, from] = DOC_CASES[kind];
  // «4 пары» не разрывается на узком окне: между числом и словом — неразрывный пробел (замечание 253).
  const tail = qty ? ` · ${qty.replace(/(\d) /g, "$1\u00a0")}` : "";
  if (action === "added") return tr("stock.toast_added", { to, name, tail });
  if (action === "changed") return tr("stock.toast_changed", { at, name, tail });
  return tr("stock.toast_removed", { from, name });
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
  return [`${d.product_count} ${plural(d.product_count, trForms("common.product_forms"))}`, unitsText(units, d.qty_units)].filter(Boolean).join(" · ");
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
  const drafts = d.draft_count > 0 ? ` (${d.draft_count} ${plural(d.draft_count, trForms("stock.draft_forms"))})` : "";
  const qty = unitsText(units, d.qty);
  return {
    count: `${d.count} ${plural(d.count, forms)}${drafts}`,
    rest: qty ? [tr("stock.posted_count", { qty, money: money ? (money.startsWith(",") ? money : ` ${money}`) : "" })] : [],
  };
}

/** Название причины из справочника — с заглавной буквы (ADR-0018 п. 2). */
export function reasonTitle(name: string): string {
  return name ? name[0].toUpperCase() + name.slice(1) : name;
}
