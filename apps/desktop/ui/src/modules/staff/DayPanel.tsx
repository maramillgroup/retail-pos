import { useEffect, useState } from "react";
import { Banner, CountedInput, FormPanel, PanelRow, PanelValue, Segmented, dmy, formatDateTime, type ConfirmBy } from "@retail/ui-kit";
import { api, RequestError, type TimesheetDayView } from "../../api/client";
import { ActionConfirm } from "../../app/security";
import { tr } from "../../i18n";
import { hoursText } from "./model";
import { maskTime, timeOk } from "./payModel";

type Kind = "work" | "sick" | "off";
const KINDS: [Kind, string][] = [
  ["work", tr("pay.worked")],
  ["sick", tr("pay.sick")],
  ["off", tr("pay.off")],
];

/** День табеля: отметки кассы и исправление — время, больничный или отгул с причиной; отметки не меняются (ТЗ §6.8). */
export function DayPanel({ session, user, name, day, canFix, check, onSaved, onClose, onLock }: { session: string; user: string; name: string; day: string; canFix: boolean; /** Минут по отметкам, если их нужно проверить (замечание 497). */ check: number | null; onSaved: (text: string) => void; onClose: () => void; onLock: (reason: string | null) => void }) {
  const [view, setView] = useState<TimesheetDayView | null>(null);
  const [kind, setKind] = useState<Kind>("work");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Что подтверждают PIN-кодом: исправление или возврат к отметкам. */
  const [ask, setAsk] = useState<"fix" | "marks" | null>(null);
  const failed = (e: unknown) => {
    if (e instanceof RequestError && e.status === 401) return onLock(null);
    setError(e instanceof Error ? e.message : tr("common.save_failed"));
  };
  useEffect(() => {
    api.timesheetDay(session, user, day).then((v) => {
      setView(v);
      setKind((v.fix?.kind as Kind | undefined) ?? "work");
      setFrom(v.fix?.from ?? v.marks[0]?.from ?? "");
      const end = v.fix?.to ?? v.marks.at(-1)?.to ?? "";
      // Окончил в другой день — это не время этого дня: его вводит человек.
      setTo(timeOk(end) ? end : "");
    }, failed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, user, day]);

  const locked = view?.locked ?? null;
  const readOnly = !view || !canFix || locked !== null;
  const send = async (what: "fix" | "marks", by: ConfirmBy | null) => {
    const work = what === "fix" && kind === "work";
    await api.fixTimesheetDay(session, user, day, { fix: { kind: what === "marks" ? "marks" : kind, from: work ? from : null, to: work ? to : null, reason: reason.trim() }, confirmation: by });
    onSaved(tr(what === "marks" ? "pay.day_restored" : "pay.day_saved"));
  };
  const submit = (what: "fix" | "marks") => {
    const e: Record<string, string> = {};
    if (what === "fix" && kind === "work") {
      if (!timeOk(from)) e.from = tr("pay.enter_time");
      if (!timeOk(to)) e.to = tr("pay.enter_time");
      else if (timeOk(from) && to <= from) e.to = tr("pay.end_after_start");
    }
    if (!reason.trim()) e.reason = tr("pay.enter_reason");
    setErrs(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    setError(null);
    send(what, null)
      .catch((x: unknown) => (x instanceof RequestError && x.status === 428 ? setAsk(what) : failed(x)))
      .finally(() => setBusy(false));
  };
  const clear = (k: string) => setErrs((e) => Object.fromEntries(Object.entries(e).filter(([x]) => x !== k)));
  const time = (label: string, key: "from" | "to", value: string, set: (v: string) => void) => (
    <PanelRow label={label} required error={errs[key]}>
      {(id) => (
        <CountedInput
          id={id}
          value={value}
          maxLength={5}
          inputMode="numeric"
          placeholder={tr("pay.time_example")}
          readOnly={readOnly}
          onChange={(v) => {
            set(maskTime(v));
            clear(key);
          }}
        />
      )}
    </PanelRow>
  );
  return (
    <FormPanel
      place="window"
      title={dmy(day)}
      subtitle={name}
      onClose={onClose}
      error={error}
      readOnly={readOnly}
      primary={{ label: tr("kit.save"), onClick: () => submit("fix"), disabled: busy, checksAll: true }}
      remove={view?.fix && !readOnly ? { label: tr("pay.back_to_marks"), kind: "secondary", onClick: () => submit("marks") } : undefined}
    >
      {canFix && locked && <Banner kind="info">{locked}</Banner>}
      {check !== null && <Banner kind="warn">{tr("pay.check_day", { hours: tr("pay.hours_short", { count: hoursText(check) }) })}</Banner>}
      <PanelValue label={tr("pay.till_marks")} value={view?.marks.map((m) => `${m.from}–${m.to ?? tr("staff.on_shift").toLowerCase()}`).join(", ") || tr("pay.no_marks")} />
      {view?.fix && <PanelValue label={tr("pay.fixed")} value={[view.fixed_by, view.fixed_at && formatDateTime(view.fixed_at), view.fix.reason].filter(Boolean).join(" · ")} />}
      {(view?.fix || !readOnly) && (
        <>
          <PanelRow label={tr("pay.day")} wide>
            {() => <Segmented label={tr("pay.day")} value={kind} options={KINDS} disabled={readOnly} onChange={setKind} />}
          </PanelRow>
          {kind === "work" && time(tr("staff.shift_start"), "from", from, setFrom)}
          {kind === "work" && time(tr("staff.shift_end"), "to", to, setTo)}
        </>
      )}
      {!readOnly && (
        <PanelRow label={tr("kit.reason")} wide required error={errs.reason} hint={kind === "work" ? null : tr("pay.mark_only_hint")}>
          {(id) => (
            <CountedInput
              id={id}
              value={reason}
              maxLength={300}
              onChange={(v) => {
                setReason(v);
                clear("reason");
              }}
            />
          )}
        </PanelRow>
      )}
      {ask && <ActionConfirm group="payroll" title={tr("pay.fix_question")} text={`${tr("pay.employee_is", { name })} · ${dmy(day)}`} okLabel={tr("kit.save")} danger={false} onConfirm={(by) => send(ask, by)} onClose={() => setAsk(null)} />}
    </FormPanel>
  );
}
