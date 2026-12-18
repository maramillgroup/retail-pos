import { scrollToFirstError } from "./fields";
import { createContext, useCallback, useContext, useEffect, useId, useState, type ReactNode } from "react";

/** «Отмена» и × панели — с вопросом о несохранённом (замечание 9 к b1.3). */
const PanelCloseContext = createContext<() => void>(() => undefined);
/** Номер попытки «Сохранить» в панели: строки формы снова показывают свои ошибки. */
const PanelAttemptContext = createContext(0);

/** Кнопка «Отмена» боковой панели: при изменениях спрашивает «Закрыть?», как × и Esc. */
export function PanelCancel({ label = "Отмена" }: { label?: string }) {
  const close = useContext(PanelCloseContext);
  return (
    <button type="button" className="uk-btn48 uk-btn48--grey" onClick={close}>
      {label}
    </button>
  );
}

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
  children,
}: {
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
  const [attempt, setAttempt] = useState(0);
  const changed = Boolean(dirty) || touched;
  const tryClose = useCallback(() => (changed ? setAsking(true) : onClose()), [changed, onClose]);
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
      // Открыто окно поверх панели — Esc закрывает его, а не панель.
      if (document.querySelector('[role="dialog"][aria-modal="true"]:not(.uk-sp)') && !asking) return;
      if (asking) setAsking(false);
      else tryClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tryClose, asking]);
  return (
    <div className="uk-sp-bg" onMouseDown={(e) => e.target === e.currentTarget && tryClose()}>
      <aside
        className="uk-sp"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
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
        <PanelAttemptContext.Provider value={attempt}>
        <header className="uk-sp__head">
          <div className="uk-sp__titles">
            <h2 id={id} className="uk-sp__title">
              {title}
            </h2>
            {subtitle && <span className="uk-sp__sub">{subtitle}</span>}
          </div>
          {tools && <div className="uk-sp__tools">{tools}</div>}
          <button type="button" className="uk-sp__close" aria-label="Закрыть" onClick={tryClose}>
            ×
          </button>
        </header>
        {asking && (
          <div className="uk-sp__ask" role="alertdialog" aria-label="Изменения не сохранены">
            <span>Изменения не сохранены. Закрыть?</span>
            <span className="uk-sp__ask-btns">
              <button type="button" className="uk-btn48 uk-btn48--grey" autoFocus onClick={() => setAsking(false)}>
                Вернуться
              </button>
              <button type="button" className="uk-btn48 uk-btn48--warn" onClick={onClose}>
                Закрыть без сохранения
              </button>
            </span>
          </div>
        )}
        <div className="uk-sp__body">{children}</div>
        {(footer || footerStart) && (
          <footer className="uk-sp__foot">
            <span className="uk-sp__foot-start">{footerStart}</span>
            {/* Основная кнопка не срабатывает, пока в панели есть поле с ошибкой (количество 2,5, цена с буквами):
                курсор — к первому такому полю (замечание 1 к b1.4). */}
            <span
              className="uk-sp__foot-end"
              onClickCapture={(e) => {
                const btn = (e.target as HTMLElement).closest("button");
                if (btn?.classList.contains("uk-btn48--primary")) setAttempt((n) => n + 1);
                const body = (e.currentTarget.closest(".uk-sp") ?? document).querySelector(".uk-sp__body");
                if (!btn || !btn.classList.contains("uk-btn48--primary") || !body?.querySelector('[aria-invalid="true"]')) return;
                e.preventDefault();
                e.stopPropagation();
                scrollToFirstError(body);
              }}
            >
              {cancel && footer && <PanelCancel />}
              {footer}
            </span>
          </footer>
        )}
        </PanelAttemptContext.Provider>
        </PanelCloseContext.Provider>
      </aside>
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
  error?: string | null;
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
  // не сдвигается и набор не теряется); ввод в поле убирает старую ошибку до следующей проверки.
  const [own, setOwn] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  // Новая попытка «Сохранить» показывает ошибку формы снова, даже если текст тот же.
  const attempt = useContext(PanelAttemptContext);
  useEffect(() => setStale(false), [error, attempt]);
  const shown = own ?? (stale ? null : (error ?? null));
  return (
    <div
      className={shown ? "uk-sp__field uk-sp__field--err" : "uk-sp__field"}
      onInput={() => {
        setOwn(null);
        setStale(true);
      }}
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
          Карточка товара ›
        </a>
      ) : (
        <span className={hint ? "uk-psum__link uk-tip" : "uk-psum__link"} aria-disabled="true" tabIndex={hint ? 0 : undefined} data-tip={hint}>
          Карточка товара ›{hint && <span className="uk-visually-hidden"> — {hint}</span>}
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
