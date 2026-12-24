import { useId, useState, type FormEvent } from "react";
import {
  Button,
  PinEntry,
  EntryScreen,
} from "@retail/ui-kit";
import { api, RequestError } from "../api/client";
import { tr } from "../i18n";

const FOUR_DIGITS = /^\d{4}$/;

type PinField = "current" | "next" | "repeat";

/** Проверка до отправки; сервер проверяет то же самое и простые PIN (0000, 1234…). */
export function validateNewPin(current: string, next: string, repeat: string): string | null {
  if (!FOUR_DIGITS.test(current)) return tr("app.enter_current_pin");
  if (!FOUR_DIGITS.test(next)) return tr("app.new_pin_4_digits");
  if (next !== repeat) return tr("app.pin_repeat_mismatch");
  if (next === current) return tr("app.new_pin_same_as_current");
  return null;
}

/** Поле, к которому относится ошибка `validateNewPin`. */
export function pinField(current: string, next: string, repeat: string): PinField {
  if (!FOUR_DIGITS.test(current)) return "current";
  return FOUR_DIGITS.test(next) && next !== repeat ? "repeat" : "next";
}

/**
 * Смена своего PIN-кода (ТЗ 9.7, макет TopBar). `forced` — после входа по временному PIN:
 * отменить нельзя, можно только сменить пользователя.
 */
export function ChangePinForm({
  session,
  knownCurrent,
  forced,
  onDone,
  onCancel,
}: {
  session: string;
  knownCurrent: string | null;
  forced: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [current, setCurrent] = useState(knownCurrent ?? "");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  // Ошибка — у своего поля (замечание 6 к b1.5): неверный текущий — у текущего, «не совпадают» — у повтора,
  // остальное — у нового PIN-кода.
  const [{ error, at }, setProblem] = useState<{ error: string | null; at: PinField }>({ error: null, at: "next" });
  const [busy, setBusy] = useState(false);
  // Полей три, а цифры на экране (если включены) — одни, у поля с курсором.
  const [active, setActive] = useState<PinField>(knownCurrent === null ? "current" : "next");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = validateNewPin(current, next, repeat);
    if (problem) {
      setProblem({ error: problem, at: pinField(current, next, repeat) });
      return;
    }
    setBusy(true);
    setProblem({ error: null, at: "next" });
    try {
      await api.changePin(session, current, next);
      onDone();
    } catch (err) {
      // После ошибки поля очищаются (замечание 23 к b1.2).
      if (knownCurrent === null) setCurrent("");
      setNext("");
      setRepeat("");
      const validation = err instanceof RequestError && err.code === "validation";
      setProblem({
        error: err instanceof RequestError ? err.message : tr("app.pin_change_failed"),
        at: knownCurrent === null && !validation ? "current" : "next",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="uk-pin-form" onSubmit={submit}>
      {knownCurrent === null && (
        <PinRow label={forced ? tr("app.temporary_pin") : tr("app.current_pin")} value={current} onChange={setCurrent} autoFocus active={active === "current"} onFocus={() => setActive("current")} error={at === "current" ? error : null} />
      )}
      <PinRow label={tr("app.new_pin")} value={next} onChange={setNext} autoFocus={knownCurrent !== null} active={active === "next"} onFocus={() => setActive("next")} error={at === "next" ? error : null} />
      <PinRow label={tr("app.new_pin_again")} value={repeat} onChange={setRepeat} active={active === "repeat"} onFocus={() => setActive("repeat")} error={at === "repeat" ? error : null} />
      <span className="uk-field__hint">
        {tr("app.pin_hint")}
      </span>
      <div className="uk-dialog__actions">
        <Button onClick={onCancel}>{forced ? tr("app.change_user") : tr("kit.cancel")}</Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? tr("app.saving") : tr("kit.save")}
        </Button>
      </div>
    </form>
  );
}

/** Экран после входа по временному PIN: без нового PIN-кода дальше нельзя (ТЗ 6.2 `pin_temporary`). */
export function ForcedPinChange(props: { session: string; knownCurrent: string | null; onDone: () => void; onSwitchUser: () => void }) {
  return (
    <EntryScreen brand={false} title={tr("app.set_own_pin")} lead={tr("app.temporary_pin_hint")}>
        <div className="uk-card uk-form-card">
          <ChangePinForm
            session={props.session}
            knownCurrent={props.knownCurrent}
            forced
            onDone={props.onDone}
            onCancel={props.onSwitchUser}
          />
        </div>
    </EntryScreen>
  );
}

/** Подпись и поле PIN — как в остальных окнах PIN (четыре кружка). */
function PinRow({
  label,
  value,
  onChange,
  autoFocus,
  active,
  onFocus,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
  active: boolean;
  onFocus: () => void;
  error?: string | null;
}) {
  const id = useId();
  return (
    <div className={error ? "uk-field uk-field--err" : "uk-field"}>
      <label className="uk-field__label" htmlFor={id}>
        {label}
      </label>
      <PinEntry place="dialog" id={id} value={value} onChange={onChange} autoFocus={autoFocus} onFocus={onFocus} active={active} />
      {/* Место под ошибку есть всегда — окно не прыгает. */}
      <span className={error ? "uk-field__error" : "uk-field__hint"} role={error ? "alert" : undefined}>
        {error ?? ""}
      </span>
    </div>
  );
}
