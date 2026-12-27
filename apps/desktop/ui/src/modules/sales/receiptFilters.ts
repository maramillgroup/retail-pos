import { periodDates, todayIso } from "@retail/ui-kit";
import type { StaffPerson } from "../../api/client";
import type { FilterDef, Option } from "../../app/filters";
import { tr } from "../../i18n";

/** Фильтры «Чеков» — одни на компьютере и на телефоне (ADR-0101). */
export interface ReceiptFilters {
  period: string;
  kind: string;
  seller: string;
  pay: string;
}

export const NO_RECEIPT_FILTERS: ReceiptFilters = { period: "", kind: "", seller: "", pay: "" };
const KINDS: Option[] = [
  ["sale", tr("common.sales")],
  ["return", tr("common.returns")],
];
const PAYS: Option[] = [
  ["cash", tr("common.cash")],
  ["card", tr("common.card")],
  ["mixed", tr("common.mixed")],
];

export const receiptQuery = ({ period, ...rest }: ReceiptFilters, q: string) => ({ ...rest, ...periodDates(period, todayIso()), q: q.trim() });

export const receiptFilters = (sellers: StaffPerson[]): FilterDef<ReceiptFilters>[] => [
  { key: "period", label: tr("common.period"), at: "period", type: "period" },
  { key: "kind", label: tr("common.kind"), at: "kind", type: "one", options: KINDS },
  { key: "seller", label: tr("common.seller"), at: "who", type: "many", options: sellers.map((x) => [x.user_id, x.name]) },
  { key: "pay", label: tr("common.payment"), at: "money", type: "many", options: PAYS },
];
