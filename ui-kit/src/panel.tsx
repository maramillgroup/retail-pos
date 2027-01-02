import { Button } from "./components";
import { useBackdropClose } from "./backdrop";
import { ConfirmDialog } from "./confirm";
import { scrollToFirstError } from "./fields";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./icons";
import { useLeaveGuard } from "./leave";
import { openPageForm, pageHost } from "./page-form";
import type { MoreItem } from "./list";
import { usePhone } from "./phone";
import { tr } from "./i18n";

/** «Отмена» и × панели — с вопросом о несохранённом (замечание 9 к b1.3). */
const PanelCloseContext = createContext<() => void>(() => undefined);

/** Кнопка «Отмена» боковой панели: при изменениях спрашивает «Закрыть?», как × и Esc. */
export function PanelCancel({ label = tr("kit.cancel"), icon }: { label?: string; icon?: boolean }) {
  const close = useContext(PanelCloseContext);
  return (
    <Button variant="secondary" size="lg" onClick={close}>
      {icon && <Icon name="close" size={18} strokeWidth={2} />}
      {label}
    </Button>
  );
}

/**
 * Где открывается форма (ADR-0088): `side` — сбоку (карточка строки в документе), `page` — страницей на месте списка,
 * `inline` — на месте шапки документа, остальной документ под ней виден, `window` — небольшим окном посередине.
 */
export type PanelPlace = "side" | "page" | "inline" | "window";

/**
 * Боковая панель справа (макеты Receipt 02-add / 05-row-panel): 680 px, затемнение 35 %,
 * заголовок 20 px с подзаголовком, «×» 44 px, прокручиваемое тело, низ с действиями. Esc закрывает.
 */
export function SidePanel({
  title,
  subtitle,
  onClose,
  footer,
  footerStart,
  tools,
  dirty,
  cancel = true,
  error,
  place = "side",
  onCancel,
  asks = true,
  saved,
  below,
  dock,
  step,
  children,
}: {
  /** Телефон: шаг внутри документа — «Назад» стрелкой, а не крестиком (ADR-0149). */
  step?: boolean;
  /** Телефон: действия внизу значками, завершающее — галочкой в шапке (ADR-0149). Нет — форма с кнопками, как на компьютере. */
  dock?: PanelDockItem[];
  place?: PanelPlace;
  /** «Отмена» и Esc: вернуться к просмотру той же страницы. Без него — закрыть, как «Назад». */
  onCancel?: () => void;
  /** `false` — «Назад» ведёт на шаг внутри формы, и набранное остаётся: вопроса нет. */
  asks?: boolean;
  /** Каждое нажатие сервер сохраняет сразу («−» и «+» счёта места): при выходе терять нечего. */
  saved?: boolean;
  /** На странице под полями: показатели и таблица («Приёмки» поставщика). */
  below?: ReactNode;
  /**
   * Ошибка всей формы (ответ сервера, «Найдите товар»): строкой над кнопками, место под неё есть заранее — поля и
   * кнопки не сдвигаются (замечание 406). `null` — ошибки нет, `undefined` — форма общих ошибок не показывает.
   */
  error?: string | null;
  /** «Отмена» слева от основной кнопки (§8.3; замечание 17 к b1.5) — во всех панелях; без неё — только просмотр. */
  cancel?: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  /** Есть несохранённые изменения: «×», Esc и щелчок мимо панели спрашивают «Закрыть?» (замечание 15 к b1.2). */
  dirty?: boolean;
  /** Кнопки в шапке слева от «×»: ⚙ столбцов (макет Product, «История товара»). */
  tools?: ReactNode;
  /** Кнопки справа внизу. */
  footer?: ReactNode;
  /** Слева внизу: «Убрать из документа», «Выбрано: 4 пары». */
  footerStart?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const [asking, setAsking] = useState(false);
  // Ввод в поле, нажатие ступеньки, выбор причины — изменения; панель сама это видит (замечание 9 к b1.3): ×, Esc,
  // щелчок мимо и «Отмена» спрашивают одинаково во всех панелях. `dirty` — если форма знает точнее.
  const [touched, setTouched] = useState(false);
  // Только просмотр (без «Отмены») — менять нечего: закрывается без вопроса, даже после щелчка по фото.
  const changed = cancel && !saved && (Boolean(dirty) || touched);
  const self = useRef<HTMLElement>(null);
  const leave = useRef(onClose);
  const go = useCallback(
    (to: () => void) => {
      leave.current = to;
      if (changed && asks) setAsking(true);
      else to();
    },
    [changed, asks],
  );
  const tryClose = useCallback(() => go(onCancel ?? onClose), [go, onCancel, onClose]);
  const page = place === "page";
  const flat = page || place === "inline";
  useLeaveGuard(flat && changed);
  // Страница занимает рабочую область: список под ней скрыт и после закрытия — на том же месте прокрутки.
  useLayoutEffect(() => {
    const host = page ? pageHost() : null;
    if (!host) return;
    const top = host.scrollTop;
    host.scrollTop = 0;
    return () => void requestAnimationFrame(() => (host.scrollTop = top));
  }, [page]);
  const exit = useRef<() => void>(() => undefined);
  const phone = usePhone();
    const Dock = phone?.Bar;
  const docked = Dock !== undefined && dock !== undefined;
  exit.current = () => go(docked && onCancel ? onCancel : onClose);
  // Крестик закрывает то, что заполняют; с шага и просмотра возвращаются стрелкой.
  const closes = cancel && !step;
  const pageSub = docked && typeof subtitle === "string" ? subtitle : undefined;
  const [head, setHead] = useState<HTMLElement | null>(null);
  useEffect(() => (page ? openPageForm({ title, sub: pageSub, doc: docked ? (closes ? "edit" : "view") : undefined, exit: () => exit.current() }) : undefined), [page, title, pageSub, docked, closes]);
  // Закрыли панель — фокус туда, где был до неё: иначе в окне Mac первый щелчок после Esc уходил «в никуда»
  // (замечание 20 к b1.2).
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    return () => {
      if (prev && prev !== document.body && document.contains(prev)) prev.focus({ preventScroll: true });
      else (document.activeElement as HTMLElement | null)?.blur();
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Поверх этой формы открыта другая панель («Новый поставщик» из приёмки) — Esc относится к ней.
      const over = document.querySelectorAll(".uk-sp-bg > .uk-sp");
      if (over.length > 0 && over[over.length - 1] !== self.current) return;
      // Открыто окно поверх панели — Esc закрывает его, а не панель.
      if (document.querySelector('[role="dialog"][aria-modal="true"]:not(.uk-sp)') && !asking) return;
      if (asking) setAsking(false);
      else tryClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tryClose, asking]);
  const backdrop = useBackdropClose(tryClose);
  // Основная кнопка не срабатывает, пока в форме есть поле с ошибкой (количество 2,5, цена с буквами): курсор — к
  // первому такому полю (замечание 1 к b1.4).
  const stopOnBad = (e: ReactMouseEvent<HTMLElement>) => {
    const btn = (e.target as HTMLElement).closest("button");
    const body = (e.currentTarget.closest(".uk-sp") ?? document).querySelector(".uk-sp__body");
    if (!btn || !btn.classList.contains("uk-btn--primary") || btn.hasAttribute("data-checks-all") || !body?.querySelector('[aria-invalid="true"]')) return;
    e.preventDefault();
    e.stopPropagation();
    scrollToFirstError(body);
  };
  const actions = (
    <span className="uk-sp__foot-end" onClickCapture={stopOnBad}>
      {cancel && footer && <PanelCancel icon={flat} />}
      {footer}
    </span>
  );
  // Та же остановка на неверном числе, что у кнопки с текстом.
  const guard = (d: PanelDockItem): MoreItem => ({
    ...d,
    onClick: () => {
      const body = self.current?.querySelector(".uk-sp__body");
      if (d.main && d.icon !== "forward" && !d.checksAll && body?.querySelector('[aria-invalid="true"]')) return scrollToFirstError(body);
      d.onClick?.();
    },
  });
  // Крестик или стрелка слева, галочка справа — как у страниц.
  const back = docked && !flat;
  const message = error !== undefined && (
    <div className="uk-sp__msg" role={error ? "alert" : undefined}>
      {error ?? ""}
    </div>
  );
  const node = (
    <div className={flat ? "uk-page" : place === "window" ? "uk-sp-bg uk-sp-bg--win" : "uk-sp-bg"} {...(flat ? {} : backdrop)}>
      <section
        ref={self}
        className="uk-sp"
        data-dock={docked || undefined}
        role={flat ? "region" : "dialog"}
        aria-modal={flat ? undefined : true}
        aria-labelledby={flat && subtitle ? `${id} ${id}-sub` : id}
        onInput={(e) => {
          const t = e.target as HTMLInputElement;
          if (t.type !== "search" && !t.closest("[data-no-dirty]")) setTouched(true);
        }}
        onClick={(e) => {
          // Выбор товара в поиске — не изменение: «Отмена» сразу после него не спрашивает (замечание 44 к b1.6).
          if ((e.target as Element).closest("[data-no-dirty]")) return;
          if ((e.target as Element).closest(".uk-stepper__btn, .stepper__btn, [role=radio], [role=checkbox], [role=option], .uk-photos, [data-dirty]")) setTouched(true);
        }}
      >
        <PanelCloseContext.Provider value={tryClose}>
        <header ref={setHead} className="uk-sp__head">
          {back && (
            <button type="button" className="uk-sp__back" aria-label={tr(closes ? "kit.close" : "kit.back")} onClick={tryClose}>
              <Icon name={closes ? "close" : "back"} size={24} />
            </button>
          )}
          <div className="uk-sp__titles">
            <h2 id={id} className="uk-sp__title" data-long={title.length > 16 || undefined}>
              {title}
            </h2>
            {subtitle && <span className="uk-sp__sub" id={`${id}-sub`}>{subtitle}</span>}
          </div>
          {tools && <div className="uk-sp__tools">{tools}</div>}
          {docked && (flat || back) ? null : flat ? (
            actions
          ) : (
            <button type="button" className="uk-sp__close" aria-label={tr("kit.close")} onClick={tryClose}>
              <Icon name="close" size={20} strokeWidth={2} />
            </button>
          )}
          {flat && message}
        </header>
        {/* Тот же вид, что у окон подтверждения, поверх панели — панель не сдвигается (замечание 173). */}
        {asking && (
          <ConfirmDialog
            title={tr("kit.changes_unsaved")}
            text={tr(flat || docked ? "kit.changes_lost" : "kit.close_panel_question")}
            okLabel={tr(flat || docked ? "kit.do_not_save" : "kit.close_unsaved")}
            noLabel={tr("kit.keep_editing")}
            pin={false}
            onConfirm={async () => {
              setAsking(false);
              leave.current();
            }}
            onClose={() => setAsking(false)}
          />
        )}
        <div className="uk-sp__body">{children}</div>
        {!flat && message}
        {below}
        {docked && dock.length > 0 && <Dock doc items={dock.map(guard)} inline={!flat} head={flat ? undefined : head} form />}
        {!docked && (flat ? footerStart : footer || footerStart) && (
          <footer className="uk-sp__foot">
            <span className="uk-sp__foot-start">{footerStart}</span>
            {!flat && actions}
          </footer>
        )}
        </PanelCloseContext.Provider>
      </section>
    </div>
  );
  const host = page ? pageHost() : null;
  return host ? createPortal(node, host) : node;
}

/**
 * Поля нового документа (ADR-0088): открыты сразу, без «Изменить» и «Сохранить», — под шапкой, над товарами. Документ
 * сохраняет их сам, как и товары.
 */
export function PanelFields({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="uk-page uk-page--fields">
      <section className="uk-sp" aria-label={label}>
        <div className="uk-sp__body">{children}</div>
      </section>
    </div>
  );
}

/**
 * Строка формы в панели (макет «Изменить товар»): подпись слева 160 px, поле справа. подпись слева, поле справа. `error` — поле красным, текст ошибки под ним (замечание 2 к b1.2),
 * `hint` — серая подсказка под полем. Звёздочка обязательного поля — одна для всех форм (замечание 24).
 */
export function PanelRow({
  label,
  required,
  wide,
  error,
  hint,
  check,
  children,
}: {
  label: string;
  required?: boolean;
  wide?: boolean;
  /** Текст ошибки; с кнопкой рядом — «Взять найденный товар». */
  error?: ReactNode;
  hint?: string | null;
  /**
   * Проверка поля сразу при выходе из него (замечание 12 к b1.5): дата, занятое имя, код. Ошибка формы (`error`) и
   * своя проверка показываются в одном месте — под полем.
   */
  check?: () => string | null;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  // Одна схема ошибок для всех форм (замечания 12–14 к b1.5): ошибка — под полем, место под неё есть заранее (форма
  // не сдвигается и набор не теряется). Своя проверка при выходе (`check`) убирается вводом в поле; ошибку формы
  // форма убирает сама — живую ошибку («1,5» в «Полок») скрывать нельзя (замечание 73 к b1.6).
  const [own, setOwn] = useState<string | null>(null);
  const shown = own ?? (error || null);
  return (
    <div
      className={shown ? "uk-sp__field uk-sp__field--err" : "uk-sp__field"}
      onInput={() => setOwn(null)}
      onBlur={(e) => {
        if (!check || e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setOwn(check());
      }}
    >
      <div className={wide ? "uk-sp__row uk-sp__row--wide" : "uk-sp__row"}>
        <label htmlFor={id} className="uk-sp__label">
          {label}
          {required && (
            <span className="uk-sp__req" aria-hidden="true">
              *
            </span>
          )}
        </label>
        {children(id)}
      </div>
      {shown ? (
        <span className="uk-sp__err" id={`${id}-err`} role="alert">
          {shown}
        </span>
      ) : (
        <span className="uk-sp__under">{hint ?? ""}</span>
      )}
    </div>
  );
}

/**
 * Поле только для чтения: «подпись — значение», пустое — «—», без звёздочки и подсказок (замечание 43 к b1.6).
 * Одинаково для текста, списка и числа.
 */
export function PanelValue({ label, value }: { label: string; value: ReactNode }) {
  const empty = value === null || value === undefined || value === "";
  return (
    <div className="uk-sp__field">
      <div className="uk-sp__row">
        <span className="uk-sp__label">{label}</span>
        <span className="uk-sp__value">{empty ? "—" : value}</span>
      </div>
    </div>
  );
}

/** Заголовок группы полей в панели: «Фото», «Товар», «Характеристики». */
export function PanelSection({ title, tools, children }: { title: string; tools?: ReactNode; children: ReactNode }) {
  return (
    <section className="uk-sp__section">
      <div className="uk-sp__section-head">
        <h3 className="uk-sp__h3">{title}</h3>
        {tools}
      </div>
      {children}
    </section>
  );
}

/**
 * Сводка товара в панели (макет ReceiptDone 04-row-panel): фото 64 px, название, «арт. · тип · поставщик»,
 * справа ссылка «Карточка товара ›». Без `href` ссылка серая и неактивна, `hint` — подсказка при наведении и фокусе.
 */
export function ProductSummary({ name, meta, photo, href, hint }: { name: string; meta: string; photo?: string | null; href?: string; hint?: string }) {
  return (
    <div className="uk-psum">
      <span className="uk-psum__thumb" aria-hidden="true">
        {photo && <img src={photo} alt="" />}
      </span>
      <span className="uk-psum__text">
        <b>{name}</b>
        <span>{meta}</span>
      </span>
      {href ? (
        <a className="uk-psum__link" href={href}>
          {tr("kit.product_card_link")}
        </a>
      ) : (
        <span className={hint ? "uk-psum__link uk-tip" : "uk-psum__link"} aria-disabled="true" tabIndex={hint ? 0 : undefined} data-tip={hint}>
          {tr("kit.product_card_link")}{hint && <span className="uk-visually-hidden"> — {hint}</span>}
        </span>
      )}
    </div>
  );
}

/** Строка-раскрывашка в панели: «Характеристики и описание ›»; открытая показывает пары `<dt>` / `<dd>`. */
export function DisclosureRow({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="uk-disc" data-open={open || undefined}>
      <button type="button" className="uk-disc__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{title}</span>
        <span className="uk-disc__chev" aria-hidden="true">
          ›
        </span>
      </button>
      {open && <dl className="uk-disc__body">{children}</dl>}
    </div>
  );
}

/**
 * Необязательные поля — под кнопкой «Ещё поля»: в новой карточке видно только нужное. Если в полях уже что-то есть
 * (`filled`) или в них ошибка, они открыты и уже не прячутся: стёртое значение не убирает поле из-под курсора.
 */
export function MoreFields({ names, filled, children }: { names: string; filled: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (filled && !open) setOpen(true);
  if (open || filled) return <>{children}</>;
  return (
    <button type="button" className="uk-morefields" data-no-dirty="" onClick={() => setOpen(true)}>
      <b>{tr("kit.more_fields")}</b>
      <span>{names}</span>
    </button>
  );
}

/** Действие внизу формы телефона. */
export type PanelDockItem = MoreItem & { checksAll?: boolean };

/** Кнопка внизу панели: основная — зелёная, опасная — «Убрать из документа», обычная — серая. */
export interface PanelAction {
  label: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  /** Подпись для чтения с экрана, если на кнопке не только текст. */
  ariaLabel?: string;
  /** Подсказка при наведении — почему кнопка неактивна. */
  tip?: string;
  /** Вид кнопки слева: «Убрать из документа» — предупреждение, «Удалить поставщика» — обычная. */
  kind?: "danger" | "secondary";
  /** Форма сама проверяет все поля и показывает все ошибки — без остановки на первом неверном числе. */
  checksAll?: boolean;
  /** Телефон: значок круглой кнопки внизу; нет — галочка, «Добавить» или корзина по виду кнопки. */
  icon?: IconName;
  /** Телефон: не завершает, а ведёт дальше — стрелка. */
  next?: boolean;
}

/**
 * Шаблон боковой панели-формы (§8.3; решение заказчика к b1.7): поля `PanelRow` с местом под ошибку, просмотр —
 * `PanelValue`; внизу «Отмена · основная кнопка», слева — «Итого» или «Убрать из документа»; «Изменения не
 * сохранены» при закрытии. Экран задаёт только содержание и действия — кнопки панель рисует сама.
 */
export function FormPanel({
  primary,
  secondary,
  remove,
  total,
  note,
  readOnly,
  onEdit,
  doc,
  dockStart = [],
  ...rest
}: Omit<Parameters<typeof SidePanel>[0], "footer" | "footerStart" | "cancel"> & {
  /** Основное действие: «Сохранить», «Добавить в приход · 5». */
  primary?: PanelAction;
  /** Второе действие справа: «Сохранить и добавить ещё». */
  secondary?: PanelAction;
  /** Слева: «Убрать из документа», «Удалить поставщика». */
  remove?: PanelAction;
  /** Слева: «Итого: 5 пар» — передаётся «5 пар». */
  total?: string;
  /** Слева серым: «Чтобы убрать место, сначала переложите товар». */
  note?: string;
  /** Только просмотр — одна кнопка «Закрыть». */
  readOnly?: boolean;
  /** Просмотр страницы: «Изменить» с карандашом открывает поля на том же месте (ADR-0088). */
  onEdit?: () => void;
  /** Форма документа или товара в нём: на телефоне — крестик и галочка вверху, действия значками внизу (ADR-0149). */
  doc?: boolean;
  /** Телефон: «Найти», «Сканер», «Фото» внизу. */
  dockStart?: MoreItem[];
}) {
  const flat = rest.place === "page" || rest.place === "inline";
  // «Изменить» в карточке телефона: поля открываются сразу, а «Отмена» и «Сохранить» возвращают к карточке (ADR-0127).
  const phone = usePhone();
  const act = phone?.act;
  const direct = act?.icon === "pencil";
  useEffect(() => {
    if (!act || !direct) return;
    if (!readOnly) {
      act.opened = act.started;
      return;
    }
    if (act.opened) return rest.onClose();
    if (!onEdit || act.started) return;
    act.started = true;
    onEdit();
  });
  const btn = (a: PanelAction, kind: "primary" | "secondary" | "danger") => {
    const b = (
      <Button variant={kind} size="lg" disabled={a.disabled} aria-label={a.ariaLabel} data-checks-all={a.checksAll || undefined} onClick={a.onClick}>
        {flat && kind === "primary" && <Icon name="checkCircle" size={18} strokeWidth={2} />}
        {a.label}
      </Button>
    );
    return a.tip ? <span data-tip={a.tip}>{b}</span> : b;
  };
  const tool = (a: PanelAction, icon: IconName, more: Partial<PanelDockItem>): PanelDockItem => ({
    icon: a.icon ?? icon,
    label: a.ariaLabel ?? (typeof a.label === "string" ? a.label : ""),
    onClick: a.onClick,
    disabled: a.disabled,
    title: a.tip,
    checksAll: a.checksAll,
    ...more,
  });
  const edits = readOnly && onEdit;
  const dock: PanelDockItem[] = [
    ...dockStart,
    ...(secondary && (!readOnly || onEdit) ? [tool(secondary, "plusBold", {})] : []),
    ...(remove ? [tool(remove, "trash", { danger: remove.kind !== "secondary" })] : []),
    ...(edits ? [{ icon: "pencil" as const, label: tr("kit.edit"), onClick: onEdit }] : []),
    ...(primary && !readOnly ? [tool(primary, primary.next ? "forward" : "check", { main: true })] : []),
  ];
  // Телефон: итог — в шапке под названием, отдельной строки внизу нет.
  const sub = phone && doc && total !== undefined && !/^0\D/.test(total) ? total : rest.subtitle;
  return (
    <SidePanel
      {...rest}
      subtitle={sub}
      dock={doc ? dock : undefined}
      onCancel={direct ? undefined : rest.onCancel}
      cancel={!readOnly}
      footerStart={
        remove ? (
          btn(remove, remove.kind ?? "danger")
        ) : total !== undefined ? (
          <span>
            {tr("kit.total_label")} <strong>{total}</strong>
          </span>
        ) : note ? (
          <span className="uk-sp__note">{note}</span>
        ) : undefined
      }
      below={
        phone && doc && note ? (
          <>
            {rest.below}
            <p className="uk-sp__note uk-sp__note--below">{note}</p>
          </>
        ) : (
          rest.below
        )
      }
      footer={
        readOnly ? (
          onEdit ? (
            <>
              {secondary && btn(secondary, "secondary")}
              <Button variant="secondary" size="lg" onClick={onEdit}>
                <Icon name="pencil" size={18} strokeWidth={2} />
                {tr("kit.edit")}
              </Button>
            </>
          ) : (
            <PanelCancel label={tr("kit.close")} />
          )
        ) : primary || secondary ? (
          <>
            {secondary && btn(secondary, "secondary")}
            {primary && btn(primary, "primary")}
          </>
        ) : undefined
      }
    />
  );
}

/**
 * Небольшая таблица внутри панели (размеры товара в «Изменить товар»): без сортировки и настройки столбцов.
 * `kind` столбца: `pill` — таблетки размеров, `code` — штрихкод моноширинным.
 */
export function PanelTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: { title: string; kind?: "pill" | "code" }[];
  rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <div className="uk-szt-wrap">
      <table className="uk-szt">
        <caption className="uk-visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.title} scope="col">
                {c.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              {r.cells.map((cell, i) => {
                const kind = columns[i]?.kind;
                return (
                  <td key={i} className={kind === "pill" ? "uk-szt__size" : kind === "code" ? "uk-szt__code" : undefined}>
                    {cell}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
