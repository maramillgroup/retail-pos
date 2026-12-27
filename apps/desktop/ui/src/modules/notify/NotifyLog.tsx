import { useEffect, useState } from "react";
import {
  Button,
  DataTable,
  FoundLine,
  Icon,
  IconButton,
  ListScreen,
  Pager,
  NOTIFY_LEVELS,
  NOTIFY_SECTIONS,
  NotifyLevel,
  NotifyText,
  formatDateTime,
  periodDates,
  plural,
  sortRows,
  todayIso,
} from "@retail/ui-kit";
import { api, RequestError, type NotificationList, type NotificationView } from "../../api/client";
import { useLink } from "../../api/link";
import { useFilters } from "../../app/filters";
import { useAnswered, useListState } from "../../app/listState";
import { useCrumbs } from "../../app/crumbs";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { useViewer } from "../../app/security";
import { objectHref } from "./notify";
import { tr, trForms } from "../../i18n";

/** Фильтры журнала (макет NotifyLog): период, статус, вид, раздел. Журнал хранится 90 дней — «Всё время» и есть 90. */
interface Filters {
  period: string;
  section: string;
  level: string;
  status: string;
  /** Одно событие и его название: журнал открыт из сводки. */
  event: string;
  eventName: string;
}

const LIST = "notify.log";
const NONE: Filters = { period: "", section: "", level: "", status: "", event: "", eventName: "" };
const KEPT_DAYS = 90;
/** Весь журнал одним ответом: сортировка и страницы — на экране. */
const LIMIT = 5000;

function toQuery(f: Filters, q: string) {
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
const FORMS: [string, string, string] = trForms("notify.notification_forms");

/** Адрес `#/notifications?event=…&name=…` — из сводки. */
function fromHash(): Partial<Filters> | null {
  const p = new URLSearchParams(window.location.hash.split("?")[1] ?? "");
  const event = p.get("event");
  return event ? { event, eventName: p.get("name") || event } : null;
}

const label = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;

/**
 * «Все уведомления» — журнал за 90 дней (ADR-0046 п. 6; макет NotifyLog): поиск, «Фильтры» (Период, Статус, Вид,
 * Раздел) и таблетки, ⚙ столбцов и сортировка, как во всех списках; галочки в строках и «Выбрать все», «Выбрано: N» с
 * «Отметить прочитанными» и «✕»; строка целиком открывает объект. В боковом меню его нет.
 */
export function NotifyLog({ session, onLock, onChanged }: { session: string; onLock: (reason: string | null) => void; onChanged: () => void }) {
  const link = useLink();
  const viewer = useViewer();
  const [linked] = useState(fromHash);
  const { filters, setFilters, clearFilters, openLink, search, setSearch, sort, setSort } = useListState<Filters>(LIST, NONE, linked);
  // Сводку открыли прямо из журнала — отбор по её событию.
  useEffect(() => {
    const on = () => {
      const from = fromHash();
      if (from) openLink(from);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, [openLink]);
  const [page, setPage] = useState(0);
  const { stale, answered } = useAnswered(filters, search);
  useEffect(() => setPage(0), [filters, search]);
  const [list, setList] = useState<NotificationList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Строка пути — «Все уведомления», как заголовок журнала (замечание 343).
  useCrumbs([{ label: tr("notify.all_notifications") }]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api
        .notifications(session, toQuery(filters, search))
        .then((r) => {
          if (!live) return;
          setList(r);
          answered();
          setError(null);
          setSelected((x) => new Set([...x].filter((id) => r.items.some((n) => n.id === id))));
        })
        .catch((e: unknown) => {
          if (!live) return;
          if (e instanceof RequestError && e.status === 401) return onLock(null);
          setError(e instanceof RequestError ? e.message : tr("notify.notifications_load_failed"));
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, filters, search, tick, answered]);

  // Дата — жирная только у непрочитанных, как и текст (замечание 357). «Уведомление» забирает свободную ширину, на узком
  // окне прячутся статус, раздел и уровень: строка помещается вместе с «›» (замечание 402).
  const known: ListColumn<NotificationView>[] = [
    { key: "at", title: tr("common.date_time"), plain: true, width: 140, sortValue: (n) => n.at, text: (n) => formatDateTime(n.at), render: (n) => (n.read ? formatDateTime(n.at) : <b>{formatDateTime(n.at)}</b>) },
    { key: "section", title: tr("notify.section"), width: 180, hideBelow: 820, sortValue: (n) => label(NOTIFY_SECTIONS, n.section), text: (n) => label(NOTIFY_SECTIONS, n.section) },
    {
      key: "title",
      title: tr("notify.notification"),
      wrap: true,
      clamp: false,
      flex: true,
      text: (n) => n.title,
      render: (n) => <NotifyText title={n.title} sub={n.sub} unread={!n.read} />,
    },
    { key: "level", title: tr("common.kind"), width: 170, hideBelow: 760, sortValue: (n) => NOTIFY_LEVELS.findIndex(([k]) => k === n.level), text: (n) => label(NOTIFY_LEVELS, n.level), render: (n) => <NotifyLevel level={n.level} /> },
    { key: "status", title: tr("kit.status"), width: 110, hideBelow: 900, sortValue: (n) => (n.read ? 1 : 0), text: (n) => (n.read ? tr("notify.read") : tr("kit.unread")) },
  ];
  const { columns, view, saveView, menu } = useListColumns(LIST, known, () => setPage(0));
  // Сортировка — по всему списку, потом страница.
  const rows = sortRows(list?.items ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const bar = useFilters<Filters>({
    filters,
    setFilters,
    clear: clearFilters,
    none: NONE,
    forms: FORMS,
    count: list && rows.length,
    countOf: async (f) => (await api.notifications(session, toQuery(f, search))).items.length,
    defs: [
      { key: "period", label: tr("common.period"), at: "period", type: "period" },
      { key: "status", label: tr("kit.status"), at: "status", type: "one", options: STATUSES },
      { key: "level", label: tr("common.kind"), at: "kind", type: "many", options: NOTIFY_LEVELS },
      { key: "section", label: tr("notify.section"), at: "kind", type: "many", options: NOTIFY_SECTIONS },
      // Событие — только по ссылке из сводки.
      { key: "event", label: tr("notify.notification"), at: "kind", type: "own", text: (f) => f.eventName || f.event, none: { event: "", eventName: "" } },
    ],
  });
  const unread = rows.filter((n) => !n.read).length;
  const chosen = rows.filter((n) => selected.has(n.id));
  const readChosen = () =>
    void Promise.all(chosen.filter((n) => !n.read).map((n) => api.readNotification(session, n.id)))
      .then(() => {
        setSelected(new Set());
        setTick((x) => x + 1);
        onChanged();
      })
      .catch(() => undefined);
  return (
    <ListScreen
      offline={link.offline}
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("notify.notification_search"),
        ...bar.toolbar,
        // ⚙ столбцов — как в «Товарах»; «✓✓ Прочитать все» в журнале нет: выбор строк и «Отметить прочитанными» (макет NotifyLog).
        columns: menu,
      }}
      filters={bar.panel}
      chips={bar.chips}
      found={
        list && (
          <FoundLine
            filtered={Boolean(search.trim()) || bar.on}
            count={`${rows.length} ${plural(rows.length, FORMS)}`}
            rest={[tr("notify.unread_count", { unread })]}
            selected={chosen.length ? [String(chosen.length)] : null}
            actions={
              <>
                <Button variant="text" disabled={!chosen.some((n) => !n.read)} onClick={readChosen}>
                  {tr("notify.mark_read")}
                </Button>
                <IconButton label={tr("common.clear_selection")} onClick={() => setSelected(new Set())}>
                  <Icon name="close" size={16} strokeWidth={2} />
                </IconButton>
              </>
            }
          />
        )
      }
      error={error}
      onRetry={() => setTick((x) => x + 1)}
      loading={list === null}
      stale={stale}
      loadingLabel={tr("kit.notifications_loading")}
      empty={rows.length === 0}
      // Пусто только из-за периода — «Уведомлений нет»; поиск и фильтры — «Ничего не найдено» (замечание 341).
      filtered={Boolean(search.trim()) || bar.chips.some((c) => c.key !== "period")}
      emptyText={tr("kit.no_notifications")}
      onClear={() => {
        setSearch("");
        clearFilters();
      }}
    >
      <DataTable
        caption={tr("notify.all_notifications")}
        columns={columns}
        rows={pageRows}
        rowKey={(n) => n.id}
        rowLabel={(n) => n.title}
        order={view.order}
        hidden={view.hidden}
        sort={sort}
        onSortChange={(n) => {
          setSort(n);
          setPage(0);
        }}
        onReorder={(order) => saveView({ ...view, order })}
        selected={selected}
        onSelect={(next) => {
          // Выбор на других страницах сохраняется.
          const kept = [...selected].filter((id) => !pageRows.some((r) => r.id === id));
          setSelected(new Set([...kept, ...next]));
        }}
        footer={<Pager page={page} pageSize={view.perPage} total={rows.length} unit={plural(rows.length, FORMS)} onPage={setPage} />}
        rowOpens={(n) => objectHref(n, viewer) !== null}
        onRowClick={(n) => {
          void api.readNotification(session, n.id).finally(onChanged);
          const href = objectHref(n, viewer);
          if (href) window.location.hash = href;
          // Открыть нечего — строка остаётся на месте прочитанной, даже при отборе «Не прочитано» (замечание 398).
          else setList((l) => l && { ...l, items: l.items.map((x) => (x.id === n.id ? { ...x, read: true } : x)) });
        }}
      />
    </ListScreen>
  );
}
