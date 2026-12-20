import { kk } from "./kk";
import { ru, type StringKey } from "./ru";

export type { StringKey };
export const STRINGS = { ru, kk } as const;
export type Lang = keyof typeof STRINGS;

/** Язык интерфейса: `kk` — казахский, иначе русский (переключатель в «Мой профиль» — ADR-0039 п. 4). */
export function lang(): Lang {
  return typeof document !== "undefined" && document.documentElement.lang === "kk" ? "kk" : "ru";
}

/** Строка по ключу на текущем языке. */
export function t(key: StringKey): string {
  return STRINGS[lang()][key];
}
