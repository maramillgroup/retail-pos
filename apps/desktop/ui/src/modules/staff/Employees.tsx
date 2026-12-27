import { useCallback, useEffect, useRef, useState } from "react";
import { Banner, Button, DataTable, FoundLine, ListScreen, Pager, PlusButton, StatusPill, dmy, formatMoney, formatPhone, localDay, plural, sortRows, todayIso } from "@retail/ui-kit";
import { api, RequestError, type Employee, type EmployeeList, type Me } from "../../api/client";
import { useLink } from "../../api/link";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { useListState } from "../../app/listState";
import { useFilters } from "../../app/filters";
import { PrintExport, listForm } from "../print/PrintExport";
import { EmployeePanel } from "./EmployeePanel";
import { schemeText } from "./payModel";
import { TempPin } from "./TempPin";
import { NO_FILTERS, canIssue, findStaff, fullName, loginText, nowText, type StaffFilters } from "./model";
import { tr, trForms } from "../../i18n";

const LIST = "staff";
const FORMS: [string, string, string] = trForms("staff.forms");
const NOW: [string, string][] = [
  ["on", tr("staff.on_shift")],
  ["off", tr("staff.off_shift")],
];
const ACCESS: [string, string][] = [
  ["open", tr("staff.access_open")],
  ["closed", tr("staff.access_shut")],
];

const day = (iso: string | null) => (iso ? dmy(iso.slice(0, 10)) : "—");

/** Состав и порядок столбцов — ТЗ, решение от 23.12.2026 (столбцы списков); дата рождения — с правом на личные данные. */
const COLUMNS: ListColumn<Employee>[] = [
  { key: "name", title: tr("common.employee"), sortValue: fullName, text: fullName },
  { key: "position", title: tr("staff.position"), hideBelow: 760, sortValue: (e) => e.position ?? "", text: (e) => e.position ?? "—" },
  { key: "role", title: tr("common.role"), sortValue: (e) => e.role_name, text: (e) => e.role_name },
  { key: "phone", title: tr("suppliers.phone"), hideBelow: 640, text: (e) => formatPhone(e.phone) || "—" },
  {
    key: "now",
    title: tr("common.now"),
    sortValue: nowText,
    text: nowText,
    render: (e) => <StatusPill kind={e.closed_at ? "warn" : e.on_shift ? "ok" : "mute"}>{nowText(e)}</StatusPill>,
  },
  { key: "login", title: tr("staff.last_login"), hideBelow: 900, sortValue: (e) => e.login_at ?? "", text: (e) => loginText(e) },
  { key: "scheme", title: tr("pay.scheme"), wrap: true, hideBelow: 1100, text: (e) => schemeText(e.scheme) },
  { key: "due", title: tr("pay.due"), align: "right", sortValue: (e) => e.due ?? 0, text: (e) => (e.due === null ? "—" : formatMoney(e.due)), cell: (e) => (e.due ?? 0) / 100 },
  { key: "whatsapp", off: true, title: "WhatsApp", text: (e) => formatPhone(e.whatsapp) || "—" },
  { key: "birth", off: true, title: tr("staff.birth_date"), sortValue: (e) => e.birth_date ?? "", text: (e) => day(e.birth_date) },
  { key: "hired", off: true, title: tr("staff.works_since"), sortValue: (e) => e.hired_at ?? "", text: (e) => day(e.hired_at) },
  { key: "badge", off: true, title: tr("staff.badge_issued"), sortValue: (e) => e.badge_at ?? "", text: (e) => (e.badge_at ? dmy(localDay(e.badge_at)) : "—") },
  { key: "pin", off: true, title: tr("kit.pin"), sortValue: (e) => String(e.pin_temporary), text: (e) => (e.pin_temporary ? tr("staff.pin_temporary") : tr("staff.pin_set")) },
  { key: "access", off: true, title: tr("settings.access"), sortValue: (e) => String(e.closed_at !== null), text: (e) => (e.closed_at ? tr("staff.access_shut") : tr("staff.access_open")) },
  { key: "note", off: true, title: tr("common.comment"), wrap: true, text: (e) => e.note ?? "—" },
];

/**
 * «Персонал › Сотрудники» (макет People, ADR-0050): поиск по имени и телефону, фильтры «Сейчас», «Доступ», «Роль»,
 * ⚙, печать списка и бейджей, «Новый сотрудник». Закрытые видны вместе со всеми, отбор — «Доступ».
 */
export function Employees({ session, me, onLock }: { session: string; me: Me; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const { filters, setFilters, clearFilters, search, setSearch, sort, setSort } = useListState<StaffFilters>(LIST, NO_FILTERS);
  const [data, setData] = useState<EmployeeList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [adding, setAdding] = useState(false);
  const [made, setMade] = useState<{ id: string; pin: string; badge: boolean; name: string; position: string } | null>(null);
  /** Окно печати: список или бейдж нового сотрудника. */
  const [print, setPrint] = useState<"list" | { id: string; name: string; position: string } | null>(null);
  const lock = useRef(onLock);
  lock.current = onLock;

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.employees(session));
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) return lock.current(null);
      setError(e instanceof Error ? e.message : tr("staff.load_failed"));
    }
  }, [session]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => setPage(0), [search, filters]);

  const known = COLUMNS.filter((c) => {
    if (c.key === "birth") return me.permissions.includes("staff.personal.view");
    return (c.key !== "scheme" && c.key !== "due") || me.permissions.includes("staff.timesheet.view");
  });
  const { columns, view, saveView, menu, sheet } = useListColumns(LIST, known, () => setPage(0));

  const all = data?.rows ?? [];
  const rows = sortRows(findStaff(all, search, filters), columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((e) => selected.has(e.user_id));
  const sheetRows = chosen.length ? chosen : rows;
  const bar = useFilters<StaffFilters>({
    filters,
    setFilters,
    clear: clearFilters,
    none: NO_FILTERS,
    forms: FORMS,
    count: data && rows.length,
    countOf: (f) => findStaff(all, search, f).length,
    defs: [
      { key: "now", label: tr("common.now"), at: "status", type: "one", options: NOW },
      { key: "access", label: tr("settings.access"), at: "status", type: "one", options: ACCESS, chip: (text) => tr("staff.access_named", { access: text.toLowerCase() }) },
      { key: "role", label: tr("common.role"), at: "who", type: "many", options: (data?.roles ?? []).map((r) => [r.id, r.name]) },
    ],
  });
  const filtered = bar.on || search.trim() !== "";
  const onShift = rows.filter((e) => e.on_shift).length;
  const subtitle = chosen.length ? tr("staff.selected") : tr("common.whole_list", { count: rows.length, count2: plural(rows.length, FORMS) });
  const canAdd = me.permissions.includes("staff.edit");
  const badgeOf = (e: Employee) => ({ id: e.user_id, name: fullName(e), position: e.position ?? e.role_name });
  const people = typeof print === "object" && print ? [print] : sheetRows.filter((e) => canIssue(me, e)).map(badgeOf);
  const add = tr("staff.new");

  return (
    <ListScreen
      offline={link.offline}
      lead={tr("staff.lead")}
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("staff.search"),
        ...bar.toolbar,
        columns: menu,
        onShare: () => setPrint("list"),
        shareCount: chosen.length || undefined,
        plus: canAdd ? <PlusButton label={add} items={[{ label: add, onClick: () => setAdding(true) }]} /> : undefined,
      }}
      filters={bar.panel}
      chips={bar.chips}
      found={
        data && (
          <FoundLine
            filtered={filtered}
            count={`${rows.length} ${plural(rows.length, FORMS)}`}
            rest={onShift ? [tr("staff.on_shift_now", { count: onShift })] : []}
            selected={chosen.length ? [String(chosen.length)] : null}
          />
        )
      }
      error={error}
      onRetry={() => void load()}
      loading={data === null}
      loadingLabel={tr("staff.loading")}
      empty={rows.length === 0}
      filtered={filtered}
      emptyText={tr("staff.none_yet")}
      emptyAction={
        canAdd ? (
          <Button variant="primary" onClick={() => setAdding(true)}>
            {add}
          </Button>
        ) : undefined
      }
      onClear={() => {
        setSearch("");
        clearFilters();
      }}
      after={
        <>
          {printError && <Banner kind="error">{printError}</Banner>}
          {adding && (
            <EmployeePanel
              session={session}
              me={me}
              view={null}
              roles={data?.roles ?? []}
              onCreated={(m, badge, name, position) => {
                setAdding(false);
                setMade({ id: m.user_id, pin: m.temporary_pin, badge, name, position });
                void load();
              }}
              onClose={() => setAdding(false)}
            />
          )}
          {made && (
            <TempPin
              pin={made.pin}
              onDone={() => {
                if (made.badge) setPrint({ id: made.id, name: made.name, position: made.position });
                setMade(null);
              }}
            />
          )}
          {print && (
            <PrintExport
              session={session}
              storeName={me.store_name}
              title={tr("settings.employees")}
              subtitle={print === "list" ? subtitle : print.name}
              forms={
                print === "list"
                  ? [
                      listForm({
                        title: tr("settings.employees"),
                        subtitle,
                        selected: chosen.length > 0,
                        fileName: `${tr("settings.employees")} ${dmy(todayIso())}`,
                        table: sheet(sheetRows),
                      }),
                    ]
                  : []
              }
              labels={me.permissions.includes("staff.badges") && people.length > 0 ? { kind: "badges", people, onIssued: () => void load() } : undefined}
              initial={print === "list" ? undefined : "labels"}
              onError={setPrintError}
              onClose={() => setPrint(null)}
            />
          )}
        </>
      }
    >
      <DataTable
        caption={tr("settings.employees")}
        sort={sort}
        onSortChange={setSort}
        columns={columns}
        rows={pageRows}
        rowKey={(e) => e.user_id}
        rowHref={(e) => `#/staff/employees/${e.user_id}`}
        rowLabel={fullName}
        selected={selected}
        onSelect={(s) => {
          const others = [...selected].filter((id) => !pageRows.some((e) => e.user_id === id));
          setSelected(new Set([...others, ...s]));
        }}
        order={view.order}
        onReorder={(order) => saveView({ ...view, order })}
        hidden={view.hidden}
        minWidth={520}
        footer={<Pager page={page} pageSize={view.perPage} total={rows.length} unit={plural(rows.length, FORMS)} onPage={setPage} />}
      />
    </ListScreen>
  );
}
