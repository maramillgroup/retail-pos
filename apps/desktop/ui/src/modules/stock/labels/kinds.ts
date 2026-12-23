import { tr } from "../../../i18n";
import { LABEL_PRINTER } from "../../../i18n/data";

/**
 * Виды этикеток (макеты Labels, LabelsPromo, LabelsFree; ТЗ 10.4; ADR-0025): размер в мм, поля по умолчанию,
 * место и вес цены, крупный размер. Раскладка этикетки задаётся описанием вида: новый вид (например, вертикальная
 * «Бирка для одежды 40×60») добавляется строкой здесь, без переделки разметки.
 */

export type LabelField = "shop" | "name" | "sku" | "color" | "mat" | "maker" | "season" | "size" | "range" | "place" | "code";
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
  /** Вес цены: `mid` — обычная, `big` — крупная, `none` — по умолчанию без цены. */
  price: "mid" | "big" | "none";
  /** Режим цены по умолчанию. */
  mode: PriceMode;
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

/** Принтер этикеток по названию — бумага «Этикетка на страницу», иначе «Лист A4» (замечание 67 к b1.2). */
export function isLabelPrinter(name: string): boolean {
  return LABEL_PRINTER.test(name);
}

export const LABEL_KINDS: LabelKind[] = [
  { key: "classic", title: tr("kit.kind_classic"), desc: tr("labels.kind_classic_hint"), w: 58, h: 40, fields: ["name", "sku", "size", "code"], price: "mid", mode: "normal" },
  { key: "bigPrice", title: tr("labels.kind_big_price"), desc: tr("labels.kind_big_price_hint"), w: 58, h: 40, fields: ["name", "size", "code"], price: "big", mode: "normal" },
  {
    key: "box",
    title: tr("labels.kind_box"),
    desc: tr("labels.kind_box_hint"),
    w: 58,
    h: 40,
    fields: ["name", "sku", "size", "place", "code"],
    price: "none",
    mode: "none",
    bigSize: true,
  },
  { key: "promo", title: tr("labels.promo"), desc: tr("labels.kind_promo_hint"), w: 58, h: 40, fields: ["name", "size", "code"], price: "big", mode: "sale" },
  {
    key: "showcase",
    title: tr("labels.kind_sample"),
    desc: tr("labels.kind_sample_hint"),
    w: 58,
    h: 60,
    fields: ["name", "mat", "maker", "range", "code"],
    price: "big",
    mode: "normal",
  },
  { key: "shop", title: tr("labels.kind_store"), desc: tr("labels.kind_store_hint"), w: 58, h: 60, fields: ["shop", "name", "color", "size", "code"], price: "mid", mode: "normal" },
  { key: "compact", title: tr("labels.kind_compact"), desc: tr("labels.kind_compact_hint"), w: 40, h: 30, fields: ["size", "code"], price: "mid", mode: "normal", fits: ["sku", "size", "code"] },
  { key: "mini", title: tr("labels.kind_mini"), desc: tr("labels.kind_mini_hint"), w: 40, h: 25, fields: ["size", "code"], price: "none", mode: "none", bigSize: true, fits: ["size", "code"] },
];

export const kindOf = (k: LabelKindKey): LabelKind => LABEL_KINDS.find((x) => x.key === k) ?? LABEL_KINDS[0];

/** Поля «3. Что на этикетке» — в порядке макета (две колонки). */
export const LABEL_FIELDS: [LabelField, string][] = [
  ["shop", tr("common.store_name")],
  ["name", tr("labels.sample_name")],
  ["sku", tr("common.article")],
  ["color", tr("common.color")],
  ["mat", tr("common.material")],
  ["maker", tr("common.brand")],
  ["season", tr("common.season")],
  ["size", tr("kit.size")],
  ["range", tr("common.sizes_in_stock")],
  ["place", tr("labels.storage_place")],
  ["code", tr("kit.barcode")],
];

export const PRICE_MODES: [PriceMode, string, string][] = [
  ["normal", tr("labels.regular_price"), tr("labels.regular_price_hint")],
  ["sale", tr("labels.promo_price"), tr("labels.promo_price_hint")],
  ["none", tr("labels.no_price"), tr("labels.no_price_hint")],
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
  title: string;
}

export function sheetFor(k: LabelKind): SheetFormat {
  return k.h > 42.3 || k.w > 70
    ? { cols: 3, rows: 4, w: 70, h: 67.7, top: 13.1, title: tr("labels.sheet_12") }
    : { cols: 3, rows: 7, w: 70, h: 42.3, top: 0.45, title: tr("labels.sheet_21") };
}
