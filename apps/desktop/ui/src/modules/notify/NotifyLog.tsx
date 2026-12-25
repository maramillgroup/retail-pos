import { useEffect, useState } from "react";
import {
  Button,
  DataTable,
  FilterField,
  FoundLine,
  FilterPanel,
  Icon,
  IconButton,
  ListScreen,
  Pager,
  NOTIFY_LEVELS,
  NOTIFY_SECTIONS,
  NotifyLevel,
  NotifyText,
  PeriodField,
  PickList,
  dmy,
  formatDateTime,
  parseDmy,
  plural,
  sortRows,
  todayIso,
  type SortState,
  filtersDiffer,
} from "@retail/ui-kit";
import { api, RequestError, type NotificationList, type NotificationView } from "../../api/client";
import { useLink } from "../../api/link";
import { useAnswered } from "../../app/listState";
import { useCrumbs } from "../../app/crumbs";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { useViewer } from "../../app/security";
import { objectHref } from "./notify";
import { tr, trForms } from "../../i18n";

/** Фильтры журнала (макет NotifyLog): период, раздел, уровень, статус. */
interface Filters {
  /** `1` / `yesterday` / `7` / `30` / `90` / `custom` (свой период: `from`, `to` — «дд.мм.гггг»). */
  days: string;
  from?: string;
  to?: string;
  section: string;
  level: string;
  status: string;
  /** Одно событие и его название: журнал открыт из сводки. */
  event?: string;
  eventName?: string;
}

const DEFAULTS: Filters = { days: "30", section: "", level: "", status: "" };
// «Вчера» и свой период по календарю — как в других списках (ADR-0031, замечание 340).
const PERIODS: [string, string][] = [
  ["1", tr("kit.today")],
  ["yesterday", tr("kit.yesterday")],
  ["7", tr("common.days_7")],
  ["30", tr("common.days_30")],
  ["90", tr("common.days_90")],
  ["custom", tr("notify.custom_period")],
];

const yesterday = () => {
  const d = new Date(`${todayIso()}T12:00:00`);
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
};

/** Период фильтра → параметры запроса журнала. */
function periodQuery(f: Filters): { days: number; from: string | null; to: string | null } {
  if (f.days === "yesterday") return { days: 90, from: yesterday(), to: yesterday() };
  if (f.days === "custom") return { days: 90, from: parseDmy(f.from ?? ""), to: parseDmy(f.to ?? "") };
  return { days: Number(f.days) || 30, from: null, to: null };
}
const STATUSES: [string, string][] = [
  ["unread", tr("kit.unread")],
  ["read", tr("notify.read")],
];
const FORMS: [string, string, string] = trForms("notify.notification_forms");

/** Адрес `#/notifications?event=…&name=…` — из сводки. */
function fromHash(): Filters {
  const p = new URLSearchParams(window.location.hash.split("?")[1] ?? "");
  const event = p.get("event");
  return event ? { ...DEFAULTS, event, eventName: p.get("name") || event } : DEFAULTS;
}

const label = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
const periodLabel = (f: Filters) => (f.days === "custom" ? `${f.from ?? ""} — ${f.to ?? ""}` : label(PERIODS, f.days));

/**
 * «Все уведомления» — журнал за 90 дней (ADR-0046 п. 6; макет NotifyLog): поиск, «Фильтры» (Период, Раздел, Уровень,
 * Статус) и таблетки, ⚙ столбцов и сортировка, как во всех списках; галочки в строках и «Выбрать все», «Выбрано: N» с
 * «Отметить прочитанными» и «✕»; строка целиком открывает объект. В боковом меню его нет.
 */
export function NotifyLog({ session, onLock, onChanged }: { session: string; onLock: (reason: string | null) => void; onChanged: () => void }) {
  const link = useLink();
  const viewer = useViewer();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(fromHash);
  const [draft, setDraft] = useState<Filters>(filters);
  // Сводку открыли прямо из журнала — отбор по её событию.
  useEffect(() => {
    const on = () => window.location.hash.includes("?event=") && setFilters(fromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const [page, setPage] = useState(0);
  // Окно фильтров показывает то, что применено: сброс и снятие таблетки меняют и его (замечание 381).
  const { stale, answered } = useAnswered(filters, search);
  useEffect(() => {
    setDraft(filters);
    setPage(0);
  }, [filters, search]);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<NotificationList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<SortState | null>(null);
  // Строка пути — «Все уведомления», как заголовок журнала (замечание 343).
  useCrumbs([{ label: tr("notify.all_notifications") }]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api
        .notifications(session, {
          ...periodQuery(filters),
          section: filters.section || null,
          level: filters.level || null,
          event: filters.event || null,
          q: search.trim() || null,
          limit: 500,
          ...(filters.status ? { status: filters.status } : {}),
        })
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

  const chips = [
    { key: "days", label: filters.days === "custom" ? periodLabel(filters) : tr("notify.for_days", { days: label(PERIODS, filters.days).toLowerCase() }), onRemove: () => setFilters({ ...filters, days: "90" }) },
    ...(filters.event ? [{ key: "event", label: filters.eventName ?? filters.event, onRemove: () => setFilters({ ...filters, event: undefined }) }] : []),
    ...(filters.section ? [{ key: "section", label: label(NOTIFY_SECTIONS, filters.section), onRemove: () => setFilters({ ...filters, section: "" }) }] : []),
    ...(filters.level ? [{ key: "level", label: label(NOTIFY_LEVELS, filters.level), onRemove: () => setFilters({ ...filters, level: "" }) }] : []),
    ...(filters.status ? [{ key: "status", label: label(STATUSES, filters.status), onRemove: () => setFilters({ ...filters, status: "" }) }] : []),
  ];
  // Дата — жирная только у непрочитанных, как и текст (замечание 357). «Уведомление» забирает свободную ширину, на узком
  // окне прячутся статус, раздел и уровень: строка помещается вместе с «›» (замечание 402).
  const known: ListColumn<NotificationView>[] = [
    { key: "at", title: tr("common.date_time"), plain: true, width: 140, sortValue: (n) => n.at, text: (n) => formatDateTime(n.at), render: (n) => (n.read ? formatDateTime(n.at) : <b>{formatDateTime(n.at)}</b>) },
    { key: "section", title: tr("notify.section"), width: 120, hideBelow: 820, sortValue: (n) => label(NOTIFY_SECTIONS, n.section), text: (n) => label(NOTIFY_SECTIONS, n.section) },
    {
      key: "title",
      title: tr("notify.notification"),
      wrap: true,
      clamp: false,
      flex: true,
      text: (n) => n.title,
      render: (n) => <NotifyText title={n.title} sub={n.sub} unread={!n.read} />,
    },
    { key: "level", title: tr("notify.type"), width: 170, hideBelow: 760, sortValue: (n) => NOTIFY_LEVELS.findIndex(([k]) => k === n.level), text: (n) => label(NOTIFY_LEVELS, n.level), render: (n) => <NotifyLevel level={n.level} /> },
    { key: "status", title: tr("kit.status"), width: 110, hideBelow: 900, sortValue: (n) => (n.read ? 1 : 0), text: (n) => (n.read ? tr("notify.read") : tr("kit.unread")) },
  ];
  const { columns, view, saveView, menu } = useListColumns("notify.log", known, () => setPage(0));
  // Сортировка — по всему списку, потом страница.
  const rows = sortRows(list?.items ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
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
        filterCount: chips.length,
        filtersOpen: open,
        onToggleFilters: () => {
          if (!open) setDraft(filters);
          setOpen(!open);
        },
        // ⚙ столбцов — как в «Товарах»; «✓✓ Прочитать все» в журнале нет: выбор строк и «Отметить прочитанными» (макет NotifyLog).
        columns: menu,
      }}
      filters={
        open && (
          <FilterPanel
            columns={4}
            onReset={() => setDraft(DEFAULTS)}
            canReset={filtersDiffer(draft, DEFAULTS)}
            onShow={() => {
              setFilters(draft);
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
            showLabel={tr("common.show")}
          >
            <FilterField label={tr("common.period")}>
              {(id) => (
                <PickList
                  id={id}
                  label={tr("common.period")}
                  value={draft.days}
                  options={PERIODS}
                  onChange={(v) => setDraft({ ...draft, days: v, ...(v === "custom" && !draft.from ? { from: dmy(yesterday()), to: dmy(todayIso()) } : {}) })}
                />
              )}
            </FilterField>
            {draft.days === "custom" && (
              <FilterField label={tr("notify.custom_period")}>
                {() => <PeriodField from={draft.from ?? ""} to={draft.to ?? ""} today={todayIso()} onChange={(p) => setDraft({ ...draft, ...p })} />}
              </FilterField>
            )}
            <FilterField label={tr("notify.section")}>
              {(id) => <PickList id={id} label={tr("notify.section")} value={draft.section} options={[["", tr("kit.all")], ...NOTIFY_SECTIONS]} onChange={(v) => setDraft({ ...draft, section: v })} />}
            </FilterField>
            <FilterField label={tr("notify.type")}>
              {(id) => <PickList id={id} label={tr("notify.type")} value={draft.level} options={[["", tr("kit.all")], ...NOTIFY_LEVELS]} onChange={(v) => setDraft({ ...draft, level: v })} />}
            </FilterField>
            <FilterField label={tr("kit.status")}>
              {(id) => <PickList id={id} label={tr("kit.status")} value={draft.status} options={[["", tr("kit.all")], ...STATUSES]} onChange={(v) => setDraft({ ...draft, status: v })} />}
            </FilterField>
          </FilterPanel>
        )
      }
      chips={chips}
      found={
        list && (
          <FoundLine
            filtered={Boolean(search.trim()) || chips.length > 1 || filters.days !== "90"}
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
      // Пусто только из-за периода — «Уведомлений нет», как за 30 дней; поиск и фильтры — «Ничего не найдено» (замечание 341).
      filtered={Boolean(search.trim()) || chips.length > 1}
      emptyText={tr("kit.no_notifications")}
      onClear={() => {
        setSearch("");
        setFilters(DEFAULTS);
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
