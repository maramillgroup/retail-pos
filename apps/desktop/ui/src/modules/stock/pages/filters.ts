import { DOC_STATUS, periodDates, todayIso } from "@retail/ui-kit";
import type { DocKind, DocumentFilter, DocumentList, ReasonView, SupplierView } from "../../../api/client";
import type { FilterDef } from "../../../app/filters";
import { tr } from "../../../i18n";
import { reasonTitle } from "../kinds";

/** Фильтры «Приёмки», «Списания» и «Переоценки» — одни на компьютере и на телефоне (ADR-0102). */
export interface DocFilters {
  period: string;
  status: string;
  /** Только приёмка. */
  labels: string;
  source: string;
  /** Списание и переоценка. */
  reason: string;
  /** Только списание. */
  photos: string;
  supplier: string;
  author: string;
}
export const NO_DOC_FILTERS: DocFilters = { period: "", status: "", labels: "", source: "", reason: "", photos: "", supplier: "", author: "" };

const STATUSES: [string, string][] = [
  ["draft", tr("kit.draft")],
  ["posted", DOC_STATUS.posted],
];
const LABELS: [string, string][] = [
  ["printed", tr("pages.printed")],
  ["not_printed", tr("pages.not_printed")],
];
const SOURCES: [string, string][] = [
  ["manual", tr("pages.manual")],
  ["excel", tr("common.from_excel")],
  ["photo_ai", tr("pages.from_photo")],
];
const PHOTOS: [string, string][] = [
  ["with", tr("pages.with_photo")],
  ["without", tr("pages.without_photo")],
];

export function docQuery(f: DocFilters, q: string): Partial<DocumentFilter> {
  const { from, to } = periodDates(f.period, todayIso());
  return {
    from: from || null,
    to: to || null,
    status: f.status || null,
    labels: f.labels || null,
    source: f.source || null,
    reason_id: f.reason || null,
    photos: f.photos || null,
    supplier_id: f.supplier || null,
    author_id: f.author || null,
    q: q.trim() || null,
  };
}

export function docFilters(kind: DocKind, { reasons = [], suppliers, authors }: { reasons?: Pick<ReasonView, "id" | "name">[]; suppliers: Pick<SupplierView, "id" | "name">[]; authors: DocumentList["authors"] }): FilterDef<DocFilters>[] {
  const named = (list: { id: string; name: string }[]) => list.map((x): [string, string] => [x.id, x.name]);
  const defs: (FilterDef<DocFilters> | false)[] = [
    { key: "period", label: tr("common.period"), at: "period", type: "period" },
    { key: "status", label: tr("kit.status"), at: "status", type: "one", options: STATUSES },
    kind === "receipts" && { key: "labels", label: tr("common.labels"), at: "status", type: "one", options: LABELS, chip: (text) => tr("pages.labels_named", { labels: text.toLowerCase() }) },
    kind === "receipts" && { key: "source", label: tr("pages.input_method"), at: "kind", type: "many", options: SOURCES },
    kind !== "receipts" && { key: "reason", label: tr("kit.reason"), at: "kind", type: "many", options: reasons.map((r) => [r.id, reasonTitle(r.name)]) },
    kind === "writeoffs" && { key: "photos", label: tr("common.photo"), at: "kind", type: "one", options: PHOTOS },
    { key: "supplier", label: tr("common.supplier"), at: "who", type: "many", options: named(suppliers) },
    { key: "author", label: tr("pages.author"), at: "who", type: "many", options: named(authors) },
  ];
  return defs.filter((d) => d !== false);
}
