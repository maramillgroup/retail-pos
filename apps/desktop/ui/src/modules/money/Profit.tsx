import { useEffect, useState } from "react";
import { ActionRow, Banner, Button, DataTable, FilterField, FilterPanel, FoundLine, KpiCards, ListScreen, PeriodPick, PickList, filtersDiffer, fold, formatMoney, formatPercentBp, monthOf, signedPercentBp, todayIso, usePhone, type Column } from "@retail/ui-kit";
import { api, RequestError, type ProfitReport } from "../../api/client";
import { ActionConfirm } from "../../app/security";
import { useLink } from "../../api/link";
import { useListState } from "../../app/listState";
import { PrintExport, listForm } from "../print/PrintExport";
import { tr } from "../../i18n";
import { monthTitle } from "./months";
import { profitLines, profitPeriod, profitTerms, type ProfitLine } from "./profitModel";

interface Filters {
  /** Пусто — текущий месяц; `quarter`, `year`, «ГГГГ-ММ», срок («7») или свои даты «от..до» (замечание 1419). */
  period: string;
  compare: string;
}
const DEFAULTS: Filters = { period: "", compare: "prev2" };
const COMPARE: [string, string][] = [
  ["prev2", tr("money.compare_prev2")],
  ["year_ago", tr("money.compare_year_ago")],
  ["none", tr("money.compare_none")],
];

/**
 * «Финансы › Прибыль» (макет Profit, ТЗ §7.4, §9.5; ADR-0067): показатели месяца, таблица статей по месяцам, закрытие
 * месяца. Все суммы считает сервер; строка ведёт туда, из чего она сложилась.
 */
/** Зарплату месяца не закрыли или не выплатили: после закрытия выплата уйдёт в расходы другого месяца (замечание 710). */
const payrollNote = (left: string | null, month: string) => (left === null ? "" : tr(left === "open" ? "money.close_payroll_open" : "money.close_payroll_unpaid", { month }));

export function Profit({ session, storeName, canClose, onLock }: { session: string; storeName: string; canClose: boolean; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const { filters, setFilters, search, setSearch } = useListState<Filters>("money.profit", DEFAULTS);
  const [draft, setDraft] = useState(filters);
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<ProfitReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const [ask, setAsk] = useState<"close" | "reopen" | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    api
      .profit(session, profitPeriod(filters.period).ask, filters.compare)
      .then((r) => {
        if (!live) return;
        setReport(r);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!live) return;
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setError(e instanceof RequestError ? e.message : tr("money.profit_load_failed"));
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, filters, tick]);

  const today = todayIso();
  const current = today.slice(0, 7);
  const { month: one, text: period } = profitPeriod(filters.period, today);
  // Свои даты: до валовой прибыли, без расходов (ADR-0133).
  const partial = report?.partial ?? false;
  const months = report?.months ?? [];
  // Телефон прячет прочерки, поэтому нулевая сумма — «0 ₸», а не пустое место (замечание 1411).
  const phone = usePhone();
  const q = fold(search.trim());
  const lines = profitLines(months, one, phone ? formatMoney(0) : undefined, partial).filter((l) => !q || fold(l.title).includes(q));
  const total = report?.total;
  const columns: Column<ProfitLine>[] = [
    { key: "title", title: tr("money.category"), render: (l) => (l.strong ? <b>{l.title}</b> : l.title) },
    ...months.map((m, i) => ({
      key: m.month,
      title: !m.month ? period : m.closed_at ? tr("money.month_closed_col", { month: monthTitle(m.month) }) : monthTitle(m.month),
      align: "right" as const,
      render: (l: ProfitLine) => (l.strong ? <b>{l.texts[i]}</b> : l.texts[i]),
    })),
  ];
  const pick = {
    label: tr("common.period"),
    value: draft.period,
    today,
    terms: profitTerms(current),
    onChange: (v: string) => {
      const m = monthOf(v);
      setDraft({ ...draft, period: m === current ? "" : m });
    },
  };
  const ofRevenue = (bp: number | null) => (bp === null ? undefined : tr("money.of_revenue", { percent: formatPercentBp(bp) }));
  const closing = ask === "close" ? report?.can_close : report?.can_reopen;
  const subtitle = tr("money.profit_found", { period });
  return (
    <ListScreen
      offline={link.offline}
      lead={tr("money.profit_lead")}
      notice={
        total && (
          <>
            <KpiCards
              label={tr("money.profit_and_loss")}
              items={[
                {
                  label: tr("common.revenue"),
                  value: formatMoney(total.revenue),
                  sub: report.revenue_change_bp === null ? undefined : tr("money.to_prev_month", { percent: signedPercentBp(report.revenue_change_bp) }),
                },
                { label: tr("money.gross"), value: formatMoney(total.gross), sub: ofRevenue(total.gross_margin_bp) },
                ...(partial
                  ? [{ label: tr("money.writeoffs"), value: formatMoney(total.writeoffs) }]
                  : [
                      { label: tr("money.expenses_and_writeoffs"), value: formatMoney(total.expenses_total + total.writeoffs) },
                      { label: tr("money.net"), value: formatMoney(total.net), sub: ofRevenue(total.net_margin_bp) },
                    ]),
              ]}
            />
            {partial && <Banner kind="info">{tr("money.profit_partial")}</Banner>}
            {phone && canClose && report.can_close && (
              <div className="uk-monthend">
                <h2>{tr("money.before_close", { month: monthTitle(report.can_close) })}</h2>
                {report.close_payroll !== null && (
                  <a href={`#/staff/timesheet?month=${report.can_close}`}>
                    <span>{payrollNote(report.close_payroll, monthTitle(report.can_close))}</span>
                    <b>{tr("money.open_payroll")}</b>
                  </a>
                )}
                <ActionRow icon="check" disabled={link.offline} onClick={() => setAsk("close")}>
                  {tr("money.close_month")}
                </ActionRow>
              </div>
            )}
            {phone && canClose && report.can_reopen && one === report.can_reopen && (
              <div className="uk-monthend">
                <h2>{tr("money.is_closed", { month: monthTitle(report.can_reopen) })}</h2>
                <ActionRow icon="undo" disabled={link.offline} onClick={() => setAsk("reopen")}>
                  {tr("money.reopen_month")}
                </ActionRow>
              </div>
            )}
            {!phone && canClose && report.can_close && (
              <Banner
                kind="info"
                action={
                  <Button disabled={link.offline} onClick={() => setAsk("close")}>
                    {tr("money.close_month")}
                  </Button>
                }
              >
                {tr("money.can_close", { month: monthTitle(report.can_close) })}
              </Banner>
            )}
            {!phone && canClose && report.can_reopen && one === report.can_reopen && (
              <Banner
                kind="info"
                action={
                  <Button disabled={link.offline} onClick={() => setAsk("reopen")}>
                    {tr("money.reopen_month")}
                  </Button>
                }
              >
                {tr("money.is_closed", { month: monthTitle(report.can_reopen) })}
              </Banner>
            )}
          </>
        )
      }
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("money.profit_search"),
        filterCount: filtersDiffer(filters, DEFAULTS) ? 1 : 0,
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
            columns={3}
            onReset={() => setDraft(DEFAULTS)}
            canReset={filtersDiffer(draft, DEFAULTS)}
            onShow={() => {
              setFilters(draft);
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
            showLabel={tr("common.show")}
          >
            {phone ? (
              <phone.Period {...pick} />
            ) : (
              <FilterField label={pick.label}>{(id) => <PeriodPick id={id} {...pick} />}</FilterField>
            )}
            <FilterField label={tr("money.compare_with")}>
              {(id) => (
                <PickList
                  id={id}
                  label={tr("money.compare_with")}
                  value={draft.compare}
                  options={COMPARE}
                  disabled={profitPeriod(draft.period, today).month === null}
                  onChange={(v) => setDraft({ ...draft, compare: v })}
                />
              )}
            </FilterField>
          </FilterPanel>
        )
      }
      found={total && <FoundLine label={period} count={partial ? tr("money.gross_is", { sum: formatMoney(total.gross) }) : tr("money.net_is", { sum: formatMoney(total.net) })} rest={[ofRevenue(partial ? total.gross_margin_bp : total.net_margin_bp) ?? ""].filter(Boolean)} />}
      error={error}
      onRetry={() => setTick((x) => x + 1)}
      loading={report === null}
      loadingLabel={tr("money.profit_loading")}
      empty={lines.length === 0}
      filtered={Boolean(q)}
      emptyText={tr("money.profit_empty")}
      onClear={() => setSearch("")}
      after={
        <>
          {share && (
            <PrintExport
              session={session}
              storeName={storeName}
              title={tr("money.profit_and_loss")}
              subtitle={subtitle}
              forms={[
                listForm({
                  title: tr("money.profit_and_loss"),
                  subtitle,
                  selected: false,
                  fileName: tr("money.profit_file", { period }),
                  table: { head: columns.map((c) => c.title), rows: lines.map((l) => [l.title, ...l.texts]) },
                }),
              ]}
              onError={setError}
              onClose={() => setShare(false)}
            />
          )}
          {ask && closing && (
            <ActionConfirm group="month"
              title={tr(ask === "close" ? "money.close_question" : "money.reopen_question", { month: monthTitle(closing) })}
              text={ask === "close" ? [payrollNote(report?.close_payroll ?? null, monthTitle(closing)), tr("money.close_text", { month: monthTitle(closing) })].filter(Boolean).join(" ") : tr("money.reopen_text", { month: monthTitle(closing) })}
              okLabel={tr(ask === "close" ? "money.close_month" : "money.reopen_month")}
              reasonLabel={ask === "reopen" ? tr("kit.reason") : undefined}
              danger={ask === "reopen"}
              onConfirm={async (by, reason) => {
                await (ask === "close" ? api.closeMonth(session, closing, by) : api.reopenMonth(session, closing, reason, by));
                setAsk(null);
                setFilters({ ...filters, period: closing });
                setTick((x) => x + 1);
              }}
              onClose={() => setAsk(null)}
            />
          )}
        </>
      }
    >
      <DataTable caption={tr("money.profit_and_loss")} columns={columns} rows={lines} rowKey={(l) => l.key} rowHref={(l) => l.href} rowLabel={(l) => l.title} />
      <Banner kind="info">{tr("money.profit_note")}</Banner>
    </ListScreen>
  );
}
