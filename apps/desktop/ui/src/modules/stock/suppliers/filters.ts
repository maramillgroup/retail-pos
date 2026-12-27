import type { FilterDef } from "../../../app/filters";
import { tr } from "../../../i18n";

/** Фильтры «Поставщиков» — одни на компьютере и на телефоне (ADR-0102). */
export interface SupplierFilters {
  city: string;
  receipts: string;
}
export const NO_SUPPLIER_FILTERS: SupplierFilters = { city: "", receipts: "" };

export const supplierQuery = (f: SupplierFilters, q: string) => ({ q: q.trim() || null, city: f.city || null, receipts: f.receipts || null });

const RECEIPTS: [string, string][] = [
  ["year", tr("suppliers.had_year")],
  ["none", tr("suppliers.none_year")],
];

export const supplierFilters = (cities: string[]): FilterDef<SupplierFilters>[] => [
  { key: "receipts", label: tr("common.receipts"), at: "status", type: "one", options: RECEIPTS, chip: (text) => tr("suppliers.receipts_named", { receipts: text.toLowerCase() }) },
  { key: "city", label: tr("suppliers.city"), at: "where", type: "many", options: cities.map((c) => [c, c]) },
];
