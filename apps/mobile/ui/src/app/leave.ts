import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";

/**
 * Блокировка при сворачивании (ADR-0139). Программу свернули или погас экран — страница становится невидимой. То же бывает,
 * когда сама программа открывает окно телефона: выбор фото и файла, «Поделиться», звонок, WhatsApp, Face ID. Такой уход
 * не блокирует, пока не затянулся.
 */

/** Сколько можно пробыть в окне телефона, которое открыла сама программа, мин. */
export const OWN_MINUTES = 5;
/** Другое приложение открывается не мгновенно, мс. */
const OPENS = 3000;
/** Старые телефоны не сообщают, что выбор файла закрыли без файла, мс. */
const PICKING = 60_000;

const windows = new Set<object>();

/** Программа открыла окно телефона; ответ — окно закрыто, через `ms`. */
function opened(): (ms?: number) => void {
  const key = {};
  windows.add(key);
  return (ms = 0) => void (ms ? window.setTimeout(() => windows.delete(key), ms) : windows.delete(key));
}

/** До первого экрана: всё, чем программа сама открывает окна телефона. */
export function watchOwnWindows() {
  document.addEventListener(
    "click",
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || el.type !== "file") return;
      const closed = opened();
      el.addEventListener("change", () => closed(), { once: true });
      el.addEventListener("cancel", () => closed(), { once: true });
      closed(PICKING);
    },
    true,
  );
  const waits = <T extends object, K extends keyof T>(on: T | undefined, name: K, after: number) => {
    const native = on?.[name];
    if (!on || typeof native !== "function") return;
    on[name] = function (this: unknown, ...args: unknown[]) {
      const closed = opened();
      const answer = (native as (...a: unknown[]) => Promise<unknown>).apply(this, args);
      const done = () => closed(after);
      answer.then(done, done);
      return answer;
    } as T[K];
  };
  waits(window.Navigator?.prototype, "share", OPENS);
  waits(window.CredentialsContainer?.prototype, "get", 0);
  waits(window.CredentialsContainer?.prototype, "create", 0);
  const open = window.open;
  window.open = (...args) => {
    opened()(OPENS);
    return open.apply(window, args);
  };
}

/** `minutes` — через сколько после ухода блокировать: 0 — сразу, меньше нуля — не блокировать. */
export function useLeaveLock(minutes: number, active: boolean, onLock: () => void) {
  const cb = useRef(onLock);
  useEffect(() => {
    cb.current = onLock;
  }, [onLock]);
  useEffect(() => {
    if (!active || minutes < 0) return;
    let away: { since: number; allowed: number } | null = null;
    let timer = 0;
    const fire = () => {
      away = null;
      cb.current();
    };
    // Часы, а не только таймер: у свёрнутой программы телефон его останавливает.
    const over = () => away !== null && Date.now() - away.since >= away.allowed * 60_000;
    const leave = () => {
      away ??= { since: Date.now(), allowed: windows.size > 0 ? Math.max(minutes, OWN_MINUTES) : minutes };
      if (over()) return fire();
      timer = window.setTimeout(() => over() && fire(), away.allowed * 60_000);
    };
    const on = () => {
      window.clearTimeout(timer);
      // Сразу на экран: после этого события телефон останавливает страницу, и прежнее мелькнуло бы при возвращении.
      if (document.visibilityState === "hidden") return flushSync(leave);
      if (over()) flushSync(fire);
      away = null;
    };
    // Вошли, а программу за это время свернули.
    if (document.visibilityState === "hidden") leave();
    document.addEventListener("visibilitychange", on);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", on);
    };
  }, [minutes, active]);
}
