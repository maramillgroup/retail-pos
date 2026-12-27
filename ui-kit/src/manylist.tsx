import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { boxInWindow } from "./place";
import { tr } from "./i18n";

/** Пункт списка с отметками; `why` — почему его нельзя изменить («нет права») или откуда отметка («по роли»). */
export interface ManyOption {
  key: string;
  label: string;
  group?: string;
  on: boolean;
  why?: string;
}

/**
 * Список выбора, в котором отмечается несколько пунктов (ADR-0102): вид тот же, что у `PickList`, но нажатие ставит или
 * снимает отметку, а список остаётся открытым. ↑↓ — по пунктам, пробел и Enter — отметить, Esc и щелчок мимо — закрыть.
 */
export function ManyList({ label, text, options, disabled, onPick }: { label: string; text: string; options: ManyOption[]; disabled?: boolean; onPick: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const items = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => !box.current?.contains(e.target as Node) && setOpen(false);
    // Esc закрывает только список, а не окно или панель под ним.
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      btn.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  const toggle = () => {
    const r = btn.current && boxInWindow(btn.current);
    // Внизу нет места — список открывается вверх, как у `PickList`.
    setUp(Boolean(r && r.height - r.bottom < 380 && r.top > r.height - r.bottom));
    setOpen((o) => !o);
  };
  const onKey = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === "Tab") return setOpen(false);
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    all[Math.min(all.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };
  return (
    <span className="uk-pick uk-many" ref={box} onKeyDown={onKey}>
      <button ref={btn} type="button" className="uk-pick__btn" aria-label={`${label}: ${text}`} aria-haspopup="listbox" aria-expanded={open} disabled={disabled} onClick={toggle}>
        {text}
      </button>
      {open && (
        <span className={up ? "uk-pick__pop uk-pick__pop--up" : "uk-pick__pop"}>
          <ul ref={list} className="uk-pick__list" role="listbox" aria-multiselectable="true" aria-label={label}>
            {options.length === 0 && <li className="uk-pick__none">{tr("kit.nothing_to_pick")}</li>}
            {options.map((o, i) => [
              o.group && o.group !== options[i - 1]?.group && (
                <li key={`g${o.group}`} role="presentation" className="uk-pick__group">
                  {o.group}
                </li>
              ),
              <li
                key={o.key}
                role="option"
                tabIndex={-1}
                aria-selected={o.on}
                aria-disabled={o.why ? true : undefined}
                className={o.why ? "uk-pick__opt uk-pick__opt--off" : "uk-pick__opt"}
                onClick={() => !o.why && onPick(o.key)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  if (!o.why) onPick(o.key);
                }}
              >
                <span className="uk-many__check" aria-hidden="true" />
                <span>
                  {o.label}
                  {o.why && <small className="uk-pick__why"> · {o.why}</small>}
                </span>
              </li>,
            ])}
          </ul>
        </span>
      )}
    </span>
  );
}
