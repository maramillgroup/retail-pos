import { Fragment, useState, type ReactNode } from "react";
import { BarChart, CardLink, ChartCard, DataTable, EmptyState, ErrorBanner, FactRows, FeedList, KpiCards, ReportBar, Segmented, Skeleton, StatusPill, formatMoney, formatPercentBp, plural, type KpiItem } from "@retail/ui-kit";
import { api, type HomeView } from "../../api/client";
import { prefs } from "../../app/prefs";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { tr, trForms } from "../../i18n";
import { HomeNotify } from "../notify/HomeNotify";
import { hhmm } from "../pos/time";
import { useUnits } from "../stock/inventory/text";
import { qtyText, stockHref, type Units } from "../stock/kinds";
import { bars, change, chartTitle, eventRow, grossText, homeEmptyText, homeParts, homeTitle, salesCards, type HomePeriod } from "./text";
import { useReport } from "./useReport";

type Top = NonNullable<HomeView["top"]>[number];
type Now = NonNullable<HomeView["now"]>;

/** «Главная» открыта весь день и обновляется сама. */
const REFRESH_MS = 60_000;
/** «Заканчивается» — 1–2 единицы, как в «Товарах» (ADR-0026 п. 4). */
const LOW = 2;
/** Показатели — строкой карточек во всю ширину. */
const FIGURES = ["store_kpi", "profit", "my_sales"];
/** Широкие блоки — в левой колонке, остальные — в правой. */
const WIDE = ["revenue_chart", "top_products", "recent_events"];

/** «Главная» (макет Main, ТЗ §5.3, §9.2; ADR-0071, 0132): блоки — по роли и личному выбору, цифры внутри — по правам. */
export function Home({ session, permissions, tick, unread, onLock, onChanged }: { session: string; permissions: string[]; tick: number; unread: number; onLock: (reason: string | null) => void; onChanged: () => void }) {
  const [period, setPeriod] = useState<HomePeriod>("day");
  const units = useUnits(session);
  const { data: h, error, retry } = useReport(`${session} ${period}`, () => prefs.saved().then(() => api.home(session, period)), tr("home.load_failed"), onLock, REFRESH_MS);
  const can = (p: string) => permissions.includes(p);
  const parts = h ? homeParts(h, FIGURES) : [];
  const card = (h: HomeView, code: string): ReactNode => {
    switch (code) {
      case "revenue_chart":
        return (
          h.chart && (
            <ChartCard title={chartTitle(h.chart.step)} aside={can("analytics.view") && <CardLink href="#/analytics">{tr("settings.analytics")}</CardLink>}>
              <BarChart soft label={chartTitle(h.chart.step)} bars={bars(h.chart.step, h.chart.points, true)} />
            </ChartCard>
          )
        );
      case "top_products":
        return h.top && <TopCard rows={h.top} units={units} period={period} />;
      case "recent_events":
        return h.events && <EventsCard events={h.events} />;
      case "now_in_store":
        return h.now && <NowCard now={h.now} cash={can("money.cash.view")} />;
      case "attention":
        return <HomeNotify session={session} tick={tick} unread={unread} onLock={onLock} onChanged={onChanged} />;
      default:
        return null;
    }
  };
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
      {h && parts.map((p) => <Fragment key={p.codes[0]}>{p.figures ? <Figures h={h} codes={p.codes} units={units} /> : <Cards codes={p.codes} card={(code) => card(h, code)} />}</Fragment>)}
      {h && parts.length === 0 && (
        <div className="uk-card">
          <EmptyState text={homeEmptyText()} />
        </div>
      )}
    </section>
  );
}

/** Показатели магазина с прибылью — одной группой, свои продажи — другой; группы и карточки — в порядке сотрудника. */
function Figures({ h, codes, units }: { h: HomeView; codes: string[]; units: Units }) {
  const store: KpiItem[] = codes.flatMap((code) => {
    if (code === "store_kpi" && h.kpi) return salesCards(h.kpi, units, tr("common.revenue"));
    if (code !== "profit" || !h.profit) return [];
    const { gross, margin } = h.profit;
    return [{ label: tr("money.gross"), value: grossText(h.profit), sub: margin ? tr("analytics.margin_is", { percent: formatPercentBp(margin.value) }) : undefined, change: margin ? change(margin, "points") : change(gross, "money") }];
  });
  const shop = store.length > 0 && <KpiCards key="store" dense label={tr("home.indicators")} items={store} />;
  const own = codes.includes("my_sales") && h.mine && <KpiCards key="mine" dense label={tr("home.my_sales")} items={salesCards(h.mine, units, tr("home.my_revenue"))} />;
  return <>{codes[0] === "my_sales" ? [own, shop] : [shop, own]}</>;
}

/** Карточки: широкие слева, узкие справа; одни узкие — рядом, без пустой половины (замечание 527), одни широкие — во всю ширину. */
function Cards({ codes, card }: { codes: string[]; card: (code: string) => ReactNode }) {
  const put = (list: string[]) => list.map((code) => <Fragment key={code}>{card(code)}</Fragment>);
  const wide = codes.filter((c) => WIDE.includes(c));
  const narrow = codes.filter((c) => !WIDE.includes(c));
  if (!narrow.length) return <div className="uk-home2__col">{put(wide)}</div>;
  if (!wide.length)
    return (
      <div className="uk-home2" data-even="">
        {put(narrow)}
      </div>
    );
  return (
    <div className="uk-home2">
      <div className="uk-home2__col">{put(wide)}</div>
      <div className="uk-home2__col">{put(narrow)}</div>
    </div>
  );
}

function EventsCard({ events }: { events: NonNullable<HomeView["events"]> }) {
  return (
    <ChartCard title={tr("home.events")}>
      {events.length === 0 ? <EmptyState text={tr("home.events_none")} /> : <FeedList label={tr("home.events")} items={events.map((e) => ({ key: `${e.kind}${e.id}`, time: hhmm(e.at), ...eventRow(e) }))} />}
    </ChartCard>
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
