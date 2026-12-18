import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * То, что уходит на печать (этикетки, метки мест, листы «Поделиться»): отдельный блок прямо в `body`. При печати всё
 * остальное окно убирается совсем (`display: none`, stock.css), а не только прячется — иначе невидимый экран занимает
 * место на странице и принтер этикеток выдаёт лишние пустые этикетки.
 */
export function PrintArea({ className, children }: { className: string; children: ReactNode }) {
  return createPortal(
    <div className={`uk-print-area ${className}`} aria-hidden="true">
      {children}
    </div>,
    document.body,
  );
}
