import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useBackdropClose } from "./backdrop";
import { Icon } from "./icons";
import { StatusPill } from "./list";
import { tr } from "./i18n";

/**
 * Уведомления (ТЗ §8.1 «Решение владельца 20.12.2026 (уведомления)»; ADR-0046; макеты TopBar, Notifications):
 * колокольчик со счётчиком непрочитанных — крайний справа в верхней полосе; центр уведомлений — панель на всю ширину
 * окна под верхней полосой, закрывается щелчком вне неё и Esc.
 */

export type NotifySection = "pos" | "orders" | "stock" | "staff" | "system";

export const NOTIFY_SECTIONS: [NotifySection, string][] = [
  ["pos", tr("kit.till")],
  ["orders", tr("kit.orders")],
  ["stock", tr("kit.stock")],
  ["staff", tr("kit.staff_and_money")],
  ["system", tr("kit.system")],
];

/** Типы событий (ADR-0084) — одни названия в журнале и центре уведомлений (замечание 401). */
export const NOTIFY_LEVELS: [string, string][] = [
  ["error", tr("kit.error")],
  ["warning", tr("kit.warning")],
  ["control", tr("kit.control")],
  ["info", tr("kit.info")],
  ["confirm", tr("kit.confirmation")],
];

const LEVEL_KIND: Record<string, "danger" | "warn" | "info" | "ok" | "mute"> = { error: "danger", warning: "warn", control: "info", info: "mute", confirm: "ok" };

/** Метка типа: «Ошибка» — красная, «Предупреждение» — жёлтая, «Информация» — серая (макет NotifyLog). */
export function NotifyLevel({ level }: { level: string }) {
  return <StatusPill kind={LEVEL_KIND[level] ?? "mute"}>{NOTIFY_LEVELS.find(([k]) => k === level)?.[1] ?? level}</StatusPill>;
}

/** Текст уведомления в журнале: заголовок до двух строк, под ним пояснение (замечание 402). */
export function NotifyText({ title, sub, unread }: { title: string; sub?: string; unread: boolean }) {
  return (
    <span className="uk-nt-text" data-unread={unread ? "true" : undefined}>
      <span className="uk-nt-text__title">{title}</span>
      {sub && <small className="uk-nt-text__sub">{sub}</small>}
    </span>
  );
}

const GLYPH: Record<string, string> = { pos: "₸", orders: "☰", stock: "▦", staff: "◉", system: "⚙" };

export interface NotifyItem {
  id: string;
  section: string;
  level: string;
  /** «объект — событие — величина». */
  title: string;
  sub: string;
  /** «18:42» или «18.12, 16:00». */
  time: string;
  /** «Сегодня», «Вчера», «Ранее». */
  group: string;
  unread: boolean;
  /** Есть что открыть: справа «›» (замечание 398). */
  opens: boolean;
  /** Магазин — если магазинов больше одного. */
  store?: string;
}

/** Колокольчик: при 0 непрочитанных счётчика нет. */
export function NotifyBell({ count, open, onClick }: { count: number; open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="uk-topbar__ic uk-bell"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={tr("kit.unread_named", { count })}
      data-tip={tr("kit.notifications")}
      onClick={onClick}
    >
      <Icon name="bell" size={20} strokeWidth={2} />
      {count > 0 && <span className="uk-bell__count">{count > 99 ? "99+" : count}</span>}
    </button>
  );
}

/** Строка уведомления: нажимается целиком; «›» — если есть что открыть; кнопок действий нет. */
export function NotifyRow({ item, onOpen }: { item: NotifyItem; onOpen: (item: NotifyItem) => void }) {
  const section = NOTIFY_SECTIONS.find(([k]) => k === item.section)?.[1] ?? "";
  return (
    <button type="button" className="uk-nt-row" data-unread={item.unread ? "true" : undefined} onClick={() => onOpen(item)}>
      <span className="uk-nt-row__ico" data-level={item.level} aria-hidden="true">
        {GLYPH[item.section] ?? "•"}
      </span>
      <span className="uk-nt-row__body">
        <span className="uk-nt-row__top">
          <span className="uk-nt-row__title">{item.title}</span>
          <span className="uk-nt-row__time">{item.time}</span>
        </span>
        {item.sub && <span className="uk-nt-row__sub">{item.sub}</span>}
        <span className="uk-nt-row__meta">
          <span>{item.store ? `${section} · ${item.store}` : section}</span>
          {item.level !== "info" && item.level !== "confirm" && <NotifyLevel level={item.level} />}
        </span>
      </span>
      {item.unread && <span className="uk-nt-row__dot" aria-label={tr("kit.unread")} />}
      {item.opens && (
        <span className="uk-nt-row__chev" aria-hidden="true">
          ›
        </span>
      )}
    </button>
  );
}

/**
 * Центр уведомлений: «Непрочитанные · N» / «Все», таблетки разделов, группы «Сегодня · Вчера · Ранее», «Прочитать
 * все», ⚙ → «Настройки › Уведомления», подвал «Все уведомления ›».
 */
export function NotifyCenter({
  items,
  unread,
  tab,
  onTab,
  section,
  onSection,
  onOpen,
  onReadAll,
  settingsHref,
  logHref,
  onClose,
  loading,
}: {
  items: NotifyItem[];
  unread: number;
  tab: "unread" | "all";
  onTab: (t: "unread" | "all") => void;
  section: NotifySection | null;
  onSection: (s: NotifySection | null) => void;
  onOpen: (item: NotifyItem) => void;
  onReadAll: () => void;
  settingsHref?: string;
  logHref: string;
  onClose: () => void;
  loading?: boolean;
}) {
  const box = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    // Щелчок вне панели и вне колокольчика закрывает её (колокольчик сам переключает панель).
    // Щелчок по затемнению закрывает панель само затемнение — целым щелчком, страница под ним его не получает
    // (замечание 347).
    const onDown = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (box.current?.contains(t) || t?.closest?.(".uk-bell, .uk-nt-dim")) return;
      close.current();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, []);
  const groups: [string, NotifyItem[]][] = [];
  for (const it of items) {
    const g = groups.find(([k]) => k === it.group);
    if (g) g[1].push(it);
    else groups.push([it.group, [it]]);
  }
  let body: ReactNode;
  if (loading && items.length === 0) body = <div className="uk-nt__empty" aria-busy="true" />;
  else if (items.length === 0) {
    // Выбран раздел — так и сказать: «В разделе «Склад» непрочитанных нет» (замечание 358).
    const where = section ? NOTIFY_SECTIONS.find(([k]) => k === section)?.[1] : null;
    body = (
      <div className="uk-nt__empty">
        <b>
          {where
            ? tr("kit.none_in_section", { where, tab: tab === "unread" ? tr("kit.unread_word") : tr("kit.notifications_word") })
            : tab === "unread"
              ? tr("kit.no_new")
              : tr("kit.no_notifications")}
        </b>
        {tab === "unread" && <span>{tr("kit.read_on_all_tab")}</span>}
      </div>
    );
  }
  else
    body = groups.map(([g, list]) => (
      <div key={g} role="group" aria-label={g}>
        <div className="uk-nt__group">{g}</div>
        {list.map((it) => (
          <NotifyRow key={it.id} item={it} onOpen={onOpen} />
        ))}
      </div>
    ));
  const dim = useBackdropClose(onClose);
  return (
    <>
    <div className="uk-nt-dim" aria-hidden="true" {...dim} />
    <section ref={box} className="uk-nt" role="dialog" aria-label={tr("kit.center")}>
      <div className="uk-nt__head">
        <h2>{tr("kit.notifications")}</h2>
        {/* ✓✓ — «Отметить все прочитанными» (замечание 346). */}
        <button type="button" className="uk-topbar__ic" aria-label={tr("kit.mark_all_read")} data-tip={tr("kit.mark_all_read")} onClick={onReadAll}>
          <Icon name="readAll" size={20} strokeWidth={2} />
        </button>
        {settingsHref && (
          <a className="uk-topbar__ic" href={settingsHref} aria-label={tr("kit.notify_settings")} data-tip={tr("kit.settings_path")} onClick={onClose}>
            <Icon name="gear" size={18} strokeWidth={2} />
          </a>
        )}
      </div>
      <div className="uk-nt__tabs" role="tablist" aria-label={tr("kit.selection")}>
        <button type="button" role="tab" aria-selected={tab === "unread"} onClick={() => onTab("unread")}>
          {tr("kit.unread_dot")} {unread}
        </button>
        <button type="button" role="tab" aria-selected={tab === "all"} onClick={() => onTab("all")}>
          {tr("kit.all")}
        </button>
      </div>
      <div className="uk-nt__pills" role="group" aria-label={tr("kit.sections")}>
        {NOTIFY_SECTIONS.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={section === k} onClick={() => onSection(section === k ? null : k)}>
            {label}
          </button>
        ))}
      </div>
      <div className="uk-nt__list">{body}</div>
      <a className="uk-nt__foot" href={logHref} onClick={onClose}>
        {tr("kit.all_link")}
      </a>
    </section>
    </>
  );
}

/**
 * Новое уведомление кассы (ADR-0084): в верхней полосе между «Касса» и точкой связи, ничего не сдвигает и не закрывает.
 * `seconds` — само гаснет; без него остаётся, пока не откроют или не закроют (заказ).
 */
export function PosAlert({ item, seconds, onOpen, onClose }: { item: NotifyItem; seconds?: number; onOpen?: () => void; onClose: () => void }) {
  const [hover, setHover] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (hover || seconds === undefined) return;
    const t = window.setTimeout(() => close.current(), seconds * 1000);
    return () => window.clearTimeout(t);
  }, [hover, seconds, item.id]);
  return (
    <span className="uk-rmk__notice" data-level={item.level} role="status" aria-live="polite" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <span className="uk-rmk__notice-text" title={item.sub ? `${item.title} · ${item.sub}` : item.title}>
        <b>{item.title}</b>
        {item.sub && ` · ${item.sub}`}
      </span>
      {onOpen && (
        <button type="button" className="uk-rmk__notice-open" onClick={onOpen}>
          {tr("kit.open")}
        </button>
      )}
      <button type="button" className="uk-rmk__notice-x" aria-label={tr("kit.close_notification")} onClick={onClose}>
        ×
      </button>
    </span>
  );
}

/** Колокольчик кассы: непрочитанные уведомления о текущей работе и их список. */
export function PosBell({
  count,
  open,
  items,
  onToggle,
  onOpen,
  onReadAll,
}: {
  count: number;
  open: boolean;
  /** `null` — список загружается. */
  items: NotifyItem[] | null;
  onToggle: () => void;
  onOpen: (item: NotifyItem) => void;
  onReadAll: () => void;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const toggle = useRef(onToggle);
  toggle.current = onToggle;
  useEffect(() => {
    if (!open) return;
    const down = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) toggle.current();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      toggle.current();
    };
    document.addEventListener("mousedown", down);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  return (
    <span className="uk-rmk__bell" ref={box}>
      <button type="button" className="uk-rmk__icon" aria-haspopup="dialog" aria-expanded={open} aria-label={tr("kit.unread_named", { count })} data-tip={tr("kit.till_notifications")} onClick={onToggle}>
        <Icon name="bell" size={22} strokeWidth={2} />
        {count > 0 && <span className="uk-bell__count">{count > 99 ? "99+" : count}</span>}
      </button>
      {open && (
        <section className="uk-rmk__notes" role="dialog" aria-label={tr("kit.till_notifications")} aria-busy={items === null || undefined}>
          <header className="uk-rmk__notes-head">
            <h2>{tr("kit.till_notifications")}</h2>
            <button type="button" className="uk-topbar__ic" aria-label={tr("kit.mark_all_read")} data-tip={tr("kit.mark_all_read")} onClick={onReadAll}>
              <Icon name="readAll" size={20} strokeWidth={2} />
            </button>
          </header>
          <div className="uk-rmk__notes-list">
            {items?.map((it) => <NotifyRow key={it.id} item={it} onOpen={onOpen} />)}
            {items?.length === 0 && <p className="uk-nt__empty">{tr("kit.no_notifications")}</p>}
          </div>
        </section>
      )}
    </span>
  );
}

/** Отступ строки уведомления от низа окна и от кнопок, px. */
const EDGE = 16;
const GAP = 8;

/**
 * Насколько поднять строку от низа, чтобы она не легла на кнопки и вкладки. Строки таблиц и списков не считаются: ими
 * занят весь экран, и они прокручиваются.
 */
function freeBottom(el: HTMLElement): number {
  const { left, right, height } = el.getBoundingClientRect();
  const taken = [...document.querySelectorAll<HTMLElement>(".uk-frame :is(button, a[href]):not(td *, li *), .uk-set-dock, .uk-toast, .uk-undo, .uk-ds__toast")]
    .filter((x) => !el.contains(x))
    .map((x) => x.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0 && r.right > left && r.left < right);
  const lowest = window.innerHeight / 2;
  let bottom = window.innerHeight - EDGE;
  while (bottom - height > lowest) {
    const over = taken.filter((r) => r.bottom + GAP > bottom - height && r.top - GAP < bottom);
    if (over.length === 0) return window.innerHeight - bottom;
    bottom = Math.min(...over.map((r) => r.top)) - GAP;
  }
  return EDGE;
}

/**
 * Строка нового уведомления (ADR-0046 п. 4): внизу справа, поверх экрана — ничего не сдвигает и не закрывает кнопки,
 * вкладки, «КАССА» и меню (замечания 446 и 509, ADR-0058); 7 с; при наведении не гаснет;
 * нажатие открывает объект, «ещё N» — центр уведомлений, × закрывает. Время — самого события (замечание 400).
 */
export function NotifyBanner({
  item,
  more,
  onOpen,
  onMore,
  onClose,
  seconds = 7,
}: {
  item: NotifyItem;
  /** Сколько ещё новых пришло вместе с этим. */
  more: number;
  onOpen: () => void;
  onMore: () => void;
  onClose: () => void;
  seconds?: number;
}) {
  const [hover, setHover] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (hover) return;
    const t = window.setTimeout(() => close.current(), seconds * 1000);
    return () => window.clearTimeout(t);
  }, [hover, seconds, item.id]);
  const section = NOTIFY_SECTIONS.find(([k]) => k === item.section)?.[1] ?? "";
  const box = useRef<HTMLDivElement>(null);
  const [bottom, setBottom] = useState(EDGE);
  useLayoutEffect(() => {
    const place = () => box.current && setBottom(freeBottom(box.current));
    place();
    // Перешли на другой экран — кнопки там в других местах, и появляются они после загрузки.
    let t = 0;
    const later = () => {
      window.clearTimeout(t);
      t = window.setTimeout(place, 300);
    };
    later();
    window.addEventListener("hashchange", later);
    window.addEventListener("resize", later);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("hashchange", later);
      window.removeEventListener("resize", later);
    };
  }, [item.id]);
  return (
    <div ref={box} style={{ bottom }} className="uk-nt-banner" data-level={item.level} role="status" aria-live="polite" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <span className="uk-nt-banner__ico" aria-hidden="true">
        {GLYPH[item.section] ?? "•"}
      </span>
      <button type="button" className="uk-nt-banner__text" onClick={onOpen}>
        <b>{item.title}</b> · {section} · {item.time}
      </button>
      {more > 0 && (
        <button type="button" className="uk-nt-banner__more" onClick={onMore}>
          {tr("kit.more_word")} {more}
        </button>
      )}
      <button type="button" className="uk-topbar__ic" aria-label={tr("kit.close_notification")} onClick={onClose}>
        ×
      </button>
    </div>
  );
}

/**
 * Блок «Уведомления» на Главной (макет Main): заголовок со счётчиком непрочитанных и «Все уведомления ›», ниже —
 * строки непрочитанных; кнопок действий в строках нет — строка целиком открывает объект.
 */
export function NotifyHomeBlock({
  items,
  unread,
  loading,
  logHref,
  onOpen,
}: {
  items: NotifyItem[];
  unread: number;
  loading: boolean;
  logHref: string;
  onOpen: (item: NotifyItem) => void;
}) {
  return (
    <section className="uk-card uk-nt-home" aria-label={tr("kit.notifications")}>
      <header className="uk-nt-home__head">
        <h2 className="uk-nt-home__title">{tr("kit.notifications")}</h2>
        {unread > 0 && <span className="uk-nt-home__count">{unread}</span>}
        <a className="uk-nt-home__all" href={logHref}>
          {tr("kit.all_link")}
        </a>
      </header>
      {loading ? (
        <div className="uk-nt-home__empty" aria-busy="true" aria-label={tr("kit.notifications_loading")} />
      ) : items.length === 0 ? (
        <p className="uk-nt-home__empty">{tr("kit.no_new")}</p>
      ) : (
        items.map((item) => <NotifyRow key={item.id} item={item} onOpen={onOpen} />)
      )}
    </section>
  );
}
