import { periodDates, todayIso } from "@retail/ui-kit";
import type { FilterDef } from "../../../app/filters";
import { tr } from "../../../i18n";
import { CHANNELS, STATUSES } from "./model";

/** Фильтры «Заказов онлайн» — одни на компьютере и на телефоне (ADR-0101). */
export interface OrderFilters {
  period: string;
  channel: string;
  status: string;
  paid: string;
}

export const NO_ORDER_FILTERS: OrderFilters = { period: "", channel: "", status: "", paid: "" };
const PAID: [string, string][] = [
  ["yes", tr("orders.payment_paid")],
  ["no", tr("orders.payment_unpaid")],
  ["returned", tr("orders.with_return")],
];

export function orderQuery({ period, ...rest }: OrderFilters, q: string) {
  return { ...rest, ...periodDates(period, todayIso()), q: q.trim() };
}

export const orderFilters = (): FilterDef<OrderFilters>[] => [
  { key: "period", label: tr("common.period"), at: "period", type: "period" },
  { key: "status", label: tr("orders.status"), at: "status", type: "many", options: STATUSES },
  { key: "channel", label: tr("sales.channel"), at: "kind", type: "many", options: CHANNELS },
  { key: "paid", label: tr("orders.payment"), at: "money", type: "many", options: PAID },
];
