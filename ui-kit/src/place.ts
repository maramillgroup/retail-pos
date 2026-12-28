import { useEffect, useState, type CSSProperties, type RefObject } from "react";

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

/** Прокручиваемое окно или таблица вокруг поля обрезали бы список; основная часть экрана — нет: она и есть экран. */
function clipped(el: HTMLElement): boolean {
  for (let p = el.parentElement; p && p !== document.body && !p.matches(".uk-frame__main"); p = p.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(p);
    if ([overflowX, overflowY].some((o) => o && o !== "visible")) return true;
  }
  return false;
}

export interface ListPlace {
  up: boolean;
  style: CSSProperties;
}

/**
 * Место раскрытого списка у его кнопки: `room` — сколько ему нужно; внизу столько нет, а сверху больше — открывается
 * вверх (замечание 75 к b1.6). Не выше свободного места: остальное прокручивается. Внутри прокручиваемого окна или
 * таблицы список стоит поверх всего, иначе его обрезал бы их край (замечания 212, 1026).
 */
function listPlace(btn: HTMLElement, room: number, was?: boolean): ListPlace {
  const r = boxInWindow(btn);
  const below = r.height - r.bottom;
  // Сверху место кончается не у края окна, а под закреплёнными вкладками или полосой: список вставал поверх них (замечание 1055).
  const inWindow = clipped(btn);
  const main = inWindow ? null : btn.closest<HTMLElement>(".uk-frame__main");
  const edge = main?.querySelector<HTMLElement>(".uk-scr-page--set > .uk-stabs");
  const top = edge ? boxInWindow(edge).bottom : main ? boxInWindow(main).top : 0;
  const above = r.top - top;
  const up = was ?? (below < room && above > below);
  const maxHeight = Math.max(120, (up ? above : below) - 12);
  if (!inWindow) return { up, style: { maxHeight } };
  return { up, style: { position: "fixed", left: r.left, minWidth: r.width, maxHeight, ...(up ? { top: "auto", bottom: r.height - r.top + 4 } : { top: r.bottom + 4 }) } };
}

/** Место списка, пока он открыт: `put` ставит его при открытии, дальше он сам идёт за кнопкой при прокрутке. */
export function useListPlace(btn: RefObject<HTMLElement>, box: RefObject<HTMLElement>, open: boolean, room: number) {
  const [place, setPlace] = useState<ListPlace | null>(null);
  const floating = place?.style.position === "fixed";
  const up = place?.up;
  useEffect(() => {
    if (!open || !floating) return;
    // Закрывать список при прокрутке нельзя: щелчок по пункту, перед которым окно чуть прокрутилось, уходил мимо.
    const follow = (e: Event) => {
      if (btn.current && !box.current?.contains(e.target as Node)) setPlace(listPlace(btn.current, room, up));
    };
    window.addEventListener("scroll", follow, true);
    return () => window.removeEventListener("scroll", follow, true);
  }, [btn, box, open, floating, room, up]);
  return { place, put: () => setPlace(btn.current && listPlace(btn.current, room)) };
}
