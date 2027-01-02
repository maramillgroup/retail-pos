import { Fragment, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, IconButton } from "./components";
import { Icon, type IconName } from "./icons";
import { useReorder } from "./reorder";
import { ScanBuffer, scanChar } from "./scanner";
import { boxInWindow } from "./place";
import { groupLeading } from "./format";
import { usePhone } from "./phone";
import { tr } from "./i18n";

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
  // С подписью на кнопке подсказка не нужна — кроме пояснения, почему кнопка неактивна (замечание 89 к b1.6).
  const tip = text ? title : (title ?? label);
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
      // Размер текста 90 и 115 % — `zoom` у `body`: место считается в тех же px, что и стили меню (замечания 408, 530).
      const a = box.current && boxInWindow(box.current);
      const p = pop.current;
      if (!a || !p) return;
      const w = p.offsetWidth;
      const h = p.offsetHeight;
      const vh = a.height;
      const vw = (document.documentElement.clientWidth * vh) / window.innerHeight;
      let x = left === undefined ? a.left + a.width - w : a.left + left;
      x = Math.max(8, Math.min(x, vw - w - 8));
      let y = a.bottom + gap;
      if (y + h > vh - 8 && a.top - gap - h >= 8) y = a.top - gap - h;
      // Не помещается ни снизу, ни сверху — прижимается к нижнему краю окна.
      else if (y + h > vh - 8) y = Math.max(8, vh - h - 8);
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
 * «Строк на странице» 25 / 50 / 100, «Вернуть исходный вид» (состав, порядок, число строк; фильтры не трогает).
 * Прокручивается только перечень, обе настройки внизу видны всегда.
 */
export function ColumnsMenu({
  columns,
  order,
  hidden,
  perPage,
  photo,
  onChange,
  onReset,
}: {
  columns: ColumnChoice[];
  order: string[];
  hidden: string[];
  perPage?: number;
  /** «Фото товара» под первым столбцом: миниатюра внутри столбца «Товар». Без него пункта нет. */
  photo?: { shown: boolean; onChange: (shown: boolean) => void };
  onChange: (next: { order: string[]; hidden: string[]; perPage?: number }) => void;
  onReset: () => void;
}) {
  const phone = usePhone();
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
  // На телефоне таблица — строками: столбцов нет.
  if (phone) return null;
  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      label={tr("kit.columns")}
      className="uk-cols"
      left={-236}
      gap={7}
      anchor={<ToolButton icon="gear" label={tr("kit.columns_hint")} expanded={open} popup="dialog" onClick={() => setOpen(!open)} />}
    >
      <span className="uk-pop__title">{tr("kit.columns")}</span>
      <div className="uk-cols__list">
        {ordered.map((c, i) => (
          <Fragment key={c.key}>
          <div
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
                {c.locked && <span aria-label={tr("kit.always_shown")}> 🔒</span>}
              </span>
            </label>
          </div>
          {photo && i === 0 && (
            <div className="uk-cols__row uk-cols__row--sub">
              <label className="uk-cols__check">
                <input type="checkbox" checked={photo.shown} onChange={(e) => photo.onChange(e.target.checked)} />
                <span>{tr("kit.product_photo")}</span>
              </label>
            </div>
          )}
          </Fragment>
        ))}
      </div>
      <div className="uk-cols__foot">
        {perPage !== undefined && (
          <>
            <span className="uk-pop__title">{tr("kit.rows_per_page")}</span>
            <div className="uk-seg" role="radiogroup" aria-label={tr("kit.rows_per_page")}>
              {[25, 50, 100].map((n) => (
                <button key={n} type="button" role="radio" aria-checked={perPage === n} className="uk-seg__opt" onClick={() => onChange({ order, hidden, perPage: n })}>
                  {n}
                </button>
              ))}
            </div>
          </>
        )}
        <Button variant="text" block onClick={onReset}>
          {tr("kit.reset_view")}
        </Button>
      </div>
    </Popover>
  );
}

export interface PlusItem {
  label: string;
  onClick: () => void;
}

/** «Создать …» на странице без панели списка: на телефоне — «+» в шапке. */
export function HeadButton({ label, onClick }: { label: string; onClick: () => void }) {
  const phone = usePhone();
  if (phone) return phone.slot && createPortal(<PlusButton label={label} items={[{ label, onClick }]} />, phone.slot);
  return (
    <Button variant="secondary" data-no-dirty onClick={onClick}>
      {label}
    </Button>
  );
}

/** Действие значком на странице без панели списка: на телефоне — в шапке; недоступное там не показывается. */
export function HeadIcon({ icon, label, title, disabled, onClick }: { icon: IconName; label: string; title?: string; disabled?: boolean; onClick: () => void }) {
  const phone = usePhone();
  if (phone) return !disabled && phone.slot ? createPortal(<phone.Tool icon={icon} label={label} onClick={onClick} />, phone.slot) : null;
  return (
    <IconButton label={label} title={title} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
    </IconButton>
  );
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
  onScan,
  placeholder,
  filterCount = 0,
  filtersOpen = false,
  onToggleFilters,
  columns,
  onShare,
  shareCount,
  tools,
  plus,
  narrow: forceNarrow,
}: {
  search: string;
  onSearch: (v: string) => void;
  /** Скан в поле поиска: код — латиницей при любой раскладке, вместо набранного (замечание 515). */
  onScan?: (code: string) => void;
  placeholder: string;
  filterCount?: number;
  filtersOpen?: boolean;
  /** Без «Фильтров» — списки, где отбирать нечего («На проверке», макет Inventory). */
  onToggleFilters?: () => void;
  columns: ReactNode;
  /** Без «Поделиться» — списки, которые не печатаются (журнал уведомлений, макет NotifyLog). */
  onShare?: () => void;
  shareCount?: number;
  /** Значки после «Фильтров» (журнал уведомлений: «Прочитать все»). */
  tools?: ReactNode;
  plus?: ReactNode;
  /** Узкий вид без сужения окна — для витрины. */
  narrow?: boolean;
}) {
  const id = useId();
  // Узкое окно (§8.5 в редакции заказчика, замечание 61 к b1.6): строка поиска видна всегда, «Фильтры», ⚙ и
  // «Поделиться» уходят в «⋯» (пункты со значком и текстом), зелёный «+» остаётся.
  const auto = useNarrow(900);
  const narrow = forceNarrow ?? auto;
  const ghost = useRef<HTMLSpanElement>(null);
  const scan = useRef(new ScanBuffer(50, 3));
  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    const code = scan.current.push(scanChar(e.nativeEvent), e.timeStamp);
    if (!code || !onScan) return;
    e.preventDefault();
    onScan(code);
  };
  const searchBox = (
    <>
      <label htmlFor={id} className="uk-visually-hidden">
        {tr("kit.search")}
      </label>
      <input id={id} type="search" className="uk-ltb__search" placeholder={placeholder} value={search} onChange={(e) => onSearch(e.target.value)} onKeyDown={onKey} />
    </>
  );
  const phone = usePhone();
  const [asked, setAsked] = useState(false);
  if (phone)
    return (
      <>
        {phone.slot &&
          createPortal(
            <>
              <phone.Tool icon="search" label={tr("kit.search")} onClick={() => setAsked((a) => !a)} />
              {onToggleFilters && <phone.Tool icon="filter" label={tr("kit.filters")} badge={filterCount} onClick={onToggleFilters} />}
              {tools}
              {onShare && <phone.Tool icon="share" label={tr("kit.share")} onClick={onShare} />}
              {plus}
            </>,
            phone.slot,
          )}
        {(asked || search) && <div className="uk-ltb">{searchBox}</div>}
      </>
    );
  if (narrow)
    return (
      <div className="uk-ltb">
        {searchBox}
        <MoreMenu
          label={tr("kit.more_hint")}
          badge={filterCount || undefined}
          items={[
            ...(onToggleFilters ? [{ icon: "filter" as const, label: filterCount ? tr("kit.filters_count", { filterCount }) : tr("kit.filters"), onClick: onToggleFilters }] : []),
            ...(columns ? [{ icon: "gear" as const, label: tr("kit.columns"), onClick: () => ghost.current?.querySelector<HTMLButtonElement>("button")?.click() }] : []),
            ...(onShare ? [{ icon: "share" as const, label: shareCount ? tr("kit.share_count", { shareCount }) : tr("kit.share"), onClick: onShare }] : []),
          ]}
        >
          {/* ⚙ — невидимый, его меню открывается на месте «⋯». */}
          <span ref={ghost} className="uk-ltb__ghost" aria-hidden="true">
            {columns}
          </span>
        </MoreMenu>
        {tools}
        {plus}
      </div>
    );
  return (
    <div className="uk-ltb">
      {searchBox}
      {onToggleFilters && <ToolButton icon="filter" label={tr("kit.filters")} badge={filterCount} active={filtersOpen} expanded={filtersOpen} onClick={onToggleFilters} />}
      {tools}
      {columns}
      {onShare && <ToolButton icon="share" label={tr("kit.share_all")} badge={shareCount} popup="dialog" onClick={onShare} />}
      {plus}
    </div>
  );
}

export interface MoreItem {
  icon: IconName;
  label: string;
  onClick?: () => void;
  href?: string;
  danger?: boolean;
  disabled?: boolean;
  /** Почему пункт неактивен. */
  title?: string;
  /** Короткая подпись на кнопке в широком окне: «Переоценить», «Этикетки» (замечание 89 к b1.6). */
  text?: string;
  /** Подпись внизу экрана телефона, одно короткое слово: «Отменить», «Удалить». Нет — `text` или `label`. */
  short?: string;
  /** Телефон, документ: завершает экран или ведёт дальше — галочкой в шапке (ADR-0149). */
  main?: boolean;
  /** Кнопка включена: открыт поиск, идёт выбор строк. */
  on?: boolean;
  /** Сколько мест ещё не заполнено. */
  badge?: number;
}

/**
 * «⋯» — второстепенные действия на узком окне (§8.5, замечание 61 к b1.6): пункты со значком и текстом. Одна деталь для
 * списков, документов и карточки товара.
 */
export function MoreMenu({ label = tr("kit.more_menu"), items, badge, children }: { label?: string; items: MoreItem[]; badge?: number; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const phone = usePhone();
  useEffect(() => {
    // Лист телефона закрывает себя сам.
    if (!open || phone) return;
    const close = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open, phone]);
  if (phone)
    return (
      <>
        <phone.Tool icon="more" label={label} badge={badge} onClick={() => setOpen(true)} />
        {open && <phone.Menu title={label} items={items} onClose={() => setOpen(false)} />}
      </>
    );
  return (
    <span ref={box} className="uk-ltb__more">
      <ToolButton icon="more" label={label} badge={badge} expanded={open} popup="menu" onClick={() => setOpen((o) => !o)} />
      {children}
      {open && (
        <span className="uk-ltb__menu" role="menu">
          {items.map((it) =>
            it.href && !it.disabled ? (
              <a key={it.label} role="menuitem" href={it.href} className={it.danger ? "uk-ltb__item uk-ltb__item--danger" : "uk-ltb__item"} onClick={() => setOpen(false)}>
                <Icon name={it.icon} size={18} strokeWidth={2} />
                {it.label}
              </a>
            ) : (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                className={it.danger ? "uk-ltb__item uk-ltb__item--danger" : "uk-ltb__item"}
                disabled={it.disabled}
                data-tip={it.disabled ? it.title : undefined}
                onClick={() => {
                  setOpen(false);
                  it.onClick?.();
                }}
              >
                <Icon name={it.icon} size={18} strokeWidth={2} />
                {it.label}
              </button>
            ),
          )}
        </span>
      )}
    </span>
  );
}

/**
 * Действия шапки документа и карточки (§8.5 в редакции заказчика, замечание 61 к b1.6): на широком окне — значки,
 * на узком главное действие («Провести», «Изменить») остаётся, остальное — в «⋯» со значком и текстом.
 */
export function DocActions({ doc, primary, items }: { /** Документ: на телефоне главное — галочкой в шапке (ADR-0149). */ doc?: boolean; primary?: ReactNode; items: (MoreItem & { popup?: "dialog" | "menu" })[] }) {
  const narrow = useNarrow(900);
  const shown = items.filter(Boolean);
  const phone = usePhone();
  // «Изменить» главной кнопкой — тем же действием внизу (замечание 1126).
  const main = phone && isValidElement<{ icon?: IconName; label: string; onClick?: () => void; href?: string; disabled?: boolean; title?: string }>(primary) ? primary.props : null;
  const all: MoreItem[] = main?.icon === "pencil" ? [{ icon: "pencil", label: main.label, onClick: main.onClick }, ...shown] : shown;
  const act = phone?.act;
  useEffect(() => {
    if (!act || act.started) return;
    act.started = true;
    const it = all.find((x) => x.icon === act.icon);
    if (!it?.onClick || it.disabled) return act.onMissing(it?.title);
    it.onClick();
    act.onStart?.();
  });
  if (phone) {
    if (act) return null;
    if (!doc)
      return (
        <>
          {main?.icon !== "pencil" && primary}
          {all.length > 0 && <phone.Bar items={[...all.filter((i) => !i.danger), ...all.filter((i) => i.danger)]} />}
        </>
      );
    const step: MoreItem[] = main && main.icon !== "pencil" ? [{ icon: main.icon === "pos" ? "pos" : "check", label: main.label, onClick: main.onClick, href: main.href, disabled: main.disabled, title: main.title, main: true }] : [];
    const bar = [...all, ...step];
    return (
      <>
        {!main && primary}
        {bar.length > 0 && <phone.Bar doc items={bar} />}
      </>
    );
  }
  if (narrow)
    return (
      <>
        {primary}
        {shown.length > 0 && <MoreMenu label={tr("kit.more_menu")} items={shown} />}
      </>
    );
  // Шаблон документа (§8.3; замечание 174): главная кнопка и кнопки с подписью · «Поделиться» · «⋯» — остальное, в
  // том числе «Отменить проведение» и «Удалить», в меню.
  const button = (it: MoreItem & { popup?: "dialog" | "menu" }) => (
    <ToolButton
      key={it.label}
      icon={it.icon}
      kind="grey"
      label={it.label}
      href={it.disabled ? undefined : it.href}
      popup={it.popup}
      disabled={it.disabled}
      title={it.title}
      text={it.text}
      onClick={it.onClick}
    />
  );
  const visible = shown.filter((it) => !it.danger && (it.text || it.icon === "share"));
  const rest = shown.filter((it) => !visible.includes(it));
  return (
    <>
      {primary}
      {visible.map(button)}
      {rest.length > 0 && <MoreMenu label={tr("kit.more_menu")} items={rest} />}
    </>
  );
}

/** Окно уже `px` (медиа-запрос; без него — не узкое). */
export function useNarrow(px: number) {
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

/**
 * Фильтры отличаются от исходных — есть что сбрасывать. Порядок полей и пустые значения («», null, нет поля) не важны:
 * иначе «Сбросить» видна без фильтров (замечание 209).
 */
export function filtersDiffer(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown => {
    if (v === "" || v === null || v === undefined) return null;
    if (Array.isArray(v)) return v.length ? v.map(norm) : null;
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o).filter((k) => norm(o[k]) !== null).sort();
      return keys.length ? keys.map((k) => [k, norm(o[k])]) : null;
    }
    return v;
  };
  return JSON.stringify(norm(a)) !== JSON.stringify(norm(b));
}

/** Панель фильтров под воронкой (макет ReceiptList, 02-filters): поля по три в ряд, «Сбросить», «Показать N». */
export function FilterPanel({
  children,
  onReset,
  canReset = true,
  onShow,
  showLabel,
  columns = 3,
  onClose,
  found,
}: {
  children: ReactNode;
  /** «24 товара» — сколько найдётся с выбранными фильтрами; ещё не посчитано — пусто. */
  found?: string | null;
  onReset: () => void;
  /** Есть что сбрасывать — иначе «Сбросить» нет (замечание 209). */
  canReset?: boolean;
  onShow: () => void;
  /** Esc закрывает панель (ТЗ 8.8), если не открыто окно поверх и фокус не в раскрытом списке. */
  onClose?: () => void;
  /** Полная подпись «Показать 24 товара» — для чтения с экрана; на кнопке — «Показать». */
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
  // Поле с ошибкой («от» больше «до», неверная дата) — «Показать» неактивна (замечание 208).
  const box = useRef<HTMLDivElement>(null);
  const [invalid, setInvalid] = useState(false);
  useLayoutEffect(() => {
    const bad = Boolean(box.current?.querySelector('[aria-invalid="true"]'));
    if (bad !== invalid) setInvalid(bad);
  });
  const phone = usePhone();
  if (phone && onClose)
    return (
      <phone.Filters found={found} onReset={canReset ? onReset : undefined} onShow={onShow} invalid={invalid} showLabel={showLabel} onClose={onClose}>
        <div className="uk-fp__grid" ref={box}>
          {children}
        </div>
      </phone.Filters>
    );
  return (
    <div className="uk-fp" id="filters" ref={box}>
      <div className="uk-fp__head">
        <p className="uk-fp__title">
          {tr("kit.filters")}
          <small role="status">{found ? tr("kit.found_count", { found }) : ""}</small>
        </p>
        {canReset && (
          <Button variant="text" onClick={onReset}>
            {tr("kit.reset")}
          </Button>
        )}
        <Button variant="primary" aria-label={showLabel} disabled={invalid} title={invalid ? tr("kit.fix_field") : undefined} onClick={onShow}>
          <Icon name="check" size={18} strokeWidth={2.4} />
          {tr("kit.show")}
        </Button>
      </div>
      <div className={columns === 4 ? "uk-fp__grid uk-fp__grid--4" : "uk-fp__grid"}>{children}</div>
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
  // Без таблеток полосы нет: сняли последнюю — полоса исчезает (замечания 55, 264; заменяет замечание 10 к b1.1).
  if (chips.length === 0) return null;
  return (
    <div className="uk-chips">
      {chips.map((c) => (
        <span key={c.key} className="uk-chip">
          {c.label}
          <button type="button" className="uk-chip__x" aria-label={tr("kit.remove_filter", { c: c.label })} onClick={c.onRemove}>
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
export function FoundLine({
  count,
  rest,
  selected,
  filtered = true,
  label = filtered ? tr("kit.found") : tr("kit.all_total"),
  actions,
  tools,
}: {
  count: string;
  rest: string[];
  selected?: string[] | null;
  /** Есть поиск или фильтр — «Найдено», нет — «Всего» (замечание 66 к b1.6). */
  filtered?: boolean;
  label?: string;
  /** Действия с выбранными строками — справа от «Выбрано: …». */
  actions?: ReactNode;
  /** Кнопки, которые видны всегда; без выбранных строк экран делает их неактивными. */
  tools?: ReactNode;
}) {
  // Пустой результат — без нулевых итогов «· на 0 ₸» (замечания 96, 109 к b1.6).
  const parts = /^0(\s|$)/.test(count) ? [] : rest.filter(Boolean);
  return (
    <div className="uk-found">
      <span role="status">
        <span className="uk-found__part">
          {label}: <strong>{groupLeading(count)}</strong>
          {parts.length > 0 && " ·"}
        </span>
        {/* Переносится между частями, а не внутри «48 000 ₸» (замечание 44 к b1.2); «·» остаётся в конце строки (421). */}
        {parts.map((r, i) => (
          <span key={r}>
            {" "}
            <span className="uk-found__part">
              {r}
              {i < parts.length - 1 && " ·"}
            </span>
          </span>
        ))}
      </span>
      <div className="uk-found__sel">
        {selected && selected.length > 0 ? tr("kit.selected_count", { selected: selected.join(" · ") }) : ""}
        {selected && selected.length > 0 && actions}
        {tools}
      </div>
    </div>
  );
}

/** Пояснение раздела над строкой инструментов (макеты: 14 px, серый). */
export function PageLead({ children }: { children: ReactNode }) {
  // На телефоне пояснений над списком нет (решение владельца 26.12.2026).
  if (usePhone()) return null;
  return <p className="uk-lead">{children}</p>;
}

/** Статус документа таблеткой (макеты): черновик — оранжевая, проведён — зелёная. */
export function StatusPill({ kind, children }: { kind: "ok" | "warn" | "mute" | "info" | "danger"; children: ReactNode }) {
  return <span className={`uk-pill uk-pill--${kind}`}>{children}</span>;
}

/**
 * Таблетка статуса документа: жёлтая — черновик, зелёная — проведён. Одна на списки, шапки и печать. `posted` — слово в
 * роде документа: приёмка «Проведена», списание «Проведено» (замечание 1302).
 */
export function DocStatus({ status, posted = tr("kit.posted") }: { status: string; posted?: string }) {
  return status === "posted" ? <StatusPill kind="ok">{posted}</StatusPill> : <StatusPill kind="warn">{tr("kit.draft")}</StatusPill>;
}
