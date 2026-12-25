import { useState } from "react";
import { BarChart, CardLink, ChartCard, DataTable, EmptyState, ErrorBanner, FactRows, FeedList, KpiCards, ReportBar, Segmented, Skeleton, StatusPill, formatMoney, formatPercentBp, plural, type KpiItem } from "@retail/ui-kit";
import { api, type HomeView } from "../../api/client";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { tr, trForms } from "../../i18n";
import { HomeNotify } from "../notify/HomeNotify";
import { hhmm } from "../pos/time";
import { useUnits } from "../stock/inventory/text";
import { qtyText, stockHref, type Units } from "../stock/kinds";
import { bars, change, chartTitle, eventRow, grossText, homeEmpty, homeTitle, salesCards, type HomePeriod } from "./text";
import { useReport } from "./useReport";

type Top = NonNullable<HomeView["top"]>[number];
type Now = NonNullable<HomeView["now"]>;

/** «Главная» открыта весь день и обновляется сама. */
const REFRESH_MS = 60_000;
/** «Заканчивается» — 1–2 единицы, как в «Товарах» (ADR-0026 п. 4). */
const LOW = 2;

/** «Главная» (макет Main, ТЗ §5.3, §9.2; ADR-0071): состав блоков — по роли, цифры внутри — по правам. */
export function Home({ session, permissions, tick, unread, onLock, onChanged }: { session: string; permissions: string[]; tick: number; unread: number; onLock: (reason: string | null) => void; onChanged: () => void }) {
  const [period, setPeriod] = useState<HomePeriod>("day");
  const units = useUnits(session);
  const { data: h, error, retry } = useReport(`${session} ${period}`, () => api.home(session, period), tr("home.load_failed"), onLock, REFRESH_MS);
  const can = (p: string) => permissions.includes(p);
  const cards: KpiItem[] = h?.kpi ? salesCards(h.kpi, units, tr("common.revenue")) : [];
  if (h?.profit) {
    const { gross, margin } = h.profit;
    cards.push({ label: tr("money.gross"), value: grossText(h.profit), sub: margin ? tr("analytics.margin_is", { percent: formatPercentBp(margin.value) }) : undefined, change: margin ? change(margin, "points") : change(gross, "money") });
  }
  const main = Boolean(h?.chart || h?.top || h?.events);
  return (
    <section className="uk-scr-page">
      <ReportBar lead={h ? homeTitle(h.span, period) : ""}>
        <Segmented
          label={tr("home.period")}
          value={period}
          options={[
            ["day", tr("home.day")],
            ["week", tr("home.week")],
            ["month", tr("home.month")],
          ]}
          onChange={setPeriod}
        />
      </ReportBar>
      {error && <ErrorBanner message={error} onRetry={retry} />}
      {!h && !error && (
        <div className="uk-table-wrap uk-list-skeleton" aria-busy="true" aria-label={tr("common.loading")}>
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      )}
      {cards.length > 0 && <KpiCards dense label={tr("home.indicators")} items={cards} />}
      {h?.mine && <KpiCards dense label={tr("home.my_sales")} items={salesCards(h.mine, units, tr("home.my_revenue"))} />}
      {h && !main && (
        // По роли нет ни графика, ни списков — оставшиеся карточки рядом, без пустой половины (замечание 527).
        <div className="uk-home2" data-even="">
          {h.now && <NowCard now={h.now} cash={can("money.cash.view")} />}
          {h.notifications && <HomeNotify session={session} tick={tick} unread={unread} onLock={onLock} onChanged={onChanged} />}
        </div>
      )}
      {h && main && (
        <div className="uk-home2">
          <div className="uk-home2__col">
            {h.chart && (
              <ChartCard title={chartTitle(h.chart.step)} aside={can("analytics.view") && <CardLink href="#/analytics">{tr("settings.analytics")}</CardLink>}>
                <BarChart soft label={chartTitle(h.chart.step)} bars={bars(h.chart.step, h.chart.points, true)} />
              </ChartCard>
            )}
            {h.top && <TopCard rows={h.top} units={units} period={period} />}
            {h.events && (
              <ChartCard title={tr("home.events")}>
                {h.events.length === 0 ? (
                  <EmptyState text={tr("home.events_none")} />
                ) : (
                  <FeedList label={tr("home.events")} items={h.events.map((e) => ({ key: `${e.kind}${e.id}`, time: hhmm(e.at), ...eventRow(e) }))} />
                )}
              </ChartCard>
            )}
          </div>
          {(h.now || h.notifications) && (
            <div className="uk-home2__col">
              {h.now && <NowCard now={h.now} cash={can("money.cash.view")} />}
              {h.notifications && <HomeNotify session={session} tick={tick} unread={unread} onLock={onLock} onChanged={onChanged} />}
            </div>
          )}
        </div>
      )}
      {h && homeEmpty(h) && (
        <div className="uk-card">
          <EmptyState text={tr("home.empty")} />
        </div>
      )}
    </section>
  );
}

function NowCard({ now, cash }: { now: Now; cash: boolean }) {
  const one = now.shifts.length === 1 ? now.shifts[0] : null;
  const facts = now.shifts.flatMap((s) => [
    // Касс несколько — у каждой своё имя компьютера.
    { key: s.id, label: one ? tr("home.till") : s.device, value: tr("home.open_since", { time: hhmm(s.opened_at) }) },
    ...(s.cash === null ? [] : [{ key: `${s.id}c`, label: tr("home.cash"), value: formatMoney(s.cash) }]),
  ]);
  if (!facts.length) facts.push({ key: "closed", label: tr("home.till"), value: now.closed_at ? tr("home.closed_since", { time: hhmm(now.closed_at) }) : tr("home.closed") });
  if (now.orders) facts.push({ key: "orders", label: tr("home.orders"), value: String(now.orders) });
  const staff = now.staff.map((p) => ({
    key: p.user_id,
    title: p.name,
    sub: [tr("home.staff_since", { time: hhmm(p.started_at) }), p.checks === null ? "" : `${p.checks} ${plural(p.checks, trForms("home.sales_forms"))}`].filter(Boolean).join(" · "),
    value: p.revenue === null ? undefined : formatMoney(p.revenue),
  }));
  return (
    <ChartCard title={tr("home.now")} aside={cash && <CardLink href={one ? `#/money/shifts/${one.id}` : "#/money/cash"}>{tr("home.shift_link")}</CardLink>}>
      <FactRows items={facts} />
      {staff.length > 0 ? <FeedList label={tr("home.on_shift")} items={staff} /> : <EmptyState text={tr("home.nobody")} />}
    </ChartCard>
  );
}

function TopCard({ rows, units, period }: { rows: Top[]; units: Units; period: HomePeriod }) {
  const known: ListColumn<Top>[] = [
    { key: "name", title: tr("kit.product"), text: (p) => p.name, render: (p) => <b>{p.name}</b> },
    { key: "sold", title: tr("analytics.sold"), align: "right", text: (p) => qtyText(units, p.sold, p.unit_code) },
    { key: "revenue", title: tr("common.revenue"), align: "right", text: (p) => formatMoney(p.revenue) },
    {
      key: "left",
      title: tr("analytics.left"),
      align: "right",
      text: (p) => qtyText(units, p.left, p.unit_code),
      render: (p) => (p.left <= LOW ? <StatusPill kind="warn">{qtyText(units, p.left, p.unit_code)}</StatusPill> : qtyText(units, p.left, p.unit_code)),
    },
  ];
  const { columns, view, menu } = useListColumns("home.top", known);
  const title = tr(period === "day" ? "home.top_day" : period === "week" ? "home.top_week" : "home.top_month");
  return (
    <ChartCard flush title={title} aside={menu}>
      {rows.length === 0 ? <EmptyState text={tr("home.top_none")} /> : <DataTable caption={title} columns={columns} rows={rows} rowKey={(p) => p.product_id} rowLabel={(p) => p.name} rowHref={(p) => stockHref("products", p.product_id)} order={view.order} hidden={view.hidden} />}
    </ChartCard>
  );
}
