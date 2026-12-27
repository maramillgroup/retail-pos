import { useEffect, useState } from "react";
import { Banner, Button, DataTable, FoundLine, Icon, IconButton, KpiCards, ListScreen, Pager, PlusButton, dmy, formatMoney, plural, sortRows, todayIso, periodDates } from "@retail/ui-kit";
import { api, RequestError, type ExpenseDue, type ExpenseList, type ExpenseRow } from "../../api/client";
import { useLink } from "../../api/link";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { useAnswered, useKeptCard, useListState } from "../../app/listState";
import { useFilters } from "../../app/filters";
import { noText } from "../../app/docNumber";
import { PrintExport, listForm } from "../print/PrintExport";
import { hashParam, stockHref } from "../stock/kinds";
import { tr, trForms } from "../../i18n";
import { ExpensePanel } from "./ExpensePanel";
import { METHODS, methodText } from "./methods";
import { monthTitle } from "./months";

interface Filters {
  period: string;
  /** Месяц, в расходы которого входит, — по ссылке из «Прибыли». */
  month: string;
  category: string;
  method: string;
}

const LIST = "money.expenses";
const NONE: Filters = { period: "", month: "", category: "", method: "" };
const EXPENSES: [string, string, string] = trForms("money.expense_forms");
const SOURCES: Record<string, string> = {
  manual: tr("money.source_manual"),
  payroll: tr("money.source_payroll"),
  cash_out: tr("money.source_cash_out"),
  writeoff: tr("common.writeoff"),
  inventory: tr("common.inventory"),
};
/** Сумма расхода — с минусом (макет Money). */
const spent = (n: number) => formatMoney(-n);
const own = (r: ExpenseRow) => r.source === "manual" || r.source === "payroll";

function toQuery({ period, ...rest }: Filters, q: string) {
  return { ...rest, ...periodDates(period, todayIso()), q: q.trim() };
}

function sourceHref(r: ExpenseRow): string {
  if (r.source === "cash_out") return `#/money/shifts/${r.source_id ?? ""}`;
  return stockHref(r.source === "inventory" ? "inventory" : "writeoffs", r.source_id ?? undefined);
}

function documentText(r: ExpenseRow): string {
  if (r.receipt) return tr("money.receipt_no", { number: noText(r.receipt.number) });
  if (r.source_number === null) return "—";
  if (r.source === "cash_out") return tr("common.shift_no", { shift: noText(r.source_number) });
  return `${SOURCES[r.source] ?? ""} № ${noText(r.source_number)}`;
}

/**
 * «Деньги › Расходы» (макет Money, ТЗ §9.5; ADR-0067): записанные расходы, изъятия из кассы под статью и списания одним
 * списком; «Ежемесячный расход» — повторяющиеся расходы; строка открывает расход или документ, где он создан.
 */
export function Expenses({ session, storeName, hash, onLock }: { session: string; storeName: string; hash: string; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const today = todayIso();
  const [linked] = useState(() => {
    const [month, category] = [hashParam(hash, "month") ?? "", hashParam(hash, "category") ?? ""];
    return month || category ? { month, category } : null;
  });
  const { filters, setFilters, clearFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, NONE, linked);
  const [page, setPage] = useState(0);
  const [list, setList] = useState<ExpenseList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const [tick, setTick] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [panel, setPanel] = useState<{ id: string } | { due: ExpenseDue } | "new" | null>(null);
  useKeptCard(LIST, panel && panel !== "new" && "id" in panel ? panel.id : null, list?.rows, (r) => r.id, (r) => setPanel({ id: r.id }));
  const reload = () => setTick((x) => x + 1);
  const failed = (e: unknown) => {
    if (e instanceof RequestError && e.status === 401) return onLock(null);
    setError(e instanceof RequestError ? e.message : tr("money.expenses_load_failed"));
  };
  const { stale, answered } = useAnswered(filters, search);
  useEffect(() => {
    setPage(0);
  }, [filters, search]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api
        .expenses(session, toQuery(filters, search))
        .then((r) => {
          if (!live) return;
          setList(r);
          answered();
          setError(null);
        })
        .catch((e: unknown) => live && failed(e));
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, filters, search, tick, answered]);

  const known: ListColumn<ExpenseRow>[] = [
    { key: "date", title: tr("common.date"), sortValue: (r) => r.date, text: (r) => dmy(r.date) },
    { key: "category", title: tr("money.category"), sortValue: (r) => r.category, text: (r) => r.category, render: (r) => <b>{r.category}</b> },
    { key: "comment", title: tr("common.comment"), wrap: true, text: (r) => r.comment ?? "—" },
    { key: "method", hideBelow: 760, title: tr("common.payment"), sortValue: (r) => methodText(r.method), text: (r) => methodText(r.method) },
    { key: "sum", title: tr("kit.sum"), align: "right", sortValue: (r) => r.amount, text: (r) => spent(r.amount), render: (r) => <b>{spent(r.amount)}</b> },
    { key: "month", off: true, title: tr("money.for_month"), sortValue: (r) => r.month, text: (r) => monthTitle(r.month) },
    { key: "supplier", off: true, title: tr("common.supplier"), sortValue: (r) => r.receipt?.supplier ?? "", text: (r) => r.receipt?.supplier ?? "—" },
    { key: "source", off: true, title: tr("money.source"), sortValue: (r) => SOURCES[r.source] ?? "", text: (r) => SOURCES[r.source] ?? "—" },
    { key: "document", off: true, title: tr("money.document"), text: documentText },
    { key: "author", off: true, title: tr("money.author"), sortValue: (r) => r.author ?? "", text: (r) => r.author ?? "—" },
  ];
  const { columns, view, saveView, shown, menu, sheet } = useListColumns(LIST, known, () => setPage(0));
  const rows = sortRows(list?.rows ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((r) => selected.has(r.id));
  const sheetRows = chosen.length ? chosen : rows;
  const sum = (of: ExpenseRow[]) => of.reduce((n, r) => n + r.amount, 0);
  const count = (n: number) => `${n} ${plural(n, EXPENSES)}`;
  const bar = useFilters<Filters>({
    filters,
    setFilters,
    clear: clearFilters,
    none: NONE,
    forms: EXPENSES,
    count: list && rows.length,
    countOf: async (f) => (await api.expenses(session, toQuery(f, search))).rows.length,
    defs: [
      { key: "period", label: tr("common.period"), at: "period", type: "period" },
      // Месяц, в расходы которого входит, — только по ссылке из «Прибыли».
      { key: "month", label: tr("money.for_month"), at: "period", type: "own", text: (f) => (f.month ? monthTitle(f.month) : ""), none: { month: "" } },
      { key: "category", label: tr("money.category"), at: "kind", type: "many", options: (list?.categories ?? []).map((c) => [c.id, c.name]) },
      { key: "method", label: tr("money.paid_from"), at: "money", type: "many", options: METHODS },
    ],
  });
  const filtered = Boolean(search.trim()) || bar.on;
  const subtitle = chosen.length ? tr("money.expenses_selected") : [tr("common.whole_list", { count: rows.length, count2: plural(rows.length, EXPENSES) }), ...bar.chips.map((c) => c.label)].join(" · ");
  return (
    <ListScreen
      offline={link.offline}
      lead={tr("money.expenses_lead")}
      notice={
        list && (
          <>
            <KpiCards
              label={tr("common.money")}
              items={[
                { label: tr("money.cash_in_till"), value: list.cash_now === null ? "—" : formatMoney(list.cash_now), sub: list.cash_now === null ? tr("money.shift_is_closed") : tr("money.by_program_data") },
                { label: tr("money.month_expenses"), value: formatMoney(list.month_expenses), sub: monthTitle(list.month) },
                ...(list.month_profit === null ? [] : [{ label: tr("money.net"), value: formatMoney(list.month_profit), sub: monthTitle(list.month) }]),
              ]}
            />
            {list.due.map((d) => (
              <Banner
                key={`${d.plan_id} ${d.month}`}
                kind="warn"
                action={
                  <>
                    <Button variant="primary" onClick={() => setPanel({ due: d })}>
                      {tr("money.due_add")}
                    </Button>
                    <Button onClick={() => void api.skipExpense(session, { plan_id: d.plan_id, month: d.month }).then(reload, failed)}>{tr("money.due_skip")}</Button>
                    <Button variant="text" onClick={() => void api.stopExpense(session, d.plan_id).then(reload, failed)}>
                      {tr("money.due_stop")}
                    </Button>
                  </>
                }
              >
                {tr("money.due_text", { category: d.category, month: monthTitle(d.month), sum: formatMoney(d.amount) })}
              </Banner>
            ))}
          </>
        )
      }
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("money.expense_search"),
        ...bar.toolbar,
        columns: menu,
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
        plus: <PlusButton label={tr("money.new_expense")} items={[{ label: tr("money.new_expense"), onClick: () => setPanel("new") }]} />,
      }}
      filters={bar.panel}
      chips={bar.chips}
      found={
        list && (
          <FoundLine
            filtered={filtered}
            count={count(rows.length)}
            rest={[
              tr("money.expenses_sum", { sum: formatMoney(list.total) }),
              ...(list.to_cost ? [tr("money.to_cost_sum", { sum: formatMoney(list.to_cost) })] : []),
              ...(list.writeoffs ? [tr("money.writeoffs_sum", { sum: formatMoney(list.writeoffs) })] : []),
            ]}
            selected={chosen.length ? [String(chosen.length), formatMoney(sum(chosen))] : null}
            actions={
              <IconButton label={tr("common.clear_selection")} onClick={() => setSelected(new Set())}>
                <Icon name="close" size={16} strokeWidth={2} />
              </IconButton>
            }
          />
        )
      }
      error={error}
      onRetry={reload}
      loading={list === null}
      stale={stale}
      loadingLabel={tr("money.expenses_loading")}
      empty={rows.length === 0}
      filtered={filtered}
      emptyText={tr("money.no_expenses_yet")}
      onClear={() => {
        setSearch("");
        clearFilters();
      }}
      after={
        <>
          {share && (
            <PrintExport
              session={session}
              storeName={storeName}
              title={tr("money.expenses")}
              subtitle={subtitle}
              forms={[
                listForm({
                  title: tr("money.expenses"),
                  subtitle,
                  selected: chosen.length > 0,
                  fileName: tr("money.expenses_file", { today: dmy(today) }),
                  table: { ...sheet(sheetRows), total: shown.map((c, i) => (c.key === "sum" ? spent(sum(sheetRows)) : i === 0 ? tr("kit.total") : "")) },
                }),
              ]}
              onError={setError}
              onClose={() => setShare(false)}
            />
          )}
          {panel && list && (
            <ExpensePanel
              session={session}
              id={panel !== "new" && "id" in panel ? panel.id : null}
              due={panel !== "new" && "due" in panel ? panel.due : null}
              categories={list.categories}
              onCategories={(categories) => setList({ ...list, categories })}
              onLock={onLock}
              onClose={() => setPanel(null)}
              onSaved={(stay) => {
                if (!stay) setPanel(null);
                reload();
              }}
            />
          )}
        </>
      }
    >
      <DataTable
        caption={tr("money.expenses")}
        columns={columns}
        rows={pageRows}
        rowKey={(r) => r.id}
        rowLabel={(r) => `${r.category}, ${dmy(r.date)}`}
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
        footer={<Pager page={page} pageSize={view.perPage} total={rows.length} unit={plural(rows.length, EXPENSES)} onPage={setPage} />}
        onRowClick={(r) => {
          if (own(r)) setPanel({ id: r.id });
          else window.location.hash = sourceHref(r);
        }}
      />
    </ListScreen>
  );
}
