import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { fold } from "./format";
import { Icon } from "./icons";
import { boxInWindow } from "./place";
import { tr } from "./i18n";

/**
 * Список выбора ui-kit вместо системного (замечание 18 к b1.2): открывается на выбранном или подсказанном (`anchor`),
 * но сам ничего не выбирает; ↑↓ и Enter, набор цифр — к значению, Esc и щелчок мимо — закрыть без изменений.
 * Длинный справочник (больше 8 вариантов: поставщики, единицы, принтеры) — с полем поиска над списком
 * (замечание 16 к b1.3); поиск — без учёта регистра и одинаковых русских/латинских букв.
 */
export function PickList({
  label,
  value,
  options,
  onChange,
  anchor,
  placeholder = "—",
  search,
  disabled,
  id: buttonId,
  invalid,
  off,
  many = false,
}: {
  label: string;
  value: string;
  /** `[значение, текст]` или `[значение, текст, группа]` — группа выводится заголовком над своими пунктами. */
  options: ([string, string] | [string, string, string])[];
  onChange: (v: string) => void;
  /** Где открыть список, если значения нет: последний выбор. */
  anchor?: string | null;
  placeholder?: string;
  /** Поле поиска; по умолчанию — когда вариантов больше 8. */
  search?: boolean;
  disabled?: boolean;
  /** `id` кнопки — для `<label htmlFor>` поля формы. */
  id?: string;
  invalid?: boolean;
  /** Пункты, которые выбрать нельзя: значение → почему. Видны серыми с пояснением (замечание 90 к b1.6). */
  off?: Record<string, string>;
  /** Можно отметить несколько: `value` — значения через «;», пункт со значением `""` снимает все. Список не закрывается. */
  many?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // Внизу нет места — список открывается вверх (замечание 75 к b1.6).
  const [up, setUp] = useState(false);
  // В таблице (прокрутка вбок) список не обрезается краем таблицы — стоит поверх окна у кнопки (замечание 212).
  const [fixedAt, setFixedAt] = useState<CSSProperties | null>(null);
  const floating = fixedAt !== null;
  const [active, setActive] = useState(-1);
  const [q, setQ] = useState("");
  const box = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const chosen = many ? value.split(";").filter(Boolean) : [value];
  const picked = options.filter(([v]) => chosen.includes(v));
  const text = many && chosen.length > 2 ? tr("kit.chosen_count", { count: chosen.length }) : picked.map(([, t]) => t).join(", ") || (options.find(([v]) => v === value)?.[1] ?? placeholder);
  const marked = (v: string) => (many && v === "" ? chosen.length === 0 : chosen.includes(v));
  const withSearch = search ?? options.length > 8;
  const shown = useMemo(() => {
    const f = fold(q.trim());
    return f ? options.filter(([, t]) => fold(t).includes(f)) : options;
  }, [options, q]);

  const show = () => {
    // Ничего не выбрано и подсказать нечего — ни один пункт не подсвечен, иначе он кажется выбранным (замечание 529).
    const at = options.findIndex(([v]) => marked(v));
    setQ("");
    setActive(at >= 0 && (value || !anchor) ? at : options.findIndex(([v]) => v === anchor));
    // На Mac щелчок мышью не ставит курсор на кнопку, и стрелки с Enter уходили мимо списка (замечание 519).
    if (!withSearch) btn.current?.focus();
    const r = btn.current && boxInWindow(btn.current);
    // Высота списка — до ~320 px; нижняя кромка боковой панели с кнопками — около 90 px.
    const isUp = Boolean(r && r.height - r.bottom < 330 && r.top > r.height - r.bottom);
    setUp(isUp);
    setFixedAt(
      r && box.current?.closest(".uk-table-wrap")
        ? { position: "fixed", left: r.left, minWidth: r.width, ...(isUp ? { top: "auto", bottom: r.height - r.top + 4 } : { top: r.bottom + 4 }) }
        : null,
    );
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    btn.current?.focus();
  };
  const pick = (i: number) => {
    const o = shown[i];
    if (o && off?.[o[0]]) return;
    if (o && many) {
      setActive(i);
      if (!o[0]) return onChange("");
      const next = marked(o[0]) ? chosen.filter((v) => v !== o[0]) : options.map(([v]) => v).filter((v) => v === o[0] || chosen.includes(v));
      // Отмечено всё — то же, что «Все».
      return onChange(next.length === options.filter(([v]) => v).length ? "" : next.join(";"));
    }
    if (o) onChange(o[0]);
    close();
  };

  useEffect(() => {
    if (!open) return;
    // Прокрутка только самого списка: scrollIntoView сдвигал и рамку с полем поиска — «Все» уходила под поиск
    // (замечание 10 к b1.5).
    const box = list.current;
    const el = box?.querySelector<HTMLElement>(`[data-i="${active}"]`);
    if (box && el) {
      if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop - 4;
      else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight + 4;
    }
  }, [open, active]);
  // Esc в раскрытом списке закрывает только список — не панель фильтров и не боковую панель (замечание 9 к b1.5).
  // Ловится раньше всех: на Mac кнопка после щелчка мышью фокуса не получает, и клавиша уходила дальше.
  useEffect(() => {
    if (!open) return;
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      btn.current?.focus();
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    // Список поверх окна идёт за кнопкой при прокрутке страницы или таблицы (закрывался — и щелчок по пункту,
    // перед которым окно чуть прокрутилось, уходил мимо).
    const scrolled = (e: Event) => {
      if (!floating || box.current?.contains(e.target as Node)) return;
      const r = btn.current && boxInWindow(btn.current);
      if (!r) return;
      setFixedAt((f) => f && { ...f, left: r.left, ...(up ? { bottom: r.height - r.top + 4 } : { top: r.bottom + 4 }) });
    };
    window.addEventListener("scroll", scrolled, true);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("scroll", scrolled, true);
    };
  }, [open, floating, up]);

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
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(active);
    } else if (e.key === "Tab") {
      // Уходя к следующему полю, список закрывается: иначе раскрытыми оставались два (замечание 1020). Курсор — на кнопку,
      // дальше его переводит сам Tab, в том числе из строки поиска.
      btn.current?.focus();
      setOpen(false);
    } else if (!withSearch && e.key.length === 1) {
      const now = Date.now();
      const text = (now - typed.current.at < 800 ? typed.current.text : "") + e.key;
      typed.current = { text, at: now };
      const i = shown.findIndex(([, t]) => t.toLowerCase().startsWith(text.toLowerCase()));
      if (i >= 0) setActive(i);
    }
  };

  return (
    <span className="uk-pick" ref={box}>
      <button
        ref={btn}
        id={buttonId}
        type="button"
        aria-invalid={invalid ? true : undefined}
        className="uk-pick__btn"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
        onKeyDown={onKey}
      >
        {text}
      </button>
      {open && (
        // Щелчок в списке не доходит до <label> вокруг поля: иначе метка «нажимала» кнопку и список открывался снова
        // (замечание 75 к b1.6: «до» не закрывался после выбора).
        <span className={up ? "uk-pick__pop uk-pick__pop--up" : "uk-pick__pop"} style={fixedAt ?? undefined} onClick={(e) => e.preventDefault()}>
          {withSearch && (
            <input
              className="uk-pick__search"
              type="search"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder={tr("kit.search")}
              aria-label={tr("kit.search_in", { label })}
              aria-controls={`${id}-list`}
              data-no-dirty
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKey}
            />
          )}
          <ul ref={list} id={`${id}-list`} className="uk-pick__list" role="listbox" aria-label={label} aria-multiselectable={many || undefined}>
            {shown.length === 0 && <li className="uk-pick__none">{tr("kit.nothing_found")}</li>}
            {shown.map(([v, t, g], i) => [
              g && g !== shown[i - 1]?.[2] ? (
                <li key={`g:${g}:${i}`} role="presentation" className="uk-pick__group">
                  {g}
                </li>
              ) : null,
              <li
                key={v}
                data-i={i}
                role="option"
                aria-selected={marked(v)}
                aria-disabled={off?.[v] ? true : undefined}
                title={off?.[v]}
                className={`uk-pick__opt${i === active ? " uk-pick__opt--active" : ""}${off?.[v] ? " uk-pick__opt--off" : ""}`}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(i)}
              >
                <span className="uk-pick__text">{t}</span>
                {marked(v) && <Icon name="check" size={16} strokeWidth={2.4} />}
                {off?.[v] && <small className="uk-pick__why"> · {off[v]}</small>}
              </li>,
            ])}
          </ul>
        </span>
      )}
    </span>
  );
}
