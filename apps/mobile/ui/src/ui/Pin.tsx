import { useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { ConfirmPeopleContext, FaceButton, FaceConfirmContext, Icon, PIN_LENGTH, PinCorner, PinEntry, pinPush, useFaceAtOnce, useScanner, type ConfirmBy } from "@retail/ui-kit";
import type { Confirmation } from "@desktop/api/client";
import { RIGHT, needsPin, type ConfirmGroup } from "@desktop/app/security";
import { failText, useEnv } from "../app/env";
import { FaceRefused } from "../app/face";
import { tr } from "../i18n";
import { Btn, Failed, PickSheet, Sheet } from "./parts";

export function PinDots({ value, bad }: { value: string; bad?: boolean }) {
  return (
    <div className="m-dots" data-bad={bad || undefined} role="status" aria-label={tr("m.pin_entered", { n: value.length })}>
      {Array.from({ length: PIN_LENGTH }, (_, i) => (
        <i key={i} data-on={i < value.length || undefined} data-next={i === value.length || undefined} />
      ))}
    </div>
  );
}

/** Круглые цифры входа; в окнах такие же у `PinEntry` (ADR-0120). `corner` — левая нижняя клавиша. Код с внешней клавиатуры тоже принимается. */
export function PinPad({ value, onChange, disabled, corner }: { value: string; onChange: (v: string) => void; disabled?: boolean; corner?: ReactNode }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (disabled || e.target instanceof HTMLInputElement) return;
      if (/^\d$/.test(e.key)) onChange(pinPush(value, e.key));
      else if (e.key === "Backspace") onChange(value.slice(0, -1));
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [value, onChange, disabled]);
  return (
    <div className="m-pad">
      {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
        <button key={d} type="button" disabled={disabled} aria-label={tr("m.digit", { d })} onClick={() => onChange(pinPush(value, d))}>
          {d}
        </button>
      ))}
      {corner || <span />}
      <button type="button" disabled={disabled} aria-label={tr("m.digit", { d: "0" })} onClick={() => onChange(pinPush(value, "0"))}>
        0
      </button>
      <button type="button" data-plain disabled={disabled || !value} aria-label={tr("kit.erase_digit")} onClick={() => onChange(value.slice(0, -1))}>
        <Icon name="backspace" size={28} />
      </button>
    </div>
  );
}

/**
 * Подтверждение PIN-кодом, бейджем или Face ID (кнопка — когда подтверждает его владелец): четвёртая цифра подтверждает сама. Подтвердить может любой, у кого есть право
 * (`right`); выбран вошедший, а права у него нет — владелец Face ID этого телефона, иначе первый, у кого оно есть.
 */
export function PinSheet({ title, text, right, own, onConfirm, onClose }: { title: string; text?: string; right?: string; /** Подтверждает только вошедший. */ own?: boolean; onConfirm: (by: Confirmation) => Promise<void>; onClose: () => void }) {
  const env = useEnv();
  const ctx = useContext(ConfirmPeopleContext);
  const people = (ctx?.people ?? []).filter((p) => (own ? p.id === ctx?.me : !right || !p.rights || p.rights.includes(right)));
  const [picked, setPicked] = useState<string | null>(null);
  const [choose, setChoose] = useState(false);
  const face = useContext(FaceConfirmContext);
  const who = people.find((p) => p.id === (picked ?? ctx?.me)) ?? people.find((p) => p.id === face?.user) ?? people[0];
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (by: ConfirmBy | (() => Promise<ConfirmBy>)) => {
    if (busy) return;
    stopFace();
    setBusy(true);
    setError(null);
    try {
      await onConfirm(typeof by === "function" ? await by() : by);
    } catch (e) {
      setPin("");
      setError(e instanceof FaceRefused ? e.message : failText(env, e, tr("kit.do_failed")));
      setBusy(false);
    }
  };
  const stopFace = useFaceAtOnce(who?.id, true, (by) => void send(by));
  useScanner((code) => void send({ by: "badge", code }), !busy);
  const type = (v: string) => {
    if (busy) return;
    stopFace();
    setPin(v);
    if (error) setError(null);
    if (v.length === PIN_LENGTH) void send({ by: "pin", pin: v, user_id: who?.id ?? null });
  };
  return (
    <Sheet title={title} hold onClose={onClose}>
      {text && <p className="m-note">{text}</p>}
      {who && (
        <button type="button" className="m-who1" disabled={people.length < 2} onClick={() => setChoose(true)}>
          <small>{tr("m.who_confirms")}</small>
          <b>{who.label}</b>
          {people.length > 1 && <Icon name="chevronDown" size={20} />}
        </button>
      )}
      <PinEntry place="dialog" autoFocus value={pin} invalid={error !== null} onChange={type} corner={<PinCorner who={who?.id} disabled={busy} onAsk={(ask) => void send(ask)} />} />
      <FaceButton who={who?.id} disabled={busy} onAsk={(ask) => void send(ask)} />
      {error && <Failed text={error} />}
      {choose && (
        <PickSheet
          title={tr("m.who_confirms")}
          options={people.map((p) => ({ key: p.id, label: p.label }))}
          value={who?.id}
          onPick={(id) => {
            stopFace();
            setPicked(id);
            setPin("");
            setChoose(false);
          }}
          onClose={() => setChoose(false)}
        />
      )}
    </Sheet>
  );
}

/** Вопрос без PIN-кода. */
export function AskSheet({ title, text, ok, danger, onOk, onClose }: { title: string; text?: string; ok: string; danger?: boolean; onOk: () => Promise<void>; onClose: () => void }) {
  const env = useEnv();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title={title} onClose={onClose}>
      {text && <p className="m-note">{text}</p>}
      {error && <Failed text={error} />}
      <Btn
        kind={danger ? "danger" : "main"}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          onOk().catch((e: unknown) => {
            setError(failText(env, e, tr("kit.do_failed")));
            setBusy(false);
          });
        }}
      >
        {ok}
      </Btn>
      <Btn onClick={onClose}>{tr("kit.cancel")}</Btn>
    </Sheet>
  );
}

interface Ask {
  group: ConfirmGroup;
  title: string;
  text?: string;
  run: (by: Confirmation) => Promise<void>;
}

/** Код для сервера, когда магазин подтверждения этого действия не требует. */
const NO_PIN: Confirmation = { by: "pin", pin: "", user_id: null };

/**
 * Действие из списка «PIN и защита»: подтверждение выключено — выполняется сразу, иначе — лист с PIN-кодом
 * (ADR-0068). Возвращает лист и функцию запуска; ошибку без листа показывает вызвавший.
 */
export function useConfirm(): [ReactNode, (a: Ask) => Promise<void>] {
  const env = useEnv();
  const [ask, setAsk] = useState<Ask | null>(null);
  const start = useCallback(
    async (a: Ask) => {
      if (needsPin(env.me, a.group)) setAsk(a);
      else await a.run(NO_PIN);
    },
    [env.me],
  );
  const sheet = ask && (
    <PinSheet
      title={ask.title}
      text={ask.text}
      right={RIGHT[ask.group]}
      onConfirm={async (by) => {
        await ask.run(by);
        setAsk(null);
      }}
      onClose={() => setAsk(null)}
    />
  );
  return [sheet, start];
}
