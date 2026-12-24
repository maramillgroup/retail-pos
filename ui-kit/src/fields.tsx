import { useEffect, useState, type InputHTMLAttributes } from "react";
import { NumberField, QTY_RULES, moneyRules, numberError, parseNumber, percentRules, useNumbers, type NumberRules } from "./number";
import { tr } from "./i18n";

/**
 * Поля ввода с правилами (замечания 2, 3, 10, 16, 17 к сборке b1.2): деньги — только цифры с разрядами «24 000»,
 * процент — цифры, минус и запятая, количество — цифрами и кнопками, текст — с пределом длины и счётчиком «35/40».
 * Ошибка — у поля: `PanelRow error`, к первой ошибке — `scrollToFirstError()`.
 */

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "type"> & { value: string; onChange: (v: string) => void };

/** Сумма в тенге: общее числовое поле с правилами магазина (тиыны, до 100 000 000 ₸; ADR-0033). */
export function MoneyInput({ value, onChange, ...rest }: InputProps & { showError?: boolean }) {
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
export function QtyStepper({
  label,
  value,
  onChange,
  rules = QTY_RULES,
  disabled,
  onInvalid,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  rules?: NumberRules;
  disabled?: boolean;
  onInvalid?: (bad: boolean) => void;
}) {
  const [bad, setBad] = useState(false);
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button type="button" className="stepper__btn" aria-label={tr("kit.less")} disabled={disabled || bad || value <= (rules.min ?? 0)} onClick={() => onChange(value - 1)}>
        −
      </button>
      <QtyInput className="stepper__value stepper__input uk-num" label={label} value={value} rules={rules} disabled={disabled}
        onChange={onChange}
        onInvalid={(b) => {
          setBad(b);
          onInvalid?.(b);
        }}
      />
      <button type="button" className="stepper__btn" aria-label={tr("kit.more")} disabled={disabled || bad || (rules.max !== undefined && value >= rules.max)} onClick={() => onChange(value + 1)}>
        +
      </button>
    </span>
  );
}

/**
 * Поле количества в ступеньке: свой текст, число отдаётся, только когда оно верное. Неверное (2,5, −3, 1000)
 * остаётся в поле и после выхода из него — с ошибкой у поля («Только целое число», «Не больше 999»), а основная
 * кнопка панели не срабатывает, пока ошибка есть (замечание 1 к b1.4). «−» и «+» ставят верное число.
 */
export function QtyInput({
  label,
  value,
  rules,
  onChange,
  onInvalid,
  onError,
  className,
  disabled,
}: {
  /** Текст ошибки — форма показывает его сама (таблица размеров — под таблицей); у поля — только красная рамка. */
  onError?: (message: string | null) => void;
  label: string;
  value: number;
  rules: NumberRules;
  onChange: (v: number) => void;
  /** Текст в поле неверный (2,5, 1000) — форма не считает по нему итог «· 102 пары» (замечание 15 к b1.5). */
  onInvalid?: (bad: boolean) => void;
  className?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(String(value));
  // Число поменяли снаружи («−», «+», сложение строк) — поле показывает его; свой неверный текст не трогается.
  useEffect(() => {
    setText((t) => (parseNumber(t, rules) === value ? t : String(value)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <NumberField
      className={className}
      aria-label={tr("kit.qty_of", { label })}
      rules={rules}
      disabled={disabled}
      value={text}
      onFocus={(e) => e.currentTarget.select()}
      showError={!onError}
      onChange={(v) => {
        setText(v);
        const n = parseNumber(v, rules);
        onInvalid?.(Boolean(v.trim()) && n === null);
        onError?.(v.trim() ? numberError(v, rules) : null);
        if (n !== null) onChange(n);
      }}
    />
  );
}

/** К первому полю с ошибкой: прокрутить и поставить курсор (замечание 2). */
export function scrollToFirstError(root: ParentNode = document): void {
  // Курсор переносится на следующем кадре; если человек за это время сам перешёл в другое поле и печатает там —
  // не перехватывать: иначе набранное уходит в поле с ошибкой.
  const was = document.activeElement;
  // Форма, которая перед проверкой ждала ответ сервера, рисует ошибки позже первого кадра — подождать их (до 0,5 с).
  let frames = 30;
  const find = () => {
    const now = document.activeElement;
    if (now !== was && now instanceof HTMLElement && now.matches("input, textarea, select, [contenteditable]")) return;
    // Первое сверху, где бы ошибка ни стояла: у поля формы, в таблице размеров, у цены переоценки (замечание 407).
    const row = root.querySelector('.uk-sp__field--err, .uk-field--err, .uk-numf--err, [data-field-error], [aria-invalid="true"]');
    if (!row) {
      if (--frames > 0) requestAnimationFrame(find);
      return;
    }
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    const field =
      (row.matches("input, select, textarea, button") ? (row as HTMLElement) : null) ??
      row.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      row.querySelector<HTMLElement>(".uk-stepper__input") ??
      row.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea, button");
    field?.focus({ preventScroll: true });
  };
  requestAnimationFrame(find);
}
