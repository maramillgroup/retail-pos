import { useState } from "react";
import { CountedInput, FormPanel, MoneyInput, PanelRow, PickList, PillRow, Segmented, formatMoney, moneyRules, numberError, numberField, parseMoneyField, useNumbers, usePhone, type ConfirmBy } from "@retail/ui-kit";
import { api, RequestError, type TimesheetRow } from "../../api/client";
import { ActionConfirm } from "../../app/security";
import { tr } from "../../i18n";
import { METHODS, METHODS_SHORT } from "../money/methods";
import { monthChoices, monthTitle, shiftMonth } from "../money/months";
import { payDefaults } from "./payModel";

type Kind = "pay" | "bonus" | "deduction";
const KINDS: [Kind, string][] = [
  ["pay", tr("pay.payout")],
  ["bonus", tr("pay.bonus")],
  ["deduction", tr("pay.deduction")],
];

/**
 * «Выплата» (макет Timesheet): сотрудник, сумма, откуда, комментарий; здесь же премия и удержание — с причиной.
 * Выплатить можно больше начисленного: это аванс, он вычтется позже. Из кассы — всегда с PIN-кодом.
 */
export function PayPanel({ session, rows, user, month, current, me, onSaved, onClose, onLock }: { session: string; rows: TimesheetRow[]; user: string; month: string; current: string; me: string; onSaved: (user: string, text: string) => void; onClose: () => void; onLock: (reason: string | null) => void }) {
  const rules = moneyRules(useNumbers());
  const start = (id: string) => {
    const r = rows.find((x) => x.user_id === id);
    const d = payDefaults(r ?? { carry: 0, due: 0 }, month, shiftMonth(month, -1));
    return { month: d.month, amount: d.amount ? numberField(d.amount / 100) : "" };
  };
  const phone = usePhone();
  const [id] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState<Kind>("pay");
  const [who, setWho] = useState(user);
  const [f, setF] = useState(() => ({ ...start(user), method: "", comment: "" }));
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const set = (p: Partial<typeof f>) => {
    setF((x) => ({ ...x, ...p }));
    setErrs((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in p))));
  };
  const pay = kind === "pay";
  const amount = parseMoneyField(f.amount, rules);
  const row = rows.find((r) => r.user_id === who);
  const months = monthChoices(current, 12);
  if (!months.some(([m]) => m === f.month)) months.push([f.month, monthTitle(f.month)]);
  const send = async (by: ConfirmBy | null) => {
    await api.payEntry(session, { id, user_id: who, month: f.month, kind, amount: amount ?? 0, method: pay ? f.method : null, comment: f.comment.trim() || null, confirmation: by });
    onSaved(who, tr(pay ? "pay.paid_done" : "pay.entry_saved"));
  };
  const submit = () => {
    const e: Record<string, string> = {
      ...(amount ? {} : { amount: numberError(f.amount, rules) ?? tr("money.enter_sum") }),
      ...(pay && !f.method ? { method: tr("money.choose_method") } : {}),
      ...(!pay && !f.comment.trim() ? { comment: tr("pay.enter_reason") } : {}),
    };
    setErrs(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    setError(null);
    send(null)
      .catch((x: unknown) => {
        if (x instanceof RequestError && x.status === 401) return onLock(null);
        if (x instanceof RequestError && x.status === 428) return setAsk(true);
        setError(x instanceof Error ? x.message : tr("common.save_failed"));
      })
      .finally(() => setBusy(false));
  };
  return (
    <FormPanel
      doc
      // Телефон: во весь экран, как остальные формы (ADR-0149).
      place={phone ? "side" : "window"}
      title={KINDS.find(([k]) => k === kind)?.[1] ?? ""}
      subtitle={row && tr("pay.due_is", { sum: formatMoney(row.due) })}
      onClose={onClose}
      error={error}
      primary={{ label: pay ? tr("pay.pay") : tr("kit.save"), onClick: submit, disabled: busy, checksAll: true }}
    >
      <PanelRow label={tr("common.action")} wide>
        {() => (
          <Segmented
            label={tr("common.action")}
            value={kind}
            options={KINDS}
            onChange={(k) => {
              setKind(k);
              // Премия и удержание — за открытый месяц и со своей суммой, а не «К выплате».
              setF((x) => (k === "pay" ? { ...x, ...start(who) } : kind === "pay" ? { ...x, month, amount: "" } : x));
              setErrs({});
            }}
          />
        )}
      </PanelRow>
      <PanelRow label={tr("common.employee")} wide>
        {(fid) => (
          <PickList
            id={fid}
            label={tr("common.employee")}
            value={who}
            options={rows.map((r) => [r.user_id, r.name])}
            onChange={(v) => {
              setWho(v);
              if (pay) set(start(v));
            }}
          />
        )}
      </PanelRow>
      <PanelRow label={tr("kit.sum")} required error={errs.amount}>
        {(fid) => <MoneyInput id={fid} value={f.amount} placeholder={phone ? "0" : undefined} showError={false} aria-invalid={Boolean(errs.amount) || undefined} onChange={(v) => set({ amount: v })} />}
      </PanelRow>
      <PanelRow label={tr("money.for_month")}>{(fid) => <PickList id={fid} label={tr("money.for_month")} value={f.month} options={months} onChange={(v) => set({ month: v })} />}</PanelRow>
      {pay && (
        <PanelRow label={tr("money.paid_from")} required error={errs.method} hint={tr("pay.expense_hint")}>
          {() => (
          <PillRow label={tr("money.paid_from")} value={f.method} options={phone ? METHODS_SHORT : METHODS} onChange={(v) => set({ method: v })} />
        )}
        </PanelRow>
      )}
      <PanelRow label={pay ? tr("common.comment") : tr("kit.reason")} wide required={!pay} error={errs.comment}>
        {(fid) => <CountedInput id={fid} maxLength={200} value={f.comment} placeholder={pay ? tr("common.optional") : undefined} onChange={(v) => set({ comment: v })} />}
      </PanelRow>
      {ask && (
        <ActionConfirm group="payroll"
          anyone={pay && f.method === "cash"}
          right="staff.payroll.pay"
          title={tr("pay.confirm_question", { action: KINDS.find(([k]) => k === kind)?.[1] ?? "", sum: formatMoney(amount ?? 0) })}
          text={[row && tr(pay ? "pay.payee_is" : "pay.employee_is", { name: row.name }), pay && f.method === "cash" ? "" : tr("pay.confirmed_by", { name: me })].filter(Boolean).join(" · ")}
          okLabel={pay ? tr("pay.pay") : tr("kit.save")}
          danger={false}
          onConfirm={send}
          onClose={() => setAsk(false)}
        />
      )}
    </FormPanel>
  );
}
