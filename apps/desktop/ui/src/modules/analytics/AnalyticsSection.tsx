import { useState, type ReactNode } from "react";
import { EmptyState, ErrorBanner, FilterChips, FilterField, FilterPanel, PeriodField, PickList, ReportBar, SectionTabs, Skeleton, dmy, filtersDiffer, parseDmy, todayIso } from "@retail/ui-kit";
import { api, type AnalyticsReports, type Span } from "../../api/client";
import { useCrumbs } from "../../app/crumbs";
import { useListState } from "../../app/listState";
import { tr } from "../../i18n";
import { monthChoices } from "../money/months";
import { PrintExport } from "../print/PrintExport";
import { useUnits } from "../stock/inventory/text";
import { type Units } from "../stock/kinds";
import type { ReportForms } from "./forms";
import { Goods, goodsForms } from "./Goods";
import { Overview, overviewForms } from "./Overview";
import { Sellers, sellersForms } from "./Sellers";
import { Sizes, sizesForms } from "./Sizes";
import { Stock, stockForms } from "./Stock";
import { comparedText, spanText } from "./text";
import { useReport } from "./useReport";
import { CHANNELS } from "./channels";

interface Filters {
  /** Пусто — этот месяц; `week`, `quarter`, `year`, `custom` или «ГГГГ-ММ». */
  period: string;
  from: string;
  to: string;
  compare: string;
  channel: string;
}
const DEFAULTS: Filters = { period: "", from: "", to: "", compare: "prev", channel: "" };
const COMPARE: [string, string][] = [
  ["prev", tr("analytics.compare_prev")],
  ["year_ago", tr("analytics.compare_year_ago")],
  ["none", tr("analytics.compare_none")],
];
const ALL_CHANNELS: [string, string][] = [["", tr("analytics.all_channels")], ...CHANNELS];

interface Tab<K extends keyof AnalyticsReports> {
  title: string;
  view: (r: AnalyticsReports[K], units: Units, permissions: string[]) => ReactNode;
  forms: (r: AnalyticsReports[K], units: Units) => ReportForms;
}
const TABS: { [K in keyof AnalyticsReports]: Tab<K> } = {
  overview: { title: tr("analytics.tab_overview"), view: (r, units) => <Overview r={r} units={units} />, forms: overviewForms },
  goods: { title: tr("analytics.tab_goods"), view: (r, units) => <Goods r={r} units={units} />, forms: goodsForms },
  stock: { title: tr("analytics.tab_stock"), view: (r, units) => <Stock r={r} units={units} />, forms: stockForms },
  sizes: { title: tr("analytics.tab_sizes"), view: (r, units) => <Sizes r={r} units={units} />, forms: sizesForms },
  sellers: { title: tr("analytics.tab_sellers"), view: (r, _, permissions) => <Sellers r={r} staff={permissions.includes("staff.view")} />, forms: sellersForms },
};
const KEYS = Object.keys(TABS) as (keyof AnalyticsReports)[];

/**
 * Раздел «Аналитика» (макет Analytics, ТЗ §9.6; ADR-0071). Период, сравнение и канал — одни на все вкладки и
 * запоминаются для сотрудника; все цифры считает сервер, прибыль и себестоимость приходят только с правом.
 */
export function AnalyticsSection({ session, storeName, hash, permissions, onLock }: { session: string; storeName: string; hash: string; permissions: string[]; onLock: (reason: string | null) => void }) {
  const asked = hash.split("?")[0].split("/")[2];
  const tab = KEYS.find((k) => k === asked) ?? "overview";
  const { filters, setFilters } = useListState<Filters>("analytics", () => DEFAULTS);
  useCrumbs([{ label: tr("settings.analytics") }, { label: TABS[tab].title }]);
  if (!permissions.includes("analytics.view")) return <EmptyState text={tr("analytics.no_right")} />;
  return (
    <section className="uk-scr-page">
      <SectionTabs label={tr("analytics.sections")} tabs={KEYS.map((key) => ({ key, label: TABS[key].title, href: `#/analytics/${key}` }))} current={tab} />
      <Report key={tab} tab={tab} session={session} storeName={storeName} filters={filters} setFilters={setFilters} permissions={permissions} onLock={onLock} />
    </section>
  );
}

function Report<K extends keyof AnalyticsReports>({ tab, session, storeName, filters, setFilters, permissions, onLock }: { tab: K; session: string; storeName: string; filters: Filters; setFilters: (f: Filters) => void; permissions: string[]; onLock: (reason: string | null) => void }) {
  const units = useUnits(session);
  const [draft, setDraft] = useState(filters);
  const [open, setOpen] = useState(false);
  const [share, setShare] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { data, error, retry } = useReport(JSON.stringify([session, tab, filters]), () => api.analytics(session, tab, filters), tr("analytics.load_failed"), onLock);
  const today = todayIso();
  const month = today.slice(0, 7);
  const periods: [string, string][] = [["week", tr("analytics.week")], ["quarter", tr("money.quarter")], ["year", tr("money.year")], ["custom", tr("analytics.custom")], ...monthChoices(month, 23)];
  const custom = draft.period === "custom";
  const name = (list: [string, string][], key: string) => list.find(([k]) => k === key)?.[1] ?? key;
  const chips = [
    ...(filters.period
      ? [{ key: "period", label: tr("analytics.period_chip", { period: filters.period === "custom" ? spanText(filters.from, filters.to) : name(periods, filters.period) }), onRemove: () => setFilters({ ...filters, period: "", from: "", to: "" }) }]
      : []),
    ...(filters.compare !== DEFAULTS.compare ? [{ key: "compare", label: filters.compare === "none" ? tr("analytics.compare_none") : tr("analytics.compare_chip", { with: name(COMPARE, filters.compare).toLowerCase() }), onRemove: () => setFilters({ ...filters, compare: DEFAULTS.compare }) }] : []),
    ...(filters.channel ? [{ key: "channel", label: `${tr("sales.channel")}: ${name(CHANNELS, filters.channel)}`, onRemove: () => setFilters({ ...filters, channel: "" }) }] : []),
  ];
  const title = `${tr("settings.analytics")}: ${TABS[tab].title}`;
  const span = data ? (data as { span: Span }).span : null;
  const subtitle = span ? [comparedText(span), filters.channel && name(CHANNELS, filters.channel)].filter(Boolean).join(" · ") : "";
  return (
    <>
      <ReportBar
        lead={tr("analytics.lead")}
        filterCount={chips.length}
        filtersOpen={open}
        onToggleFilters={() => {
          setDraft({ ...filters, from: dmy(filters.from), to: dmy(filters.to) });
          setOpen(!open);
        }}
        onShare={data ? () => setShare(true) : undefined}
      />
      {open && (
        <FilterPanel
          columns={3}
          onReset={() => setDraft(DEFAULTS)}
          canReset={filtersDiffer(draft, DEFAULTS)}
          onShow={() => {
            // Пустое «по» — сегодня, пустое «с» — начало того же месяца; неверную дату панель не пропустит.
            const to = custom ? parseDmy(draft.to) || today : "";
            setFilters({ ...draft, to, from: custom ? parseDmy(draft.from) || `${to.slice(0, 7)}-01` : "" });
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
          showLabel={tr("common.show")}
        >
          <FilterField label={tr("common.period")}>{(id) => <PickList id={id} label={tr("common.period")} value={draft.period || month} options={periods} onChange={(v) => setDraft({ ...draft, period: v === month ? "" : v, ...(v === "custom" ? { from: dmy(`${month}-01`), to: dmy(today) } : {}) })} />}</FilterField>
          <FilterField label={tr("money.compare_with")}>{(id) => <PickList id={id} label={tr("money.compare_with")} value={draft.compare} options={COMPARE} onChange={(compare) => setDraft({ ...draft, compare })} />}</FilterField>
          <FilterField label={tr("sales.channel")}>{(id) => <PickList id={id} label={tr("sales.channel")} value={draft.channel} options={ALL_CHANNELS} onChange={(channel) => setDraft({ ...draft, channel })} />}</FilterField>
          {custom && <PeriodField from={draft.from} to={draft.to} today={today} onChange={(p) => setDraft({ ...draft, ...p })} />}
        </FilterPanel>
      )}
      {chips.length > 0 && <FilterChips chips={chips} />}
      {(error ?? failed) && <ErrorBanner message={error ?? failed ?? ""} onRetry={error ? retry : undefined} />}
      {data ? (
        <>
          <p className="uk-lead">{subtitle}</p>
          {TABS[tab].view(data, units, permissions)}
        </>
      ) : (
        !error && (
          <div className="uk-table-wrap uk-list-skeleton" aria-busy="true" aria-label={tr("analytics.loading")}>
            <Skeleton />
            <Skeleton />
            <Skeleton />
          </div>
        )
      )}
      {share && data && (
        <PrintExport
          session={session}
          storeName={storeName}
          title={title}
          subtitle={subtitle}
          forms={TABS[tab].forms(data, units)(title, subtitle, tr("analytics.file", { tab: TABS[tab].title, period: span ? spanText(span.from, span.to) : "" }))}
          onError={setFailed}
          onClose={() => setShare(false)}
        />
      )}
    </>
  );
}
