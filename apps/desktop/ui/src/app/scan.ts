import { latinText } from "@retail/ui-kit";
import { tr } from "../i18n";
/**
 * Где скан штрихкода товара открывает его карточку (ТЗ 8.8, ADR-0027 п. 6): на всех экранах, кроме кассы и документов
 * склада — у них свой сканер (в чек, в окно позиции); в заказе скан отмечает собранную коробку (замечание 811). Экран блокировки — вне
 * окна программы. Бейдж сотрудника («B» и 11 знаков) — не товар: его ждут окна подтверждения.
 */
export function scanOpensCard(hash: string, code: string): boolean {
  if (/^B[0-9A-Z]{11}$/i.test(code)) return false;
  const path = hash.replace(/^#\/?/, "").split("?")[0];
  if (path === "pos" || path.startsWith("pos/")) return false;
  if (/^stock\/(receipts|writeoffs|revaluations|inventory)\/[^/]+/.test(path)) return false;
  if (/^sales\/orders\/[^/]+/.test(path)) return false;
  return true;
}

/** Метка места хранения «LA1-1», в поле — и набранная сканером в русской раскладке (замечания 473, 474). */
export const isPlaceLabel = (code: string) => /^L[A-Z]\d+(-\d+)?$/i.test(latinText(code.trim()));

/** Набран код места: «A1-1», «А1-1» русской буквой, метка «LA1-1» — поиск товара показывает всё, что на нём лежит (замечание 821). */
export const isPlaceQuery = (q: string) => isPlaceLabel(q) || /^[A-Z\u0410-\u042F]\d+(-\d+)?$/i.test(q.trim());

/** Код места из его метки: «LA1-1» и «ДФ1-1» → «A1-1» (замечание 515); другой код — как есть. */
export const placeOfLabel = (code: string) => (isPlaceLabel(code) ? latinText(code.trim()).toUpperCase().slice(1) : code);

/** Товара с таким кодом нет: про метку места — «это метка места», иначе — свой текст экрана (замечание 474). */
export const noBarcodeText = (code: string, text: string) => (isPlaceLabel(code) ? tr("common.place_label_scanned", { code: latinText(code.trim()).toUpperCase() }) : text);
