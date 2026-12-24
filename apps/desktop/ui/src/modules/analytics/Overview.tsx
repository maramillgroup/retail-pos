import { BarChart, CardRow, ChartCard, ChartLegend, ChartNote, EmptyState, HeatMap, KpiCards, ShareBars, formatMoney, formatPercentBp, type KpiItem } from "@retail/ui-kit";
import type { OverviewReport, ShareRow } from "../../api/client";
import { tr } from "../../i18n";
import type { Units } from "../stock/kinds";
import { CHANNELS } from "./channels";
import { reportForms } from "./forms";
import { bars, change, chartTitle, orDash, salesCards, weekday, weekdayShort } from "./text";

function cards(r: OverviewReport, units: Units): KpiItem[] {
  const [revenue, sold, checks, average] = salesCards(r.kpi, units, tr("common.revenue"));
  return [
    revenue,
    ...(r.profit
      ? [
          { label: tr("money.gross"), value: formatMoney(r.profit.gross.value), change: change(r.profit.gross, "percent") },
          { label: tr("analytics.margin"), value: orDash(r.profit.margin, formatPercentBp), change: r.profit.margin ? change(r.profit.margin, "points") : undefined },
        ]
      : [checks]),
    sold,
    average,
    { label: tr("common.returns"), value: orDash(r.returns, formatPercentBp), change: r.returns ? change(r.returns, "points", true) : undefined },
  ];
}

const payName = (key: string) => tr(key === "cash" ? "common.cash" : "common.card");
const channelName = (key: string) => CHANNELS.find(([k]) => k === key)?.[1] ?? key;
const percent = (s: ShareRow) => s.share_bp / 100;

/** «Аналитика › Обзор» (макет Analytics). */
export function Overview({ r, units }: { r: OverviewReport; units: Units }) {
  const compared = r.span.before_from !== null;
  const title = chartTitle(r.chart.step);
  // Самая большая категория — полоса во всю ширину (макет).
  const top = Math.max(0, ...r.categories.map((c) => c.amount));
  const none = <EmptyState text={tr("analytics.no_sales")} />;
  const { hours, days, peak } = r.heat;
  return (
    <>
      <KpiCards dense label={tr("home.indicators")} items={cards(r, units)} />
      {r.profit && r.profit.without_cost !== 0 && <ChartNote>{tr("analytics.without_cost", { sum: formatMoney(r.profit.without_cost) })}</ChartNote>}
      <ChartCard title={title} aside={compared && <ChartLegend now={tr("analytics.this_period")} before={tr("analytics.last_period")} />}>
        <BarChart label={title} bars={bars(r.chart.step, r.chart.points)} />
      </ChartCard>
      <CardRow kind="equal">
        <ChartCard title={tr("analytics.by_category")}>
          {r.categories.length === 0 ? (
            none
          ) : (
            <ShareBars label={tr("analytics.by_category")} items={r.categories.map((c) => ({ key: c.key, label: c.key || tr("analytics.other"), value: formatMoney(c.amount), percent: top > 0 ? (c.amount * 100) / top : 0 }))} />
          )}
        </ChartCard>
        <ChartCard title={tr("analytics.when")}>
          <HeatMap
            caption={tr("analytics.when")}
            head={hours.map(String)}
            rows={days.map((d) => ({
              key: String(d.day),
              label: weekdayShort(d.day),
              cells: d.checks.map((checks, i) => ({ level: d.levels[i], text: tr("analytics.heat_cell", { day: weekday(d.day), hour: hours[i], checks }) })),
            }))}
          />
          {peak && <ChartNote>{tr("analytics.peak", { day: weekday(peak.day).toLowerCase(), from: peak.from, to: peak.to })}</ChartNote>}
        </ChartCard>
        <ChartCard title={tr("analytics.pay_and_channels")}>
          {r.payments.length === 0 && r.channels.length === 0 ? (
            none
          ) : (
            <ShareBars
              label={tr("analytics.pay_and_channels")}
              items={[
                ...r.payments.map((p) => ({ key: p.key, label: payName(p.key), value: formatPercentBp(p.share_bp), percent: percent(p) })),
                ...r.channels.map((c) => ({ key: `c-${c.key}`, label: channelName(c.key), value: formatPercentBp(c.share_bp), percent: percent(c), alt: true })),
              ]}
            />
          )}
        </ChartCard>
      </CardRow>
    </>
  );
}

export function overviewForms(r: OverviewReport, units: Units) {
  const share = (rows: ShareRow[], name: (key: string) => string) => rows.map((s) => [name(s.key), formatMoney(s.amount), formatPercentBp(s.share_bp)]);
  const days = bars(r.chart.step, r.chart.points);
  return reportForms([
    { name: tr("home.indicators"), table: { head: [tr("analytics.indicator"), tr("analytics.value"), tr("analytics.change")], rows: cards(r, units).map((c) => [c.label, c.value, c.change?.text ?? "—"]) } },
    { name: chartTitle(r.chart.step), table: { head: [tr("common.period"), tr("common.revenue"), tr("analytics.last_period")], rows: days.map((d, i) => [r.chart.points[i].key, formatMoney(d.value), d.before === null || d.before === undefined ? "—" : formatMoney(d.before)]) } },
    { name: tr("analytics.by_category"), table: { head: [tr("common.type"), tr("common.revenue"), "%"], rows: share(r.categories, (k) => k || tr("analytics.other")) } },
    { name: tr("analytics.pay_and_channels"), table: { head: [tr("analytics.indicator"), tr("common.revenue"), "%"], rows: [...share(r.payments, payName), ...share(r.channels, channelName)] } },
  ]);
}
