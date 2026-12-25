import { tr } from "./i18n";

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
  if (!/^[A-Za-z0-9-]+$/.test(c)) return tr("kit.barcode_chars");
  if (/^\d+$/.test(c)) {
    if (c.startsWith("2") && c.length !== 13) return tr("kit.barcode_own_ean");
    if ([8, 12, 13, 14].includes(c.length) && !isValidGtin(c)) return tr("kit.barcode_checksum_error");
  }
  if (c.length < 4 || c.length > 32) return tr("kit.barcode_length");
  return null;
}

/**
 * Поиск ничего не нашёл: если запрос — штрихкод с неверной контрольной цифрой, сказать это, а не только
 * «Ничего не найдено» (замечание 115). Одно правило для кассы, списков и поиска в документах.
 */
export function notFoundText(query: string, base = tr("kit.nothing_found")): string {
  const c = query.trim();
  return /^\d+$/.test(c) && [8, 12, 13, 14].includes(c.length) && !isValidGtin(c)
    ? tr("kit.barcode_checksum_error")
    : base;
}

/** БИН / ИИН Казахстана: 12 цифр и контрольная цифра (ADR-0033 п. 4); пусто — можно. */
export function taxIdError(raw: string): string | null {
  const v = raw.replace(/\s/g, "");
  if (!v) return null;
  if (!/^\d{12}$/.test(v)) return tr("kit.bin_12_digits");
  const d = [...v].map(Number);
  if (d.every((x) => x === 0)) return tr("kit.bin_zeros");
  const sum = (w: (i: number) => number) => d.slice(0, 11).reduce((a, x, i) => a + x * w(i), 0) % 11;
  let check = sum((i) => i + 1);
  if (check === 10) check = sum((i) => ((i + 2) % 11) + 1);
  return check === 10 || check !== d[11] ? tr("kit.bin_checksum") : null;
}

/** Чей это номер: 5-я цифра БИН — 4 или 5 (юридическое лицо), 6 — совместное ИП; у ИИН там день рождения, 0–3. */
export function taxIdForm(raw: string): "ip" | "too" | null {
  const v = raw.replace(/\s/g, "");
  if (taxIdError(v) || !v) return null;
  return "45".includes(v.charAt(4)) ? "too" : "01236".includes(v.charAt(4)) ? "ip" : null;
}
