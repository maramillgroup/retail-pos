import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "./components";
import { Icon, type IconName } from "./icons";
import { setPageHost, usePageForm } from "./page-form";
import { tr } from "./i18n";

// Каркас окна по макетам холста: TopBar, Sidebar, SectionTabs (ТЗ 8.1, 14.1).

export interface Crumb {
  label: string;
  href?: string;
  /** Вместо перехода: вернуться к списку под открытой страницей документа (ADR-0088). */
  onClick?: () => void;
}

export interface StoreMenuItem {
  label: string;
  icon?: IconName;
  onClick?: () => void;
  /** Пункт, который появится позже: серый, без действия (макет TopBar «Другие магазины — позже»). */
  later?: boolean;
  /** Кнопкой в цвет темы: «Сменить сотрудника» на общем компьютере (ADR-0118). */
  main?: boolean;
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
  storeLogo,
  userName,
  userLine,
  menu,
  link,
  update,
  duty,
  bell,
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
  /** Логотип магазина (ADR-0089); нет — первая буква имени сотрудника. */
  storeLogo?: string | null;
  userName: string;
  /** Роль под именем в меню: «Владелец». */
  userLine: string;
  menu: StoreMenuItem[];
  /** Индикатор связи (`LinkDot`) — справа, перед меню магазина, на всех экранах (замечание 313). */
  link?: ReactNode;
  /** Новая версия программы (`UpdateButton`) — перед меню магазина. */
  update?: ReactNode;
  /** «На смене»: значок с числом и окно (ADR-0128) — перед именем вошедшего. */
  duty?: ReactNode;
  /** Колокольчик уведомлений и центр уведомлений — крайний справа (ADR-0046; макет TopBar). */
  bell?: ReactNode;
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
    <header className="uk-topbar" aria-label={tr("kit.top_bar")}>
      <div className="uk-topbar__nav">
        <button
          type="button"
          className="uk-topbar__ic"
          aria-label={tr("kit.menu_modes")}
          data-menu-toggle=""
          data-tip={tr("kit.menu_modes_hint")}
          onClick={onToggleMenu}
          onMouseEnter={() => !document.documentElement.dataset.nohover && onPeek?.(true)}
          onMouseLeave={() => onPeek?.(false)}
        >
          <Icon name="menu" size={18} strokeWidth={2} />
        </button>
        <button type="button" className="uk-topbar__ic" aria-label={tr("kit.back")} data-tip={tr("kit.back")} disabled={!canBack} onClick={onBack}>
          <Icon name="back" size={18} strokeWidth={2} />
        </button>
        <button type="button" className="uk-topbar__ic uk-topbar__fwd" aria-label={tr("kit.forward")} data-tip={tr("kit.forward")} disabled={!canForward} onClick={onForward}>
          <Icon name="forward" size={18} strokeWidth={2} />
        </button>
      </div>
      <nav className="uk-crumbs" aria-label={tr("kit.where_you_are")}>
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <span key={`${i}-${c.label}`} className="uk-crumbs__part">
              {i > 0 && (
                <span className="uk-crumbs__sep" aria-hidden="true">
                  ›
                </span>
              )}
              {!last && c.onClick ? (
                <button type="button" className="uk-crumbs__link uk-crumbs__btn" onClick={c.onClick}>
                  {c.label}
                </button>
              ) : !last && c.href ? (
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
      {/* Связь, сотрудник и колокольчик — одна группа справа на любой ширине (замечание 383). */}
      <div className="uk-topbar__right">
        {link}
        {update}
        {duty}
        <div className="uk-store" ref={box}>
          <button type="button" className="uk-store__btn" aria-label={userName} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
            {/* Название магазина — в строке заголовка окна, здесь — кто вошёл (ADR-0089). Буква — по имени вошедшего сотрудника (замечание 29 к b1.2). */}
            <span className="uk-store__mark" data-logo={storeLogo ? "true" : undefined} aria-hidden="true">
              {storeLogo ? <img src={storeLogo} alt="" draggable={false} /> : (userName.trim()[0] ?? tr("kit.app_letter")).toUpperCase()}
            </span>
            <span className="uk-store__name">{userName}</span>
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
                    className={m.main ? "uk-store__item uk-store__item--main" : "uk-store__item"}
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
        {bell}
      </div>
    </header>
  );
}

export type MenuMode = "full" | "icons" | "hidden";

export interface SidebarItem {
  key: string;
  label: string;
  href: string;
  icon: IconName;
}

/** Меню слева (макет Sidebar): кнопка «КАССА», разделы со значками; режимы «полное / иконки / скрытое». */
export function Sidebar({
  mode,
  peek,
  onPeek,
  rmkHref,
  rmkActive,
  posName = tr("kit.till"),
  posLabel = tr("kit.pos_button"),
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
  /** Без права на кассу кнопки нет. */
  rmkHref?: string;
  rmkActive?: boolean;
  /** Название кассы (подсказка) и надпись кнопки прописными — из строк приложения (i18n). */
  posName?: string;
  posLabel?: string;
  items: SidebarItem[];
  active: string | null;
}) {
  const icons = mode === "icons";
  return (
    <div className="uk-sb" data-mode={mode} data-peek={peek ? "true" : "false"} data-drawer={drawer === undefined ? undefined : drawer ? "open" : "closed"}>
      {drawer && <div className="uk-sb__dim" aria-hidden="true" onClick={onCloseDrawer} />}
      <nav
        aria-label={tr("kit.main_menu")}
        className="uk-sb__nav"
        onMouseEnter={() => onPeek(true)}
        onMouseLeave={() => onPeek(false)}
        onClick={(e) => {
          if (drawer && (e.target as HTMLElement).closest("a")) onCloseDrawer?.();
        }}
      >
        <div className="uk-sb__list">
          {rmkHref && (
            <a href={rmkHref} className="uk-sb__rmk" aria-label={posName} data-tip={posName} aria-current={rmkActive ? "page" : undefined}>
              <Icon name="pos" size={22} strokeWidth={2} />
              {!icons && <span className="uk-sb__rmk-label">{posLabel}</span>}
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
export function SectionTabs({
  label,
  tabs,
  current,
  sub,
  onSelect,
}: {
  label: string;
  tabs: SectionTab[];
  current: string;
  /** Второй ряд под вкладками раздела: мельче и светлее, чтобы ряды не путались (замечание 598). */
  sub?: boolean;
  /** Вкладки без адреса, переключаемые на месте (разделы прав и уведомлений): щелчок — `onSelect(key)`. */
  onSelect?: (key: string) => void;
}) {
  // Не помещаются в строку — лента прокручивается (тачпад, колесо мыши, стрелки ‹ › по краям), у скрытого края —
  // затухание и стрелка; открытая вкладка сама встаёт в видимую часть (поправка к замечанию 165, ADR-0036 п. 8).
  const strip = useRef<HTMLDivElement>(null);
  // Лента держится открытой вкладки, пока её не прокрутили: стрелки ‹ › меняют ширину ленты, и возврат к открытой
  // вкладке на каждое изменение ширины не давал листать (замечание 377). Снова — после смены вкладки и ширины окна.
  const follow = useRef(true);
  const [edges, setEdges] = useState({ left: false, right: false });
  const update = () => {
    const el = strip.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  };
  // Открытая вкладка — целиком в видимой части, не под стрелкой.
  const reveal = () => {
    const el = strip.current;
    const cur = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!el || !cur) return;
    const pad = 40;
    // Лента — `position: relative`: отступ вкладки считается от начала ленты, без учёта прокрутки.
    const from = cur.offsetLeft;
    if (from - pad < el.scrollLeft) el.scrollLeft = Math.max(0, from - pad);
    else if (from + cur.offsetWidth + pad > el.scrollLeft + el.clientWidth) el.scrollLeft = from + cur.offsetWidth + pad - el.clientWidth;
    update();
  };
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    const settle = () => (follow.current ? reveal() : update());
    const onWindow = () => {
      follow.current = true;
      reveal();
    };
    onWindow();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(settle);
    ro?.observe(el);
    window.addEventListener("resize", onWindow);
    // Шрифт мог догрузиться после первого замера — ширины вкладок другие.
    void document.fonts?.ready.then(settle);
    // Колесо обычной мыши (Windows) листает ленту вбок; на тачпаде прокрутка вбок работает и так.
    const wheel = (e: WheelEvent) => {
      follow.current = false;
      if (el.scrollWidth <= el.clientWidth + 1 || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", onWindow);
      el.removeEventListener("wheel", wheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs.length, current]);
  const page = (dir: 1 | -1) => {
    const el = strip.current;
    if (!el) return;
    follow.current = false;
    // Осталось меньше двух стрелок — сразу до края: стрелка у края исчезает, лента становится шире, и отдельное
    // нажатие ради этого остатка ничего бы не сдвинуло (замечание 377).
    const end = el.scrollWidth - el.clientWidth;
    const to = el.scrollLeft + dir * Math.max(120, el.clientWidth * 0.7);
    const rest = 96;
    el.scrollTo({ left: to < rest ? 0 : to > end - rest ? end : to, behavior: "smooth" });
  };
  return (
    <nav className="uk-stabs" data-sub={sub || undefined} aria-label={label} data-left={edges.left || undefined} data-right={edges.right || undefined}>
      {edges.left && (
        <span className="uk-stabs__arrow uk-stabs__arrow--left">
          <IconButton label={tr("kit.tabs_left")} tabIndex={-1} onClick={() => page(-1)}>
            <Icon name="back" />
          </IconButton>
        </span>
      )}
      <div ref={strip} className="uk-stabs__strip" onScroll={update} onFocus={() => (follow.current = false)}>
        {tabs.map((t) =>
          t.href ? (
            <a key={t.key} className="uk-stabs__tab" href={t.href} aria-current={t.key === current ? "page" : undefined}>
              {t.label}
            </a>
          ) : onSelect ? (
            <button key={t.key} type="button" className="uk-stabs__tab" aria-current={t.key === current ? "page" : undefined} onClick={() => onSelect(t.key)}>
              {t.label}
            </button>
          ) : (
            <span key={t.key} className="uk-stabs__tab uk-stabs__tab--soon" aria-disabled="true">
              {t.label}
              <span className="uk-stabs__soon">{tr("kit.soon")}</span>
            </span>
          ),
        )}
      </div>
      {edges.right && (
        <span className="uk-stabs__arrow uk-stabs__arrow--right">
          <IconButton label={tr("kit.tabs_right")} tabIndex={-1} onClick={() => page(1)}>
            <Icon name="forward" />
          </IconButton>
        </span>
      )}
    </nav>
  );
}

/**
 * Окно приложения: верхняя полоса во всю ширину, меню слева, рабочая область (макеты страниц). `notice` — плашка нового
 * уведомления: внизу справа, поверх страницы — меню и кнопки не закрывает (380, 509), ничего не сдвигает (446, ADR-0058).
 */
export function AppFrame({ topbar, notice, sidebar, children }: { topbar: ReactNode; notice?: ReactNode; sidebar: ReactNode; children: ReactNode }) {
  const covered = usePageForm() !== null;
  return (
    <div className="uk-frame">
      {topbar}
      {notice}
      <div className="uk-frame__body">
        {sidebar}
        <main ref={setPageHost} className="uk-frame__main" data-covered={covered || undefined}>
          {children}
        </main>
      </div>
    </div>
  );
}

/**
 * Связь с сервером учёта (ТЗ §3.3; ADR-0043 п. 1; замечание 313): на связи — спокойная точка с подсказкой; нет связи —
 * красная пульсирующая точка и «Нет связи · с ЧЧ:ММ». Без плашки поверх страницы. `onlineOnly` — работа без связи на этом
 * компьютере не запустилась (ADR-0074): точка жёлтая, и «На связи» программа не пишет.
 */
export function LinkDot({ offline, since, onlineOnly = false }: { offline: boolean; since: Date | null; onlineOnly?: boolean }) {
  const at = since ? `${String(since.getHours()).padStart(2, "0")}:${String(since.getMinutes()).padStart(2, "0")}` : "";
  const text = offline ? tr("kit.offline_since", { at: at ? tr("kit.since_suffix", { at }) : "" }) : tr(onlineOnly ? "kit.online_only" : "kit.online");
  const hint = tr(onlineOnly ? "kit.online_only_hint" : offline ? "kit.offline_hint" : "kit.online_hint");
  return (
    <span className="uk-link" data-offline={offline ? "true" : undefined} data-online-only={onlineOnly ? "true" : undefined} role="img" aria-label={text} data-tip={hint}>
      <span className="uk-link__dot" aria-hidden="true" />
      {/* Подпись в обоих состояниях — как в кассе (замечание 313); на узком окне — только точка. */}
      <span className="uk-link__text">{text}</span>
    </span>
  );
}
