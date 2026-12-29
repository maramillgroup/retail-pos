import { noText } from "../../app/docNumber";
import { dmy, formatMoney, formatPercentBp, plural, type Bar, type KpiItem } from "@retail/ui-kit";
import type { ChartPoint, HomeEvent, HomeView, Metric, ProfitKpi, SalesKpi, Span } from "../../api/client";
import { prefs } from "../../app/prefs";
import { tr, type StringKey, trForms } from "../../i18n";
import { stockHref, unitsText, type Units } from "../stock/kinds";
import { monthTitle } from "../money/months";

/** «▲ 12 %», «▼ 300 ₸»: изменение к прошлому периоду. `worse` — рост показателя к худшему (возвраты). */
export function change(m: Metric, kind: "percent" | "money" | "count" | "points", worse = false): KpiItem["change"] {
  if (m.delta === null) return undefined;
  if (m.delta === 0) return { text: tr("analytics.same") };
  const size = Math.abs(m.delta);
  const text =
    kind === "points"
      ? tr("analytics.points", { value: String(Math.round(size / 10) / 10).replace(".", ",") })
      : kind === "percent" && m.change_bp !== null
        ? formatPercentBp(Math.abs(m.change_bp))
        : kind === "count"
          ? String(size)
          : formatMoney(size);
  return { text: `${m.delta > 0 ? "▲" : "▼"} ${text}`, tone: m.delta > 0 !== worse ? "good" : "bad" };
}

/** Прибыль и маржа без доступа или без продаж — «—». */
export const orDash = (m: Metric | null, text: (v: number) => string) => (m ? text(m.value) : "—");

/** Валовая прибыль; продан только товар без закупочной цены — она не известна, а не равна нулю (замечание 713). */
export const grossText = (p: ProfitKpi) => (p.gross.value === 0 && p.without_cost !== 0 && !p.margin ? "—" : formatMoney(p.gross.value));

/** Выручка, продано, чеков, средний чек. */
export function salesCards(k: SalesKpi, units: Units, revenue: string): KpiItem[] {
  return [
    { label: revenue, value: formatMoney(k.revenue.value), change: change(k.revenue, "percent") },
    { label: tr("analytics.sold"), value: unitsText(units, k.sold_units) || "0", change: change(k.sold, "count") },
    { label: tr("analytics.checks"), value: String(k.checks.value), change: change(k.checks, "count") },
    { label: tr("analytics.average"), value: orDash(k.average, formatMoney), change: k.average ? change(k.average, "money") : undefined },
  ];
}

const dayLabel = (iso: string) => tr(`common.day_of_month_${Number(iso.slice(5, 7))}` as StringKey, { day: Number(iso.slice(8)) });
/** 1 — понедельник. */
export const weekday = (n: number) => tr(`common.weekday_${n}` as StringKey);
export const weekdayShort = (n: number) => tr(`common.weekday_short_${n}` as StringKey);
const isoWeekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay() || 7;

/** «01.11.2026 – 20.11.2026» или один день. */
export function spanText(from: string, to: string): string {
  return from === to ? dmy(from) : tr("analytics.span", { from: dmy(from), to: dmy(to) });
}

/** Показанный период и с чем он сравнивается, словами. */
export function comparedText(s: Span): string {
  const now = spanText(s.from, s.to);
  if (!s.before_from || !s.before_to) return now;
  const before = spanText(s.before_from, s.before_to);
  return tr("analytics.compared", { span: now, before: s.until ? tr("analytics.until", { span: before, time: s.until }) : before });
}

export type HomePeriod = "day" | "week" | "month";

/** «Пятница, 20 ноября · сравнение с прошлой пятницей до 15:30» (макет Main). */
export function homeTitle(s: Span, period: HomePeriod): string {
  const n = isoWeekday(s.from);
  const title =
    period === "day"
      ? tr("home.day_title", { weekday: weekday(n), date: dayLabel(s.from), before: tr(`common.with_last_weekday_${n}` as StringKey) })
      : tr(period === "week" ? "home.week_title" : "home.month_title", { from: dayLabel(s.from), to: dayLabel(s.to) });
  return s.until ? tr("home.until", { title, time: s.until }) : title;
}

/** Подпись места на диаграмме словами: «16:00», «20.11.2026», «Ноябрь 2026». */
function pointTitle(step: string, key: string): string {
  return step === "hour" ? `${key}:00` : step === "day" ? dmy(key) : monthTitle(key);
}

/** Столбики: подписаны все, а если дней много — каждый седьмой (макет Analytics: 1, 8, 15, 22). */
export function bars(step: string, points: ChartPoint[], mark = false): Bar[] {
  const every = step === "day" && points.length > 14 ? 7 : 1;
  return points.map((p, i) => {
    const label = pointTitle(step, p.key);
    const value = formatMoney(p.value);
    const short = step === "hour" ? p.key : step === "day" ? String(Number(p.key.slice(8))) : p.key.slice(5, 7);
    return {
      key: p.key,
      label: i % every === 0 ? short : "",
      value: p.value,
      before: p.before,
      strong: mark && p.current,
      text: p.before === null ? tr("analytics.bar", { label, value }) : tr("analytics.bar_before", { label, value, before: formatMoney(p.before) }),
    };
  });
}

export const chartTitle = (step: string) => tr(step === "hour" ? "analytics.per_hour" : step === "day" ? "analytics.per_day" : "analytics.per_month");

const DOCS: Record<string, [StringKey, Parameters<typeof stockHref>[0]]> = {
  receipt: ["common.receipt", "receipts"],
  writeoff: ["common.writeoff", "writeoffs"],
  revalue: ["common.revaluation", "revaluations"],
  inventory: ["common.inventory", "inventory"],
};

/** Событие словами и куда ведёт его строка (ТЗ §9.2). */
export function eventRow(e: HomeEvent): { title: string; sub: string; value?: string; negative?: boolean; href: string } {
  const number = noText(e.number) || "—";
  if (e.kind === "sale" || e.kind === "return") {
    const goods = e.qty === null ? null : `${e.qty} ${plural(e.qty, trForms("common.product_forms"))}`;
    return {
      // Номер возврата — как на чеке и в «Чеках»: «7‑В» (замечание 494).
      title: tr(e.kind === "sale" ? "home.event_sale" : "home.event_return", { number: e.kind === "return" && e.number !== null ? tr("pos.return_no", { n: number }) : number }),
      sub: [e.who, goods].filter(Boolean).join(" · "),
      value: e.amount === null ? undefined : formatMoney(e.amount),
      negative: e.kind === "return",
      href: `#/sales/checks/${e.id}`,
    };
  }
  if (e.kind === "shift_open" || e.kind === "shift_close")
    return {
      title: tr(e.kind === "shift_open" ? "home.event_shift_open" : "home.event_shift_close", { number }),
      sub: [e.who, e.amount === null ? null : tr("home.cash_start", { sum: formatMoney(e.amount) })].filter(Boolean).join(" · "),
      href: `#/money/shifts/${e.id}`,
    };
  const [name, tab] = DOCS[e.kind] ?? DOCS.receipt;
  return { title: tr("home.event_posted", { doc: tr(name), number }), sub: [e.who, e.note].filter(Boolean).join(" · "), href: stockHref(tab, e.id) };
}

/** Есть ли на «Главной» хоть один блок. */
/** Данные блока по его коду (коды — `HomeView.blocks`). */
const DATA: Record<string, (h: HomeView) => unknown> = {
  store_kpi: (h) => h.kpi,
  profit: (h) => h.profit,
  my_sales: (h) => h.mine,
  revenue_chart: (h) => h.chart,
  now_in_store: (h) => h.now,
  attention: (h) => h.notifications,
  top_products: (h) => h.top,
  recent_events: (h) => h.events,
};

/**
 * Блоки в порядке сотрудника (ТЗ 2.13), собранные в части экрана: показатели, стоящие подряд (`figures`), — вместе, остальные
 * подряд — вместе. Блок без данных пропускается.
 */
export function homeParts(h: HomeView, figures: string[], skip: string[] = []): { figures: boolean; codes: string[] }[] {
  const parts: { figures: boolean; codes: string[] }[] = [];
  for (const code of h.blocks) {
    if (skip.includes(code) || !DATA[code]?.(h)) continue;
    const kind = figures.includes(code);
    const last = parts.at(-1);
    if (last?.figures === kind) last.codes.push(code);
    else parts.push({ figures: kind, codes: [code] });
  }
  return parts;
}

/** Показывать нечего: скрыл сам сотрудник или блоков нет у роли. */
export const homeEmptyText = () => tr(prefs.homeBlocks()?.hidden.length ? "home.all_hidden" : "home.empty");
