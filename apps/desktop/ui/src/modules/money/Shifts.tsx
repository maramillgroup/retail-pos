import { useEffect, useState } from "react";
import { ColumnsMenu, DataTable, FilterField, FilterPanel, FoundLine, Icon, IconButton, KpiCards, ListScreen, PickList, StatusPill, formatDateTime, formatMoney, plural, sortRows, dmy, todayIso, type Column, type SortState } from "@retail/ui-kit";
import { api, RequestError, type ShiftList, type ShiftRowView } from "../../api/client";
import { useLink } from "../../api/link";
import { PrintExport, listForm } from "../print/PrintExport";
import { useStoredView } from "../stock/receipt/ReceiptDoc";
import { tr, trForms } from "../../i18n";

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

const signedMoney = (n: number) => `${n > 0 ? "+" : "−"}${formatMoney(Math.abs(n))}`;
const hm = (iso: string | null) => (iso ? (formatDateTime(iso).split(", ")[1] ?? "") : "");

/**
 * «Деньги › Касса» (макет Shifts; замечания 274 / 324): плашки «Сейчас», «В кассе наличными», «Смен в месяце», поиск
 * по дате и продавцу, «Фильтры» (Месяц), таблица смен; строка открывает смену (макет ShiftView). Действия с кассой —
 * в «Кассе».
 */
export function Shifts({ session, storeName, onLock }: { session: string; storeName: string; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const months = monthOptions();
  const current = months[0][0];
  const [search, setSearch] = useState("");
  const [month, setMonth] = useState(current);
  const [draft, setDraft] = useState(current);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ShiftList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const [tick, setTick] = useState(0);
  // ⚙ столбцов, сортировка и выбор строк — как в «Товарах» (замечание 370).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<SortState | null>(null);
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
  const rows = list?.rows ?? [];
  const monthName = month ? months.find(([k]) => k === month)?.[1] ?? month : "";
  const chips = month ? [{ key: "month", label: monthName, onRemove: () => setMonth("") }] : [];
  // «№ смены» — первым столбцом; пустое значение везде «—» (замечание 369).
  const columns: Column<ShiftRowView>[] = [
    { key: "no", title: tr("money.shift_number"), sortValue: (s) => s.number, render: (s) => <b>{`№ ${s.number}`}</b> },
    { key: "date", title: tr("common.date"), sortValue: (s) => s.opened_at, render: (s) => formatDateTime(s.opened_at).split(",")[0].slice(0, 5) },
    { key: "open", title: tr("money.opened"), render: (s) => hm(s.opened_at) },
    { key: "close", title: tr("money.closed"), render: (s) => (s.closed_at ? hm(s.closed_at) : <StatusPill kind="ok">{tr("money.is_open")}</StatusPill>) },
    { key: "staff", title: tr("money.sellers"), wrap: true, render: (s) => s.staff.join(", ") || "—" },
    { key: "rev", title: tr("common.revenue"), align: "right", sortValue: (s) => s.revenue, render: (s) => formatMoney(s.revenue) },
    { key: "cash", title: tr("common.cash"), align: "right", sortValue: (s) => s.cash, render: (s) => formatMoney(s.cash) },
    { key: "z", title: tr("money.z_report"), align: "right", render: (s) => (s.z_sum === null ? "—" : formatMoney(s.z_sum)) },
    {
      key: "diff",
      title: tr("common.difference"),
      render: (s) =>
        s.cash_diff === null || s.cash_diff === 0 ? (
          "—"
        ) : (
          <StatusPill kind="warn">{signedMoney(s.cash_diff)}</StatusPill>
        ),
    },
  ];
  const [view, saveView] = useStoredView("money.shifts", columns);
  const chosen = rows.filter((r) => selected.has(r.id));
  const shown = view.order.map((k) => columns.find((c) => c.key === k)).filter((c): c is Column<ShiftRowView> => Boolean(c) && !view.hidden.includes(c?.key ?? ""));
  const sheetRows = sortRows(chosen.length ? chosen : rows, columns, sort);
  const subtitle = chosen.length ? tr("money.shifts_selected") : [tr("common.whole_list", { count: rows.length, count2: plural(rows.length, SHIFTS) }), ...chips.map((c) => c.label)].join(" · ");
  const cellText = (key: string, s: ShiftRowView): string =>
    ({
      no: `№ ${s.number}`,
      date: formatDateTime(s.opened_at).split(",")[0],
      open: hm(s.opened_at),
      close: s.closed_at ? hm(s.closed_at) : tr("money.is_open"),
      staff: s.staff.join(", ") || "—",
      rev: formatMoney(s.revenue),
      cash: formatMoney(s.cash),
      z: s.z_sum === null ? "—" : formatMoney(s.z_sum),
      diff: s.cash_diff ? signedMoney(s.cash_diff) : "—",
    })[key] ?? "";
  const totals: Record<string, string> = {
    rev: formatMoney(sheetRows.reduce((n, s) => n + s.revenue, 0)),
    cash: formatMoney(sheetRows.reduce((n, s) => n + s.cash, 0)),
    z: formatMoney(sheetRows.reduce((n, s) => n + (s.z_sum ?? 0), 0)),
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
                sub: now ? tr("money.since_opened", { openedAt: hm(now.opened_at), closedAt: now.staff.length ? ` · ${now.staff.join(", ")}` : "" }) : tr("money.opens_in_pos"),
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
        columns: (
          <ColumnsMenu
            columns={view.order
              .map((k) => columns.find((c) => c.key === k))
              .filter((c): c is Column<ShiftRowView> => Boolean(c))
              .map((c) => ({ key: c.key, title: c.title, locked: c.key === "no" }))}
            order={view.order}
            hidden={view.hidden}
            onChange={(n) => saveView({ order: n.order, hidden: n.hidden, perPage: view.perPage })}
            onReset={() => saveView(null)}
          />
        ),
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
            filtered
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
                  head: shown.map((c) => c.title),
                  rows: sheetRows.map((s) => shown.map((c) => cellText(c.key, s))),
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
        rows={rows}
        rowKey={(s) => s.id}
        rowLabel={(s) => tr("common.shift_no", { shift: s.number })}
        order={view.order}
        hidden={view.hidden}
        sort={sort}
        onSortChange={setSort}
        selected={selected}
        onSelect={setSelected}
        onRowClick={(s) => {
          window.location.hash = `#/money/shifts/${s.id}`;
        }}
      />
    </ListScreen>
  );
}
