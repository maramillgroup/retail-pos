import { useEffect, type ReactNode } from "react";
import { Button } from "./components";
import { Icon } from "./icons";

/**
 * «Поделиться» (ТЗ 10.1): лист снизу — печать, PDF (через окно печати системы, «Сохранить как PDF»),
 * Excel; дополнительные действия экрана (например, «Этикетки»).
 */
export function ShareSheet({
  title,
  subtitle,
  onPrint,
  onExcel,
  extra,
  onClose,
}: {
  title: string;
  subtitle: string;
  onPrint: () => void;
  onExcel?: () => void;
  extra?: ReactNode;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="uk-sheet-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="uk-sheet" role="dialog" aria-modal="true" aria-label={`Поделиться: ${title}`}>
        <header className="uk-sheet__head">
          <span className="uk-sheet__doc" aria-hidden="true">
            <Icon name="file" size={22} />
          </span>
          <span className="uk-sheet__t">
            <b>{title}</b>
            <span>{subtitle}</span>
          </span>
        </header>
        <div className="uk-sheet__grid">
          <button type="button" className="uk-sheet__act" onClick={onPrint}>
            <Icon name="print" />
            Печать
          </button>
          <button type="button" className="uk-sheet__act" onClick={onPrint}>
            <Icon name="file" />
            PDF
          </button>
          {onExcel && (
            <button type="button" className="uk-sheet__act" onClick={onExcel}>
              <Icon name="excel" />
              Excel
            </button>
          )}
          {extra}
        </div>
        <span className="uk-sheet__note">PDF — в окне печати выберите «Сохранить как PDF».</span>
        <Button onClick={onClose}>Закрыть</Button>
      </section>
    </div>
  );
}
