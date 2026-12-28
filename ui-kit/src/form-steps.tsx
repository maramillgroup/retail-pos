import { useId, useState, type InputHTMLAttributes } from "react";
import { tr } from "./i18n";

/** Шаги над полями одной формы: «1. Старый», «2. Новый», «3. Повтор» (ADR-0118). Нажатие ставит курсор в поле шага. */
export function FormSteps({ steps, at, onStep }: { steps: string[]; at: number; onStep: (i: number) => void }) {
  return (
    <div className="uk-fsteps" role="group" aria-label={tr("kit.steps")}>
      {steps.map((text, i) => (
        <button key={text} type="button" data-done={i <= at || undefined} aria-current={i === at ? "step" : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => onStep(i)}>
          {`${i + 1}. ${text}`}
        </button>
      ))}
    </div>
  );
}

/** Поле пароля с «Показать» / «Скрыть». Ошибка — вместо подписи, у своего поля. */
export function PasswordField({ label, error, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string | null }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className={error ? "uk-field uk-field--err" : "uk-field"}>
      <label className="uk-field__label" htmlFor={id}>
        {label}
      </label>
      <span className="uk-pass">
        <input {...rest} id={id} className="uk-input" type={open ? "text" : "password"} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-note` : undefined} />
        <button type="button" aria-describedby={id} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!open)}>
          {tr(open ? "kit.hide" : "kit.show")}
        </button>
      </span>
      {error && (
        <span id={`${id}-note`} className="uk-field__error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
