import { plural } from "@retail/ui-kit";
import type { NotifyEventSetting } from "../../api/client";
import { tr, trForms } from "../../i18n";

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

/** Штуки, разы и дни — от одного. */
const from1 = (unit: string) => unit === "qty" || unit === "times" || unit === "days";

/** Разбор поля: число для сервера или текст ошибки у поля. */
export function parseThreshold(unit: string, text: string): number | string {
  const t = text.replace(/[\s\u00a0]/g, "");
  if (unit === "minute_of_day") {
    const m = /^(\d{1,2})[:.](\d{2})$/.exec(t);
    const h = m ? Number(m[1]) : NaN;
    const mm = m ? Number(m[2]) : NaN;
    if (!m || h > 23 || mm > 59) return tr("notify.time_range_error");
    return h * 60 + mm;
  }
  if (unit === "minutes") {
    if (!/^\d+([,.]\d)?$/.test(t)) return tr("notify.enter_hours");
    const minutes = Math.round(Number(t.replace(",", ".")) * 60);
    return minutes >= 1 ? minutes : tr("notify.min_1_minute");
  }
  // Минус — «Не меньше 0», а не «Введите целое число» (замечание 333).
  if (/^[-−]\d+$/.test(t)) return from1(unit) ? tr("notify.min_1") : tr("notify.min_0");
  if (!/^\d+$/.test(t)) return tr("notify.enter_integer");
  const n = Number(t);
  if (unit === "tiyn") return n > 100_000_000 ? tr("notify.max_100m") : n * 100;
  if (from1(unit) && n < 1) return tr("notify.min_1");
  return n;
}

/** Единица у поля: «₸», «шт», «раз», «ч». */
export function thresholdUnit(unit: string, v: number | null, currency: string): string {
  switch (unit) {
    case "tiyn":
      return currency;
    case "qty":
      // Порог один на все товары, единицы у них разные (замечание 582).
      return plural(v ?? 0, trForms("common.piece_forms"));
    case "times":
      return tr("notify.times_unit");
    case "minutes":
      return tr("notify.hours_unit");
    case "days":
      return tr("notify.days_unit");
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

/** Места показа по порядку на экране. */
export const PLACES = ["in_app", "till", "desktop", "telegram"] as const;
export type Place = (typeof PLACES)[number];

export function placeLabel(p: Place): string {
  switch (p) {
    case "in_app":
      return tr("notify.place_app");
    case "till":
      return tr("notify.place_till");
    case "desktop":
      return tr("notify.place_computer");
    case "telegram":
      return "Telegram";
  }
}

/** Периодичность; у дней рождения «сразу» — в сам день. */
export function freqLabel(freq: string, freqs: string[]): string {
  switch (freq) {
    case "lead":
      return tr("notify.freq_lead");
    case "day":
      return tr("notify.once_a_day");
    case "week":
      return tr("notify.once_a_week");
    default:
      return freqs.includes("lead") ? tr("notify.freq_on_day") : tr("notify.freq_now");
  }
}

/** Подпись поля порога. */
export function thresholdLabel(unit: string): string {
  switch (unit) {
    case "tiyn":
      return tr("kit.sum");
    case "minute_of_day":
      return tr("notify.check_time");
    case "qty":
      return tr("notify.stock_left");
    case "times":
      return tr("notify.attempts");
    case "days":
      return tr("notify.wait_days");
    default:
      return tr("notify.duration");
  }
}

/** Слово перед порогом: «от 20 000 ₸», «в 21:30», «не больше 2 пар», «дольше 1 ч». */
export function thresholdWord(unit: string): string {
  switch (unit) {
    case "tiyn":
      return tr("notify.word_from");
    case "minute_of_day":
      return tr("notify.at");
    case "qty":
      return tr("notify.word_at_most");
    case "minutes":
    case "days":
      return tr("notify.word_longer");
    default:
      return "";
  }
}

type Summed = Pick<NotifyEventSetting, "unit" | "threshold" | "freq" | "freqs" | Place> & { text: string };

/** Итог настройки события: «От 20 000 ₸ · сразу · программа, касса» или «Выключено». */
export function eventSummary(e: Summed, currency: string): string {
  if (e.freq === "off") return tr("notify.off");
  const limit = e.unit ? [thresholdWord(e.unit), e.text, thresholdUnit(e.unit, e.threshold, currency)].filter(Boolean).join(" ") : "";
  const places = PLACES.filter((p) => e[p]).map((p) => (p === "telegram" ? placeLabel(p) : placeLabel(p).toLowerCase()));
  const text = [limit, freqLabel(e.freq, e.freqs).toLowerCase(), places.join(", ")].filter(Boolean).join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
