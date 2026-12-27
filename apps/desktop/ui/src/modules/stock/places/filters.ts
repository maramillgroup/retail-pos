import type { ZoneView } from "../../../api/client";
import type { FilterDef } from "../../../app/filters";
import { tr } from "../../../i18n";

/** Фильтры «Мест хранения» — одни на компьютере и на телефоне (ADR-0101). */
export interface PlaceFilters {
  zone: string;
  goods: string;
  counted: string;
}
export const NO_PLACE_FILTERS: PlaceFilters = { zone: "", goods: "", counted: "" };

export const placeQuery = (f: PlaceFilters, q: string) => ({ q: q.trim() || null, zone_id: f.zone || null, goods: f.goods || null, counted: f.counted || null });

const GOODS: [string, string][] = [
  ["with", tr("places.with_goods")],
  ["empty", tr("places.empty")],
  // Убранные места: открыть и вернуть в работу (замечание 412).
  ["unused", tr("places.unused")],
];
const COUNTED: [string, string][] = [
  ["stale", tr("places.not_checked_30")],
  ["never", tr("places.never")],
];

export const placeFilters = (zones: ZoneView[]): FilterDef<PlaceFilters>[] => [
  { key: "goods", label: tr("places.goods_at_place"), at: "status", type: "many", options: GOODS },
  { key: "counted", label: tr("common.inventory"), at: "status", type: "one", options: COUNTED },
  { key: "zone", label: tr("places.zone"), at: "where", type: "many", options: zones.map((z) => [z.id, `${z.letter} — ${z.name}`]), chip: (zone) => tr("places.zone_named", { zone }) },
];
