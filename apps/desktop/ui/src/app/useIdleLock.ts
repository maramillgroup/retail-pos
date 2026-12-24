import { useEffect, useRef } from "react";

const EVENTS = ["mousemove", "mousedown", "keydown", "wheel", "touchstart"] as const;

/** Автоблокировка после N минут без действий (ТЗ 4.3); 0 — выключена. */
export function useIdleLock(minutes: number, active: boolean, onIdle: () => void) {
  const cb = useRef(onIdle);
  useEffect(() => {
    cb.current = onIdle;
  }, [onIdle]);
  useEffect(() => {
    if (!active || minutes <= 0) return;
    let timer = window.setTimeout(() => cb.current(), minutes * 60_000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => cb.current(), minutes * 60_000);
    };
    EVENTS.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      EVENTS.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [minutes, active]);
}
