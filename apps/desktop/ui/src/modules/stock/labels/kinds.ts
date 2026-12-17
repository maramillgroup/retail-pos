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
  return /xprinter|zebra|tsc|godex|citizen|dymo|brother ql|\bql-|\bxp-|label|этикет|термо/i.test(name);
}

export const LABEL_KINDS: LabelKind[] = [
  { key: "classic", title: "Классика", desc: "Название, артикул, размер, цена, штрихкод", w: 58, h: 40, fields: ["name", "sku", "size", "code"], price: "mid", mode: "normal" },
  { key: "bigPrice", title: "Крупная цена", desc: "Цена крупно — для полки и витрины", w: 58, h: 40, fields: ["name", "size", "code"], price: "big", mode: "normal" },
  {
    key: "box",
    title: "На коробку",
    desc: "Размер и место крупно — быстро найти на складе",
    w: 58,
    h: 40,
    fields: ["name", "sku", "size", "place", "code"],
    price: "none",
    mode: "none",
    bigSize: true,
  },
  { key: "promo", title: "Акция", desc: "Старая цена зачёркнута, новая крупно", w: 58, h: 40, fields: ["name", "size", "code"], price: "big", mode: "sale" },
  {
    key: "showcase",
    title: "Образец на витрину",
    desc: "Цена, материал, размеры в наличии и штрихкод — на выставочный образец",
    w: 58,
    h: 60,
    fields: ["name", "mat", "maker", "range", "code"],
    price: "big",
    mode: "normal",
  },
  { key: "shop", title: "С названием магазина", desc: "Ваше название сверху — для подарочных коробок", w: 58, h: 60, fields: ["shop", "name", "color", "size", "code"], price: "mid", mode: "normal" },
  { key: "compact", title: "Компактная", desc: "Размер, цена, штрихкод", w: 40, h: 30, fields: ["size", "code"], price: "mid", mode: "normal", fits: ["sku", "size", "code"] },
  { key: "mini", title: "Мини", desc: "Размер и штрихкод — на маленькие коробки", w: 40, h: 25, fields: ["size", "code"], price: "none", mode: "none", bigSize: true, fits: ["size", "code"] },
];

export const kindOf = (k: LabelKindKey): LabelKind => LABEL_KINDS.find((x) => x.key === k) ?? LABEL_KINDS[0];

/** Поля «3. Что на этикетке» — в порядке макета (две колонки). */
export const LABEL_FIELDS: [LabelField, string][] = [
  ["shop", "Название магазина"],
  ["name", "Название товара"],
  ["sku", "Артикул"],
  ["color", "Цвет"],
  ["mat", "Материал"],
  ["maker", "Производитель"],
  ["season", "Сезон"],
  ["size", "Размер"],
  ["range", "Размеры в наличии"],
  ["place", "Место хранения"],
  ["code", "Штрихкод"],
];

export const PRICE_MODES: [PriceMode, string, string][] = [
  ["normal", "Обычная цена", "Текущая цена продажи из карточки товара."],
  ["sale", "Цена по акции", "Если на товар действует акция — старая цена зачёркнута, рядом новая. Без акции печатается обычная."],
  ["none", "Без цены", "Цена не печатается — удобно для склада и коробок."],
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
    ? { cols: 3, rows: 4, w: 70, h: 67.7, top: 13.1, title: "лист A4 на 12 наклеек 70 × 67,7 мм (3 × 4)" }
    : { cols: 3, rows: 7, w: 70, h: 42.3, top: 0.45, title: "лист A4 на 21 наклейку 70 × 42,3 мм (3 × 7)" };
}
