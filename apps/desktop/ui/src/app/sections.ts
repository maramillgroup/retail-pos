import type { Section } from "../api/generated/Section";

/** Что будет в разделе — строка пустого состояния (ТЗ 8.6), пока раздел не наполнен. */
export const SECTION_PLAN: Record<Section, string> = {
  pos: "Здесь будет экран продаж: чек, оплата, возврат и смена",
  home: "Здесь будут показатели магазина и задачи, которые требуют внимания",
  sales: "Здесь будут чеки, акции, клиенты и заказы онлайн",
  stock: "Здесь будут товары, приходы, списания, инвентаризация и места хранения",
  money: "Здесь будут касса, расходы и прибыль по месяцам",
  analytics: "Здесь будут отчёты о продажах, товарах, размерах и продавцах",
  staff: "Здесь будут сотрудники, табель и зарплата",
  assistant: "Здесь будет помощник: чат, база знаний и обращения",
  settings: "Здесь будут настройки магазина",
};

export const ALL_SECTIONS: Section[] = ["pos", "home", "sales", "stock", "money", "analytics", "staff", "assistant", "settings"];

/** Раздел из адреса `#/stock`; недоступный роли раздел не открывается (П7). */
export function sectionFromHash(hash: string, allowed: Section[]): Section | null {
  const s = hash.replace(/^#\/?/, "").split("/")[0] as Section;
  return allowed.includes(s) ? s : null;
}

/** Раздел по умолчанию после входа: Главная, если она есть, иначе первый доступный. */
export function defaultSection(allowed: Section[]): Section | null {
  if (allowed.includes("home")) return "home";
  return allowed.find((s) => s !== "pos") ?? allowed[0] ?? null;
}
