/** Где поле стоит в окне — в px стилей `body`: по ним ставится список поверх всего (`position: fixed`). */
export interface BoxInWindow {
  left: number;
  top: number;
  bottom: number;
  width: number;
  /** Высота окна в тех же px. */
  height: number;
}

/**
 * Место поля для списка поверх окна. Размер текста 90 и 115 % — это `zoom` у `body`: новые браузеры отдают размеры поля
 * уже с масштабом, а стили списка умножают ещё раз, и список наезжал на своё поле (замечание 408). `offsetWidth` масштаба
 * не знает — по нему видно, нужно ли делить.
 */
export function boxInWindow(el: HTMLElement): BoxInWindow {
  const r = el.getBoundingClientRect();
  const zoom = Number(getComputedStyle(document.body).getPropertyValue("zoom")) || 1;
  const scaled = el.offsetWidth > 0 && Math.abs(r.width / el.offsetWidth - zoom) < Math.abs(r.width / el.offsetWidth - 1);
  const k = scaled ? zoom : 1;
  return { left: r.left / k, top: r.top / k, bottom: r.bottom / k, width: r.width / k, height: window.innerHeight / zoom };
}
