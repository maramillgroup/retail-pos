import { useEffect, useId, useState, type ReactNode } from "react";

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
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  /** Кнопки в шапке слева от «×»: ⚙ столбцов (макет Product, «История товара»). */
  tools?: ReactNode;
  /** Кнопки справа внизу. */
  footer?: ReactNode;
  /** Слева внизу: «Убрать из документа», «Выбрано: 4 пары». */
  footerStart?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="uk-sp-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="uk-sp" role="dialog" aria-modal="true" aria-labelledby={id}>
        <header className="uk-sp__head">
          <div className="uk-sp__titles">
            <h2 id={id} className="uk-sp__title">
              {title}
            </h2>
            {subtitle && <span className="uk-sp__sub">{subtitle}</span>}
          </div>
          {tools && <div className="uk-sp__tools">{tools}</div>}
          <button type="button" className="uk-sp__close" aria-label="Закрыть" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="uk-sp__body">{children}</div>
        {(footer || footerStart) && (
          <footer className="uk-sp__foot">
            <span className="uk-sp__foot-start">{footerStart}</span>
            <span className="uk-sp__foot-end">{footer}</span>
          </footer>
        )}
      </aside>
    </div>
  );
}

/** Строка формы в панели: подпись слева 160 px, поле справа (макет «Изменить товар»). */
/**
 * Строка поля: подпись слева, поле справа. `error` — поле красным, текст ошибки под ним (замечание 2 к b1.2),
 * `hint` — серая подсказка под полем. Звёздочка обязательного поля — одна для всех форм (замечание 24).
 */
export function PanelRow({
  label,
  required,
  wide,
  error,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  wide?: boolean;
  error?: string | null;
  hint?: string | null;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={error ? "uk-sp__field uk-sp__field--err" : "uk-sp__field"}>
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
      {error ? (
        <span className="uk-sp__err" id={`${id}-err`} role="alert">
          {error}
        </span>
      ) : (
        hint && <span className="uk-sp__under">{hint}</span>
      )}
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
