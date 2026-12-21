import { useEffect, useState } from "react";
import {
  Button,
  ColumnsMenu,
  DataTable,
  FilterField,
  FoundLine,
  FilterPanel,
  Icon,
  IconButton,
  ListScreen,
  NOTIFY_SECTIONS,
  PeriodField,
  PickList,
  StatusPill,
  dmy,
  formatDateTime,
  parseDmy,
  plural,
  todayIso,
  type Column,
  type SortState,
  filtersDiffer,
} from "@retail/ui-kit";
import { api, RequestError, type NotificationList, type NotificationView } from "../../api/client";
import { useLink } from "../../api/link";
import { useCrumbs } from "../../app/crumbs";
import { useStoredView } from "../stock/receipt/ReceiptDoc";
import { objectHref } from "./notify";

/** Фильтры журнала (макет NotifyLog): период, раздел, уровень, статус. */
interface Filters {
  /** `1` / `yesterday` / `7` / `30` / `90` / `custom` (свой период: `from`, `to` — «дд.мм.гггг»). */
  days: string;
  from?: string;
  to?: string;
  section: string;
  level: string;
  status: string;
}

const DEFAULTS: Filters = { days: "30", section: "", level: "", status: "" };
// «Вчера» и свой период по календарю — как в других списках (ADR-0031, замечание 340).
const PERIODS: [string, string][] = [
  ["1", "Сегодня"],
  ["yesterday", "Вчера"],
  ["7", "7 дней"],
  ["30", "30 дней"],
  ["90", "90 дней"],
  ["custom", "Свой период"],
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
const LEVELS: [string, string][] = [
  ["error", "Ошибка"],
  ["warning", "Предупреждение"],
  ["info", "Информация"],
];
const STATUSES: [string, string][] = [
  ["unread", "Не прочитано"],
  ["read", "Прочитано"],
];
const FORMS: [string, string, string] = ["уведомление", "уведомления", "уведомлений"];

const label = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
const periodLabel = (f: Filters) => (f.days === "custom" ? `${f.from ?? ""} — ${f.to ?? ""}` : label(PERIODS, f.days));

/**
 * «Все уведомления» — журнал за 90 дней (ADR-0046 п. 6; макет NotifyLog): поиск, «Фильтры» (Период, Раздел, Уровень,
 * Статус) и таблетки, ⚙ столбцов и сортировка, как во всех списках; галочки в строках и «Выбрать все», «Выбрано: N» с
 * «Отметить прочитанными» и «✕»; строка целиком открывает объект. В боковом меню его нет.
 */
export function NotifyLog({ session, onLock, onChanged }: { session: string; onLock: (reason: string | null) => void; onChanged: () => void }) {
  const link = useLink();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(DEFAULTS);
  const [draft, setDraft] = useState<Filters>(DEFAULTS);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<NotificationList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<SortState | null>(null);
  // Строка пути — «Все уведомления», как заголовок журнала (замечание 343).
  useCrumbs([{ label: "Все уведомления" }]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api
        .notifications(session, {
          ...periodQuery(filters),
          section: filters.section || null,
          level: filters.level || null,
          q: search.trim() || null,
          limit: 500,
          ...(filters.status ? { status: filters.status } : {}),
        })
        .then((r) => {
          if (!live) return;
          setList(r);
          setError(null);
          setSelected((x) => new Set([...x].filter((id) => r.items.some((n) => n.id === id))));
        })
        .catch((e: unknown) => {
          if (!live) return;
          if (e instanceof RequestError && e.status === 401) return onLock(null);
          setError(e instanceof RequestError ? e.message : "Не удалось загрузить уведомления");
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, filters, search, tick]);

  const chips = [
    { key: "days", label: filters.days === "custom" ? periodLabel(filters) : `За ${label(PERIODS, filters.days).toLowerCase()}`, onRemove: () => setFilters({ ...filters, days: "90" }) },
    ...(filters.section ? [{ key: "section", label: label(NOTIFY_SECTIONS, filters.section), onRemove: () => setFilters({ ...filters, section: "" }) }] : []),
    ...(filters.level ? [{ key: "level", label: label(LEVELS, filters.level), onRemove: () => setFilters({ ...filters, level: "" }) }] : []),
    ...(filters.status ? [{ key: "status", label: label(STATUSES, filters.status), onRemove: () => setFilters({ ...filters, status: "" }) }] : []),
  ];
  const rows = list?.items ?? [];
  const unread = rows.filter((n) => !n.read).length;
  // Дата — жирная только у непрочитанных, как и текст (замечание 357).
  const columns: Column<NotificationView>[] = [
    { key: "at", title: "Дата и время", plain: true, sortValue: (n) => n.at, render: (n) => (n.read ? formatDateTime(n.at) : <b>{formatDateTime(n.at)}</b>) },
    { key: "section", title: "Раздел", sortValue: (n) => label(NOTIFY_SECTIONS, n.section), render: (n) => label(NOTIFY_SECTIONS, n.section) },
    {
      key: "title",
      title: "Уведомление",
      wrap: true,
      render: (n) => (
        <span className="uk-nt-cell">
          {n.read ? n.title : <b>{n.title}</b>}
          {n.sub && <small>{n.sub}</small>}
        </span>
      ),
    },
    { key: "level", title: "Уровень", sortValue: (n) => ["error", "warning", "info"].indexOf(n.level), render: (n) => <StatusPill kind={n.level === "error" ? "warn" : n.level === "info" ? "mute" : "info"}>{label(LEVELS, n.level)}</StatusPill> },
    { key: "status", title: "Статус", sortValue: (n) => (n.read ? 1 : 0), render: (n) => (n.read ? "Прочитано" : "Не прочитано") },
  ];
  const [view, saveView] = useStoredView("notify.log", columns);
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
        placeholder: "Поиск по тексту уведомления",
        filterCount: chips.length,
        filtersOpen: open,
        onToggleFilters: () => {
          if (!open) setDraft(filters);
          setOpen(!open);
        },
        // ⚙ столбцов — как в «Товарах»; «✓✓ Прочитать все» в журнале нет: выбор строк и «Отметить прочитанными» (макет NotifyLog).
        columns: (
          <ColumnsMenu
            columns={view.order
              .map((k) => columns.find((c) => c.key === k))
              .filter((c): c is Column<NotificationView> => Boolean(c))
              .map((c) => ({ key: c.key, title: c.title, locked: c.key === "at" }))}
            order={view.order}
            hidden={view.hidden}
            onChange={(n) => saveView({ order: n.order, hidden: n.hidden, perPage: view.perPage })}
            onReset={() => saveView(null)}
          />
        ),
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
            showLabel="Показать"
          >
            <FilterField label="Период">
              {(id) => (
                <PickList
                  id={id}
                  label="Период"
                  value={draft.days}
                  options={PERIODS}
                  onChange={(v) => setDraft({ ...draft, days: v, ...(v === "custom" && !draft.from ? { from: dmy(yesterday()), to: dmy(todayIso()) } : {}) })}
                />
              )}
            </FilterField>
            {draft.days === "custom" && (
              <FilterField label="Свой период">
                {() => <PeriodField from={draft.from ?? ""} to={draft.to ?? ""} today={todayIso()} onChange={(p) => setDraft({ ...draft, ...p })} />}
              </FilterField>
            )}
            <FilterField label="Раздел">
              {(id) => <PickList id={id} label="Раздел" value={draft.section} options={[["", "Все"], ...NOTIFY_SECTIONS]} onChange={(v) => setDraft({ ...draft, section: v })} />}
            </FilterField>
            <FilterField label="Уровень">
              {(id) => <PickList id={id} label="Уровень" value={draft.level} options={[["", "Все"], ...LEVELS]} onChange={(v) => setDraft({ ...draft, level: v })} />}
            </FilterField>
            <FilterField label="Статус">
              {(id) => <PickList id={id} label="Статус" value={draft.status} options={[["", "Все"], ...STATUSES]} onChange={(v) => setDraft({ ...draft, status: v })} />}
            </FilterField>
          </FilterPanel>
        )
      }
      chips={chips}
      found={
        list && (
          <FoundLine
            filtered
            count={`${rows.length} ${plural(rows.length, FORMS)}`}
            rest={[`непрочитанных ${unread}`]}
            selected={chosen.length ? [String(chosen.length)] : null}
            actions={
              <>
                <Button variant="text" disabled={!chosen.some((n) => !n.read)} onClick={readChosen}>
                  Отметить прочитанными
                </Button>
                <IconButton label="Снять выбор" onClick={() => setSelected(new Set())}>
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
      loadingLabel="Загрузка уведомлений"
      empty={rows.length === 0}
      // Пусто только из-за периода — «Уведомлений нет», как за 30 дней; поиск и фильтры — «Ничего не найдено» (замечание 341).
      filtered={Boolean(search.trim()) || chips.length > 1}
      emptyText="Уведомлений нет"
      onClear={() => {
        setSearch("");
        setFilters(DEFAULTS);
      }}
    >
      <DataTable
        caption="Все уведомления"
        columns={columns}
        rows={rows}
        rowKey={(n) => n.id}
        rowLabel={(n) => n.title}
        order={view.order}
        hidden={view.hidden}
        sort={sort}
        onSortChange={setSort}
        selected={selected}
        onSelect={setSelected}
        onRowClick={(n) => {
          void api.readNotification(session, n.id).finally(onChanged);
          const href = objectHref(n);
          if (href) window.location.hash = href;
          else setTick((x) => x + 1);
        }}
      />
    </ListScreen>
  );
}
