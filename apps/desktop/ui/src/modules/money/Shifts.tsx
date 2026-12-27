import { useEffect, useState } from "react";
import { DataTable, FilterField, FilterPanel, FoundLine, Icon, IconButton, KpiCards, ListScreen, Pager, PickList, StatusPill, formatDateTime, formatMoney, plural, sortRows, dmy, todayIso } from "@retail/ui-kit";
import { api, RequestError, type ShiftList, type ShiftRowView } from "../../api/client";
import { useLink } from "../../api/link";
import { noText } from "../../app/docNumber";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { useListState } from "../../app/listState";
import { hhmm } from "../pos/time";
import { PrintExport, listForm } from "../print/PrintExport";
import { tr, trForms } from "../../i18n";

const LIST = "money.shifts";
/** Текущий месяц хранится видом, без даты: в январе это будет январь (ADR-0031). */
const NOW = "now";
const SHIFTS: [string, string, string] = trForms("money.shift_forms");
export const MONTHS = [tr("money.month_1"), tr("money.month_2"), tr("money.month_3"), tr("money.month_4"), tr("money.month_5"), tr("money.month_6"), tr("money.month_7"), tr("money.month_8"), tr("money.month_9"), tr("money.month_10"), tr("money.month_11"), tr("money.month_12")];
export const MONTHS_IN = [tr("money.in_month_1"), tr("money.in_month_2"), tr("money.in_month_3"), tr("money.in_month_4"), tr("money.in_month_5"), tr("money.in_month_6"), tr("money.in_month_7"), tr("money.in_month_8"), tr("money.in_month_9"), tr("money.in_month_10"), tr("money.in_month_11"), tr("money.in_month_12")];

/** Последние 12 месяцев: «2026-12» → «Декабрь 2026». */
function monthOptions(now = new Date()): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const name = MONTHS[d.getMonth()];
    out.push([`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, `${name[0].toUpperCase()}${name.slice(1)} ${d.getFullYear()}`]);
  }
  return out;
}

const diffMoney = (n: number) => `${n > 0 ? "+" : "−"}${formatMoney(Math.abs(n))}`;
/** Ноль в столбце «Возвраты», «Скидки» — «—» (макет Shifts). */
const orDash = (n: number) => (n ? formatMoney(n) : "—");
const profitMoney = (n: number) => (n < 0 ? `−${formatMoney(-n)}` : formatMoney(n));
const hm = (iso: string) => formatDateTime(iso).split(", ")[1] ?? "";
/** Закрыта в другой день, чем открыта, — с датой (замечание 418). */
const closedAt = (s: ShiftRowView) => (s.closed_at ? hhmm(s.closed_at, new Date(s.opened_at)) : null);

/**
 * «Финансы › Касса» (макет Shifts; замечания 274 / 324): плашки «Сейчас», «В кассе наличными», «Смен в месяце», поиск
 * по дате и продавцу, «Фильтры» (Месяц), таблица смен; строка открывает смену (макет ShiftView). Действия с кассой —
 * в «Кассе». Месяц, поиск и сортировка запоминаются для сотрудника; прибыль — столбцом ⚙ с правом.
 */
export function Shifts({ session, storeName, profit, onLock }: { session: string; storeName: string; profit: boolean; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const months = monthOptions();
  const current = months[0][0];
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<{ month: string }>(LIST, () => ({ month: NOW }));
  const month = filters.month === NOW ? current : filters.month;
  const setMonth = (m: string) => setFilters({ month: m === current ? NOW : m });
  const [draft, setDraft] = useState(month);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ShiftList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const [tick, setTick] = useState(0);
  // ⚙ столбцов, сортировка и выбор строк — как в «Товарах» (замечание 370).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Окно фильтров показывает то, что применено (замечание 381).
  useEffect(() => {
    setDraft(month);
    setPage(0);
  }, [month, search]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api
        .shifts(session, { month: month || null, q: search.trim() || null })
        .then((r) => {
          if (!live) return;
          setList(r);
          setError(null);
        })
        .catch((e: unknown) => {
          if (!live) return;
          if (e instanceof RequestError && e.status === 401) return onLock(null);
          setError(e instanceof RequestError ? e.message : tr("money.shifts_load_failed"));
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, month, search, tick]);
  const monthName = month ? months.find(([k]) => k === month)?.[1] ?? month : "";
  const chips = month ? [{ key: "month", label: monthName, onRemove: () => setMonth("") }] : [];
  // Состав и порядок — ТЗ, решение 23.12.2026 «столбцы списков»; пустое значение везде «—» (замечание 369).
  const known: ListColumn<ShiftRowView>[] = [
    { key: "no", title: "№", sortValue: (s) => s.number, text: (s) => `№ ${noText(s.number)}`, render: (s) => <b>{`№ ${noText(s.number)}`}</b> },
    { key: "date", title: tr("common.date"), sortValue: (s) => s.opened_at, text: (s) => formatDateTime(s.opened_at).split(",")[0], render: (s) => formatDateTime(s.opened_at).split(",")[0].slice(0, 5) },
    { key: "open", hideBelow: 640, title: tr("money.opened"), text: (s) => hm(s.opened_at) },
    { key: "close", title: tr("money.closed"), text: (s) => closedAt(s) ?? tr("money.is_open"), render: (s) => (closedAt(s) ?? <StatusPill kind="ok">{tr("money.is_open")}</StatusPill>) },
    { key: "staff", hideBelow: 760, title: tr("money.sellers"), wrap: true, text: (s) => s.staff.join(", ") || "—" },
    { key: "rev", title: tr("common.revenue"), align: "right", sortValue: (s) => s.revenue, text: (s) => formatMoney(s.revenue) },
    { key: "cash", hideBelow: 640, title: tr("common.cash"), align: "right", sortValue: (s) => s.cash, text: (s) => formatMoney(s.cash) },
    {
      key: "diff",
      title: tr("common.difference"),
      sortValue: (s) => s.cash_diff ?? 0,
      text: (s) => (s.cash_diff ? diffMoney(s.cash_diff) : "—"),
      render: (s) => (s.cash_diff ? <StatusPill kind="warn">{diffMoney(s.cash_diff)}</StatusPill> : "—"),
    },
    { key: "checks", off: true, title: tr("money.checks_count"), align: "right", sortValue: (s) => s.checks, text: (s) => String(s.checks), cell: (s) => s.checks },
    { key: "avg", off: true, title: tr("money.avg_check"), align: "right", sortValue: (s) => s.avg_check ?? 0, text: (s) => (s.avg_check === null ? "—" : profitMoney(s.avg_check)) },
    { key: "card", off: true, title: tr("money.cashless"), align: "right", sortValue: (s) => s.card, text: (s) => formatMoney(s.card) },
    { key: "returns", off: true, title: tr("common.returns"), align: "right", sortValue: (s) => s.returns, text: (s) => orDash(s.returns) },
    { key: "discounts", off: true, title: tr("settings.discounts"), align: "right", sortValue: (s) => s.discounts, text: (s) => orDash(s.discounts) },
    ...(profit
      ? [{ key: "profit", off: true, title: tr("money.gross"), align: "right" as const, sortValue: (s: ShiftRowView) => s.profit ?? 0, text: (s: ShiftRowView) => (s.profit === null ? "—" : profitMoney(s.profit)) }]
      : []),
    { key: "z", off: true, title: tr("money.z_report"), align: "right", sortValue: (s) => s.z_sum ?? 0, text: (s) => (s.z_sum === null ? "—" : formatMoney(s.z_sum)) },
  ];
  const { columns, view, saveView, shown, menu, sheet } = useListColumns(LIST, known, () => setPage(0));
  // Сортировка — по всему списку, потом страница.
  const rows = sortRows(list?.rows ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((r) => selected.has(r.id));
  const sheetRows = chosen.length ? chosen : rows;
  const subtitle = chosen.length ? tr("money.shifts_selected") : [tr("common.whole_list", { count: rows.length, count2: plural(rows.length, SHIFTS) }), ...chips.map((c) => c.label)].join(" · ");
  const sum = (of: (s: ShiftRowView) => number) => sheetRows.reduce((n, s) => n + of(s), 0);
  const totals: Record<string, string> = {
    rev: formatMoney(sum((s) => s.revenue)),
    cash: formatMoney(sum((s) => s.cash)),
    checks: String(sum((s) => s.checks)),
    card: formatMoney(sum((s) => s.card)),
    returns: orDash(sum((s) => s.returns)),
    discounts: orDash(sum((s) => s.discounts)),
    profit: profitMoney(sum((s) => s.profit ?? 0)),
    z: formatMoney(sum((s) => s.z_sum ?? 0)),
  };
  const now = list?.current;
  const mIdx = Number(month.slice(5, 7)) - 1;
  return (
    <ListScreen
      offline={link.offline}
      lead={tr("money.shifts_lead")}
      notice={
        list && (
          <KpiCards
            label={tr("money.till_now")}
            items={[
              {
                label: tr("common.now"),
                value: now ? tr("money.shift_is_open") : tr("money.shift_is_closed"),
                sub: now ? tr("money.since_opened", { openedAt: hhmm(now.opened_at), closedAt: now.staff.length ? ` · ${now.staff.join(", ")}` : "" }) : tr("money.opens_in_pos"),
              },
              { label: tr("money.cash_in_till"), value: list.cash_now === null ? "—" : formatMoney(list.cash_now), sub: tr("money.by_program_data") },
              { label: month && mIdx >= 0 ? tr("money.shifts_in_month", { mIdx: MONTHS_IN[mIdx] }) : tr("money.shifts_total"), value: String(list.month_count), sub: tr("money.with_difference", { monthDiff: list.month_diff }) },
            ]}
          />
        )
      }
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("money.shift_search"),
        filterCount: chips.length,
        filtersOpen: open,
        onToggleFilters: () => {
          if (!open) setDraft(month);
          setOpen(!open);
        },
        columns: menu,
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
      }}
      filters={
        open && (
          <FilterPanel
            columns={3}
            onReset={() => setDraft(current)}
            canReset={draft !== current}
            onShow={() => {
              setMonth(draft);
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
            showLabel={tr("common.show")}
          >
            <FilterField label={tr("kit.month")}>{(id) => <PickList id={id} label={tr("kit.month")} value={draft} options={[["", tr("money.all_months")], ...months]} onChange={setDraft} />}</FilterField>
          </FilterPanel>
        )
      }
      chips={chips}
      found={
        list && (
          <FoundLine
            filtered={Boolean(search.trim()) || chips.length > 0}
            count={`${rows.length} ${plural(rows.length, SHIFTS)}`}
            rest={[tr("money.revenue_sum", { revenue: formatMoney(list.revenue) })]}
            selected={chosen.length ? [String(chosen.length), tr("money.revenue_sum", { revenue: formatMoney(chosen.reduce((n, r) => n + r.revenue, 0)) })] : null}
            actions={
              <IconButton label={tr("common.clear_selection")} onClick={() => setSelected(new Set())}>
                <Icon name="close" size={16} strokeWidth={2} />
              </IconButton>
            }
          />
        )
      }
      error={error}
      onRetry={() => setTick((x) => x + 1)}
      loading={list === null}
      loadingLabel={tr("money.shifts_loading")}
      empty={rows.length === 0}
      filtered={Boolean(search.trim()) || chips.length > 0}
      emptyText={tr("money.no_shifts_yet")}
      onClear={() => {
        setSearch("");
        setMonth("");
      }}
      after={
        share && (
          <PrintExport
            session={session}
            storeName={storeName}
            title={tr("money.shifts")}
            subtitle={subtitle}
            forms={[
              listForm({
                title: tr("money.shifts"),
                subtitle,
                selected: chosen.length > 0,
                fileName: tr("money.shifts_file", { today: dmy(todayIso()) }),
                table: {
                  ...sheet(sheetRows),
                  total: shown.map((c, i) => totals[c.key] ?? (i === 0 ? tr("kit.total") : "")),
                },
              }),
            ]}
            onError={setError}
            onClose={() => setShare(false)}
          />
        )
      }
    >
      <DataTable
        caption={tr("money.shifts")}
        columns={columns}
        rows={pageRows}
        rowKey={(s) => s.id}
        rowLabel={(s) => tr("common.shift_no", { shift: noText(s.number) })}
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
        footer={<Pager page={page} pageSize={view.perPage} total={rows.length} unit={plural(rows.length, SHIFTS)} onPage={setPage} />}
        onRowClick={(s) => {
          window.location.hash = `#/money/shifts/${s.id}`;
        }}
      />
    </ListScreen>
  );
}
