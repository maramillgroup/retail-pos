import { useBackdropClose } from "./backdrop";
import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { PickList } from "./picklist";
import { tr } from "./i18n";

/**
 * Виды кнопок ui-kit (§8.3, ADR-0036 п. 1): главная, вторичная, опасная, текстовая. Ещё три вида — `IconButton`
 * (значок), `Segmented` (сегменты), `Pill` (таблетка) и плитка выбора `ChoiceTile` — в `buttons.tsx`. Своего вида у
 * экрана нет: класса и стиля кнопке не передать.
 */
export type ButtonVariant = "primary" | "secondary" | "danger" | "text";

export function Button({
  variant = "secondary",
  block,
  size,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "style"> & {
  variant?: ButtonVariant;
  block?: boolean;
  /** `lg` — 48 px (токен `--control-h-lg`): только внизу боковых панелей и окон подтверждения. */
  size?: "lg";
}) {
  const cls = ["uk-btn", `uk-btn--${variant}`, block && "uk-btn--block", size === "lg" && "uk-btn--lg"].filter(Boolean).join(" ");
  return <button type="button" className={cls} {...rest} />;
}

/** Кнопка-значок: подпись обязательна (подсказка и имя для экранного диктора). */
export function IconButton({
  label,
  children,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & { label: string; children: ReactNode }) {
  return (
    <button type="button" className="uk-icon-btn" aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

export function TextField({
  label,
  hint,
  error,
  pin,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string; pin?: boolean }) {
  const id = useId();
  return (
    <div className="uk-field">
      <label className="uk-field__label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className={pin ? "uk-input uk-input--pin" : "uk-input"}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-note` : undefined}
        {...rest}
      />
      {error ? (
        <span id={`${id}-note`} className="uk-field__error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span id={`${id}-note`} className="uk-field__hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Выпадающий список с подписью (поле формы, 8.4). Пункты — `<option>` (и `<optgroup>`) в `children`, как раньше, но
 * рисуется списком ui-kit, а не системным: своя стрелка, поиск у длинных справочников, Esc не закрывает панель
 * (§8.3; замечания 16 к b1.3, 10 к b1.4). `onChange` получает `{ target: { value } }`, как у `<select>`.
 */
export function Select({
  label,
  hint,
  error,
  children,
  value,
  onChange,
  disabled,
  "aria-label": ariaLabel,
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: string; error?: string }) {
  const id = useId();
  const options = optionsOf(children);
  return (
    <div className="uk-field">
      <label className="uk-field__label" htmlFor={id}>
        {label}
      </label>
      <PickList
        id={id}
        label={ariaLabel ?? label.replace(/\s*\*$/, "")}
        value={value === undefined || value === null ? "" : String(value)}
        options={options}
        disabled={disabled}
        invalid={Boolean(error)}
        placeholder={placeholderOf(children)}
        onChange={(v) => onChange?.({ target: { value: v }, currentTarget: { value: v } } as unknown as ChangeEvent<HTMLSelectElement>)}
      />
      {error ? (
        <span id={`${id}-note`} className="uk-field__error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span id={`${id}-note`} className="uk-field__hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Замена `<select>` один-в-один (те же `id`, `value`, `onChange`, `<option>` внутри), но список ui-kit. Подпись берётся
 * из `aria-label` или из `<label for>` поля формы (PanelRow, FilterField).
 */
export function SelectBox({
  id,
  value,
  onChange,
  children,
  disabled,
  "aria-label": ariaLabel,
}: SelectHTMLAttributes<HTMLSelectElement>) {
  const [named, setNamed] = useState(ariaLabel ?? "");
  useLayoutEffect(() => {
    if (ariaLabel || !id) return;
    const l = [...document.querySelectorAll("label")].find((x) => x.htmlFor === id);
    if (l) setNamed((l.textContent ?? "").replace(/\s*\*\s*$/, "").trim());
  }, [id, ariaLabel]);
  const options = optionsOf(children);
  return (
    <PickList
      id={id}
      label={ariaLabel ?? named}
      value={value === undefined || value === null ? "" : String(value)}
      options={options}
      disabled={disabled}
      placeholder={placeholderOf(children)}
      onChange={(v) => onChange?.({ target: { value: v }, currentTarget: { value: v } } as unknown as ChangeEvent<HTMLSelectElement>)}
    />
  );
}

/** Подпись пустого значения. `<option value="" disabled>` — только подпись: в списке такого пункта нет (замечание 616). */
function placeholderOf(children: ReactNode): string {
  const empty = Children.toArray(children).find((ch) => isValidElement(ch) && ch.type === "option" && (ch.props as { value?: unknown }).value === "");
  return empty === undefined ? "—" : textOf(empty);
}

/** `<option>` и `<optgroup>` из `children` — в пункты списка ui-kit (группа — заголовком). */
function optionsOf(children: ReactNode, group?: string): [string, string, string][] {
  const out: [string, string, string][] = [];
  Children.forEach(children, (ch) => {
    if (!isValidElement(ch)) return;
    const p = ch.props as { value?: unknown; children?: ReactNode; label?: string; disabled?: boolean };
    if (ch.type === "optgroup") out.push(...optionsOf(p.children, p.label));
    else if (ch.type === "option" && !p.disabled) out.push([String(p.value ?? textOf(p.children)), textOf(p.children), group ?? ""]);
    else if (ch.type === Fragment) out.push(...optionsOf(p.children, group));
  });
  return out;
}

function textOf(n: ReactNode): string {
  if (n === null || n === undefined || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(textOf).join("");
  if (isValidElement(n)) return textOf((n.props as { children?: ReactNode }).children);
  return "";
}

export function Banner({
  kind,
  children,
  action,
}: {
  kind: "error" | "warn" | "info";
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className={`uk-banner uk-banner--${kind}`} role={kind === "error" ? "alert" : "status"}>
      <span className="uk-banner__text">{children}</span>
      {action}
    </div>
  );
}

/** Ошибка с повтором (8.6): введённые данные не теряются — их хранит вызывающий экран. */
export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Banner
      kind="error"
      action={
        onRetry ? (
          <Button variant="secondary" onClick={onRetry}>
            {tr("kit.retry")}
          </Button>
        ) : undefined
      }
    >
      {message}
    </Banner>
  );
}

/** Пусто (8.6): одна строка о том, что здесь будет, и действие, если оно есть. */
export function EmptyState({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className="uk-empty">
      <span>{text}</span>
      {action}
    </div>
  );
}

export function Skeleton({ width = "100%" }: { width?: string }) {
  return <span className="uk-skeleton" style={{ width }} aria-hidden="true" />;
}

/** Окно с вводом поверх всего: закрывают кнопка и Esc, щелчок по затемнению — нет (замечание 444). */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const id = useId();
  const ref = useRef<HTMLElement>(null);
  // Курсор ставится один раз при открытии: каждая перерисовка экрана забирала его из поля (замечание 467).
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    // Недоступная «−» курсор не берёт: он оставался в поле под окном (замечание 467).
    ref.current?.querySelector<HTMLElement>("input:not(:disabled), button:not(:disabled)")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus({ preventScroll: true });
    };
  }, []);
  const backdrop = useBackdropClose(undefined);
  return (
    <div
      className="uk-scrim"
      {...backdrop}
    >
      <section ref={ref} className="uk-dialog" role="dialog" aria-modal="true" aria-labelledby={id}>
        <h2 id={id} className="uk-dialog__title">
          {title}
        </h2>
        {children}
      </section>
    </div>
  );
}

/**
 * Сообщение о результате внизу экрана на 4 секунды (8.3). `top` — в верхней полосе: экран до низа занят строками с
 * переключателями, и закрывать их нельзя (замечание 1313). На телефоне место ищет `app/toasts.ts`.
 */
export function Toast({ message, top, onDone }: { message: string; top?: boolean; onDone: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onDone, 4000);
    return () => window.clearTimeout(t);
  }, [message, onDone]);
  return (
    <div className="uk-toast" data-top={top || undefined} role="status">
      {message}
    </div>
  );
}

export interface KpiItem {
  label: string;
  value: string;
  sub?: string;
  /** Изменение к прошлому периоду: `good` — к лучшему (зелёным), `bad` — к худшему, без вида — не изменилось. */
  change?: { text: string; tone?: "good" | "bad" };
}

/**
 * Плашки-показатели над списком (макеты Shifts: «Сейчас», «В кассе наличными»; Main и Analytics — с изменением к
 * прошлому периоду). `dense` — пять-шесть в ряд.
 */
export function KpiCards({ label, items, dense }: { label: string; items: KpiItem[]; dense?: boolean }) {
  return (
    <div className={dense ? "uk-kpis uk-kpis--six" : "uk-kpis"} role="group" aria-label={label}>
      {items.map((k) => (
        <div key={k.label} className="uk-kpi">
          <small>{k.label}</small>
          <b>{k.value}</b>
          {k.sub && <span>{k.sub}</span>}
          {k.change && <span className={k.change.tone === "good" ? "uk-kpi__change uk-kpi__change--up" : k.change.tone === "bad" ? "uk-kpi__change uk-kpi__change--down" : "uk-kpi__change"}>{k.change.text}</span>}
        </div>
      ))}
    </div>
  );
}
