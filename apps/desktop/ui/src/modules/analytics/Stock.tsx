import { ChartCard, ChartNote, EmptyState, KpiCards, ShareBars, formatMoney, plural, type KpiItem } from "@retail/ui-kit";
import type { StockReport } from "../../api/client";
import { tr, trForms, type StringKey } from "../../i18n";
import { unitsText, type Units } from "../stock/kinds";
import { reportForms } from "./forms";

const days = (n: number | null) => (n === null ? "—" : `${n} ${plural(n, trForms("analytics.days_forms"))}`);
const ageName = (key: string) => tr(`analytics.age_${key}` as StringKey);
/** Старше 60 дней — другим цветом (макет). */
const OLD = ["90", "more"];

function cards(r: StockReport, units: Units): KpiItem[] {
  return [
    { label: tr("analytics.stock_qty"), value: unitsText(units, r.qty_units).replace(/(\d) /g, "$1\u00a0") || "0" },
    ...(r.cost ? [{ label: tr("analytics.stock_cost"), value: formatMoney(r.cost.amount) }] : []),
    { label: tr("analytics.stock_sale"), value: formatMoney(r.sale_amount) },
    { label: tr("analytics.days_left"), value: days(r.days_left), sub: tr("analytics.days_left_sub") },
    ...(r.cost
      ? [
          { label: tr("analytics.turnover"), value: days(r.cost.turnover_days), sub: tr("analytics.turnover_sub") },
          { label: tr("analytics.writeoffs"), value: formatMoney(r.cost.writeoffs) },
        ]
      : []),
  ];
}

/** «Аналитика › Склад» (макет Analytics): сколько товара, сколько в нём денег и как давно. */
export function Stock({ r, units }: { r: StockReport; units: Units }) {
  const top = Math.max(0, ...(r.cost?.ages ?? []).map((a) => a.amount));
  return (
    <>
      <KpiCards dense label={tr("home.indicators")} items={cards(r, units)} />
      {r.cost && (
        <ChartCard title={tr("analytics.ages")}>
          {top === 0 ? (
            <EmptyState text={tr("analytics.no_stock")} />
          ) : (
            <ShareBars label={tr("analytics.ages")} items={r.cost.ages.map((a) => ({ key: a.key, label: ageName(a.key), value: formatMoney(a.amount), percent: (a.amount * 100) / top, alt: OLD.includes(a.key) }))} />
          )}
          {r.cost.sold_without_stock > 0 && <ChartNote>{tr("analytics.sold_without_stock", { sum: formatMoney(r.cost.sold_without_stock) })}</ChartNote>}
        </ChartCard>
      )}
    </>
  );
}

export function stockForms(r: StockReport, units: Units) {
  return reportForms([
    { name: tr("home.indicators"), table: { head: [tr("analytics.indicator"), tr("analytics.value")], rows: cards(r, units).map((c) => [c.label, c.value]) } },
    { name: tr("analytics.ages"), table: { head: [tr("common.period"), tr("analytics.stock_cost")], rows: (r.cost?.ages ?? []).map((a) => [ageName(a.key), formatMoney(a.amount)]) } },
  ]);
}
