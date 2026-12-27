import { periodDates, todayIso } from "@retail/ui-kit";
import type { InventoryFilter, InventoryList } from "../../../api/client";
import type { FilterDef } from "../../../app/filters";
import { tr } from "../../../i18n";
import { KIND_TEXT, STATUS_TEXT } from "./text";

/** Фильтры «Инвентаризации» — одни на компьютере и на телефоне (ADR-0101); `starts` — вправе проводить: видит расхождения. */

export interface InventoryFilters {
  period: string;
  kind: string;
  status: string;
  diff: string;
  place: string;
  user: string;
}

export const NO_INVENTORY_FILTERS: InventoryFilters = { period: "", kind: "", status: "", diff: "", place: "", user: "" };

const KINDS: [string, string][] = [
  ["full", KIND_TEXT.full],
  ["partial", KIND_TEXT.partial],
];
const STATUSES: [string, string][] = ["counting", "review", "posted", "draft"].map((s) => [s, STATUS_TEXT[s]]);
/** «На проверке» — проведённая с нерешёнными расхождениями. */
const REVIEW_STATUS: [string, string] = ["reviews", tr("inventory.reviews")];
const DIFFS: [string, string][] = [
  ["shortage", tr("inventory.has_shortage")],
  ["surplus", tr("inventory.has_surplus")],
  ["regrade", tr("inventory.has_regrade")],
  ["none", tr("inventory.no_diffs")],
];

export function inventoryQuery(f: InventoryFilters, q: string): Partial<InventoryFilter> {
  const { from, to } = periodDates(f.period, todayIso());
  return {
    from: from || null,
    to: to || null,
    kind: f.kind || null,
    status: f.status || null,
    diff: f.diff || null,
    location_id: f.place || null,
    user_id: f.user || null,
    q: q.trim() || null,
  };
}

export const inventoryFilters = ({ authors, places }: Pick<InventoryList, "authors" | "places">, starts: boolean): FilterDef<InventoryFilters>[] => [
  { key: "period", label: tr("common.period"), at: "period", type: "period" },
  { key: "status", label: tr("kit.status"), at: "status", type: "many", options: starts ? [...STATUSES, REVIEW_STATUS] : STATUSES },
  { key: "kind", label: tr("common.kind"), at: "kind", type: "one", options: KINDS },
  ...(starts ? [{ key: "diff" as const, label: tr("inventory.diffs"), at: "kind" as const, type: "many" as const, options: DIFFS }] : []),
  { key: "user", label: tr("pages.author"), at: "who", type: "many", options: authors.map((a) => [a.id, a.name]) },
  { key: "place", label: tr("common.place"), at: "where", type: "many", options: places.map((p) => [p.id, p.code]), chip: (place) => tr("inventory.place_named", { place }) },
];
