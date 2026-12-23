import { KIT_STRINGS, translator, type KitKey } from "@retail/ui-kit";
import { kk } from "./kk";
import { ru, type StringKey } from "./ru";

export { lang, type Lang } from "@retail/ui-kit";
export type { StringKey };

/** Строки программы вместе со строками ui-kit: общие слова («Отмена», «Сохранить») заведены один раз — там. */
export const STRINGS = { ru: { ...KIT_STRINGS.ru, ...ru }, kk: { ...KIT_STRINGS.kk, ...kk } };

/** Строка по ключу на текущем языке; `trForms` — формы числа для `plural`. */
export const { tr, trForms } = translator<StringKey | KitKey>(STRINGS);
