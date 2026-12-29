import { useId, useRef, useState, type Ref } from "react";
import { Button, EntryScreen, FormSteps, PinEntry, PinKeys, usePinDone } from "@retail/ui-kit";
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
 * Смена своего PIN-кода (ТЗ 9.7, ADR-0118): старый, новый и повтор — на одном экране, шаги показаны сверху. Четвёртая
 * цифра переводит в следующее поле, после повтора PIN-код сохраняется сам. `forced` — после входа по временному
 * PIN-коду: отменить нельзя, можно только сменить сотрудника.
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
  const steps: PinField[] = knownCurrent === null ? ["current", "next", "repeat"] : ["next", "repeat"];
  const [values, setValues] = useState({ current: knownCurrent ?? "", next: "", repeat: "" });
  // Ошибка — у своего поля (замечание 6 к b1.5).
  const [{ error, at }, setProblem] = useState<{ error: string | null; at: PinField }>({ error: null, at: "next" });
  const [busy, setBusy] = useState(false);
  // Цифры на экране одни на все поля и пишут в поле с курсором (замечание 469).
  const [active, setActive] = useState<PinField>(steps[0]);
  const refs = { current: useRef<HTMLInputElement>(null), next: useRef<HTMLInputElement>(null), repeat: useRef<HTMLInputElement>(null) };
  const focus = (f: PinField) => refs[f].current?.focus();
  const fail = (text: string, f: PinField, clear: PinField[]) => {
    setValues((v) => ({ ...v, ...Object.fromEntries(clear.map((k) => [k, ""])) }));
    setProblem({ error: text, at: f });
    focus(f);
  };

  const type = (f: PinField, v: string) => {
    if (busy) return;
    if (v) setProblem((p) => ({ ...p, error: null }));
    setValues((all) => ({ ...all, [f]: v }));
    const to = steps[steps.indexOf(f) + 1];
    if (!to || !FOUR_DIGITS.test(v) || FOUR_DIGITS.test(values[f])) return;
    if (f === "next" && v === values.current) return fail(tr("app.new_pin_same_as_current"), "next", ["next"]);
    focus(to);
  };
  // Enter по привычке после четвёртой цифры: курсор уже в следующем, пустом поле — делать нечего.
  const enter = (f: PinField) => {
    if (values[f] === "" || busy) return;
    if (!FOUR_DIGITS.test(values[f])) return setProblem({ error: tr(f === "current" ? "app.enter_current_pin" : "app.new_pin_4_digits"), at: f });
    const to = steps[steps.indexOf(f) + 1];
    if (to) focus(to);
    else void save();
  };

  const save = async () => {
    if (busy) return;
    const { current, next, repeat } = values;
    const problem = validateNewPin(current, next, repeat);
    if (problem) {
      const f = pinField(current, next, repeat);
      return fail(problem, f, f === "repeat" ? ["repeat"] : []);
    }
    setBusy(true);
    setProblem({ error: null, at: "next" });
    try {
      await api.changePin(session, current, next);
      onDone();
    } catch (err) {
      // Не подошёл старый — новый и повтор остаются; не принят новый — вводят его и повтор заново.
      const validation = err instanceof RequestError && err.code === "validation";
      const old = knownCurrent === null && !validation;
      fail(err instanceof RequestError ? err.message : tr("app.pin_change_failed"), old ? "current" : "next", old ? ["current"] : ["next", "repeat"]);
    } finally {
      setBusy(false);
    }
  };
  // Старый PIN-код исправили — повтор уже набран, и сохранение не ждёт его четвёртой цифры.
  const full = steps.every((f) => FOUR_DIGITS.test(values[f]));
  usePinDone(full ? values[active] : "", () => void save(), !busy && error === null);

  const label = { current: tr(forced ? "app.temporary_pin" : "app.current_pin"), next: tr("app.new_pin"), repeat: tr("app.new_pin_again") };
  const step = { current: tr(forced ? "app.step_temporary" : "app.step_old"), next: tr("app.step_new"), repeat: tr("app.step_again") };
  return (
    // Набранный PIN-код — не «несохранённые изменения»: окно и «Мой профиль» после него закрываются без вопроса.
    <form className="uk-pin-form" data-no-dirty="" aria-busy={busy} onSubmit={(e) => e.preventDefault()}>
      <FormSteps steps={steps.map((f) => step[f])} at={steps.indexOf(active)} onStep={(i) => focus(steps[i])} />
      {steps.map((f, i) => (
        <PinRow key={f} label={label[f]} value={values[f]} onChange={(v) => type(f, v)} autoFocus={i === 0} inputRef={refs[f]} onEnter={() => enter(f)} onFocus={() => setActive(f)} error={at === f ? error : null} />
      ))}
      <PinKeys value={values[active]} onChange={(v) => type(active, v)} disabled={busy} />
      <Button block onClick={onCancel}>
        {tr(forced ? "app.change_user" : "kit.cancel")}
      </Button>
    </form>
  );
}

/** Экран после входа по временному PIN: без нового PIN-кода дальше нельзя (ТЗ 6.2 `pin_temporary`). */
export function ForcedPinChange(props: { session: string; knownCurrent: string | null; onDone: () => void; onSwitchUser: () => void }) {
  return (
    <EntryScreen title={tr("app.set_own_pin")} lead={tr("app.temporary_pin_hint")}>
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
export function PinRow({
  label,
  value,
  onChange,
  autoFocus,
  inputRef,
  onEnter,
  onFocus,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
  inputRef: Ref<HTMLInputElement>;
  onEnter: () => void;
  onFocus: () => void;
  error?: string | null;
}) {
  const id = useId();
  return (
    <div className={error ? "uk-field uk-field--err uk-pin-field" : "uk-field uk-pin-field"}>
      <label className="uk-field__label" htmlFor={id}>
        {label}
      </label>
      <PinEntry place="dialog" id={id} value={value} invalid={Boolean(error)} onChange={onChange} autoFocus={autoFocus} onFocus={onFocus} inputRef={inputRef} onSubmit={onEnter} keys={false} />
      {/* Место под ошибку есть всегда — окно не прыгает. */}
      <span className={error ? "uk-field__error" : "uk-field__hint"} role={error ? "alert" : undefined}>
        {error ?? ""}
      </span>
    </div>
  );
}
