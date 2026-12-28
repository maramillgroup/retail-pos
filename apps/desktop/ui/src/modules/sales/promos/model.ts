import { dmy, formatMoney, numberField, periodDates, todayIso } from "@retail/ui-kit";
import type { PromoKind, PromoRow } from "../../../api/client";
import { valuesOf, type FilterDef } from "../../../app/filters";
import { tr } from "../../../i18n";

export const PROMO_KINDS: [PromoKind, string][] = [
  ["percent", tr("promos.kind_percent")],
  ["amount", tr("promos.kind_amount")],
  ["fixed_price", tr("promos.kind_fixed_price")],
  ["second_item", tr("promos.kind_second_item")],
  ["check_sum", tr("promos.kind_check_sum")],
  ["birthday", tr("promos.kind_birthday")],
];
export const kindText = (k: PromoKind) => PROMO_KINDS.find(([v]) => v === k)?.[1] ?? k;

export const STATUSES: [string, string][] = [
  ["active", tr("promos.status_active")],
  ["permanent", tr("promos.status_permanent")],
  ["planned", tr("promos.status_planned")],
  ["finished", tr("promos.status_finished")],
];
export const statusText = (s: string) => STATUSES.find(([v]) => v === s)?.[1] ?? s;
export const statusTone = (s: string): "ok" | "warn" | "mute" => (s === "finished" ? "mute" : s === "planned" ? "warn" : "ok");

/** У вида есть цена за единицу — её печатают на этикетке; остальные зависят от чека или покупателя. */
export const hasUnitPrice = (k: PromoKind) => k === "percent" || k === "amount" || k === "fixed_price";
/** Скидка на чек и ко дню рождения — всегда на все товары. */
export const wholeCheck = (k: PromoKind) => k === "check_sum" || k === "birthday";
export const byMoney = (k: PromoKind) => k === "amount" || k === "fixed_price";

/** Процент из сотых долей: 1250 → «12,5 %». */
export const percentText = (bp: number) => `${numberField(bp / 100)} %`;

/** Столбец «Скидка»: «−10 %», «−2 000 ₸», «9 000 ₸». */
export function discountText(p: Pick<PromoRow, "kind" | "percent_bp" | "money">): string {
  if (p.kind === "fixed_price") return formatMoney(p.money ?? 0);
  if (p.kind === "amount") return `−${formatMoney(p.money ?? 0)}`;
  return `−${percentText(p.percent_bp ?? 0)}`;
}

/** Столбец «Применяется к». */
export function appliesText(p: Pick<PromoRow, "kind" | "check_from" | "window_days" | "all_products" | "products">, count: (n: number) => string): string {
  if (p.kind === "check_sum") return tr("promos.applies_check", { sum: formatMoney(p.check_from ?? 0) });
  if (p.kind === "birthday") return tr("promos.applies_birthday", { days: p.window_days ?? 0 });
  return p.all_products ? tr("promos.all_goods") : count(p.products);
}

/** «01.11.2026 — 30.11.2026»; без срока — «с 01.11.2026». */
export const periodText = (p: Pick<PromoRow, "starts_on" | "ends_on">) => (p.ends_on ? `${dmy(p.starts_on)} — ${dmy(p.ends_on)}` : tr("promos.since", { date: dmy(p.starts_on) }));

export interface PromoFilters {
  period: string;
  /** Несколько — через «;». */
  status: string;
  kind: string;
}

export const NO_PROMO_FILTERS: PromoFilters = { period: "", status: "", kind: "" };

export const promoFilters = (): FilterDef<PromoFilters>[] => [
  // Сроки акций бывают и будущими.
  { key: "period", label: tr("common.period"), at: "period", type: "period", future: true },
  { key: "status", label: tr("promos.status"), at: "status", type: "many", options: STATUSES },
  { key: "kind", label: tr("common.kind"), at: "kind", type: "many", options: PROMO_KINDS },
];

/**
 * Акция подходит под фильтры: период — акция действует хотя бы один его день;
 * «Действует» — и постоянные: по ТЗ §9 это не отдельный статус фильтра, они работают сейчас (1030).
 */
export function matches(p: PromoRow, f: PromoFilters, q: string, today = todayIso()): boolean {
  if (f.status && !valuesOf(f.status).some((v) => v === p.status || (v === "active" && p.status === "permanent"))) return false;
  if (f.kind && !valuesOf(f.kind).includes(p.kind)) return false;
  const { from, to } = periodDates(f.period, today);
  if (to && p.starts_on > to) return false;
  if (from && p.ends_on !== null && p.ends_on < from) return false;
  const name = p.name.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .every((w) => name.includes(w));
}
