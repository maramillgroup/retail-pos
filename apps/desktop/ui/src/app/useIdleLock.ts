import { useEffect, useRef } from "react";

const EVENTS = ["mousemove", "mousedown", "keydown", "wheel", "touchstart"] as const;
const CHECK_EVERY = 5_000;

/** Автоблокировка после N минут без действий (ТЗ 4.3); 0 — выключена. */
export function useIdleLock(minutes: number, active: boolean, onIdle: () => void) {
  const cb = useRef(onIdle);
  useEffect(() => {
    cb.current = onIdle;
  }, [onIdle]);
  useEffect(() => {
    if (!active || minutes <= 0) return;
    // Часы, а не таймер: в свёрнутом окне и у спящего компьютера таймер отстаёт (замечание 632).
    let last = Date.now();
    let done = false;
    const check = () => {
      if (done || Date.now() - last < minutes * 60_000) return;
      done = true;
      cb.current();
    };
    // Первое движение после простоя не продлевает работу, а блокирует.
    const touch = () => {
      check();
      last = Date.now();
    };
    const timer = window.setInterval(check, CHECK_EVERY);
    EVENTS.forEach((e) => window.addEventListener(e, touch, { passive: true, capture: true }));
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      EVENTS.forEach((e) => window.removeEventListener(e, touch, { capture: true }));
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [minutes, active]);
}
