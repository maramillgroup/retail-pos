import { useState, type InputHTMLAttributes } from "react";

/**
 * Поля ввода с правилами (замечания 2, 3, 10, 16, 17 к сборке b1.2): деньги — только цифры с разрядами «24 000»,
 * процент — цифры, минус и запятая, количество — цифрами и кнопками, текст — с пределом длины и счётчиком «35/40».
 * Ошибка — у поля: `PanelRow error`, к первой ошибке — `scrollToFirstError()`.
 */

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "type"> & { value: string; onChange: (v: string) => void };

/** «24000» → «24 000»: только цифры, без ведущих нулей, не больше 9 цифр. */
export function moneyText(raw: string): string {
  const digits = raw.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 9);
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

/** «−12,5»: минус только в начале, одна запятая, до двух знаков после неё. */
export function percentText(raw: string): string {
  const s = raw.replace(/[−–]/g, "-").replace(/\./g, ",");
  const negative = s.trimStart().startsWith("-");
  const [whole, ...rest] = s.replace(/[^\d,]/g, "").split(",");
  const body = rest.length ? `${whole.slice(0, 5)},${rest.join("").slice(0, 2)}` : whole.slice(0, 5);
  return `${negative ? "−" : ""}${body}`;
}

/** Сумма в тенге: буквы и знаки не вводятся, разряды — пробелами, как в таблицах. */
export function MoneyInput({ value, onChange, ...rest }: InputProps) {
  return <input {...rest} type="text" inputMode="numeric" autoComplete="off" value={value} onChange={(e) => onChange(moneyText(e.target.value))} />;
}

/** Процент: цифры, минус и запятая. */
export function PercentInput({ value, onChange, ...rest }: InputProps) {
  return <input {...rest} type="text" inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(percentText(e.target.value))} />;
}

/** Текст с пределом длины: больше не вводится, при вводе — счётчик «35/40». */
export function CountedInput({ value, onChange, maxLength, ...rest }: InputProps & { maxLength: number }) {
  const [focused, setFocused] = useState(false);
  return (
    <span className="uk-counted">
      <input
        {...rest}
        type="text"
        value={value}
        maxLength={maxLength}
        onFocus={(e) => {
          setFocused(true);
          rest.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          rest.onBlur?.(e);
        }}
        onChange={(e) => onChange(e.target.value.slice(0, maxLength))}
      />
      {(focused || value.length >= maxLength) && (
        <span className={value.length >= maxLength ? "uk-counted__n uk-counted__n--full" : "uk-counted__n"} aria-live="polite">
          {value.length}/{maxLength}
        </span>
      )}
    </span>
  );
}

/** Количество: «−», число (можно набрать цифрами) и «+» (замечание 10). */
export function QtyStepper({ label, value, onChange, max = 9999, disabled }: { label: string; value: number; onChange: (v: number) => void; max?: number; disabled?: boolean }) {
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button type="button" className="stepper__btn" aria-label="Меньше" disabled={disabled || value <= 0} onClick={() => onChange(Math.max(0, value - 1))}>
        −
      </button>
      <input
        className="stepper__value stepper__input uk-num"
        type="text"
        inputMode="numeric"
        aria-label={`${label}: количество`}
        value={String(value)}
        disabled={disabled}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onChange(Math.min(max, Number(e.target.value.replace(/\D/g, "").slice(0, 5) || "0")))}
      />
      <button type="button" className="stepper__btn" aria-label="Больше" disabled={disabled || value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        +
      </button>
    </span>
  );
}

/** К первому полю с ошибкой: прокрутить и поставить курсор (замечание 2). */
export function scrollToFirstError(root: ParentNode = document): void {
  requestAnimationFrame(() => {
    const row = root.querySelector(".uk-sp__field--err, .uk-field--err");
    if (!row) return;
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    row.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea, button")?.focus({ preventScroll: true });
  });
}
