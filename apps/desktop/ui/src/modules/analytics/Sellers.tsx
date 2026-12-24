import { useState } from "react";
import { ChartCard, DataTable, EmptyState, formatMoney, formatPercentBp, sortRows, type SortState } from "@retail/ui-kit";
import type { SellerRow, SellersReport } from "../../api/client";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { tr } from "../../i18n";
import { reportForms } from "./forms";
import { change } from "./text";

const known: ListColumn<SellerRow>[] = [
  { key: "name", title: tr("common.seller"), sortValue: (s) => s.name, text: (s) => s.name || tr("analytics.no_seller"), render: (s) => <b>{s.name || tr("analytics.no_seller")}</b> },
  { key: "shifts", title: tr("analytics.shifts"), align: "right", sortValue: (s) => s.shifts, text: (s) => String(s.shifts), cell: (s) => s.shifts },
  { key: "checks", title: tr("analytics.checks"), align: "right", sortValue: (s) => s.checks, text: (s) => String(s.checks), cell: (s) => s.checks },
  { key: "revenue", title: tr("common.revenue"), align: "right", sortValue: (s) => s.revenue.value, text: (s) => formatMoney(s.revenue.value) },
  { key: "change", hideBelow: 760, title: tr("analytics.change"), align: "right", sortValue: (s) => s.revenue.delta ?? 0, text: (s) => change(s.revenue, "percent")?.text ?? "—" },
  { key: "average", title: tr("analytics.average"), align: "right", sortValue: (s) => s.average ?? 0, text: (s) => (s.average === null ? "—" : formatMoney(s.average)) },
  { key: "per", hideBelow: 900, title: tr("analytics.per_check"), align: "right", sortValue: (s) => s.per_check ?? 0, text: (s) => (s.per_check === null ? "—" : (Math.round(s.per_check / 10) / 10).toLocaleString("ru-RU")) },
  { key: "discount", hideBelow: 900, title: tr("analytics.discounts"), align: "right", sortValue: (s) => s.discount_bp ?? 0, text: (s) => (s.discount_bp === null ? "—" : formatPercentBp(s.discount_bp)) },
  { key: "returns", hideBelow: 640, title: tr("analytics.return_checks"), align: "right", sortValue: (s) => s.returns, text: (s) => String(s.returns), cell: (s) => s.returns },
];

/** «Аналитика › Продавцы» (макет Analytics). «План» появится, когда магазин его задаст (ADR-0070). */
export function Sellers({ r }: { r: SellersReport }) {
  const [sort, setSort] = useState<SortState | null>(null);
  const { columns, view, saveView, menu } = useListColumns("analytics.sellers", known);
  return (
    <ChartCard flush title={tr("analytics.tab_sellers")} aside={menu}>
      {r.rows.length === 0 ? (
        <EmptyState text={tr("analytics.no_sellers")} />
      ) : (
        <DataTable caption={tr("analytics.tab_sellers")} columns={columns} rows={sortRows(r.rows, columns, sort)} rowKey={(s) => s.user_id ?? "none"} order={view.order} hidden={view.hidden} sort={sort} onSortChange={setSort} onReorder={(order) => saveView({ ...view, order })} />
      )}
    </ChartCard>
  );
}

export function sellersForms(r: SellersReport) {
  return reportForms([{ name: tr("analytics.tab_sellers"), table: { head: known.map((c) => c.title), rows: r.rows.map((s) => known.map((c) => c.text(s))), cells: r.rows.map((s) => known.map((c) => (c.cell ? c.cell(s) : c.text(s)))) } }]);
}
