import { useEffect, useState } from "react";
import { Banner, Button, DataTable, DocSection, FilterField, FilterPanel, FoundLine, Icon, IconButton, ListScreen, PayLayout, PaySlip, PickList, TimesheetGrid, Toast, filtersDiffer, fold, formatMoney, plural, sortRows } from "@retail/ui-kit";
import { api, RequestError, type Me, type PayEntry, type Timesheet, type TimesheetRow } from "../../api/client";
import { ActionConfirm } from "../../app/security";
import { useLink } from "../../api/link";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { useListState } from "../../app/listState";
import { tr, trForms } from "../../i18n";
import { monthChoices, monthTitle } from "../money/months";
import { PrintExport, listForm } from "../print/PrintExport";
import { DayPanel } from "./DayPanel";
import { PayPanel } from "./PayPanel";
import { checkText, entryBasis, entryTitle, gridRow, gridSheet, lineText, monthDays, schemeText } from "./payModel";

interface Filters {
  /** Пусто — текущий месяц. */
  month: string;
  role: string;
}
const DEFAULTS: Filters = { month: "", role: "" };
const FORMS: [string, string, string] = trForms("staff.forms");

export const COLUMNS: ListColumn<TimesheetRow>[] = [
  { key: "name", title: tr("common.employee"), sortValue: (r) => r.name, text: (r) => r.name },
  { key: "role", title: tr("common.role"), off: true, sortValue: (r) => r.role_name, text: (r) => r.role_name },
  { key: "scheme", title: tr("pay.scheme_col"), wrap: true, text: (r) => schemeText(r.scheme) },
  { key: "carry", title: tr("pay.carry"), align: "right", off: true, sortValue: (r) => r.carry, text: (r) => formatMoney(r.carry), cell: (r) => r.carry / 100 },
  { key: "accrued", title: tr("pay.accrued"), align: "right", sortValue: (r) => r.accrued, text: (r) => formatMoney(r.accrued), cell: (r) => r.accrued / 100 },
  { key: "paid", title: tr("pay.paid"), align: "right", sortValue: (r) => r.paid, text: (r) => formatMoney(r.paid), cell: (r) => r.paid / 100 },
  { key: "due", title: tr("pay.due"), align: "right", sortValue: (r) => r.due, text: (r) => formatMoney(r.due), render: (r) => <b>{formatMoney(r.due)}</b>, cell: (r) => r.due / 100 },
];

/**
 * «Персонал › Табель и зарплата» (макет Timesheet, ТЗ §9.7; ADR-0070): часы по дням, начисления, расчёт сотрудника,
 * выплата и закрытие месяца. Все суммы считает сервер. Продавец видит только себя.
 */
export function TimesheetScreen({ session, me, onLock }: { session: string; me: Me; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<Filters>("staff.timesheet", DEFAULTS);
  const [draft, setDraft] = useState(filters);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Timesheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null);
  const [cell, setCell] = useState<{ user: string; day: string } | null>(null);
  const [paying, setPaying] = useState(false);
  const [drop, setDrop] = useState<PayEntry | null>(null);
  const [ask, setAsk] = useState<"close" | "reopen" | null>(null);
  const [share, setShare] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api
      .timesheet(session, filters.month)
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!live) return;
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setError(e instanceof Error ? e.message : tr("pay.load_failed"));
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, filters.month, tick]);

  const { columns, view, menu, sheet } = useListColumns("staff.payroll", COLUMNS);
  const canPay = me.permissions.includes("staff.payroll.pay");
  const all = data?.rows ?? [];
  const q = fold(search.trim());
  const rows = sortRows(
    all.filter((r) => (!q || fold(r.name).includes(q)) && (!filters.role || r.role_id === filters.role)),
    columns,
    sort,
  );
  const selected = rows.find((r) => r.user_id === chosen) ?? rows[0];
  const current = data?.today.slice(0, 7) ?? "";
  const month = data?.month ?? filters.month;
  const title = month ? monthTitle(month) : "";
  const roles = [...new Map(all.map((r) => [r.role_id, r.role_name]))];
  const total = (f: "accrued" | "paid" | "due") => formatMoney(rows.reduce((n, r) => n + r[f], 0));
  const totals = tr("pay.totals", { accrued: total("accrued"), paid: total("paid"), due: total("due") });
  const days = data ? monthDays(data.month, data.today) : [];
  const done = (text: string) => {
    setCell(null);
    setPaying(false);
    setDrop(null);
    setToast(text);
    setTick((t) => t + 1);
  };
  const closing = ask === "close" ? data?.can_close : data?.can_reopen;
  const toCheck = checkText(rows);
  const unchecked = ask === "close" && data?.can_close_check ? tr("pay.close_unchecked", { count: data.can_close_check }) : "";
  const person = all.find((r) => r.user_id === cell?.user);
  const chips = [
    ...(filters.month ? [{ key: "month", label: monthTitle(filters.month), onRemove: () => setFilters({ ...filters, month: "" }) }] : []),
    ...(filters.role ? [{ key: "role", label: roles.find(([id]) => id === filters.role)?.[1] ?? tr("common.role"), onRemove: () => setFilters({ ...filters, role: "" }) }] : []),
  ];

  return (
    <ListScreen
      offline={link.offline}
      lead={tr("pay.lead")}
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("pay.search"),
        filterCount: chips.length,
        filtersOpen: open,
        onToggleFilters: () => {
          setDraft(filters);
          setOpen(!open);
        },
        columns: null,
        onShare: () => setShare(true),
      }}
      filters={
        open && (
          <FilterPanel
            onReset={() => setDraft(DEFAULTS)}
            canReset={filtersDiffer(draft, DEFAULTS)}
            onShow={() => {
              setFilters(draft);
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
            showLabel={tr("common.show")}
          >
            <FilterField label={tr("pay.month")}>
              {(id) => <PickList id={id} label={tr("pay.month")} value={draft.month || current} options={monthChoices(current, 23)} onChange={(v) => setDraft({ ...draft, month: v === current ? "" : v })} />}
            </FilterField>
            <FilterField label={tr("common.role")}>
              {(id) => <PickList id={id} label={tr("common.role")} value={draft.role} options={[["", tr("kit.all")], ...roles]} onChange={(v) => setDraft({ ...draft, role: v })} />}
            </FilterField>
          </FilterPanel>
        )
      }
      chips={chips}
      found={data && <FoundLine filtered={chips.length > 0 || q !== ""} count={`${rows.length} ${plural(rows.length, FORMS)}`} rest={[title.toLowerCase()]} />}
      error={error}
      onRetry={() => setTick((t) => t + 1)}
      loading={data === null}
      loadingLabel={tr("pay.loading")}
      empty={rows.length === 0}
      filtered={filters.role !== "" || q !== ""}
      emptyText={tr("staff.none_yet")}
      onClear={() => {
        setSearch("");
        setFilters({ ...filters, role: "" });
      }}
      after={
        <>
          {cell && person && <DayPanel key={`${cell.user}${cell.day}`} session={session} user={cell.user} name={person.name} day={cell.day} canFix={canPay} check={person.days.find((d) => d.date === cell.day && d.check)?.minutes ?? null} onSaved={done} onClose={() => setCell(null)} onLock={onLock} />}
          {paying && selected && (
            <PayPanel
              session={session}
              rows={all}
              user={selected.user_id}
              month={month}
              current={current}
              me={me.display_name}
              onSaved={(user, text) => {
                setChosen(user);
                done(text);
              }}
              onClose={() => setPaying(false)}
              onLock={onLock}
            />
          )}
          {drop && (
            <ActionConfirm group="payroll"
              title={tr("pay.cancel_question", { entry: entryTitle(drop), sum: formatMoney(Math.abs(drop.amount)) })}
              text={drop.method === "cash" ? tr("pay.cancel_cash_text") : drop.method ? tr("pay.cancel_text") : entryBasis(drop)}
              okLabel={tr("pay.cancel_entry")}
              onConfirm={async (by) => {
                await api.cancelPayEntry(session, drop.id, by);
                done(tr("pay.cancelled"));
              }}
              onClose={() => setDrop(null)}
            />
          )}
          {ask && closing && (
            <ActionConfirm group="payroll"
              title={tr(ask === "close" ? "money.close_question" : "money.reopen_question", { month: monthTitle(closing) })}
              text={[unchecked, tr(ask === "close" ? "pay.close_text" : "pay.reopen_text")].filter(Boolean).join(" ")}
              okLabel={tr(ask === "close" ? "money.close_month" : "money.reopen_month")}
              reasonLabel={ask === "reopen" ? tr("kit.reason") : undefined}
              danger={ask === "reopen"}
              onConfirm={async (by, reason) => {
                const next = await (ask === "close" ? api.closePayroll(session, closing, by) : api.reopenPayroll(session, closing, reason, by));
                setData(next);
                setFilters({ ...filters, month: closing === current ? "" : closing });
                setAsk(null);
                // После закрытия — сразу файл для бухгалтера (макет Timesheet).
                if (ask === "close") setShare(true);
              }}
              onClose={() => setAsk(null)}
            />
          )}
          {share && data && (
            <PrintExport
              session={session}
              storeName={me.store_name}
              title={tr("settings.timesheet_and_pay")}
              subtitle={title}
              forms={[
                {
                  ...listForm({ title: tr("pay.accruals"), subtitle: `${title} · ${totals}`, selected: false, fileName: tr("pay.accruals_file", { month: title }), table: sheet(rows) }),
                  key: "accruals",
                  title: tr("pay.accruals"),
                },
                {
                  ...listForm({ title: tr("pay.timesheet"), subtitle: title, selected: false, fileName: tr("pay.timesheet_file", { month: title }), table: gridSheet(data, rows) }),
                  key: "timesheet",
                  title: tr("pay.timesheet"),
                },
              ]}
              onError={setError}
              onClose={() => setShare(false)}
            />
          )}
          {toast && <Toast message={toast} onDone={() => setToast(null)} />}
        </>
      }
    >
      {toCheck && <Banner kind="warn">{tr(canPay ? "pay.check_hours" : "pay.check_hours_view", { days: toCheck })}</Banner>}
      <TimesheetGrid
        caption={tr("pay.timesheet")}
        nameTitle={tr("common.employee")}
        days={days}
        today={data?.today}
        totals={[tr("pay.shifts_col"), tr("staff.hours")]}
        rows={rows.map((r) => gridRow(r, days))}
        onCell={(user, day) => setCell({ user, day })}
      />
      <p className="uk-card-flds__note">{tr(canPay ? "pay.grid_hint" : "pay.grid_hint_view")}</p>
      <PayLayout
        main={
          <DocSection title={tr("pay.accruals")} label={tr("pay.accruals")} tools={menu}>
            <p className="uk-ds__note">{totals}</p>
            <DataTable
              caption={tr("pay.accruals")}
              columns={columns}
              rows={rows}
              rowKey={(r) => r.user_id}
              rowLabel={(r) => r.name}
              onRowClick={(r) => setChosen(r.user_id)}
              rowTone={(r) => (r.user_id === selected?.user_id ? "active" : undefined)}
              sort={sort}
              onSortChange={setSort}
              order={view.order}
              hidden={view.hidden}
              minWidth={520}
            />
          </DocSection>
        }
        aside={
          selected && (
            <PaySlip
              title={tr("pay.slip_for", { month: title.toLowerCase() })}
              name={selected.name}
              empty={tr("pay.slip_empty")}
              lines={[
                ...(selected.carry ? [{ key: "carry", label: selected.carry > 0 ? tr("pay.debt_before") : tr("pay.overpaid_before"), sum: formatMoney(selected.carry) }] : []),
                ...selected.lines.map((l, i) => ({ key: `${l.kind}${i}`, label: lineText(l), sum: formatMoney(l.amount) })),
                ...selected.entries.map((e) => ({
                  key: e.id,
                  label: [entryTitle(e), entryBasis(e)].join(" · "),
                  sum: formatMoney(e.amount),
                  action: canPay && !e.till ? (
                    <IconButton label={tr("pay.cancel_named", { entry: entryTitle(e) })} onClick={() => setDrop(e)}>
                      <Icon name="close" />
                    </IconButton>
                  ) : undefined,
                })),
              ]}
              total={{ label: tr("pay.due"), sum: formatMoney(selected.due) }}
              actions={
                canPay && (
                  <Button variant="primary" onClick={() => setPaying(true)}>
                    {tr("pay.pay")}
                  </Button>
                )
              }
            />
          )
        }
      />
      {canPay && data?.can_close && (
        <Banner
          kind="info"
          action={
            <Button disabled={link.offline} onClick={() => setAsk("close")}>
              {tr("money.close_month")}
            </Button>
          }
        >
          {tr("pay.can_close", { month: monthTitle(data.can_close) })}
        </Banner>
      )}
      {canPay && data?.can_reopen && data.can_reopen === month && (
        <Banner
          kind="info"
          action={
            <Button disabled={link.offline} onClick={() => setAsk("reopen")}>
              {tr("money.reopen_month")}
            </Button>
          }
        >
          {tr("pay.is_closed", { month: title })}
        </Banner>
      )}
    </ListScreen>
  );
}
