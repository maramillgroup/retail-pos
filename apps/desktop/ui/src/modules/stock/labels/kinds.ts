import { tr } from "../../../i18n";

/**
 * Виды этикеток (макеты «Настройки › Печать», «Печать и экспорт»; ТЗ 10.4; ADR-0025, ADR-0049): размер в мм, поля по
 * умолчанию, вес цены, крупный размер. Раскладка этикетки задаётся описанием вида: новый вид (например, вертикальная
 * «Бирка для одежды 40×60») добавляется строкой здесь, без переделки разметки.
 */

export type LabelField = "shop" | "name" | "sku" | "factory" | "color" | "mat" | "maker" | "season" | "size" | "price" | "range" | "place" | "code";
export type PriceMode = "normal" | "sale" | "none";
export type LabelKindKey = "classic" | "bigPrice" | "box" | "promo" | "showcase" | "shop" | "compact" | "mini";

export interface LabelKind {
  key: LabelKindKey;
  title: string;
  desc: string;
  /** Ширина и высота, мм. */
  w: number;
  h: number;
  fields: LabelField[];
  /** Вес цены: обычная или крупная. Есть ли цена вообще — поле «Цена». */
  price: "mid" | "big";
  /** Размер крупно. */
  bigSize?: boolean;
  /** Размер и цена друг под другом (вертикальные бирки). */
  vertical?: boolean;
  /** Маленькая этикетка: какие поля помещаются (замечание 8 к b1.2); без списка — любые. */
  fits?: LabelField[];
}

/** Штрихкод — на любой этикетке: по нему товар находит касса (замечание 8 к b1.2). */
export const REQUIRED_FIELD: LabelField = "code";

/** Поле помещается на этикетку этого вида. */
export function fitsKind(kind: LabelKind, f: LabelField): boolean {
  return !kind.fits || kind.fits.includes(f);
}

export const LABEL_KINDS: LabelKind[] = [
  { key: "classic", title: tr("kit.kind_classic"), desc: tr("labels.kind_classic_hint"), w: 58, h: 40, fields: ["name", "sku", "size", "price", "code"], price: "mid" },
  { key: "bigPrice", title: tr("labels.kind_big_price"), desc: tr("labels.kind_big_price_hint"), w: 58, h: 40, fields: ["name", "size", "price", "code"], price: "big" },
  {
    key: "box",
    title: tr("labels.kind_box"),
    desc: tr("labels.kind_box_hint"),
    w: 58,
    h: 40,
    fields: ["name", "sku", "size", "place", "code"],
    price: "mid",
    bigSize: true,
  },
  { key: "promo", title: tr("labels.promo"), desc: tr("labels.kind_promo_hint"), w: 58, h: 40, fields: ["name", "size", "price", "code"], price: "big" },
  {
    key: "showcase",
    title: tr("labels.kind_sample"),
    desc: tr("labels.kind_sample_hint"),
    w: 58,
    h: 60,
    fields: ["name", "mat", "maker", "range", "price", "code"],
    price: "big",
  },
  { key: "shop", title: tr("labels.kind_store"), desc: tr("labels.kind_store_hint"), w: 58, h: 60, fields: ["shop", "name", "color", "size", "price", "code"], price: "mid" },
  { key: "compact", title: tr("labels.kind_compact"), desc: tr("labels.kind_compact_hint"), w: 40, h: 30, fields: ["size", "price", "code"], price: "mid", fits: ["sku", "size", "price", "code"] },
  { key: "mini", title: tr("labels.kind_mini"), desc: tr("labels.kind_mini_hint"), w: 40, h: 25, fields: ["size", "code"], price: "mid", bigSize: true, fits: ["size", "price", "code"] },
];

export const kindOf = (k: LabelKindKey): LabelKind => LABEL_KINDS.find((x) => x.key === k) ?? LABEL_KINDS[0];

/** «Поля на этикетке» в «Настройки › Печать» — в порядке макета. */
export const LABEL_FIELDS: [LabelField, string][] = [
  ["shop", tr("common.store_name")],
  ["name", tr("labels.sample_name")],
  ["sku", tr("common.article")],
  ["factory", tr("common.factory_article")],
  ["color", tr("common.color")],
  ["mat", tr("common.material")],
  ["maker", tr("common.brand")],
  ["season", tr("common.season")],
  ["size", tr("kit.size")],
  ["price", tr("kit.price")],
  ["range", tr("common.sizes_in_stock")],
  ["place", tr("labels.storage_place")],
  ["code", tr("kit.barcode")],
];

/** Поля вида: сохранённые в «Настройки › Печать» или по умолчанию; штрихкод есть всегда, лишнее не помещается. */
export function fieldsOf(kind: LabelKind, saved: Partial<Record<string, string[]>>, shop: boolean): LabelField[] {
  const own = (saved[kind.key] ?? kind.fields) as LabelField[];
  return [...new Set([...(shop ? (["shop"] as LabelField[]) : []), ...own, REQUIRED_FIELD])].filter((f) => fitsKind(kind, f));
}

/** Цена на этикетке: без поля «Цена» — нет, «Акция» — всегда со старой ценой, остальные — как в настройках. */
export function priceMode(kind: LabelKind, fields: LabelField[], setting: string): PriceMode {
  if (!fields.includes("price")) return "none";
  return kind.key === "promo" || setting === "sale" ? "sale" : "normal";
}

/** Бумага в принтере этикеток — «Настройки › Печать»: термолента по размеру или лист A4 наклеек. */
export type LabelPaperKey = "58x40" | "58x60" | "40x30" | "40x25" | "100x70" | "a4-21" | "a4-12";
export const LABEL_PAPERS: LabelPaperKey[] = ["58x40", "58x60", "40x30", "40x25", "100x70", "a4-21", "a4-12"];

/** Сдвиг печати на термоленте, мм: не больше поля этикетки, иначе текст станет уже (замечание 604). */
export const LABEL_SHIFTS = [-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2] as const;
export type LabelShift = (typeof LABEL_SHIFTS)[number];

/** «Вправо на 1,5 мм», «Влево на 1 мм», «Без сдвига». */
export function shiftTitle(mm: LabelShift): string {
  if (mm === 0) return tr("settings.label_shift_none");
  const v = String(Math.abs(mm)).replace(".", ",");
  return mm > 0 ? tr("settings.label_shift_right", { mm: v }) : tr("settings.label_shift_left", { mm: v });
}

/** Название бумаги: «термолента 58 × 40 мм», «лист A4 на 21 наклейку 70 × 42,3 мм (3 × 7)». */
export function paperTitle(p: LabelPaperKey): string {
  if (p === "a4-21") return tr("labels.sheet_21");
  if (p === "a4-12") return tr("labels.sheet_12");
  const [w, h] = p.split("x");
  return tr("labels.thermal_tape", { w, h });
}

/** Этикетка подходит к бумаге: лента — ровно по размеру, лист наклеек — помещается в наклейку этого листа. */
export function fitsPaper(size: { w: number; h: number }, p: LabelPaperKey): boolean {
  if (p === "a4-21" || p === "a4-12") return size.w <= 70 && size.h <= 67.7 && sheetFor(size).paper === p;
  return `${size.w}x${size.h}` === p;
}

/** Что напечатается на этой бумаге: сам вид или, если он к ней не подходит, первый подходящий. */
export function printedOn<K extends { w: number; h: number }>(wanted: K, kinds: K[], p: LabelPaperKey): K {
  return fitsPaper(wanted, p) ? wanted : (kinds.find((k) => fitsPaper(k, p)) ?? wanted);
}

/** На этикетке нечего прочитать: ни товара, ни размера, ни цены — только штрихкод (замечание 587). */
export const onlyBarcode = (fields: LabelField[]): boolean => fields.every((f) => f === REQUIRED_FIELD);

/** Метки мест хранения (макет «Печать и экспорт»): размер в мм. */
export type PlaceKindKey = "58x40" | "100x70";
export interface PlaceKind {
  key: PlaceKindKey;
  title: string;
  desc: string;
  w: number;
  h: number;
}
export const PLACE_KINDS: PlaceKind[] = [
  { key: "58x40", title: tr("labels.place_shelf"), desc: tr("labels.place_shelf_hint"), w: 58, h: 40 },
  { key: "100x70", title: tr("labels.place_big"), desc: tr("labels.place_big_hint"), w: 100, h: 70 },
];

/**
 * Лист A4 наклеек для обычного принтера (ADR-0025 п. 4) — распространённые в продаже форматы; этикетка вида —
 * по центру наклейки. 58×40, 40×30, 40×25 — лист на 21 наклейку 70 × 42,3 мм (3 × 7, без полей; например, Lomond
 * 2100145); 58×60 — на 12 наклеек 70 × 67,7 мм (3 × 4, поля сверху и снизу 13,1 мм; например, Attache, Axent Delta).
 */
export interface SheetFormat {
  cols: number;
  rows: number;
  /** Ячейка, мм. */
  w: number;
  h: number;
  /** Поле листа сверху, мм. */
  top: number;
  paper: LabelPaperKey;
}

export function sheetFor(k: { w: number; h: number }): SheetFormat {
  return k.h > 42.3 || k.w > 70
    ? { cols: 3, rows: 4, w: 70, h: 67.7, top: 13.1, paper: "a4-12" }
    : { cols: 3, rows: 7, w: 70, h: 42.3, top: 0.45, paper: "a4-21" };
}
