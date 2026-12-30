/** Адреса раздела «Контрагенты» (ADR-0143) — одни на компьютере и на телефоне. */
export type PartnersTab = "customers" | "suppliers" | "history";

export const PARTNERS_HASH = "#/partners";

export const partnersHref = (tab: PartnersTab, id?: string) => `${PARTNERS_HASH}/${tab}${id ? `/${id}` : ""}`;

/** Прежний адрес покупателей и поставщиков — новым; остальные адреса — `null`. */
export function movedHash(hash: string): string | null {
  const [, tab, rest] = /^#\/(?:sales\/(?=customers)|stock\/(?=suppliers))(customers|suppliers)((?:[/?].*)?)$/.exec(hash) ?? [];
  return tab ? `${PARTNERS_HASH}/${tab}${rest}` : null;
}
