import { useEffect, type Ref } from "react";
import { tr } from "./i18n";

export const PIN_LENGTH = 4;

/** Добавить цифру к PIN (не длиннее 4). */
export function pinPush(pin: string, digit: string): string {
  return pin.length >= PIN_LENGTH || !/^\d$/.test(digit) ? pin : pin + digit;
}

export function PinDots({ length }: { length: number }) {
  return (
    <div className="uk-pin-dots" role="status" aria-label={tr("kit.digits_entered", { n: length, PINLENGTH: PIN_LENGTH })}>
      {Array.from({ length: PIN_LENGTH }, (_, i) => (
        <span key={i} className="uk-pin-dot" data-on={i < length ? "true" : "false"} />
      ))}
    </div>
  );
}

/**
 * Поле PIN — одинаковое во всех окнах (замечание 23 к b1.2): четыре точки, цифры с клавиатуры. Не поле пароля:
 * система и браузер не подставляют сохранённое; после ошибки окно очищает значение.
 */
export function PinInput({
  value,
  onChange,
  label = tr("kit.pin"),
  id,
  autoFocus,
  inputRef,
  big,
  onReject,
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
  id?: string;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  big?: boolean;
  /** Набраны не цифры — поле их не берёт, окно говорит почему (замечание 104 к b1.6). */
  onReject?: () => void;
}) {
  return (
    <span className={big ? "uk-pin-input uk-pin-input--big" : "uk-pin-input"}>
      <input
        ref={inputRef}
        id={id}
        className="uk-pin-input__field"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        data-1p-ignore="true"
        data-lpignore="true"
        aria-label={id ? undefined : label}
        maxLength={PIN_LENGTH}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => {
          const raw = e.target.value;
          if (/\D/.test(raw)) onReject?.();
          const v = raw.replace(/\D/g, "").slice(0, PIN_LENGTH);
          if (v !== value || !/\D/.test(raw)) onChange(v);
        }}
      />
      <span className="uk-pin-dots" aria-hidden="true">
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <span key={i} className="uk-pin-dot" data-on={i < value.length ? "true" : "false"} />
        ))}
      </span>
    </span>
  );
}

/**
 * Клавиатура PIN по макету LockScreen: 1–9, «Стереть», 0, «Войти».
 * Работают и цифры клавиатуры компьютера, Backspace и Enter — если `keyboard` включён.
 */
export function PinPad({
  value,
  onChange,
  onSubmit,
  submitLabel = tr("kit.enter"),
  disabled,
  keyboard = true,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  submitLabel?: string;
  disabled?: boolean;
  keyboard?: boolean;
}) {
  useEffect(() => {
    if (!keyboard || disabled) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if (/^\d$/.test(e.key)) onChange(pinPush(value, e.key));
      else if (e.key === "Backspace") onChange(value.slice(0, -1));
      else if (e.key === "Enter" && value.length === PIN_LENGTH) onSubmit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keyboard, disabled, value, onChange, onSubmit]);

  const digit = (d: string) => (
    <button
      key={d}
      type="button"
      className="uk-pinpad__key"
      disabled={disabled}
      onClick={() => onChange(pinPush(value, d))}
    >
      {d}
    </button>
  );
  return (
    <div className="uk-pinpad">
      {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(digit)}
      <button
        type="button"
        className="uk-pinpad__key uk-pinpad__key--text"
        disabled={disabled || value.length === 0}
        onClick={() => onChange("")}
      >
        {tr("kit.erase")}
      </button>
      {digit("0")}
      <button
        type="button"
        className="uk-pinpad__key uk-pinpad__key--submit"
        disabled={disabled || value.length !== PIN_LENGTH}
        onClick={onSubmit}
      >
        {submitLabel}
      </button>
    </div>
  );
}

/** Показывать цифры в окнах PIN-кода — настройка этого компьютера (сенсорный экран; ADR-0036 п. 2). */
let padInDialogs = false;
export function setPinPadInDialogs(on: boolean) {
  padInDialogs = on;
}

/**
 * PIN-код — один компонент на всё приложение (ADR-0036 п. 2; замечание 159). `place="entry"` — экран входа: кружки и
 * цифры всегда. `place="dialog"` — окна подтверждения и смена PIN: только 4 кружка, цифры — если так настроен компьютер.
 */
export function PinEntry({
  place,
  value,
  onChange,
  onSubmit,
  submitLabel,
  disabled,
  label,
  id,
  autoFocus,
  inputRef,
  big,
  onReject,
}: {
  place: "entry" | "dialog";
  value: string;
  onChange: (v: string) => void;
  onSubmit?: () => void;
  submitLabel?: string;
  disabled?: boolean;
  label?: string;
  id?: string;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  big?: boolean;
  onReject?: () => void;
}) {
  if (place === "entry") {
    return (
      <>
        <PinDots length={value.length} />
        <PinPad value={value} onChange={onChange} onSubmit={onSubmit ?? (() => undefined)} submitLabel={submitLabel} disabled={disabled} />
      </>
    );
  }
  return (
    <>
      <PinInput value={value} onChange={onChange} label={label} id={id} autoFocus={autoFocus} inputRef={inputRef} big={big} onReject={onReject} />
      {padInDialogs && (
        <div className="uk-pinpad uk-pinpad--dialog">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"].map((d) =>
            d === "" ? (
              <span key="gap" />
            ) : (
              <button
                key={d}
                type="button"
                className="uk-pinpad__key"
                aria-label={d === "⌫" ? tr("kit.erase_digit") : undefined}
                disabled={disabled}
                onClick={() => onChange(d === "⌫" ? value.slice(0, -1) : pinPush(value, d))}
              >
                {d}
              </button>
            ),
          )}
        </div>
      )}
    </>
  );
}
