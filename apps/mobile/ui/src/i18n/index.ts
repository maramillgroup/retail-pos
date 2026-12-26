import { KIT_STRINGS, translator, type KitKey } from "@retail/ui-kit";
import { STRINGS, type StringKey } from "@desktop/i18n";
import { kk } from "./kk";
import { ru, type MobileKey } from "./ru";

/** Строка по ключу: таблицы программы для компьютера, ui-kit и свои `m.…`. */
export const { tr, trForms } = translator<StringKey | KitKey | MobileKey>({
  ru: { ...KIT_STRINGS.ru, ...STRINGS.ru, ...ru },
  kk: { ...KIT_STRINGS.kk, ...STRINGS.kk, ...kk },
});
