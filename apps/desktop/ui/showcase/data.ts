// Данные витрины — те же, что на холсте макетов (ReceiptList, Receipt, ReceiptDone, WriteoffDoc),
// чтобы снимки «макет | программа» сравнивались на одинаковом наполнении.

export interface ListRow {
  no: string;
  d: string;
  types: string;
  qty: string;
  cost: string;
  price: string;
  lbl: string;
  draft: boolean;
  pairs: number;
}

export const RECEIPTS: ListRow[] = [
  { no: "№ 13", d: "20.11, 11:40", types: "Ботильоны 6 пар · Туфли 4 пары", qty: "2 товара · 10 пар", cost: "152 000 ₸", price: "266 000 ₸", lbl: "—", draft: true, pairs: 10 },
  { no: "№ 12", d: "18.11, 14:20", types: "Сапоги 6 пар · Ботильоны 4 пары · Туфли 2 пары", qty: "4 товара · 12 пар", cost: "173 000 ₸", price: "309 500 ₸", lbl: "Напечатаны", draft: false, pairs: 12 },
  { no: "№ 11", d: "12.11, 10:05", types: "Сапоги 8 пар · Дутики 6 пар · ещё 2 типа", qty: "6 товаров · 18 пар", cost: "241 000 ₸", price: "412 000 ₸", lbl: "Напечатаны", draft: false, pairs: 18 },
  { no: "№ 10", d: "08.11, 16:30", types: "Туфли 5 пар · Мокасины 4 пары", qty: "3 товара · 9 пар", cost: "146 000 ₸", price: "251 000 ₸", lbl: "Не напечатаны", draft: false, pairs: 9 },
  { no: "№ 9", d: "04.11, 12:15", types: "Кроссовки 8 пар", qty: "2 товара · 8 пар", cost: "118 000 ₸", price: "204 000 ₸", lbl: "Напечатаны", draft: false, pairs: 8 },
  { no: "№ 8", d: "01.11, 09:50", types: "Сапоги 4 пары · Ботильоны 3 пары", qty: "3 товара · 7 пар", cost: "221 000 ₸", price: "378 000 ₸", lbl: "Напечатаны", draft: false, pairs: 7 },
];

export interface DocLine {
  key: string;
  name: string;
  sku: string;
  size: string;
  qty: string;
  place: string;
  cost: string;
  price: string;
  sum: string;
}

export const RECEIPT_LINES: DocLine[] = [
  { key: "1", name: "Сапоги зимние кожа/мех", sku: "3801", size: "37", qty: "2", place: "B3", cost: "20 000 ₸", price: "35 000 ₸", sum: "40 000 ₸" },
  { key: "2", name: "Сапоги зимние кожа/мех", sku: "3801", size: "38", qty: "2", place: "B3", cost: "20 000 ₸", price: "35 000 ₸", sum: "40 000 ₸" },
  { key: "3", name: "Дутики зимние, чёрные", sku: "3809", size: "38", qty: "3", place: "C1", cost: "12 000 ₸", price: "21 000 ₸", sum: "36 000 ₸" },
  { key: "4", name: "Дутики зимние, чёрные", sku: "3809", size: "39", qty: "3", place: "C1", cost: "12 000 ₸", price: "21 000 ₸", sum: "36 000 ₸" },
];

export const RECEIPT12_LINES: DocLine[] = [
  { key: "1", name: "Сапоги зимние кожа/мех", sku: "3801", size: "37", qty: "2", place: "B3", cost: "20 000 ₸", price: "35 000 ₸", sum: "40 000 ₸" },
  { key: "2", name: "Сапоги зимние кожа/мех", sku: "3801", size: "38", qty: "3", place: "B3", cost: "20 000 ₸", price: "35 000 ₸", sum: "60 000 ₸" },
  { key: "3", name: "Дутики зимние, чёрные", sku: "3809", size: "38", qty: "2", place: "C1", cost: "12 000 ₸", price: "21 000 ₸", sum: "24 000 ₸" },
  { key: "4", name: "Дутики зимние, чёрные", sku: "3809", size: "39", qty: "2", place: "C1", cost: "12 000 ₸", price: "21 000 ₸", sum: "24 000 ₸" },
  { key: "5", name: "Кроссовки текстиль, белые", sku: "3790", size: "38", qty: "2", place: "C2", cost: "7 500 ₸", price: "16 000 ₸", sum: "15 000 ₸" },
  { key: "6", name: "Мокасины кожа, коричн.", sku: "3744", size: "37", qty: "1", place: "A3", cost: "10 000 ₸", price: "18 500 ₸", sum: "10 000 ₸" },
];

export interface HistRow {
  when: string;
  what: string;
  who: string;
  conf: string;
  note: string;
}

export const RECEIPT_HISTORY: HistRow[] = [
  { when: "20.11, 11:40", what: "Создание", who: "Дана", conf: "—", note: "—" },
  { when: "20.11, 12:15", what: "Изменение", who: "Михаил", conf: "—", note: "добавил 2 товара" },
];

export const RECEIPT12_HISTORY: HistRow[] = [
  { when: "18.11, 13:05", what: "Создание", who: "Михаил", conf: "—", note: "—" },
  { when: "18.11, 14:20", what: "Проведение", who: "Михаил", conf: "—", note: "—" },
  { when: "18.11, 14:31", what: "Печать этикеток", who: "Михаил", conf: "—", note: "12 пар" },
];

export interface WriteoffLine {
  key: string;
  name: string;
  sku: string;
  size: string;
  qty: string;
  place: string;
  supplier: string;
  reason: string;
  photo: string;
  cost: string;
}

export const WRITEOFF_LINES: WriteoffLine[] = [
  { key: "1", name: "Ботильоны замша, чёрные", sku: "3712", size: "38", qty: "1", place: "A2", supplier: "[ПОСТАВЩИК 1]", reason: "Брак", photo: "2 фото", cost: "−11 000 ₸" },
  { key: "2", name: "Туфли лодочки кожа, беж.", sku: "3655", size: "36", qty: "1", place: "A1", supplier: "[ПОСТАВЩИК 2]", reason: "Порча", photo: "—", cost: "−9 500 ₸" },
];

export const WRITEOFF_HISTORY: HistRow[] = [{ when: "24.11, 15:20", what: "Создание", who: "Дана", conf: "—", note: "—" }];
