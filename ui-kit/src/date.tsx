import { useEffect, useId, useState } from "react";

/** «2026-12-03» → «03.12.2026». */
export function isoToRu(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${m[3]}.${m[2]}.${m[1]}` : "";
}

/** «03.12.2026» → «2026-12-03»; неполная или несуществующая дата — null. */
export function ruToIso(text: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

/** Ввод цифр с точками на месте: «0312» → «03.12». */
export function maskRuDate(text: string): string {
  const d = text.replace(/\D/g, "").slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4, 8)].filter(Boolean).join(".");
}

/**
 * Дата в формате пакета страны (KZ: дд.мм.гггг, ТЗ 7.7) — не зависит от языка системы.
 * Значение — ISO `ГГГГ-ММ-ДД` или пусто.
 */
export function DateField({
  label,
  value,
  onChange,
  disabled,
  hideLabel,
}: {
  label: string;
  value: string;
  onChange: (iso: string) => void;
  disabled?: boolean;
  hideLabel?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(isoToRu(value));
  const [error, setError] = useState(false);
  useEffect(() => {
    setText(isoToRu(value));
    setError(false);
  }, [value]);
  return (
    <div className="uk-field">
      <label className={hideLabel ? "uk-visually-hidden" : "uk-field__label"} htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="uk-input"
        inputMode="numeric"
        placeholder="дд.мм.гггг"
        value={text}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(e) => {
          const t = maskRuDate(e.target.value);
          setText(t);
          if (t === "") {
            setError(false);
            onChange("");
            return;
          }
          const iso = ruToIso(t);
          setError(t.length === 10 && iso === null);
          if (iso) onChange(iso);
        }}
      />
    </div>
  );
}
