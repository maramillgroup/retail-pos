import { useEffect } from "react";

export const PIN_LENGTH = 4;

/** Добавить цифру к PIN (не длиннее 4). */
export function pinPush(pin: string, digit: string): string {
  return pin.length >= PIN_LENGTH || !/^\d$/.test(digit) ? pin : pin + digit;
}

export function PinDots({ length }: { length: number }) {
  return (
    <div className="uk-pin-dots" role="status" aria-label={`Введено цифр: ${length} из ${PIN_LENGTH}`}>
      {Array.from({ length: PIN_LENGTH }, (_, i) => (
        <span key={i} className="uk-pin-dot" data-on={i < length ? "true" : "false"} />
      ))}
    </div>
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
  submitLabel = "Войти",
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
        Стереть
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
