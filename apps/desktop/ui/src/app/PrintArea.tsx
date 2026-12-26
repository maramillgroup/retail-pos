import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * То, что уходит на печать (этикетки, метки мест, листы «Поделиться»): отдельный блок прямо в `body`. При печати всё
 * остальное окно убирается совсем (`display: none`, stock.css), а не только прячется — иначе невидимый экран занимает
 * место на странице и принтер этикеток выдаёт лишние пустые этикетки.
 *
 * `vars` — переменные вида для этой печати («Сдвиг этикетки»). Только так, а не тегом `<style>`: в окне приложения
 * Tauri добавляет в CSP свой ключ для стилей, и теги `<style>`, созданные программой, не действуют (замечание 822).
 */
export function PrintArea({ className, vars, children }: { className: string; vars?: Record<`--${string}`, string>; children: ReactNode }) {
  return createPortal(
    <div className={`uk-print-area ${className}`} style={vars as CSSProperties | undefined} aria-hidden="true">
      {children}
    </div>,
    document.body,
  );
}
