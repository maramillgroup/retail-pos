import { kk } from "./kk";
import { ru, type KitKey } from "./ru";

export type { KitKey };
export type Lang = "ru" | "kk";
export type Vars = Record<string, string | number | null | undefined>;

/** Язык интерфейса — `lang` страницы: `kk` — казахский, иначе русский. Смена языка перезагружает окно. */
export function lang(): Lang {
  return typeof document !== "undefined" && document.documentElement.lang === "kk" ? "kk" : "ru";
}

/** Функции строк по таблицам двух языков: `tr` — строка с подстановками, `trForms` — формы числа для `plural`. */
export function translator<K extends string>(tables: Record<Lang, Record<K, string>>) {
  const tr = (key: K, vars?: Vars): string => {
    const s = tables[lang()][key];
    return vars ? s.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name] ?? "") : m)) : s;
  };
  /** В казахском форма после числа одна — она повторяется. */
  const trForms = (key: K): [string, string, string] => {
    const [one = "", few = one, many = few] = tr(key).split("|");
    return [one, few, many];
  };
  return { tr, trForms };
}

export const KIT_STRINGS = { ru, kk };
export const { tr, trForms } = translator<KitKey>(KIT_STRINGS);
