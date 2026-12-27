import { api, type LabelItem, type PrintSettings } from "../../api/client";
import { tr } from "../../i18n";
import type { PrintPart } from "./PrintExport";

/** Настройки печати магазина, пока сервер не ответил, — как у нового магазина. */
export const DEFAULT_PRINT: PrintSettings = {
  label_kind: "classic",
  after_receipt: "ask",
  label_price: "sale",
  label_shop: false,
  place_kind: "58x40",
  place_desc: true,
  place_barcode: true,
  logo: true,
  signatures: true,
  margins: "normal",
  a4_forms: {},
};

/** Этикетка с ценой по действующей акции (ADR-0065). */
export type PromoLabel = LabelItem & { promo_price?: number };

/** Этикетки одного документа (`id`) или товаров без документа. */
export interface LabelDoc {
  id: string | null;
  items: PromoLabel[];
}

/** Строка выбора количества: документ и размер в нём — один размер бывает в нескольких документах. */
export const labelKey = (doc: number, item: number) => `${doc}:${item}`;

/** Количество этикеток: как в документе или на складе либо по одной на размер; `own` — исправленные вручную (замечание 472). */
export function labelQty(docs: LabelDoc[], each: boolean, own: Record<string, number>): LabelDoc[] {
  return docs.map((d, n) => ({ ...d, items: d.items.map((i, k) => ({ ...i, qty: own[labelKey(n, k)] ?? (each ? 1 : i.qty) })) }));
}

/** Сколько этикеток. */
export function labelCount(docs: LabelDoc[]): number {
  return docs.reduce((n, d) => n + d.items.reduce((m, i) => m + i.qty, 0), 0);
}

/** Этикетки по порядку; `max` — только первые, для предпросмотра. */
export function labelRows(docs: LabelDoc[], max = Infinity): PromoLabel[] {
  const out: PromoLabel[] = [];
  for (const d of docs) {
    for (const i of d.items) {
      for (let n = i.qty; n > 0; n--) {
        if (out.length >= max) return out;
        out.push(i);
      }
    }
  }
  return out;
}

/** Имя файла: без знаков, запрещённых в Windows, кавычек и «№»; пробелы — подчёркиванием. */
export function safeFileName(name: string): string {
  return name.replace(/[«»"“”№(),<>:/\\|?*]/g, "").trim().replace(/\s+/g, "_");
}

/** Цена по акции — к этикеткам товаров, на которые акция действует сейчас. */
async function withPromo(session: string, items: LabelItem[]): Promise<PromoLabel[]> {
  const ids = [...new Set(items.map((i) => i.product_id))];
  if (ids.length === 0) return items;
  const prices = new Map((await api.promoPrices(session, ids)).map((p) => [p.product_id, p.price]));
  return items.map((i) => ({ ...i, promo_price: prices.get(i.product_id) }));
}

/** Этикетки проведённых документов — каждый отмечается в своей истории. */
export async function labelsOfDocs(session: string, ids: string[]): Promise<LabelDoc[]> {
  const out: LabelDoc[] = [];
  for (const id of ids) out.push({ id, items: await withPromo(session, await api.labels(session, id)) });
  return out;
}

/** Этикетки товаров по остатку; сервер отдаёт до 500 размеров за раз, адрес запроса — короче. */
export async function labelsOfSkus(session: string, ids: string[]): Promise<LabelDoc[]> {
  const items: LabelItem[] = [];
  for (let i = 0; i < ids.length; i += 100) items.push(...(await api.labelsOf(session, ids.slice(i, i + 100), true)));
  return [{ id: null, items: await withPromo(session, items) }];
}

/** Дополнения документа: «История изменений» и «Фото товаров» — по одному снимку на товар. */
export function docParts(head: string[], rows: string[][], lines: { product_id: string; name: string; article: string; photo: string | null }[]): PrintPart[] {
  const photos = new Map(lines.flatMap((l) => (l.photo ? [[l.product_id, { id: l.photo, caption: tr("common.price_article", { salePrice: l.name, article: l.article }) }] as const] : [])));
  return [
    { key: "hist", label: tr("common.change_history"), title: tr("common.change_history"), table: { head, rows } },
    ...(photos.size ? [{ key: "photos", label: tr("print.goods_photos"), title: tr("print.goods_photos"), photos: [...photos.values()] }] : []),
  ];
}

/** Сообщение после печати сразу на выбранный принтер; через системное окно печати — без него. */
export const sentText = (printer: string | null | undefined): string | null => (printer ? tr("print.sent", { printer }) : null);
