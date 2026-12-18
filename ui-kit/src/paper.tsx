import type { CSSProperties, ReactNode } from "react";

/**
 * Бумага точного размера в миллиметрах — этикетка и лист этикеток. Размеры приходят из вида этикетки (данные), поэтому
 * задаются здесь, в ui-kit, а не в коде экрана (решение заказчика к b1.7: в экранах нет своего оформления).
 */
export function PaperBox({ w, h, className, kind, children }: { w: number; h: number; className?: string; kind?: string; children: ReactNode }) {
  const style = { width: `${w}mm`, height: `${h}mm`, "--lbl-h": `${h}mm` } as CSSProperties;
  return (
    <div className={className} style={style} data-kind={kind}>
      {children}
    </div>
  );
}

/** Лист этикеток: колонки по ширине наклейки, строки по высоте, отступ сверху — по листу (ADR-0025). */
export function PaperGrid({ cols, w, h, top, className, children }: { cols: number; w: number; h: number; top: number; className?: string; children: ReactNode }) {
  return (
    <div className={className} style={{ gridTemplateColumns: `repeat(${cols}, ${w}mm)`, gridAutoRows: `${h}mm`, paddingTop: `${top}mm` }}>
      {children}
    </div>
  );
}
