import { useState } from "react";
import { PosButton, PosConfirm, PosField, PosItem, PosModal, PosNote, PosNotice, PosRow, formatMoney, moneyRules, parseMoneyField, useNumbers } from "@retail/ui-kit";
import { api, type Confirmation, type OtherShift, type PosState } from "../../api/client";
import { noText } from "../../app/docNumber";
import { useNeedsPin } from "../../app/security";
import { tr } from "../../i18n";
import { hhmm } from "./time";
import { confirmation, errText, type PosEnv } from "./env";

/** «недостача 500 ₸», «излишек 500 ₸», «сходится» — разницу считает касса при вводе, записывает сервер. */
function difference(counted: number, expected: number): string {
  if (counted === expected) return tr("pos.takes_match");
  return tr(counted > expected ? "pos.takes_over" : "pos.takes_short", { sum: formatMoney(Math.abs(counted - expected)) });
}

/** Что известно о чеках прежнего компьютера: на связи он или когда был. */
function seen(s: OtherShift): string {
  if (s.online) return tr("pos.takes_online", { name: s.computer });
  if (s.seen_at) return tr("pos.takes_silent", { name: s.computer, time: hhmm(s.seen_at) });
  return tr("pos.takes_unknown", { name: s.computer });
}

/**
 * Смены, открытые на других компьютерах, — на экране открытия смены (ADR-0082). Компьютер сломался — продавец сам
 * продолжает ту же смену здесь; без связи её не забрать, открывают новую.
 */
export function OtherShifts({ env, pos, onTaken, onAsk }: { env: PosEnv; pos: PosState; onTaken: (p: PosState) => void; onAsk: (open: boolean) => void }) {
  const [take, setTake] = useState<OtherShift | null>(null);
  const show = (s: OtherShift | null) => {
    setTake(s);
    onAsk(s !== null);
  };
  if (pos.elsewhere.length === 0) return null;
  return (
    <>
      {pos.elsewhere.map((s) => (
        <PosItem
          key={s.shift.id}
          title={tr("pos.takes_shift", { no: noText(s.shift.number), name: s.computer })}
          sub={[tr("pos.takes_opened", { time: hhmm(s.shift.opened_at) }), s.staff.join(", ")].filter(Boolean).join(" · ")}
          action={
            pos.offline ? undefined : (
              <PosButton kind="plain" small onClick={() => show(s)}>
                {tr("elsewhere.take")}
              </PosButton>
            )
          }
        />
      ))}
      {pos.offline && <PosNotice>{tr("pos.takes_offline")}</PosNotice>}
      {take && <TakeDialog env={env} other={take} onTaken={onTaken} onClose={() => show(null)} />}
    </>
  );
}

function TakeDialog({ env, other, onTaken, onClose }: { env: PosEnv; other: OtherShift; onTaken: (p: PosState) => void; onClose: () => void }) {
  const rules = moneyRules(useNumbers());
  const pin = useNeedsPin("shift");
  const [cash, setCash] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sign, setSign] = useState(false);
  const [busy, setBusy] = useState(false);
  const counted = cash.trim() ? parseMoneyField(cash, rules) : null;
  const expected = other.shift.cash_now;
  const title = tr("pos.takes_title", { no: noText(other.shift.number) });
  const send = async (by: Confirmation | null) => {
    await api.takeShift(env.session, { shift_id: other.shift.id, device_id: other.device_id, cash_counted: counted ?? 0, confirmation: by });
    onTaken(await api.posState(env.session));
  };
  const go = async () => {
    if (counted === null) return setError(tr("pos.count_till"));
    if (pin) return setSign(true);
    setBusy(true);
    try {
      await send(null);
    } catch (e) {
      setError(errText(env, e, tr("pos.takes_failed")));
      setBusy(false);
    }
  };
  if (sign)
    return (
      <PosConfirm
        right="pos.shift.open_close"
        title={title}
        text={tr("pos.counted_sum", { sum: formatMoney(counted ?? 0) })}
        okLabel={tr("pos.takes_go")}
        onConfirm={(by) => send(confirmation(by))}
        onClose={() => setSign(false)}
      />
    );
  return (
    <PosModal title={title} onClose={onClose}>
      <PosNote>{seen(other)}</PosNote>
      <PosField
        label={tr("pos.count_till")}
        strong
        money
        value={cash}
        error={error}
        onChange={(e) => {
          setCash(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") void go();
        }}
      />
      <PosRow label={tr("pos.expected_in_till")} value={formatMoney(expected)} strong />
      <PosRow label={tr("common.difference")} value={counted === null ? "—" : difference(counted, expected)} strong />
      <PosNote small>{tr("pos.takes_note")}</PosNote>
      <PosButton kind="go" disabled={busy} onClick={() => void go()}>
        {tr("pos.takes_go")}
      </PosButton>
    </PosModal>
  );
}
