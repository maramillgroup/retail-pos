import { useId, useState, type FormEvent } from "react";
import { Button, PinInput } from "@retail/ui-kit";
import { api, RequestError } from "../api/client";

const FOUR_DIGITS = /^\d{4}$/;

/** Проверка до отправки; сервер проверяет то же самое и простые PIN (0000, 1234…). */
export function validateNewPin(current: string, next: string, repeat: string): string | null {
  if (!FOUR_DIGITS.test(current)) return "Введите текущий PIN-код — 4 цифры";
  if (!FOUR_DIGITS.test(next)) return "Новый PIN-код — ровно 4 цифры";
  if (next !== repeat) return "Новый PIN-код и повтор не совпадают";
  if (next === current) return "Новый PIN-код совпадает с текущим";
  return null;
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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = validateNewPin(current, next, repeat);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.changePin(session, current, next);
      onDone();
    } catch (err) {
      // После ошибки поля очищаются (замечание 23 к b1.2).
      if (knownCurrent === null) setCurrent("");
      setNext("");
      setRepeat("");
      setError(err instanceof RequestError ? err.message : "Не удалось сменить PIN-код");
    } finally {
      setBusy(false);
    }
  };

  // Ошибка — у своего поля (замечание 6 к b1.5): неверный текущий — у текущего, «не совпадают» — у повтора,
  // остальное — у нового PIN-кода.
  const at: "current" | "next" | "repeat" | null = !error
    ? null
    : /ещё раз|не совпада/i.test(error)
      ? "repeat"
      : /совпадает с текущ/i.test(error)
        ? "next"
      : knownCurrent === null && (/текущ|временн|неверн/i.test(error) || !/нов|0000|1234|прост|цифр/i.test(error))
        ? "current"
        : "next";
  return (
    <form className="pin-form" onSubmit={submit}>
      {knownCurrent === null && (
        <PinRow label={forced ? "Временный PIN-код" : "Текущий PIN-код"} value={current} onChange={setCurrent} autoFocus error={at === "current" ? error : null} />
      )}
      <PinRow label="Новый PIN-код" value={next} onChange={setNext} autoFocus={knownCurrent !== null} error={at === "next" ? error : null} />
      <PinRow label="Новый PIN-код ещё раз" value={repeat} onChange={setRepeat} error={at === "repeat" ? error : null} />
      <span className="uk-field__hint">
        4 цифры. Не используйте 0000, 1234 и дату рождения. Забыли текущий — попросите управляющего сбросить PIN-код.
      </span>
      <div className="uk-dialog__actions">
        <Button onClick={onCancel}>{forced ? "Сменить пользователя" : "Отмена"}</Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? "Сохранение…" : "Сохранить"}
        </Button>
      </div>
    </form>
  );
}

/** Экран после входа по временному PIN: без нового PIN-кода дальше нельзя (ТЗ 6.2 `pin_temporary`). */
export function ForcedPinChange(props: { session: string; knownCurrent: string | null; onDone: () => void; onSwitchUser: () => void }) {
  return (
    <div className="center-screen">
      <main className="narrow">
        <h1 className="screen-title">Задайте свой PIN-код</h1>
        <p className="screen-lead">Вы вошли по временному PIN-коду. Придумайте свой — его будете знать только вы.</p>
        <div className="uk-card form-card">
          <ChangePinForm
            session={props.session}
            knownCurrent={props.knownCurrent}
            forced
            onDone={props.onDone}
            onCancel={props.onSwitchUser}
          />
        </div>
      </main>
    </div>
  );
}

/** Подпись и поле PIN — как в остальных окнах PIN (четыре точки). */
function PinRow({ label, value, onChange, autoFocus, error }: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; error?: string | null }) {
  const id = useId();
  return (
    <div className={error ? "uk-field uk-field--err" : "uk-field"}>
      <label className="uk-field__label" htmlFor={id}>
        {label}
      </label>
      <PinInput id={id} value={value} onChange={onChange} autoFocus={autoFocus} />
      {/* Место под ошибку есть всегда — окно не прыгает. */}
      <span className={error ? "uk-field__error" : "uk-field__hint"} role={error ? "alert" : undefined} style={{ minHeight: 18 }}>
        {error ?? ""}
      </span>
    </div>
  );
}
