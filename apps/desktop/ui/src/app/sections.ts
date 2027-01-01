import type { Section } from "../api/generated/Section";
import { tr } from "../i18n";

/** Что будет в разделе — строка пустого состояния (ТЗ 8.6), пока раздел не наполнен. */
export const SECTION_PLAN: Record<Section, string> = {
  pos: tr("app.soon_pos"),
  home: tr("app.soon_home"),
  sales: tr("app.soon_sales"),
  stock: tr("app.soon_stock"),
  partners: tr("app.soon_partners"),
  money: tr("app.soon_money"),
  analytics: tr("app.soon_analytics"),
  staff: tr("app.soon_staff"),
  assistant: tr("app.soon_assistant"),
  settings: tr("app.soon_settings"),
};

export const ALL_SECTIONS: Section[] = ["pos", "home", "sales", "stock", "partners", "money", "analytics", "staff", "assistant", "settings"];

/** Раздел из адреса `#/stock`, `#/pos?order=…`; недоступный роли раздел не открывается (П7). */
export function sectionFromHash(hash: string, allowed: readonly Section[]): Section | null {
  const s = hash.replace(/^#\/?/, "").split(/[/?]/)[0] as Section;
  return allowed.includes(s) ? s : null;
}

/** Раздел по умолчанию после входа: Главная, если она есть, иначе первый доступный. */
export function defaultSection(allowed: Section[]): Section | null {
  if (allowed.includes("home")) return "home";
  return allowed.find((s) => s !== "pos") ?? allowed[0] ?? null;
}
