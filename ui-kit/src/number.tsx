import { currencySign } from "./format";
import { createContext, useContext, type InputHTMLAttributes } from "react";
import { tr } from "./i18n";

/**
 * Общее числовое поле (замечание 1 к b1.3, ADR-0033): деньги, проценты, количество — одним правилом на всех экранах.
 * Разделитель — запятая или точка; пробелы разрядов ставятся при наборе; ничего не исправляется молча — лишний знак,
 * буква, второй разделитель, больше знаков после запятой или выход за предел — ошибка у поля.
 */

export interface NumberRules {
  /** Знаков после запятой: деньги — 2 (с тиынами) или 0; проценты — из настроек; количество — у единицы. */
  decimals: number;
  min?: number;
  max?: number;
  /** Можно с минусом (процент изменения). */
  signed?: boolean;
  /** Единица в тексте ошибки: «Не больше 100 000 000 ₸» (замечание 77 к b1.6). */
  unit?: string;
}

/** Настройки магазина «Числа и округление» (сервер `/core/settings/numbers`). */
export interface NumberSettings {
  tiyn: boolean;
  /** Знаков у цен: 0, 1 или 2 (ADR-0044 п. 2). */
  price_decimals: number;
  percent_decimals: number;
  revalue_step: number;
}

export const DEFAULT_NUMBERS: NumberSettings = { tiyn: true, price_decimals: 2, percent_decimals: 2, revalue_step: 100 };

/** Знаков после запятой у цен по настройке магазина. */
export function priceDecimals(n: NumberSettings): number {
  return n.tiyn ? n.price_decimals : 0;
}
export const NumbersContext = createContext<NumberSettings>(DEFAULT_NUMBERS);
export const useNumbers = () => useContext(NumbersContext);

/** Цена за единицу: до 100 000 000 ₸, с тиынами или без (ADR-0033, замечание 4 к b1.2). */
export function moneyRules(n: NumberSettings): NumberRules {
  return { decimals: priceDecimals(n), min: 0, max: 100_000_000, unit: currencySign() };
}

/** Процент изменения (переоценка, наценка, скидка). */
export function percentRules(n: NumberSettings): NumberRules {
  return { decimals: n.percent_decimals, signed: true, min: -99.99, max: 10_000 };
}

/** Количество штучного товара (пара, шт., компл.): целое от 1 до 999. */
export const QTY_RULES: NumberRules = { decimals: 0, min: 1, max: 999 };

const ALLOWED = /^[\s\u00a0\d.,−-]*$/;

/** Набранный текст → вид поля: разряды пробелами, «.» → «,», «-» → «−». Неверный текст остаётся как есть. */
export function numberText(raw: string): string {
  if (!ALLOWED.test(raw)) return raw;
  const t = raw.replace(/[\s\u00a0]/g, "").replace(/\./g, ",").replace(/-/g, "−");
  if (!t) return "";
  const minus = t.startsWith("−") ? "−" : "";
  const body = minus ? t.slice(1) : t;
  const cut = body.indexOf(",");
  const whole = cut < 0 ? body : body.slice(0, cut);
  const rest = cut < 0 ? "" : body.slice(cut);
  if (!/^\d*$/.test(whole)) return t;
  return `${minus}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}${rest}`;
}

/** Ошибка у поля или `null`; пустое поле — не ошибка (обязательность проверяет форма). */
export function numberError(text: string, rules: NumberRules): string | null {
  // Подорожание показывается с «+»: «+8,33 %» — верное число (замечание 1015).
  const t = text.replace(/[\s\u00a0]/g, "").replace(rules.signed ? /^\+(?=\d)/ : /^$/, "");
  if (!t) return null;
  if (!ALLOWED.test(t)) return rules.decimals > 0 ? tr("kit.num_one_sep") : tr("kit.num_digits");
  const norm = t.replace(/\./g, ",").replace(/-/g, "−");
  const minus = norm.startsWith("−");
  const body = minus ? norm.slice(1) : norm;
  if (body.includes("−")) return tr("kit.num_minus_start");
  if (minus && !rules.signed) return tr("kit.num_no_minus");
  const parts = body.split(",");
  if (parts.length > 2) return tr("kit.num_single_sep");
  if (!/^\d+$/.test(parts[0] || "0") || (parts.length === 2 && !/^\d*$/.test(parts[1]))) return tr("kit.num_digits");
  if (parts.length === 2 && rules.decimals === 0) return tr("kit.num_integer");
  if (parts.length === 2 && parts[1].length > rules.decimals) return tr("kit.num_max_decimals", { decimals: rules.decimals, decimals2: rules.decimals === 1 ? tr("kit.sign_few") : tr("kit.sign_many") });
  const v = (minus ? -1 : 1) * Number(`${parts[0] || "0"}.${parts[1] ?? ""}`);
  // Число с единицей не разрывается: «100 000 000 ₸» — одной строкой (замечание 77).
  const limit = (n: number) => `${show(n)}${rules.unit ? ` ${rules.unit}` : ""}`.replace(/ /g, "\u00a0");
  if (rules.max !== undefined && v > rules.max) return tr("kit.num_max", { max: limit(rules.max) });
  if (rules.min !== undefined && v < rules.min) return tr("kit.num_min", { min: limit(rules.min) });
  return null;
}

function show(v: number): string {
  return String(v).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

/** Число из поля или `null` (пусто или ошибка). */
export function parseNumber(text: string, rules: NumberRules): number | null {
  if (!text.trim() || numberError(text, rules)) return null;
  return Number(text.replace(/[\s\u00a0]/g, "").replace(/,/g, ".").replace(/−/g, "-"));
}

/** Сумма из поля в тиынах или `null`. */
export function parseMoneyField(text: string, rules: NumberRules): number | null {
  const v = parseNumber(text, rules);
  return v === null ? null : Math.round(v * 100);
}

/** Число → текст поля: 12345.5 → «12 345,5». */
export function numberField(v: number | null, decimals = 2): string {
  if (v === null) return "";
  const fixed = Number.isInteger(v) ? String(v) : v.toFixed(decimals).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return numberText(fixed);
}

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "type"> & {
  value: string;
  onChange: (v: string) => void;
  rules: NumberRules;
  /** Ошибка под полем (по умолчанию да); в узких местах (ступенька) — только красная рамка и подсказка. */
  showError?: boolean;
};

/** Числовое поле: без автозамены и подсказок системы, ошибка — у поля. */
export function NumberField({ value, onChange, rules, showError = true, className, ...rest }: FieldProps) {
  const error = numberError(value, rules);
  const input = (
    <input
      {...rest}
      className={className}
      type="text"
      inputMode={rules.decimals > 0 ? "decimal" : "numeric"}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      aria-invalid={error ? true : rest["aria-invalid"]}
      title={error ?? rest.title}
      value={value}
      onChange={(e) => onChange(numberText(e.target.value))}
    />
  );
  if (!showError) return input;
  return (
    <span className={error ? "uk-numf uk-numf--err" : "uk-numf"}>
      {input}
      {error && (
        <span className="uk-numf__err" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
