import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

/**
 * Список выбора ui-kit вместо системного (замечание 18 к b1.2): открывается на подсказанном значении (`anchor`),
 * но сам ничего не выбирает; ↑↓ и Enter, набор цифр — к значению, Esc и щелчок мимо — закрыть без изменений.
 */
export function PickList({
  label,
  value,
  options,
  onChange,
  anchor,
  placeholder = "—",
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
  /** Где открыть список, если значения нет: последний выбор, середина. */
  anchor?: string | null;
  placeholder?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const box = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const current = options.find(([v]) => v === value);

  const show = () => {
    const at = options.findIndex(([v]) => v === (value || anchor));
    setActive(at >= 0 ? at : Math.floor(options.length / 2));
    setOpen(true);
  };
  const pick = (i: number) => {
    const o = options[i];
    if (o) onChange(o[0]);
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        show();
      }
      return;
    }
    if (e.key === "Escape") {
      // Только список: панель под ним не закрывается.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(active);
    } else if (e.key.length === 1) {
      const now = Date.now();
      const text = (now - typed.current.at < 800 ? typed.current.text : "") + e.key;
      typed.current = { text, at: now };
      const i = options.findIndex(([, t]) => t.toLowerCase().startsWith(text.toLowerCase()));
      if (i >= 0) setActive(i);
    }
  };

  return (
    <span className="uk-pick" ref={box}>
      <button
        type="button"
        className="uk-pick__btn"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
      >
        {current ? current[1] : placeholder}
      </button>
      {open && (
        <ul ref={list} id={`${id}-list`} className="uk-pick__list" role="listbox" aria-label={label}>
          {options.map(([v, t], i) => (
            <li
              key={v}
              data-i={i}
              role="option"
              aria-selected={v === value}
              className={i === active ? "uk-pick__opt uk-pick__opt--active" : "uk-pick__opt"}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(i)}
            >
              {t}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
