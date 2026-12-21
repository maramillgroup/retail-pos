/**
 * Проверки кодов в поле — те же, что на сервере (`domain::barcode::factory_code`, `CountryPack::tax_id_error`),
 * чтобы ошибка была у поля сразу при выходе из него, а не после «Сохранить» вверху панели (замечание 8 к b1.4).
 * Сервер проверяет ещё раз: правило одно, здесь — только раньше.
 */

/** Контрольная цифра GTIN (EAN-8, UPC-A, EAN-13, GTIN-14). */
export function isValidGtin(code: string): boolean {
  if (code.length < 8 || !/^\d+$/.test(code)) return false;
  const body = code.slice(0, -1);
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return Number(code[code.length - 1]) === (10 - (sum % 10)) % 10;
}

/** Заводской штрихкод размера (ADR-0033 п. 3); пусто — можно. */
export function barcodeError(raw: string): string | null {
  const c = raw.trim();
  if (!c) return null;
  if (!/^[A-Za-z0-9-]+$/.test(c)) return "Штрихкод — латинские буквы, цифры и «-», без пробелов";
  if (/^\d+$/.test(c)) {
    if (c.startsWith("2") && c.length !== 13) return "Код с «2» — свой EAN-13 из 13 цифр";
    if ([8, 12, 13, 14].includes(c.length) && !isValidGtin(c)) return "Штрихкод с ошибкой: не сходится контрольная цифра — отсканируйте ещё раз";
  }
  if (c.length < 4 || c.length > 32) return "Штрихкод — от 4 до 32 знаков";
  return null;
}

/**
 * Поиск ничего не нашёл: если запрос — штрихкод с неверной контрольной цифрой, сказать это, а не только
 * «Ничего не найдено» (замечание 115). Одно правило для кассы, списков и поиска в документах.
 */
export function notFoundText(query: string, base = "Ничего не найдено"): string {
  const c = query.trim();
  return /^\d+$/.test(c) && [8, 12, 13, 14].includes(c.length) && !isValidGtin(c)
    ? "Штрихкод с ошибкой: не сходится контрольная цифра — отсканируйте ещё раз"
    : base;
}

/** БИН / ИИН Казахстана: 12 цифр и контрольная цифра (ADR-0033 п. 4); пусто — можно. */
export function taxIdError(raw: string): string | null {
  const v = raw.replace(/\s/g, "");
  if (!v) return null;
  if (!/^\d{12}$/.test(v)) return "БИН или ИИН — 12 цифр";
  const d = [...v].map(Number);
  if (d.every((x) => x === 0)) return "БИН из одних нулей не бывает — проверьте по документам";
  const sum = (w: (i: number) => number) => d.slice(0, 11).reduce((a, x, i) => a + x * w(i), 0) % 11;
  let check = sum((i) => i + 1);
  if (check === 10) check = sum((i) => ((i + 2) % 11) + 1);
  return check === 10 || check !== d[11] ? "БИН с ошибкой: не сходится контрольная цифра — проверьте по документам" : null;
}
