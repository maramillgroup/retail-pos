import { tr } from "./i18n";
import { LOOKALIKE } from "./i18n/data";

// Вывод сумм, количеств и дат по пакету страны KZ (ТЗ 7.7): целые тенге, неразрывный пробел, знак после.
// Только форматирование: суммы считает сервер.

const NBSP = "\u00a0";

function groups(n: number): string {
  return String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
}

/** Знак валюты магазина — из «Настройки › Компания» (замечание 64 к b1.6), не вписан в экраны. */
let CURRENCY = "₸";
export function setCurrencySign(sign: string): void {
  CURRENCY = sign || "₸";
}
export function currencySign(): string {
  return CURRENCY;
}

/** 2 400 000 (сотых долей) → «24 000 ₸»; с дробной частью — «7 500,50 ₸» (ADR-0033). */
export function formatMoney(tiyn: number, sign = false): string {
  const abs = Math.abs(Math.round(tiyn));
  const prefix = tiyn < 0 && abs > 0 ? "−" : sign && tiyn > 0 ? "+" : "";
  const rest = abs % 100;
  return `${prefix}${groups(Math.floor(abs / 100))}${rest ? `,${String(rest).padStart(2, "0")}` : ""}${NBSP}${CURRENCY}`;
}

/** Ввод суммы в тенге («24 000», «24000 ₸») → тиын; пусто или не число — null. */
export function parseMoney(text: string): number | null {
  const clean = text.replace(/[\s\u00a0₸]/g, "").replace(",", ".");
  if (!/^\d+(\.\d{0,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

/** Склонение после числа: 1 пара, 2 пары, 5 пар. */
export function plural(n: number, forms: [string, string, string]): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b === 1) return forms[0];
  if (b >= 2 && b <= 4) return forms[1];
  return forms[2];
}

/** Количество для показа: минусовой остаток — с настоящим минусом, «−1» (замечание 436). */
export function formatCount(n: number): string {
  return `${n < 0 ? "−" : ""}${groups(n)}`;
}

/** Число в начале готовой надписи — с пробелами между тысячами: «20015 чеков» → «20 015 чеков». */
export function groupLeading(text: string): string {
  return text.replace(/^\d+/, (d) => groups(Number(d)));
}

/** «40 пар». */
export function formatQty(n: number, forms: [string, string, string]): string {
  return `${groups(n)}${NBSP}${plural(n, forms)}`;
}

/** «2026-12-02» → «02.12.2026». */
export function formatDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

/** Метка времени → «02.12.2026, 17:52» в часовом поясе компьютера — один формат во всей программе (замечание 2 к b1.4). */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (x: number) => String(x).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Сегодня в формате API: «2026-12-02». */
export function todayIso(): string {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** День по местному времени: момент → «гггг-мм-дд». */
export function localDay(iso: string): string {
  const d = new Date(iso);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Наценка из сотых долей процента: 10000 → «100 %». */
export function formatPercentBp(bp: number): string {
  const v = Math.round(bp / 10) / 10;
  return `${String(v).replace(".", ",").replace("-", "−")}${NBSP}%`;
}

/** Изменение цены в процентах со знаком: 500 → «+5 %», −2000 → «−20 %». */
export function signedPercentBp(bp: number): string {
  return `${bp > 0 ? "+" : bp < 0 ? "−" : ""}${formatPercentBp(Math.abs(bp))}`;
}

/** Телефон Казахстана для показа: «+77011112233» → «+7 701 111 22 33»; другие номера — как есть. */
export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return "";
  const m = /^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(phone.replace(/[\s()-]/g, ""));
  return m ? `+7 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : phone;
}

/** Подсказка в пустом поле телефона — маска, а не похожий на настоящий номер (замечание 45); одна во всей программе. */
export const PHONE_PLACEHOLDER = "+7 7__ ___ __ __";

/**
 * Телефон при наборе (замечания 6 к b1.3): маска «+7 701 123 45 67» сразу, пока вводятся цифры; 8 701… и 701… — к +7.
 * Лишние цифры не отрезаются — их видно, а ошибку показывает `phoneError`. Другие страны — «+» и цифры как есть.
 */
export function phoneText(raw: string): string {
  const plus = raw.trim().startsWith("+");
  const d = raw.replace(/\D/g, "");
  if (!d) return plus ? "+" : "";
  if (plus && !d.startsWith("7")) return `+${d}`;
  // Одна «7» без «+» — ещё неясно: код страны (77…) или номер (701…); маска — со второй цифры.
  if (!plus && d === "7") return "7";
  const rest = plus ? d.slice(1) : d.startsWith("8") || d.startsWith("77") ? d.slice(1) : d === "7" ? "" : d;
  const g = [rest.slice(0, 3), rest.slice(3, 6), rest.slice(6, 8), rest.slice(8)].filter(Boolean);
  return ["+7", ...g].join(" ");
}

/** Ошибка телефона: пусто — можно; Казахстан — +7 и 10 цифр; другие — «+» и 7–15 цифр (как на сервере). */
export function phoneError(v: string | null | undefined): string | null {
  if (!v?.trim()) return null;
  const n = phoneText(v).replace(/\s/g, "");
  if (n.startsWith("+7")) {
    const len = n.length - 2;
    if (len < 10) return tr("kit.phone_incomplete");
    if (len > 10) return tr("kit.phone_extra");
    return null;
  }
  return /^\+[1-9]\d{6,14}$/.test(n) ? null : tr("kit.phone_format");
}


/** Строка для сравнения при поиске: нижний регистр, похожие латинские буквы — русскими (замечание 25 к b1.2; как на сервере). */
export function fold(text: string): string {
  return text.toLowerCase().replace(/[acepokmtxbh]/g, (c) => LOOKALIKE[c] ?? c);
}
