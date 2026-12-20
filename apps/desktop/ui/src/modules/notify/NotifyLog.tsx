import { useEffect, useState } from "react";
import { DataTable, FilterField, FoundLine, FilterPanel, ListScreen, NOTIFY_SECTIONS, PickList, StatusPill, ToolButton, formatDateTime, plural, type Column } from "@retail/ui-kit";
import { api, RequestError, type NotificationList, type NotificationView } from "../../api/client";
import { useLink } from "../../api/link";
import { useCrumbs } from "../../app/crumbs";
import { objectHref } from "./notify";

/** Фильтры журнала (макет NotifyLog): период, раздел, уровень, статус. */
interface Filters {
  days: string;
  section: string;
  level: string;
  status: string;
}

const DEFAULTS: Filters = { days: "30", section: "", level: "", status: "" };
const PERIODS: [string, string][] = [
  ["1", "Сегодня"],
  ["7", "7 дней"],
  ["30", "30 дней"],
  ["90", "90 дней"],
];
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

/**
 * «Все уведомления» — журнал за 90 дней (ADR-0046 п. 6; макет NotifyLog): поиск, «Фильтры» (Период, Раздел, Уровень,
 * Статус) и таблетки, как во всех списках; «Прочитать все»; строка целиком открывает объект. В боковом меню его нет.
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
  useCrumbs([{ label: "Уведомления" }]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api
        .notifications(session, {
          days: Number(filters.days),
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
    { key: "days", label: `За ${label(PERIODS, filters.days).toLowerCase()}`, onRemove: () => setFilters({ ...filters, days: "90" }) },
    ...(filters.section ? [{ key: "section", label: label(NOTIFY_SECTIONS, filters.section), onRemove: () => setFilters({ ...filters, section: "" }) }] : []),
    ...(filters.level ? [{ key: "level", label: label(LEVELS, filters.level), onRemove: () => setFilters({ ...filters, level: "" }) }] : []),
    ...(filters.status ? [{ key: "status", label: label(STATUSES, filters.status), onRemove: () => setFilters({ ...filters, status: "" }) }] : []),
  ];
  const rows = list?.items ?? [];
  const unread = rows.filter((n) => !n.read).length;
  const columns: Column<NotificationView>[] = [
    { key: "at", title: "Дата и время", render: (n) => formatDateTime(n.at) },
    { key: "section", title: "Раздел", render: (n) => label(NOTIFY_SECTIONS, n.section) },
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
    { key: "level", title: "Уровень", render: (n) => <StatusPill kind={n.level === "error" ? "warn" : n.level === "info" ? "mute" : "info"}>{label(LEVELS, n.level)}</StatusPill> },
    { key: "status", title: "Статус", render: (n) => (n.read ? "Прочитано" : "Не прочитано") },
  ];
  return (
    <ListScreen
      offline={link.offline}
      lead="Уведомления за 90 дней. Нажатие на строку открывает объект и отмечает уведомление прочитанным"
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
        columns: null,
        tools: (
          <ToolButton
            icon="readAll"
            label="Прочитать все"
            onClick={() =>
              void api
                .readAllNotifications(session, filters.section || null)
                .then(() => {
                  setTick((x) => x + 1);
                  onChanged();
                })
                .catch(() => undefined)
            }
          />
        ),
      }}
      filters={
        open && (
          <FilterPanel
            columns={4}
            onReset={() => setDraft(DEFAULTS)}
            canReset={JSON.stringify(draft) !== JSON.stringify(DEFAULTS)}
            onShow={() => {
              setFilters(draft);
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
            showLabel="Показать"
          >
            <FilterField label="Период">{(id) => <PickList id={id} label="Период" value={draft.days} options={PERIODS} onChange={(v) => setDraft({ ...draft, days: v })} />}</FilterField>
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
        list && <FoundLine filtered count={`${rows.length} ${plural(rows.length, FORMS)}`} rest={[`непрочитанных ${unread}`]} selected={null} />
      }
      error={error}
      onRetry={() => setTick((x) => x + 1)}
      loading={list === null}
      loadingLabel="Загрузка уведомлений"
      empty={rows.length === 0}
      filtered={Boolean(search.trim()) || chips.length > 1 || filters.days !== DEFAULTS.days}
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
