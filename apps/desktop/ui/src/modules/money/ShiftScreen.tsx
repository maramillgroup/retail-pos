import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  CardScreen,
  CheckReceipt,
  DataTable,
  Dialog,
  DocActions,
  DocHeader,
  DocSection,
  DocTotals,
  MoneyInput,
  Skeleton,
  StatusPill,
  TextField,
  formatDateTime,
  formatMoney,
  moneyRules,
  parseMoneyField,
  plural,
  dmy,
  todayIso,
  usePhone,
  useNumbers,
  type Column,
} from "@retail/ui-kit";
import { api, RequestError, type CashMove, type CheckSummary, type ShiftDetail } from "../../api/client";
import { useCrumbs } from "../../app/crumbs";
import { noText } from "../../app/docNumber";
import { prefs } from "../../app/prefs";
import { useReceiptLook } from "../pos/receiptLook";
import { hhmm } from "../pos/time";
import { PrintExport } from "../print/PrintExport";
import { tr, trForms } from "../../i18n";

const CHECKS: [string, string, string] = trForms("common.check_forms");

/**
 * Смена (макет ShiftView): шапка, «Открыла / Закрыла», итоги плашками, «Наличные за смену», «Чеки смены». Сюда ведёт
 * уведомление «Смена закрыта с расхождением» (ADR-0046) и строка списка «Финансы › Касса» (замечания 274 / 324).
 */
export function ShiftScreen({ session, storeName, id, checks, onLock }: { session: string; storeName: string; id: string; /** Есть право на чеки: строка чека открывает его. */ checks: boolean; onLock: (reason: string | null) => void }) {
  const [d, setD] = useState<ShiftDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);
  const [look] = useReceiptLook(session);
  const phone = usePhone() !== null;
  const [zOpen, setZOpen] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setD(null);
    api
      .shiftDetail(session, id)
      .then(setD)
      .catch((e: unknown) => {
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setError(e instanceof RequestError ? (e.status === 404 ? tr("money.shift_not_found") : e.message) : tr("money.shift_load_failed"));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, id, tick]);
  const r = d?.report;
  useCrumbs([{ label: tr("common.money") }, { label: r ? tr("common.shift_no", { shift: noText(r.shift.number) }) : tr("common.shift") }]);
  if (error) return <Banner kind="error">{error}</Banner>;
  if (!d || !r) return <Skeleton />;
  const s = r.shift;
  const noZ = s.status === "closed" && r.z_sum === null;
  const day = formatDateTime(s.opened_at).split(",")[0];
  // Не в день открытия смены — с датой (замечание 418).
  const hm = (iso: string | null) => (iso ? hhmm(iso, new Date(s.opened_at)) : "");
  const cashCols: Column<CashMove>[] = [
    { key: "at", title: tr("common.time"), render: (m) => (m.to ? `${hm(m.at)}–${hm(m.to)}` : hm(m.at)) },
    { key: "what", title: tr("money.what"), render: (m) => m.what },
    { key: "who", title: tr("common.employee"), render: (m) => m.who || "—" },
    { key: "why", title: tr("kit.reason"), wrap: true, render: (m) => m.reason || "—" },
    { key: "sum", title: tr("kit.sum"), align: "right", render: (m) => (m.amount > 0 && !m.balance ? `+${formatMoney(m.amount)}` : formatMoney(m.amount)) },
  ];
  const checkCols: Column<CheckSummary>[] = [
    { key: "at", title: tr("common.time"), render: (c) => hm(c.at) },
    { key: "no", title: tr("kit.check"), render: (c) => `№ ${noText(c.number)}${c.kind === "return" ? tr("common.return_suffix") : ""}` },
    { key: "kind", title: tr("common.kind"), render: (c) => (c.kind === "return" ? tr("common.return") : tr("common.sale")) },
    { key: "seller", title: tr("common.seller"), render: (c) => c.seller ?? "—" },
    { key: "pay", title: tr("common.payment"), render: (c) => ({ cash: tr("common.cash"), card: tr("common.card"), mixed: tr("common.mixed") })[c.pay] ?? "—" },
    { key: "sum", title: tr("kit.sum"), align: "right", render: (c) => (c.kind === "return" ? `−${formatMoney(c.total)}` : formatMoney(c.total)) },
  ];
  const returns = d.checks.filter((c) => c.kind === "return").length;
  const diff = r.cash_diff;
  const diffText = diff === null ? "—" : diff === 0 ? tr("common.matches") : diff < 0 ? tr("money.shortage_sum", { diff: formatMoney(-diff) }) : tr("money.surplus_sum", { diff: formatMoney(diff) });
  const totals = [
    { label: tr("common.sales"), value: `${formatMoney(s.sales_total)} · ${s.sales_count} ${plural(s.sales_count, CHECKS)}` },
    { label: tr("common.returns"), value: `${s.returns_total > 0 ? "−" : ""}${formatMoney(s.returns_total)} · ${returns} ${plural(returns, CHECKS)}` },
    { label: tr("common.revenue"), value: formatMoney(r.revenue) },
    { label: tr("common.in_cash"), value: formatMoney(r.sales_cash - r.returns_cash) },
    { label: tr("common.by_card"), value: formatMoney(r.sales_card - r.returns_card) },
    { label: tr("common.difference"), value: diffText },
  ];
  const title = tr("money.shift_title_day", { s: noText(s.number), day });
  const times = tr("money.since_opened", { openedAt: hm(s.opened_at), closedAt: d.closed_at ? tr("money.until_closed", { closedAt: hm(d.closed_at) }) : "" });
  const tape = (heading: string, rows: [string, string][]) => (
    <CheckReceipt tape={prefs.receiptTape()} logo={look?.logo} size={look?.size} store={storeName} title={heading} meta={[title, times]} lines={[]} totals={rows} />
  );
  // Сколько осталось в кассе и сколько забрали; вместе — посчитанная сумма (замечание 427).
  const left: [string, string][] =
    d.cash_next === null || d.cash_taken === null
      ? []
      : [
          [tr("money.left_for_change"), formatMoney(d.cash_next)],
          [tr("money.taken_at_close"), `${formatMoney(d.cash_taken)}${d.closed_by ? ` · ${d.closed_by}` : ""}`],
        ];
  // Поля закрытия — только у закрытой смены, причина — только когда касса не сошлась (замечание 524).
  const closed = s.status === "closed";
  const atClose: [string, string][] = [
    [tr("money.counted_at_close"), r.cash_counted === null ? "—" : formatMoney(r.cash_counted)],
    ...left,
    ...(d.diff_reason || (diff !== null && diff !== 0) ? [[tr("common.difference_reason"), d.diff_reason ?? "—"] as [string, string]] : []),
    [tr("money.z_report"), r.z_sum === null ? tr("money.not_entered") : `${formatMoney(r.z_sum)}${d.z_number ? ` · ${d.z_number}` : ""}`],
  ];
  const zRows: [string, string][] = [
    ...totals.map((t): [string, string] => [t.label, t.value]),
    [tr("money.cash_at_start"), formatMoney(s.cash_start)],
    [tr("money.cash_at_end_program"), formatMoney(r.cash_expected)],
    [tr("money.counted_at_close"), r.cash_counted === null ? "—" : formatMoney(r.cash_counted)],
    ...left,
    [tr("money.z_sum"), r.z_sum === null ? tr("money.not_entered") : formatMoney(r.z_sum)],
    ...(d.z_number ? [[tr("money.z_number"), d.z_number] as [string, string]] : []),
  ];
  const cashRows = d.cash.map((m): [string, string] => [[m.to ? `${hm(m.at)}–${hm(m.to)}` : hm(m.at), m.what, m.reason].filter(Boolean).join(" · "), m.amount > 0 && !m.balance ? `+${formatMoney(m.amount)}` : formatMoney(m.amount)]);
  return (
    <CardScreen
      header={
        <DocHeader
          title={title}
          status={<StatusPill kind={s.status === "closed" ? "mute" : "ok"}>{s.status === "closed" ? tr("money.closed") : tr("money.opened")}</StatusPill>}
          meta={times}
          actions={
            <DocActions
              primary={
                noZ &&
                !phone && (
                  <Button variant="secondary" onClick={() => setZOpen(true)}>
                    {tr("money.add_z_report")}
                  </Button>
                )
              }
              items={[...(noZ && phone ? [{ icon: "file" as const, label: tr("money.add_z_report"), short: tr("money.z_report"), onClick: () => setZOpen(true) }] : []), { icon: "share", label: tr("kit.share_all"), popup: "dialog", onClick: () => setShare(true) }]}
            />
          }
        />
      }
      fields={[
        [tr("money.opened_by"), `${s.opened_by} · ${hm(s.opened_at)}`],
        ...(closed ? [[tr("money.closed_by"), d.closed_by ? `${d.closed_by} · ${hm(d.closed_at)}` : "—"] as [string, string]] : []),
        [tr("money.cash_at_start"), formatMoney(s.cash_start)],
        [tr("money.cash_at_end_program"), formatMoney(r.cash_expected)],
        ...(closed ? atClose : []),
      ]}
      banners={printError && <Banner kind="error">{printError}</Banner>}
    >
      {/* Возвраты отдельно, суммы сходятся: продажи − возвраты = выручка; наличными и картой — за вычетом возвратов
          (замечание 356). */}
      <DocTotals items={totals} />
      <DocSection title={tr("money.cash_for_shift")} label={tr("money.cash_for_shift")}>
        <DataTable caption={tr("money.cash_for_shift")} columns={cashCols} rows={d.cash} rowKey={(m) => `${m.at}${m.what}${m.amount}`} />
      </DocSection>
      <DocSection title={tr("money.shift_checks_count", { checks: d.checks.length })} label={tr("common.shift_checks")}>
        <DataTable caption={tr("common.shift_checks")} columns={checkCols} rows={d.checks} rowKey={(c) => c.id} rowHref={checks ? (c) => `#/sales/checks/${c.id}` : undefined} rowLabel={(c) => `${c.kind === "return" ? tr("common.return") : tr("kit.check")} № ${noText(c.number)}`} />
      </DocSection>
      {share && (
        <PrintExport
          doc="shift"
          session={session}
          storeName={storeName}
          title={title}
          subtitle={times}
          forms={[
            { key: "z", title: tr("money.z_report"), desc: tr("print.z_desc"), fileName: `${tr("money.z_report")} ${noText(s.number)} ${dmy(todayIso())}`, tape: tape(tr("money.z_report"), zRows) },
            { key: "cash", title: tr("money.cash_for_shift"), desc: tr("print.cash_desc"), fileName: `${tr("money.cash_for_shift")} ${noText(s.number)} ${dmy(todayIso())}`, tape: tape(tr("money.cash_for_shift"), cashRows) },
          ]}
          onError={setPrintError}
          onClose={() => setShare(false)}
        />
      )}
      {zOpen && (
        <ZDialog
          session={session}
          id={id}
          onDone={() => {
            setZOpen(false);
            setTick((t) => t + 1);
          }}
          onClose={() => setZOpen(false)}
        />
      )}
    </CardScreen>
  );
}

/** Z-отчёт внешней кассы для закрытой смены (ADR-0040 п. 1): сумма и номер; запись — в журнал действий сервера. */
function ZDialog({ session, id, onDone, onClose }: { session: string; id: string; onDone: () => void; onClose: () => void }) {
  const rules = moneyRules(useNumbers());
  const [sum, setSum] = useState("");
  const [no, setNo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const v = parseMoneyField(sum, rules);
    if (v === null) return setError(tr("money.enter_z_sum"));
    try {
      await api.setShiftZ(session, id, { z_sum: v, z_number: no.trim() || null });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("money.z_save_failed"));
    }
  };
  return (
    <Dialog title={tr("money.shift_z_report")} onClose={onClose}>
      <label className="uk-field">
        <span className="uk-field__label">{tr("money.z_sum")}</span>
        <MoneyInput value={sum} onChange={setSum} aria-label={tr("money.z_sum")} />
      </label>
      <TextField label={tr("money.z_number")} value={no} onChange={(e) => setNo(e.target.value)} />
      {error && (
        <span className="uk-field__error" role="alert">
          {error}
        </span>
      )}
      <div className="uk-dialog__actions">
        <Button onClick={onClose}>{tr("kit.cancel")}</Button>
        <Button variant="primary" onClick={() => void save()}>
          {tr("kit.save")}
        </Button>
      </div>
    </Dialog>
  );
}
