import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "./components";
import { Icon, type IconName } from "./icons";

/** Квадратная кнопка 44 × 44 со значком (макеты: воронка, ⚙, «Поделиться», «+», «Провести»). */
export function ToolButton({
  icon,
  label,
  kind = "ghost",
  badge,
  active,
  onClick,
  disabled,
  title,
  ...rest
}: {
  icon: IconName;
  label: string;
  kind?: "ghost" | "primary" | "danger";
  /** Число в кружке: активные фильтры. */
  badge?: number;
  active?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  /** Подсказка, если отличается от подписи (у неактивной кнопки — почему). */
  title?: string;
  "aria-expanded"?: boolean;
  "aria-haspopup"?: "menu" | "dialog";
}) {
  return (
    <button
      type="button"
      className={`uk-tool uk-tool--${kind}`}
      aria-label={label}
      title={title ?? label}
      data-active={active ? "true" : undefined}
      onClick={onClick}
      disabled={disabled}
      {...rest}
    >
      <Icon name={icon} size={kind === "primary" && icon === "plus" ? 22 : 20} />
      {badge ? <span className="uk-tool__badge">{badge}</span> : null}
    </button>
  );
}

/** Выпадающее меню у кнопки: закрывается по Esc и щелчку мимо. */
export function Menu({ button, children, align = "right" }: { button: (open: boolean, toggle: () => void) => ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className="uk-menu-box" ref={ref}>
      {button(open, () => setOpen(!open))}
      {open && (
        <div className={`uk-menu uk-menu--${align}`} role="menu">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="menuitem" className="uk-menu__item" onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

export interface ToolbarColumn {
  key: string;
  title: string;
}

/**
 * Строка инструментов списка (макеты ReceiptList, Writeoff, RevalueList): поиск, воронка с числом
 * активных фильтров, ⚙ столбцы, «Поделиться», «+» с меню способов создания.
 */
export function ListToolbar({
  search,
  onSearch,
  placeholder,
  filterCount,
  filtersOpen,
  onToggleFilters,
  columns,
  hidden,
  onHidden,
  onShare,
  shareLabel,
  plusLabel,
  plusItems,
}: {
  search: string;
  onSearch: (v: string) => void;
  placeholder: string;
  filterCount: number;
  filtersOpen: boolean;
  onToggleFilters: () => void;
  columns: ToolbarColumn[];
  hidden: string[];
  onHidden: (keys: string[]) => void;
  onShare: () => void;
  shareLabel?: string;
  /** Подпись «+»; без пунктов меню — кнопки нет. */
  plusLabel: string;
  plusItems: { label: string; onClick: () => void; soon?: boolean }[];
}) {
  const id = useId();
  return (
    <div className="uk-toolbar">
      <label htmlFor={id} className="uk-visually-hidden">
        Поиск
      </label>
      <input id={id} type="search" className="uk-input uk-toolbar__search" placeholder={placeholder} value={search} onChange={(e) => onSearch(e.target.value)} />
      <ToolButton icon="filter" label="Фильтры" badge={filterCount} active={filtersOpen} aria-expanded={filtersOpen} onClick={onToggleFilters} />
      <Menu
        button={(open, toggle) => <ToolButton icon="gear" label="Столбцы: показать, скрыть" aria-haspopup="menu" aria-expanded={open} onClick={toggle} />}
      >
        {() => (
          <div className="uk-menu__cols" aria-label="Столбцы">
            <span className="uk-menu__title">Столбцы</span>
            {columns.map((c) => (
              <label key={c.key} className="uk-menu__check">
                <input
                  type="checkbox"
                  checked={!hidden.includes(c.key)}
                  onChange={(e) => onHidden(e.target.checked ? hidden.filter((k) => k !== c.key) : [...hidden, c.key])}
                />
                {c.title}
              </label>
            ))}
          </div>
        )}
      </Menu>
      <ToolButton icon="share" label={shareLabel ?? "Поделиться: печать, PDF, Excel"} aria-haspopup="dialog" onClick={onShare} />
      {plusItems.length === 1 && <ToolButton icon="plus" kind="primary" label={plusLabel} onClick={plusItems[0].onClick} />}
      {plusItems.length > 1 && (
        <Menu button={(open, toggle) => <ToolButton icon="plus" kind="primary" label={plusLabel} aria-haspopup="menu" aria-expanded={open} onClick={toggle} />}>
          {(close) =>
            plusItems.map((p) => (
              <MenuItem
                key={p.label}
                disabled={p.soon}
                onClick={() => {
                  close();
                  p.onClick();
                }}
              >
                {p.label}
                {p.soon && <span className="uk-soon">скоро</span>}
              </MenuItem>
            ))
          }
        </Menu>
      )}
    </div>
  );
}

/** Панель фильтров под воронкой: поля сеткой, «Сбросить» и «Показать N». */
export function FilterPanel({ children, onReset, onShow, showLabel }: { children: ReactNode; onReset: () => void; onShow: () => void; showLabel: string }) {
  return (
    <div className="uk-filters" id="filters">
      <div className="uk-filters__grid">{children}</div>
      <div className="uk-filters__actions">
        <Button variant="ghost" onClick={onReset}>
          Сбросить
        </Button>
        <Button variant="primary" onClick={onShow}>
          {showLabel}
        </Button>
      </div>
    </div>
  );
}

/** Таблетки активных фильтров с × (8.4). */
export function FilterChips({ chips }: { chips: { key: string; label: string; onRemove: () => void }[] }) {
  if (chips.length === 0) return null;
  return (
    <div className="uk-chips">
      {chips.map((c) => (
        <span key={c.key} className="uk-chip">
          {c.label}
          <button type="button" className="uk-chip__x" aria-label={`Убрать фильтр «${c.label}»`} onClick={c.onRemove}>
            ×
          </button>
        </span>
      ))}
    </div>
  );
}

/** Статус документа таблеткой (макеты): черновик — оранжевая, проведён — зелёная. */
export function StatusPill({ kind, children }: { kind: "ok" | "warn" | "mute" | "info"; children: ReactNode }) {
  return <span className={`uk-pill uk-pill--${kind}`}>{children}</span>;
}

/** Количество кнопками − / + (макеты: размеры и количество, этикетки). */
export function Stepper({ label, value, onChange, min = 0, max }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number }) {
  return (
    <span className="uk-stepper" role="group" aria-label={label}>
      <button type="button" className="uk-stepper__btn" aria-label="Меньше" disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        −
      </button>
      <span className="uk-stepper__value uk-num" aria-live="polite">
        {value}
      </span>
      <button type="button" className="uk-stepper__btn" aria-label="Больше" disabled={max !== undefined && value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </span>
  );
}

/** Выбор одного варианта кнопками-таблетками (причина, режим цены). */
export function ChoiceChips<T extends string>({ label, options, value, onChange }: { label: string; options: { value: T; label: string }[]; value: T | null; onChange: (v: T) => void }) {
  return (
    <div className="uk-choice" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className="uk-choice__opt" onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
