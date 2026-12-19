import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Icon, type IconName } from "./icons";

// Каркас окна по макетам холста: TopBar, Sidebar, SectionTabs (ТЗ 8.1, 14.1).

export interface Crumb {
  label: string;
  href?: string;
}

export interface StoreMenuItem {
  label: string;
  icon?: IconName;
  onClick?: () => void;
  /** Пункт, который появится позже: серый, без действия (макет TopBar «Другие магазины — позже»). */
  later?: boolean;
}

/**
 * Верхняя полоса (макет TopBar): меню, назад, вперёд; путь «Склад › Приход › Приход № 13» (части
 * нажимаются); поиск по всему приложению с Ctrl K; справа — магазин с меню (имя и роль, действия).
 */
export function TopBar({
  crumbs,
  onToggleMenu,
  onPeek,
  onBack,
  onForward,
  canBack = true,
  canForward = true,
  search,
  storeName,
  userName,
  userLine,
  menu,
}: {
  crumbs: Crumb[];
  onToggleMenu: () => void;
  onPeek?: (on: boolean) => void;
  onBack: () => void;
  onForward: () => void;
  /** Есть куда вернуться / идти вперёд — иначе кнопка неактивна (замечание 153 к b1.6). */
  canBack?: boolean;
  canForward?: boolean;
  /** Поле поиска (вместе с выпадающими результатами) — даёт экран-владелец. */
  search?: ReactNode;
  storeName: string;
  userName: string;
  /** «Владелец · Демо-магазин обуви, Астана». */
  userLine: string;
  menu: StoreMenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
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
    <header className="uk-topbar" aria-label="Верхняя полоса">
      <div className="uk-topbar__nav">
        <button
          type="button"
          className="uk-topbar__ic"
          aria-label="Меню: полное, иконки или скрытое"
          data-menu-toggle=""
          data-tip="Меню: полное → значки → скрытое. Скрытое открывается при наведении на этот значок"
          onClick={onToggleMenu}
          onMouseEnter={() => onPeek?.(true)}
          onMouseLeave={() => onPeek?.(false)}
        >
          <Icon name="menu" size={18} strokeWidth={2} />
        </button>
        <button type="button" className="uk-topbar__ic" aria-label="Назад" data-tip="Назад" disabled={!canBack} onClick={onBack}>
          <Icon name="back" size={18} strokeWidth={2} />
        </button>
        <button type="button" className="uk-topbar__ic uk-topbar__fwd" aria-label="Вперёд" data-tip="Вперёд" disabled={!canForward} onClick={onForward}>
          <Icon name="forward" size={18} strokeWidth={2} />
        </button>
      </div>
      <nav className="uk-crumbs" aria-label="Где вы">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <span key={`${i}-${c.label}`} className="uk-crumbs__part">
              {i > 0 && (
                <span className="uk-crumbs__sep" aria-hidden="true">
                  ›
                </span>
              )}
              {!last && c.href ? (
                <a className="uk-crumbs__link" href={c.href}>
                  {c.label}
                </a>
              ) : (
                <span className={last ? "uk-crumbs__last" : "uk-crumbs__link"} aria-current={last ? "page" : undefined}>
                  {c.label}
                </span>
              )}
            </span>
          );
        })}
      </nav>
      {search}
      <div className="uk-store" ref={box}>
        <button type="button" className="uk-store__btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
          {/* Буква — по имени вошедшего сотрудника (замечание 29 к b1.2). */}
          <span className="uk-store__mark" aria-hidden="true">
            {(userName.trim()[0] ?? "У").toUpperCase()}
          </span>
          <span className="uk-store__name">{storeName}</span>
          <Icon name="chevronDown" size={14} strokeWidth={2} />
        </button>
        {open && (
          <div className="uk-store__menu" role="menu">
            <div className="uk-store__who">
              <span className="uk-store__user">{userName}</span>
              <span className="uk-store__line">{userLine}</span>
            </div>
            {menu.map((m) =>
              m.later ? (
                <span key={m.label} className="uk-store__item uk-store__item--later">
                  {m.label}
                </span>
              ) : (
                <button
                  key={m.label}
                  type="button"
                  role="menuitem"
                  className="uk-store__item"
                  onClick={() => {
                    setOpen(false);
                    m.onClick?.();
                  }}
                >
                  {m.icon && <Icon name={m.icon} size={18} strokeWidth={2} />}
                  {m.label}
                </button>
              ),
            )}
          </div>
        )}
      </div>
    </header>
  );
}

/** Поле поиска верхней полосы (макет TopBar): значок, поле, подсказка «Ctrl K». */
export function TopBarSearch({
  value,
  onChange,
  onFocus,
  disabled,
  title,
  inputRef,
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  onFocus?: () => void;
  disabled?: boolean;
  /** Подсказка при наведении (неактивный поиск: «Поиск появится позже»). */
  title?: string;
  inputRef?: Ref<HTMLInputElement>;
  /** Выпадающие результаты. */
  children?: ReactNode;
}) {
  return (
    <div className="uk-tsearch" data-tip={title}>
      <label className="uk-tsearch__field" data-disabled={disabled ? "true" : undefined}>
        <Icon name="search" size={16} strokeWidth={2} />
        <input
          ref={inputRef}
          type="search"
          aria-label="Поиск по всему приложению"
          placeholder={disabled ? "Поиск по всему приложению" : "Товар, чек, клиент, документ"}
          value={value}
          disabled={disabled}
          onFocus={onFocus}
          onChange={(e) => onChange(e.target.value)}
        />
        {/* На Mac — ⌘K, на Windows — Ctrl K (замечание 30 к b1.2); пока поиск не работает — без значка (замечание 107 к b1.6). */}
        {!disabled && <kbd className="uk-tsearch__kbd">{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K"}</kbd>}
      </label>
      {children}
    </div>
  );
}

export type MenuMode = "full" | "icons" | "hidden";

export interface SidebarItem {
  key: string;
  label: string;
  href: string;
  icon: IconName;
}

/** Меню слева (макет Sidebar): кнопка РМК, разделы со значками; режимы «полное / иконки / скрытое». */
export function Sidebar({
  mode,
  peek,
  onPeek,
  rmkHref,
  rmkActive,
  items,
  active,
  drawer,
  onCloseDrawer,
}: {
  mode: MenuMode;
  peek: boolean;
  onPeek: (on: boolean) => void;
  /**
   * Узкое окно (уже 760 px): меню открывается кнопкой поверх затемнения и закрывается после выбора, щелчком мимо
   * и Esc — без выезда при наведении (замечание 43 к b1.2). `undefined` — обычное меню.
   */
  drawer?: boolean;
  onCloseDrawer?: () => void;
  /** Без права на РМК кнопки нет. */
  rmkHref?: string;
  rmkActive?: boolean;
  items: SidebarItem[];
  active: string | null;
}) {
  const icons = mode === "icons";
  return (
    <div className="uk-sb" data-mode={mode} data-peek={peek ? "true" : "false"} data-drawer={drawer === undefined ? undefined : drawer ? "open" : "closed"}>
      {drawer && <div className="uk-sb__dim" aria-hidden="true" onClick={onCloseDrawer} />}
      <nav
        aria-label="Главное меню"
        className="uk-sb__nav"
        onMouseEnter={() => onPeek(true)}
        onMouseLeave={() => onPeek(false)}
        onClick={(e) => {
          if (drawer && (e.target as HTMLElement).closest("a")) onCloseDrawer?.();
        }}
      >
        <div className="uk-sb__list">
          {rmkHref && (
            <a href={rmkHref} className="uk-sb__rmk" aria-label="РМК" data-tip="РМК" aria-current={rmkActive ? "page" : undefined}>
              <Icon name="pos" size={22} strokeWidth={2} />
              {!icons && <span className="uk-sb__rmk-label">РМК</span>}
            </a>
          )}
          <div className="uk-sb__gap" />
          {items.map((s) => (
            <a key={s.key} href={s.href} className="uk-sb__item" aria-current={s.key === active ? "page" : undefined} aria-label={s.label} data-tip={s.label}>
              <Icon name={s.icon} size={20} strokeWidth={2} />
              {!icons && <span className="uk-sb__label">{s.label}</span>}
            </a>
          ))}
        </div>
      </nav>
    </div>
  );
}

export interface SectionTab {
  key: string;
  label: string;
  /** Без адреса — вкладка «скоро»: экран появится позже. */
  href?: string;
}

/** Вкладки раздела (макет SectionTabs). */
export function SectionTabs({ label, tabs, current }: { label: string; tabs: SectionTab[]; current: string }) {
  // Не помещаются в строку — лишние в «Ещё ▾», открытая вкладка всегда на виду (§8.5; замечание 165 к b1.7:
  // обрезанная «Места хр…» и вкладки за краем незаметны).
  const nav = useRef<HTMLElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(tabs.length);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = nav.current;
    const m = measure.current;
    if (!el || !m) return;
    const calc = () => {
      const widths = [...m.children].map((c) => (c as HTMLElement).getBoundingClientRect().width);
      const moreW = widths.pop() ?? 0;
      const gap = 4;
      const room = el.clientWidth;
      const total = widths.reduce((a, w) => a + w + gap, 0);
      if (total <= room) return setFit(tabs.length);
      // Открытая вкладка встаёт на место последней видимой — считать с её шириной, иначе «Ещё ▾» уходит за край.
      const curW = widths[tabs.findIndex((t) => t.key === current)] ?? 0;
      let n = widths.length;
      const need = (k: number) => {
        const row = widths.slice(0, k);
        if (k > 0 && tabs.findIndex((t) => t.key === current) >= k) row[k - 1] = curW;
        return row.reduce((a, w) => a + w + gap, moreW + gap);
      };
      while (n > 1 && need(n) > room) n--;
      setFit(n);
    };
    calc();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(calc);
    ro?.observe(el);
    ro?.observe(m);
    // Шрифт мог догрузиться после первого замера — ширины вкладок другие.
    void document.fonts?.ready.then(calc);
    return () => ro?.disconnect();
  }, [tabs, current]);
  const tab = (t: SectionTab, cls = "uk-stabs__tab") =>
    t.href ? (
      <a key={t.key} className={cls} href={t.href} aria-current={t.key === current ? "page" : undefined} role={cls.includes("item") ? "menuitem" : undefined} onClick={() => setOpen(false)}>
        {t.label}
      </a>
    ) : (
      <span key={t.key} className={`${cls} uk-stabs__tab--soon`} aria-disabled="true">
        {t.label}
        <span className="uk-stabs__soon">скоро</span>
      </span>
    );
  // Открытая вкладка — всегда в строке: если она за краем, встаёт на место последней видимой.
  let shown = tabs.slice(0, fit);
  const cur = tabs.find((t) => t.key === current);
  if (cur && !shown.includes(cur) && shown.length) shown = [...shown.slice(0, -1), cur];
  const hidden = tabs.filter((t) => !shown.includes(t));
  return (
    <nav ref={nav} className="uk-stabs" aria-label={label}>
      <div ref={measure} className="uk-stabs__measure" aria-hidden="true">
        {tabs.map((t) => (
          <span key={t.key} className="uk-stabs__tab">
            {t.label}
            {!t.href && <span className="uk-stabs__soon">скоро</span>}
          </span>
        ))}
        <span className="uk-stabs__tab">Ещё ▾</span>
      </div>
      {shown.map((t) => tab(t))}
      {hidden.length > 0 && (
        <span className="uk-stabs__more">
          <button type="button" className="uk-stabs__tab" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
            Ещё ▾
          </button>
          {open && (
            <span className="uk-stabs__menu" role="menu" aria-label="Ещё разделы">
              {hidden.map((t) => tab(t, "uk-stabs__tab uk-stabs__item"))}
            </span>
          )}
        </span>
      )}
    </nav>
  );
}

/** Окно приложения: верхняя полоса во всю ширину, меню слева, рабочая область (макеты страниц). */
export function AppFrame({ topbar, sidebar, children }: { topbar: ReactNode; sidebar: ReactNode; children: ReactNode }) {
  return (
    <div className="uk-frame">
      {topbar}
      <div className="uk-frame__body">
        {sidebar}
        <main className="uk-frame__main">{children}</main>
      </div>
    </div>
  );
}
