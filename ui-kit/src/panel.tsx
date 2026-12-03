import { useEffect, useId, type ReactNode } from "react";
import { IconButton } from "./components";
import { Icon } from "./icons";

/** Боковая панель справа (ТЗ 8.3): заголовок, подзаголовок, содержимое, кнопки внизу; Esc закрывает. */
export function SidePanel({
  title,
  subtitle,
  onClose,
  footer,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  footer?: ReactNode;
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
    <div className="uk-panel-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="uk-panel" role="dialog" aria-modal="true" aria-labelledby={id}>
        <header className="uk-panel__head">
          <div>
            <h2 id={id} className="uk-panel__title">
              {title}
            </h2>
            {subtitle && <span className="uk-panel__sub">{subtitle}</span>}
          </div>
          <IconButton label="Закрыть" onClick={onClose}>
            <Icon name="close" />
          </IconButton>
        </header>
        <div className="uk-panel__body">{children}</div>
        {footer && <footer className="uk-panel__foot">{footer}</footer>}
      </aside>
    </div>
  );
}
