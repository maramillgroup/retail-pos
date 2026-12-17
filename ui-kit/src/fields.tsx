import { useState, type InputHTMLAttributes } from "react";
import { NumberField, QTY_RULES, moneyRules, parseNumber, percentRules, useNumbers, type NumberRules } from "./number";

/**
 * Поля ввода с правилами (замечания 2, 3, 10, 16, 17 к сборке b1.2): деньги — только цифры с разрядами «24 000»,
 * процент — цифры, минус и запятая, количество — цифрами и кнопками, текст — с пределом длины и счётчиком «35/40».
 * Ошибка — у поля: `PanelRow error`, к первой ошибке — `scrollToFirstError()`.
 */

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "type"> & { value: string; onChange: (v: string) => void };

/** Сумма в тенге: общее числовое поле с правилами магазина (тиыны, до 100 000 000 ₸; ADR-0033). */
export function MoneyInput({ value, onChange, ...rest }: InputProps) {
  const n = useNumbers();
  return <NumberField {...rest} rules={moneyRules(n)} value={value} onChange={onChange} />;
}

/** Процент изменения: общее числовое поле, знаков — из настроек магазина. */
export function PercentInput({ value, onChange, ...rest }: InputProps) {
  const n = useNumbers();
  return <NumberField {...rest} rules={percentRules(n)} value={value} onChange={onChange} showError={false} />;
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

/** Количество: «−», число (набирается цифрами) и «+»; неверное число — красная рамка, а не молчаливая правка. */
export function QtyStepper({ label, value, onChange, rules = QTY_RULES, disabled }: { label: string; value: number; onChange: (v: number) => void; rules?: NumberRules; disabled?: boolean }) {
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button type="button" className="stepper__btn" aria-label="Меньше" disabled={disabled || value <= (rules.min ?? 0)} onClick={() => onChange(value - 1)}>
        −
      </button>
      <QtyInput className="stepper__value stepper__input uk-num" label={label} value={value} rules={rules} disabled={disabled} onChange={onChange} />
      <button type="button" className="stepper__btn" aria-label="Больше" disabled={disabled || (rules.max !== undefined && value >= rules.max)} onClick={() => onChange(value + 1)}>
        +
      </button>
    </span>
  );
}

/**
 * Поле количества в ступеньке: свой текст, число отдаётся, только когда оно верное; неверное (2,5, −3, 1000) —
 * красная рамка и подсказка, значение не меняется молча (замечание 1 к b1.3).
 */
export function QtyInput({ label, value, rules, onChange, className, disabled }: { label: string; value: number; rules: NumberRules; onChange: (v: number) => void; className?: string; disabled?: boolean }) {
  const [text, setText] = useState(String(value));
  const [editing, setEditing] = useState(false);
  const shown = editing ? text : String(value);
  return (
    <NumberField
      className={className}
      aria-label={`${label}: количество`}
      rules={rules}
      showError={false}
      disabled={disabled}
      value={shown}
      onFocus={(e) => {
        setEditing(true);
        setText(String(value));
        e.currentTarget.select();
      }}
      onBlur={() => setEditing(false)}
      onChange={(v) => {
        setText(v);
        const n = parseNumber(v, rules);
        if (n !== null) onChange(n);
      }}
    />
  );
}

/** К первому полю с ошибкой: прокрутить и поставить курсор (замечание 2). */
export function scrollToFirstError(root: ParentNode = document): void {
  requestAnimationFrame(() => {
    const row = root.querySelector(".uk-sp__field--err, .uk-field--err, .uk-numf--err");
    if (!row) return;
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    row.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea, button")?.focus({ preventScroll: true });
  });
}
