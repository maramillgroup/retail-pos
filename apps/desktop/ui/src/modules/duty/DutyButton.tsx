import { useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ConfirmDialog, ConfirmPeopleContext, DutyList, Popover, useScanner } from "@retail/ui-kit";
import { api, RequestError, type Confirmation, type DutyPerson, type DutyState } from "../../api/client";
import { useReconnect } from "../../api/link";
import { tr } from "../../i18n";
import { confirmation, errText, type PosEnv } from "../pos/env";
import { hhmm } from "../pos/time";

/** Кассу открыли, закрыли или отметились в другом месте — число у значка обновляется сразу. */
const DUTY_EVENT = "retail:duty";
export const dutyChanged = () => window.dispatchEvent(new Event(DUTY_EVENT));

/** Закрытие смены с любого экрана: касса откроется сразу на нём. */
export const closeTillHref = (name: string) => `#/pos?close=${encodeURIComponent(name)}`;

const REFRESH_MS = 60_000;
const BADGE = /^B[0-9A-Z]{11}$/;

type Step = { kind: "list" } | { kind: "add" } | { kind: "end"; who: DutyPerson };

/**
 * «На смене» (ADR-0128): значок-человечек с числом; окно — кто на смене, «Добавить» и «Закончить». Одна отметка для всех: у
 * кого есть право продавать, того сервер сразу ставит и в открытую кассу. Последний в кассе «Закончить» — её закрытие.
 */
export function DutyButton({
  env,
  icon,
  frame,
  open,
  onOpen,
  onCloseTill,
  onChanged,
}: {
  env: Pick<PosEnv, "session" | "me" | "onLock">;
  /** Значок экрана: верхняя полоса, полоса кассы или шапка телефона. */
  icon: (p: { count: number; open: boolean; onClick: () => void }) => ReactNode;
  /** Окно списка на телефоне — лист снизу; без него — у значка. */
  frame?: (p: { title: string; onClose: () => void; children: ReactNode }) => ReactNode;
  /** Окном управляет экран (касса): её клавиши и сканер на это время заняты. */
  open?: boolean;
  onOpen?: (open: boolean) => void;
  /** «Закончить» у последнего в кассе или «Закрыть смену» — закрытие; `name` — кто уходит. */
  onCloseTill: (name: string) => void;
  onChanged?: () => void;
}) {
  const [duty, setDuty] = useState<DutyState | null>(null);
  const [own, setOwn] = useState(false);
  const shown = open ?? own;
  const [step, setStep] = useState<Step>({ kind: "list" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const staff = useContext(ConfirmPeopleContext);
  const setShown = (v: boolean) => {
    setStep({ kind: "list" });
    setError(null);
    if (onOpen) onOpen(v);
    else setOwn(v);
  };
  const load = useCallback(() => {
    void api.duty(env.session).then(setDuty, () => undefined);
  }, [env.session]);
  useEffect(() => {
    load();
    const t = window.setInterval(load, REFRESH_MS);
    window.addEventListener(DUTY_EVENT, load);
    return () => {
      window.clearInterval(t);
      window.removeEventListener(DUTY_EVENT, load);
    };
  }, [load]);
  useReconnect(load);
  useEffect(() => {
    if (!shown) return;
    setStep({ kind: "list" });
    load();
  }, [shown, load]);

  const people = duty?.people ?? [];
  const here = people.map((p) => p.user_id);
  const done = (s: DutyState) => {
    setDuty(s);
    setStep({ kind: "list" });
    setError(null);
    onChanged?.();
  };
  const add = async (by: Confirmation | null) => done(await api.addDuty(env.session, by));
  const end = async (id: string, by: Confirmation | null) => done(await api.endDuty(env.session, id, by));
  /** Без окна подтверждения: ошибка — в списке. */
  const run = async (act: () => Promise<void>, onCode?: () => void) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await act();
    } catch (e) {
      if (onCode && e instanceof RequestError && e.status === 428) onCode();
      else setError(errText(env, e, tr("pos.failed")));
    } finally {
      setBusy(false);
    }
  };
  // Бейдж добавляет сразу, без кнопки; на личном устройстве он не нужен.
  useScanner((code) => {
    const badge = code.toUpperCase();
    if (BADGE.test(badge)) void run(() => add({ by: "badge", code: badge }));
  }, shown && step.kind === "list" && !env.me.own_device);

  const onEnd = (id: string) => {
    const who = people.find((p) => p.user_id === id);
    if (!who) return;
    if (who.closes_till) {
      if (!env.me.permissions.includes("pos.shift.open_close")) return setError(tr("pos.last_needs_right"));
      setShown(false);
      return onCloseTill(who.name);
    }
    const ask = () => setStep({ kind: "end", who });
    // На своём устройстве код спрашивают, только если так у роли (ADR-0119): решает сервер.
    if (env.me.own_device && id === env.me.user_id) void run(() => end(id, null), ask);
    else ask();
  };
  // На личном устройстве добавляют только его владельца, без кода.
  const mine = env.me.own_device;
  const free = mine ? !here.includes(env.me.user_id) : !staff || staff.loading || staff.people.some((p) => !here.includes(p.id));
  const onAdd = !free ? undefined : mine ? () => void run(() => add(null)) : () => setStep({ kind: "add" });

  /** Уходит из кассы, а в ней остаются другие: видно, кто, и закрыть её можно сразу (ADR-0129). */
  const stay = step.kind === "end" && step.who.in_till ? people.filter((p) => p.in_till && p.user_id !== step.who.user_id) : [];

  const list = (title?: string) => (
    <DutyList
      title={title}
      busy={busy}
      error={error}
      people={people.map((p) => ({ id: p.user_id, name: p.name, note: tr("common.since", { startedAt: hhmm(p.started_at) }) }))}
      onEnd={onEnd}
      onAdd={onAdd}
    />
  );
  const button = icon({ count: people.length, open: shown, onClick: () => setShown(!shown) });
  const listed = shown && step.kind === "list";
  return (
    <>
      {frame ? (
        <>
          {button}
          {listed && frame({ title: tr("kit.on_duty"), onClose: () => setShown(false), children: list() })}
        </>
      ) : (
        <Popover open={listed} onClose={() => setShown(false)} label={tr("kit.on_duty")} className="uk-duty__pop" anchor={button} gap={8}>
          {list(tr("kit.on_duty"))}
        </Popover>
      )}
      {shown &&
        step.kind !== "list" &&
        createPortal(
          step.kind === "add" ? (
            <ConfirmDialog anyone skip={here} danger={false} title={tr("pos.duty_add")} okLabel={tr("kit.duty_add")} onConfirm={(by) => add(confirmation(by))} onClose={() => setStep({ kind: "list" })} />
          ) : (
            <ConfirmDialog
              anyone
              danger={false}
              right="pos.shift.staff_end"
              self={step.who.user_id}
              title={tr("pos.duty_end")}
              text={[tr("pos.duty_since", { name: step.who.name, time: hhmm(step.who.started_at) }), stay.length > 0 && tr("pos.duty_left", { names: stay.map((p) => p.name).join(", ") })].filter(Boolean).join(". ")}
              other={
                stay.length > 0 && env.me.permissions.includes("pos.shift.open_close")
                  ? {
                      label: tr("pos.close_shift"),
                      onClick: () => {
                        setShown(false);
                        onCloseTill(step.who.name);
                      },
                    }
                  : undefined
              }
              okLabel={tr("kit.duty_end")}
              onConfirm={(by) => end(step.who.user_id, confirmation(by))}
              onClose={() => setStep({ kind: "list" })}
            />
          ),
          document.body,
        )}
    </>
  );
}
