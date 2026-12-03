import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";

type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

export function Button({
  variant = "secondary",
  block,
  large,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; block?: boolean; large?: boolean }) {
  const cls = ["uk-btn", `uk-btn--${variant}`, block && "uk-btn--block", large && "uk-btn--lg", className]
    .filter(Boolean)
    .join(" ");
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

/** Выпадающий список с подписью (поле формы, 8.4). Пункты — `<option>` в `children`. */
export function Select({
  label,
  hint,
  error,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: string; error?: string }) {
  const id = useId();
  return (
    <div className="uk-field">
      <label className="uk-field__label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="uk-input uk-select"
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-note` : undefined}
        {...rest}
      >
        {children}
      </select>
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
          <Button variant="ghost" onClick={onRetry}>
            Повторить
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

/** Окно поверх всего; Esc и щелчок по затемнению закрывают. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const id = useId();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("input, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus();
    };
  }, [onClose]);
  return (
    <div
      className="uk-scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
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

/** Сообщение о результате внизу экрана на 4 секунды (8.3). */
export function Toast({ message, onDone }: { message: string; onDone: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onDone, 4000);
    return () => window.clearTimeout(t);
  }, [message, onDone]);
  return (
    <div className="uk-toast" role="status">
      {message}
    </div>
  );
}
