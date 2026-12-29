import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Icon, formatMoney, formatPercentBp, plural, type IconName } from "@retail/ui-kit";
import { api, type HomeView } from "@desktop/api/client";
import { bars, change, chartTitle, eventRow, grossText, homeEmptyText, homeParts, salesCards, type HomePeriod } from "@desktop/modules/analytics/text";
import { prefs } from "@desktop/app/prefs";
import { hhmm } from "@desktop/modules/pos/time";
import { qtyText, stockHref } from "@desktop/modules/stock/kinds";
import { useEnv, useLoad } from "../app/env";
import { go } from "../app/nav";
import { tr, trForms } from "../i18n";
import { Block, Chips, Empty, Failed, Header, IconBtn, Line, Loading, initial } from "../ui/parts";
import { Row } from "../ui/Row";
import { DutyButton, closeTillHref } from "@desktop/modules/duty/DutyButton";
import { dutyIcon, dutySheet } from "../ui/duty";
import { PersonSheet } from "./Profile";

const REFRESH_MS = 60_000;
const LOW = 2;
/** Цифры, стоящие подряд, — одной плашкой: выручка с графиком, под ней остальные показатели. */
const FIGURES = ["store_kpi", "profit", "my_sales", "revenue_chart"];

/** «Главная»: разделы плитками — у каждого по его правам; ниже — те же блоки и цифры, что на компьютере. */
export function Home() {
  const env = useEnv();
  const [person, setPerson] = useState(false);
  const figures = env.me.menu.some((m) => m.section === "home");
  return (
    <>
      <Header title={tr("m.home")}>
        <DutyButton env={env} icon={dutyIcon} frame={dutySheet} onCloseTill={(name) => go(closeTillHref(name))} />
        <IconBtn icon="search" label={tr("kit.search")} onClick={() => go("#/search")} />
        {/* Личный телефон менять не на кого. */}
        {!env.me.own_device && (
          <button type="button" className="m-me" aria-label={env.me.display_name} onClick={() => setPerson(true)}>
            <span className="m-ava">{initial(env.me.display_name)}</span>
          </button>
        )}
      </Header>
      <div className="m-scroll">
        <Tiles />
        {figures && <Figures />}
      </div>
      {person && <PersonSheet onClose={() => setPerson(false)} />}
    </>
  );
}

/** Этих разделов в плитках нет: они внизу экрана. */
const BELOW = ["home", "pos", "assistant"];

function Tiles() {
  const { me } = useEnv();
  const tiles = me.menu.filter((m) => !BELOW.includes(m.section)).map((m) => ({ key: m.section as string, title: m.title }));
  // «Персонал» есть у всех: в нём свой профиль.
  if (!tiles.some((t) => t.key === "staff")) tiles.push({ key: "staff", title: tr("kit.staff") });
  return (
    <nav className="m-tiles" aria-label={tr("m.sections")}>
      {tiles.map((t) => (
        <button key={t.key} type="button" onClick={() => go(`#/${t.key}`)}>
          <Icon name={t.key as IconName} size={28} />
          {t.title}
        </button>
      ))}
    </nav>
  );
}

function Figures() {
  const env = useEnv();
  const [period, setPeriod] = useState<HomePeriod>("day");
  const { data: h, error, reload, stale } = useLoad(`home ${period}`, () => prefs.saved().then(() => api.home(env.session, period)));
  useEffect(() => {
    const t = window.setInterval(reload, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [reload]);
  return (
    <>
      <div className="m-gap" />
      <Chips
        label={tr("home.period")}
        items={[
          { key: "day", label: tr("home.day") },
          { key: "week", label: tr("home.week") },
          { key: "month", label: tr("home.month") },
        ]}
        current={period}
        onPick={(k) => setPeriod(k as HomePeriod)}
      />
      <div data-stale={stale || undefined}>
        {error && <Failed text={error} onRetry={reload} />}
        {!h && !error && <Loading />}
        {h && <Blocks h={h} period={period} />}
      </div>
    </>
  );
}

/** Блоки по роли и личному выбору, в порядке сотрудника (ADR-0132). Уведомления — внизу экрана, а не здесь. */
function Blocks({ h, period }: { h: HomeView; period: HomePeriod }) {
  const { units, can } = useEnv();
  const parts = homeParts(h, FIGURES, ["attention"]);
  const block = (code: string): ReactNode => {
    if (code === "now_in_store") return h.now && <Now now={h.now} cash={can("money.cash.view")} />;
    if (code === "top_products")
      return (
        h.top && (
          <Block title={tr(period === "day" ? "home.top_day" : period === "week" ? "home.top_week" : "home.top_month")}>
            {h.top.length === 0 && <p className="m-note">{tr("home.top_none")}</p>}
            <div className="m-bleed">
              {h.top.map((p) => (
                <Row
                  key={p.product_id}
                  row={{ title: p.name, sub: qtyText(units, p.sold, p.unit_code), value: formatMoney(p.revenue), photo: null, tag: { text: tr("m.left_n", { n: qtyText(units, p.left, p.unit_code) }), tone: p.left <= LOW ? "warn" : "mute" } }}
                  onOpen={can("stock.products.view") ? () => go(stockHref("products", p.product_id)) : undefined}
                />
              ))}
            </div>
          </Block>
        )
      );
    return (
      h.events && (
        <Block title={tr("home.events")}>
          {h.events.length === 0 && <p className="m-note">{tr("home.events_none")}</p>}
          <div className="m-bleed">
            {h.events.map((e) => {
              const r = eventRow(e);
              return <Row key={`${e.kind}${e.id}`} row={{ title: r.title, sub: [hhmm(e.at), r.sub].filter(Boolean).join(" · "), value: r.value && r.negative && !r.value.startsWith("−") ? `−${r.value}` : r.value, icon: e.kind === "return" ? "undo" : e.kind === "sale" ? "sales" : e.kind.startsWith("shift") ? "pos" : "stock" }} onOpen={() => go(r.href)} />;
            })}
          </div>
        </Block>
      )
    );
  };
  if (parts.length === 0) return <Empty icon="home" title={homeEmptyText()} />;
  return parts.map((p, i) => (p.figures ? <Numbers key={p.codes[0]} h={h} codes={p.codes} below={i > 0} /> : p.codes.map((code) => <Fragment key={code}>{block(code)}</Fragment>)));
}

function Numbers({ h, codes, below }: { h: HomeView; codes: string[]; below: boolean }) {
  const { units } = useEnv();
  const [kpi, own, profit, chart] = [codes.includes("store_kpi") && h.kpi, codes.includes("my_sales") && h.mine, codes.includes("profit") && h.profit, codes.includes("revenue_chart") && h.chart];
  const main = kpi || own;
  const cards = main ? salesCards(main, units, tr(kpi ? "common.revenue" : "home.my_revenue")) : [];
  const [revenue, ...rest] = cards;
  if (profit) {
    const { gross, margin } = profit;
    rest.push({ label: tr("money.gross"), value: grossText(profit), sub: margin ? tr("analytics.margin_is", { percent: formatPercentBp(margin.value) }) : undefined, change: margin ? change(margin, "points") : change(gross, "money") });
  }
  const columns = chart ? bars(chart.step, chart.points, true) : [];
  const top = Math.max(1, ...columns.map((c) => c.value));
  // Видны и продажи магазина, и свои — свои отдельной строкой.
  const mine = kpi && own ? salesCards(own, units, tr("home.my_revenue"))[0] : undefined;
  const title = revenue?.label ?? (chart ? chartTitle(chart.step) : "");
  return (
    <>
      {below && <div className="m-gap" />}
      <div className="m-pad16">
        {(revenue || columns.length > 0) && (
          <section className="m-hero" aria-label={title}>
            <p>{title}</p>
            {revenue && <b>{revenue.value}</b>}
            {revenue?.change && <p>{revenue.change.text}</p>}
            {columns.length > 0 && (
              <div className="m-bars" role="img" aria-label={columns.map((c) => c.text).join("; ")}>
                {/* Много часов и крупный шрифт — подпись через одну: соседние накладываются. */}
                {columns.map((c, i) => (
                  <span key={c.key} data-zero={c.value <= 0 || undefined}>
                    <i style={{ height: `${Math.max(0, (c.value / top) * 72)}px` }} />
                    {(columns.length <= 8 || i % 2 === 0) && c.label ? c.label : "\u00a0"}
                  </span>
                ))}
              </div>
            )}
          </section>
        )}
        {rest.length > 0 && (
          <div className="m-kpis">
            {rest.map((c) => (
              <div key={c.label} className="m-kpi">
                {c.label}
                <b>{c.value}</b>
                {(c.sub ?? c.change?.text) && <small>{[c.change?.text, c.sub].filter(Boolean).join(" · ")}</small>}
              </div>
            ))}
          </div>
        )}
      </div>
      {mine && (
        <Block title={tr("home.my_sales")}>
          <Line title={mine.label} value={mine.value} />
        </Block>
      )}
    </>
  );
}

function Now({ now, cash }: { now: NonNullable<HomeView["now"]>; cash: boolean }) {
  return (
    <Block title={tr("m.now")}>
      {now.shifts.map((s) => (
        <Line key={s.id} icon="pos" title={s.device} sub={tr("home.open_since", { time: hhmm(s.opened_at) })} value={s.cash === null ? undefined : formatMoney(s.cash)} onClick={cash ? () => go(`#/money/shifts/${s.id}`) : undefined} />
      ))}
      {now.shifts.length === 0 && <Line icon="pos" title={tr("home.till")} value={now.closed_at ? tr("home.closed_since", { time: hhmm(now.closed_at) }) : tr("home.closed")} />}
      {now.staff.map((p) => (
        <Line
          key={p.user_id}
          icon="user"
          title={p.name}
          sub={[tr("home.staff_since", { time: hhmm(p.started_at) }), p.checks === null ? "" : `${p.checks} ${plural(p.checks, trForms("home.sales_forms"))}`].filter(Boolean).join(" · ")}
          value={p.revenue === null ? undefined : formatMoney(p.revenue)}
        />
      ))}
      {now.staff.length === 0 && <p className="m-note">{tr("home.nobody")}</p>}
      {now.orders ? <Line icon="sales" title={tr("home.orders")} value={now.orders} onClick={() => go("#/sales/orders")} /> : null}
    </Block>
  );
}

