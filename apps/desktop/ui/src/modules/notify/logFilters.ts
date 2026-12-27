import { NOTIFY_LEVELS, NOTIFY_SECTIONS, periodDates, todayIso } from "@retail/ui-kit";
import type { FilterDef } from "../../app/filters";
import { tr } from "../../i18n";

/** Фильтры журнала — одни на компьютере и на телефоне (ADR-0101; макет NotifyLog): период, статус, вид, раздел. Журнал хранится 90 дней — «Всё время» и есть 90. */
export interface LogFilters {
  period: string;
  section: string;
  level: string;
  status: string;
  /** Одно событие и его название: журнал открыт из сводки. */
  event: string;
  eventName: string;
}

export const NO_LOG_FILTERS: LogFilters = { period: "", section: "", level: "", status: "", event: "", eventName: "" };

const KEPT_DAYS = 90;
/** Весь журнал одним ответом: сортировка и страницы — на экране. */
const LIMIT = 5000;

export function logQuery(f: LogFilters, q: string) {
  const { from, to } = periodDates(f.period, todayIso());
  return {
    days: KEPT_DAYS,
    from: from || null,
    to: to || null,
    section: f.section || null,
    level: f.level || null,
    event: f.event || null,
    q: q.trim() || null,
    limit: LIMIT,
    ...(f.status ? { status: f.status } : {}),
  };
}

const STATUSES: [string, string][] = [
  ["unread", tr("kit.unread")],
  ["read", tr("notify.read")],
];

export const logFilters = (): FilterDef<LogFilters>[] => [
  { key: "period", label: tr("common.period"), at: "period", type: "period" },
  { key: "status", label: tr("kit.status"), at: "status", type: "one", options: STATUSES },
  { key: "level", label: tr("common.kind"), at: "kind", type: "many", options: NOTIFY_LEVELS },
  { key: "section", label: tr("notify.section"), at: "kind", type: "many", options: NOTIFY_SECTIONS },
  // Событие — только по ссылке из сводки.
  { key: "event", label: tr("notify.notification"), at: "kind", type: "own", text: (f) => f.eventName || f.event, none: { event: "", eventName: "" } },
];
