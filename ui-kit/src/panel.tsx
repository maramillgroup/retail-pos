import { useEffect, useId, type ReactNode } from "react";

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
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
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
export function PanelRow({ label, required, wide, children }: { label: string; required?: boolean; wide?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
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
