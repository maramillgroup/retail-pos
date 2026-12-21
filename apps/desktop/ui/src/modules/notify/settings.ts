import { plural } from "@retail/ui-kit";

/**
 * Порог события в «Настройки › Уведомления»: на сервере — тиыны, минуты суток, минуты, штуки, разы; в поле — тенге,
 * «23:00», часы, пары, разы.
 */
const pad = (x: number) => String(x).padStart(2, "0");

export function thresholdText(unit: string, v: number | null): string {
  if (v === null) return "";
  switch (unit) {
    case "tiyn":
      return String(Math.round(v / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    case "minute_of_day":
      return `${pad(Math.floor(v / 60))}:${pad(v % 60)}`;
    case "minutes":
      return v % 60 === 0 ? String(v / 60) : (v / 60).toFixed(1).replace(".", ",");
    default:
      return String(v);
  }
}

/** Разбор поля: число для сервера или текст ошибки у поля. */
export function parseThreshold(unit: string, text: string): number | string {
  const t = text.replace(/[\s\u00a0]/g, "");
  if (unit === "minute_of_day") {
    const m = /^(\d{1,2})[:.](\d{2})$/.exec(t);
    const h = m ? Number(m[1]) : NaN;
    const mm = m ? Number(m[2]) : NaN;
    if (!m || h > 23 || mm > 59) return "Время — от 00:00 до 23:59";
    return h * 60 + mm;
  }
  if (unit === "minutes") {
    if (!/^\d+([,.]\d)?$/.test(t)) return "Введите часы, например 1 или 1,5";
    const minutes = Math.round(Number(t.replace(",", ".")) * 60);
    return minutes >= 1 ? minutes : "Не меньше 1 минуты";
  }
  // Минус — «Не меньше 0», а не «Введите целое число» (замечание 333).
  if (/^[-−]\d+$/.test(t)) return unit === "qty" || unit === "times" ? "Не меньше 1" : "Не меньше 0";
  if (!/^\d+$/.test(t)) return "Введите целое число";
  const n = Number(t);
  if (unit === "tiyn") return n > 100_000_000 ? "Не больше 100\u00a0000\u00a0000" : n * 100;
  if ((unit === "qty" || unit === "times") && n < 1) return "Не меньше 1";
  return n;
}

/** Единица у поля: «₸», «пары», «раз», «ч». */
export function thresholdUnit(unit: string, v: number | null, currency: string): string {
  switch (unit) {
    case "tiyn":
      return currency;
    case "qty":
      return plural(v ?? 0, ["пара", "пары", "пар"]);
    case "times":
      return "раз";
    case "minutes":
      return "ч";
    default:
      return "";
  }
}

/** Минуты суток → «22:00» и обратно (тихие часы). */
export const timeText = (v: number) => `${pad(Math.floor(v / 60))}:${pad(v % 60)}`;
export function parseTime(text: string): number | null {
  const r = parseThreshold("minute_of_day", text);
  return typeof r === "number" ? r : null;
}

/** Порог при наборе: «20000» → «20 000» сразу, до сохранения (замечание 334); остальное — как набрано. */
export function thresholdInput(unit: string, text: string): string {
  if (unit !== "tiyn" && unit !== "qty" && unit !== "times") return text;
  const digits = text.replace(/[\s\u00a0]/g, "");
  return /^\d+$/.test(digits) ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, " ") : text;
}
