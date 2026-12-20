/**
 * Где скан штрихкода товара открывает его карточку (ТЗ 8.8, ADR-0027 п. 6): на всех экранах, кроме кассы, документов
 * склада и печати этикеток — у них свой сканер (в чек, в окно позиции, в список этикеток). Экран блокировки — вне
 * окна программы. Бейдж сотрудника («B» и 11 знаков) — не товар: его ждут окна подтверждения.
 */
export function scanOpensCard(hash: string, code: string): boolean {
  if (/^B[0-9A-Z]{11}$/.test(code)) return false;
  const path = hash.replace(/^#\/?/, "").split("?")[0];
  if (path === "pos" || path.startsWith("pos/")) return false;
  if (/^stock\/(receipts|writeoffs|revaluations)\/[^/]+/.test(path)) return false;
  if (path === "stock/labels" || path.startsWith("stock/labels/")) return false;
  return true;
}
