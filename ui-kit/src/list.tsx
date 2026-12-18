import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./icons";
import { useReorder } from "./reorder";

// Список по макетам ReceiptList, Writeoff, RevalueList: строка инструментов, панель фильтров,
// таблетки фильтров, строка «Найдено · итоги», меню столбцов.

/** Кнопка 44 × 44 со значком (макеты: воронка, ⚙, «Поделиться», «+», «Провести», «Удалить»). */
export function ToolButton({
  icon,
  label,
  kind = "grey",
  badge,
  active,
  disabled,
  title,
  onClick,
  expanded,
  popup,
  href,
  text,
}: {
  icon: IconName;
  label: string;
  /** grey — прозрачная; primary — зелёная; danger — красный значок. */
  kind?: "grey" | "primary" | "danger";
  badge?: number;
  active?: boolean;
  disabled?: boolean;
  /** Подсказка, если отличается от подписи (у неактивной кнопки — почему). */
  title?: string;
  onClick?: () => void;
  expanded?: boolean;
  popup?: "menu" | "dialog";
  /** Кнопка-ссылка (печать этикеток). */
  href?: string;
  /** Подпись рядом со значком на широком окне («Провести»); на узком — только значок с подсказкой (§8.2, замечание 11 к b1.4). */
  text?: string;
}) {
  const content = (
    <>
      <Icon name={icon} size={kind === "primary" && (icon === "plusBold" || icon === "plus") ? 22 : 20} strokeWidth={icon === "plusBold" ? 2.4 : 2} />
      {text && <span className="uk-tb__text">{text}</span>}
      {badge ? <span className="uk-tb__badge">{badge}</span> : null}
    </>
  );
  const cls = `uk-tb uk-tb--${kind}${text ? " uk-tb--text" : ""}`;
  // Подсказка при наведении — своя: окно программы на Mac системные подсказки не показывает (замечание 11 к b1.4).
  const tip = title ?? label;
  if (href) {
    return (
      <a className={cls} href={href} aria-label={label} data-tip={tip} data-active={active ? "true" : undefined}>
        {content}
      </a>
    );
  }
  return (
    <button
      type="button"
      className={cls}
      aria-label={label}
      data-tip={tip}
      data-active={active ? "true" : undefined}
      aria-expanded={expanded}
      aria-haspopup={popup}
      disabled={disabled}
      onClick={onClick}
    >
      {content}
    </button>
  );
}

/**
 * Всплывающее окно у кнопки: закрывается по Esc и щелчку мимо. Открытое окно рисуется прямо в `body` с
 * `position: fixed` по координатам кнопки: его не перекрывают закреплённая шапка таблицы, прокрутка и обрезка
 * карточек ни в одном движке (WebView2, WKWebView). Положение — как в макетах: правый край у правого края кнопки,
 * `left` — сдвиг левого края от левого края кнопки (меню ⚙ — −236 px), над кнопкой — если снизу не помещается.
 */
export function Popover({
  open,
  onClose,
  anchor,
  children,
  role = "dialog",
  label,
  className,
  left,
  gap = 6,
}: {
  open: boolean;
  onClose: () => void;
  anchor: ReactNode;
  children: ReactNode;
  role?: "menu" | "dialog";
  label?: string;
  className?: string;
  left?: number;
  gap?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || pop.current?.contains(t)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const place = () => {
      const a = box.current?.getBoundingClientRect();
      const p = pop.current;
      if (!a || !p) return;
      const w = p.offsetWidth;
      const h = p.offsetHeight;
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      let x = left === undefined ? a.right - w : a.left + left;
      x = Math.max(8, Math.min(x, vw - w - 8));
      let y = a.bottom + gap;
      if (y + h > vh - 8 && a.top - gap - h >= 8) y = a.top - gap - h;
      setPos({ top: Math.round(y), left: Math.round(x) });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, left, gap]);
  return (
    <div className="uk-pop-box" ref={box}>
      {anchor}
      {open &&
        createPortal(
          <div
            ref={pop}
            className={`uk-pop ${className ?? ""}`}
            role={role}
            aria-label={label}
            style={{ position: "fixed", top: pos?.top ?? 0, left: pos?.left ?? 0, right: "auto", visibility: pos ? "visible" : "hidden" }}
          >
            {children}
          </div>,
          document.body,
        )}
    </div>
  );
}

export interface ColumnChoice {
  key: string;
  title: string;
  /** Столбец, который нельзя скрыть (макет: «№ 🔒»). */
  locked?: boolean;
}

/**
 * ⚙ «Столбцы» (макет ReceiptList, 04-columns): порядок перетаскиванием, показать/скрыть,
 * «Строк на странице» 25 / 50 / 100, «По умолчанию».
 */
export function ColumnsMenu({
  columns,
  order,
  hidden,
  perPage,
  onChange,
  onReset,
}: {
  columns: ColumnChoice[];
  order: string[];
  hidden: string[];
  perPage?: number;
  onChange: (next: { order: string[]; hidden: string[]; perPage?: number }) => void;
  onReset: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ordered = order.map((k) => columns.find((c) => c.key === k)).filter((c): c is ColumnChoice => Boolean(c));
  const move = (from: string, to: string) => {
    if (from === to) return;
    const next = order.filter((k) => k !== from);
    next.splice(next.indexOf(to), 0, from);
    onChange({ order: next, hidden, perPage });
  };
  // Перетаскивание за строку (ручка ⋮⋮ или подпись); закреплённый столбец не двигается и местом не служит.
  const reorder = useReorder(move, (k) => !columns.find((c) => c.key === k)?.locked);
  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      label="Столбцы"
      className="uk-cols"
      left={-236}
      gap={7}
      anchor={<ToolButton icon="gear" label="Столбцы: показать, скрыть, порядок" expanded={open} popup="dialog" onClick={() => setOpen(!open)} />}
    >
      <span className="uk-pop__title">Столбцы</span>
      {ordered.map((c) => (
        <div
          key={c.key}
          className="uk-cols__row"
          data-reorder={c.key}
          data-over={reorder.over === c.key ? "true" : undefined}
          data-dragging={reorder.drag === c.key ? "true" : undefined}
          onPointerDown={c.locked ? undefined : reorder.start(c.key)}
        >
          <span className="uk-cols__grip" aria-hidden="true">
            ⋮⋮
          </span>
          <label className="uk-cols__check">
            <input
              type="checkbox"
              checked={c.locked || !hidden.includes(c.key)}
              disabled={c.locked}
              onChange={(e) =>
                onChange({ order, hidden: e.target.checked ? hidden.filter((k) => k !== c.key) : [...hidden, c.key], perPage })
              }
            />
            <span>
              {c.title}
              {c.locked && <span aria-label="всегда показан"> 🔒</span>}
            </span>
          </label>
        </div>
      ))}
      {perPage !== undefined && (
        <>
          <span className="uk-pop__title">Строк на странице</span>
          <div className="uk-seg" role="radiogroup" aria-label="Строк на странице">
            {[25, 50, 100].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={perPage === n} className="uk-seg__opt" onClick={() => onChange({ order, hidden, perPage: n })}>
                {n}
              </button>
            ))}
          </div>
        </>
      )}
      <button type="button" className="uk-cols__reset" onClick={onReset}>
        По умолчанию
      </button>
    </Popover>
  );
}

export interface PlusItem {
  label: string;
  onClick: () => void;
}

/** «+» (макет ReceiptList, 03-plus-menu): один способ — сразу действие, несколько — меню. */
export function PlusButton({ label, items }: { label: string; items: PlusItem[] }) {
  const [open, setOpen] = useState(false);
  if (items.length === 1) return <ToolButton icon="plusBold" kind="primary" label={label} onClick={items[0].onClick} />;
  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      role="menu"
      className="uk-plusmenu"
      anchor={<ToolButton icon="plusBold" kind="primary" label={label} expanded={open} popup="menu" onClick={() => setOpen(!open)} />}
    >
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          role="menuitem"
          className="uk-plusmenu__item"
          onClick={() => {
            setOpen(false);
            it.onClick();
          }}
        >
          {it.label}
        </button>
      ))}
    </Popover>
  );
}

/**
 * Строка инструментов списка (макет ReceiptList): поиск во всю ширину, воронка с числом активных
 * фильтров, ⚙ столбцы, «Поделиться» (с числом выбранных строк), «+».
 */
export function ListToolbar({
  search,
  onSearch,
  placeholder,
  filterCount,
  filtersOpen,
  onToggleFilters,
  columns,
  onShare,
  shareCount,
  plus,
}: {
  search: string;
  onSearch: (v: string) => void;
  placeholder: string;
  filterCount: number;
  filtersOpen: boolean;
  onToggleFilters: () => void;
  columns: ReactNode;
  onShare: () => void;
  shareCount?: number;
  plus?: ReactNode;
}) {
  const id = useId();
  const narrow = useNarrow(900);
  const [more, setMore] = useState(false);
  const moreRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!more) return;
    const close = (e: Event) => {
      if (!moreRef.current?.contains(e.target as Node)) setMore(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [more]);
  const searchBox = (
    <>
      <label htmlFor={id} className="uk-visually-hidden">
        Поиск
      </label>
      <input id={id} type="search" className="uk-ltb__search" placeholder={placeholder} value={search} onChange={(e) => onSearch(e.target.value)} />
    </>
  );
  if (narrow) {
    // Узкое окно (ADR-0031 п. 5): поиск на всё место, фильтр, ⚙ и «Поделиться» — в меню «…», «+» остаётся.
    const pick = (f: () => void) => () => {
      setMore(false);
      f();
    };
    return (
      <div className="uk-ltb uk-ltb--narrow">
        {searchBox}
        {/* Воронка с цифрой остаётся воронкой и на узком окне: ≡ путается с меню ☰ (замечание 31 к b1.3). */}
        <ToolButton icon="filter" label="Фильтры" badge={filterCount} active={filtersOpen} expanded={filtersOpen} onClick={onToggleFilters} />
        <span ref={moreRef} className="uk-ltb__more">
          <ToolButton icon="more" label="Ещё: столбцы, поделиться" badge={shareCount} expanded={more} popup="menu" onClick={() => setMore((m) => !m)} />
          {/* ⚙ здесь же, невидимая: меню столбцов открывается на месте «…». */}
          <span className="uk-ltb__ghost" aria-hidden="true">
            {columns}
          </span>
          {more && (
            <span className="uk-ltb__menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={pick(() => moreRef.current?.querySelector<HTMLButtonElement>(".uk-ltb__ghost button")?.click())}
              >
                Столбцы
              </button>
              <button type="button" role="menuitem" onClick={pick(onShare)}>
                Поделиться{shareCount ? ` · ${shareCount}` : ""}
              </button>
            </span>
          )}
        </span>
        {plus}
      </div>
    );
  }
  return (
    <div className="uk-ltb">
      {searchBox}
      <ToolButton icon="filter" label="Фильтры" badge={filterCount} active={filtersOpen} expanded={filtersOpen} onClick={onToggleFilters} />
      {columns}
      <ToolButton icon="share" label="Поделиться: печать, PDF, Excel" badge={shareCount} popup="dialog" onClick={onShare} />
      {plus}
    </div>
  );
}

/** Окно уже `px` (медиа-запрос; без него — не узкое). */
function useNarrow(px: number) {
  const q = `(max-width: ${px}px)`;
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(q).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const m = window.matchMedia(q);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [q]);
  return narrow;
}

/** Панель фильтров под воронкой (макет ReceiptList, 02-filters): поля по три в ряд, «Сбросить», «Показать N». */
export function FilterPanel({
  children,
  onReset,
  onShow,
  showLabel,
  columns = 3,
  onClose,
}: {
  children: ReactNode;
  onReset: () => void;
  onShow: () => void;
  /** Esc закрывает панель (ТЗ 8.8), если не открыто окно поверх и фокус не в раскрытом списке. */
  onClose?: () => void;
  showLabel: string;
  /** Полей в ряд на широком экране: 3 (по умолчанию) или 4 (макет Products). */
  columns?: 3 | 4;
}) {
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[aria-modal="true"], .uk-pop')) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="uk-fp" id="filters">
      <div className={columns === 4 ? "uk-fp__grid uk-fp__grid--4" : "uk-fp__grid"}>{children}</div>
      <div className="uk-fp__actions">
        <button type="button" className="uk-fp__reset" onClick={onReset}>
          Сбросить
        </button>
        <button type="button" className="uk-fp__show" onClick={onShow}>
          {showLabel}
        </button>
      </div>
    </div>
  );
}

/** Поле панели фильтров: подпись 13 px над полем 44 px (макет). */
export function FilterField({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="uk-fp__field">
      <label htmlFor={id} className="uk-fp__label">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

/** Таблетки активных фильтров с × (макет: «Ноябрь 2026 ×»). */
export function FilterChips({ chips }: { chips: { key: string; label: string; onRemove: () => void }[] }) {
  // Без таблеток строка остаётся пустой той же высоты: убрали последнюю — таблица не прыгает (ТЗ 8.x, замечание 10).
  if (chips.length === 0) return <div className="uk-chips uk-chips--empty" aria-hidden="true" />;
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

/**
 * «Найдено: **6 приходов** · 64 пары · сумма закупа 1 051 000 ₸» и под ней «Выбрано: …» (макеты списков).
 * Числа и суммы — от сервера; здесь только вывод.
 */
export function FoundLine({ count, rest, selected, label = "Найдено" }: { count: string; rest: string[]; selected?: string[] | null; label?: string }) {
  return (
    <div className="uk-found">
      <span role="status">
        <span className="uk-found__part">
          {label}: <strong>{count}</strong>
        </span>
        {/* Переносится между частями, а не внутри «48 000 ₸» (замечание 44 к b1.2). */}
        {rest.filter(Boolean).map((r) => (
          <span key={r}>
            {" "}
            <span className="uk-found__part">· {r}</span>
          </span>
        ))}
      </span>
      <div className="uk-found__sel">{selected && selected.length > 0 ? `Выбрано: ${selected.join(" · ")}` : ""}</div>
    </div>
  );
}

/** Пояснение раздела над строкой инструментов (макеты: 14 px, серый). */
export function PageLead({ children }: { children: ReactNode }) {
  return <p className="uk-lead">{children}</p>;
}

/** Статус документа таблеткой (макеты): черновик — оранжевая, проведён — зелёная. */
export function StatusPill({ kind, children }: { kind: "ok" | "warn" | "mute" | "info"; children: ReactNode }) {
  return <span className={`uk-pill uk-pill--${kind}`}>{children}</span>;
}

/** Статус документа одним словом для всех документов (ТЗ §8.2; замечание 34 к b1.3): «Черновик» / «Проведён». */
export const DOC_STATUS: Record<"draft" | "posted", string> = { draft: "Черновик", posted: "Проведён" };

/** Таблетка статуса документа: жёлтая — черновик, зелёная — проведён. Одна на списки, шапки и печать. */
export function DocStatus({ status }: { status: string }) {
  return status === "posted" ? <StatusPill kind="ok">{DOC_STATUS.posted}</StatusPill> : <StatusPill kind="warn">{DOC_STATUS.draft}</StatusPill>;
}
