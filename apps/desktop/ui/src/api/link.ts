import { useEffect, useSyncExternalStore } from "react";

/**
 * Связь с сервером (§8.6 «нет связи»; замечания 141–143 к b1.6). Любой запрос без ответа сервера — «нет связи»;
 * любой ответ — связь есть. Пока связи нет, сервер проверяется раз в 5 секунд и сразу по событию `online` окна;
 * вернулась — событие `retail:online`, экраны загружаются заново сами.
 */
type State = { offline: boolean; lastOk: Date | null };

let state: State = { offline: false, lastOk: null };
const subs = new Set<() => void>();
let probe: number | null = null;
let base = "";

function emit(next: State) {
  state = next;
  subs.forEach((f) => f());
}

/** Адрес сервера для проверки связи — задаёт клиент API. */
export function setLinkBase(url: string) {
  base = url;
}

export function markOnline() {
  const now = new Date();
  if (state.offline) {
    emit({ offline: false, lastOk: now });
    if (probe !== null) window.clearInterval(probe);
    probe = null;
    window.dispatchEvent(new Event("retail:online"));
  } else state = { offline: false, lastOk: now };
}

export function markOffline() {
  if (state.offline) return;
  emit({ ...state, offline: true });
  if (probe === null && typeof window !== "undefined") probe = window.setInterval(() => void check(), 5000);
}

async function check() {
  try {
    const r = await fetch(`${base}/api/v1/core/health`);
    if (r.ok) markOnline();
  } catch {
    // ещё нет связи
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    if (state.offline) void check();
  });
}

/** Связь сейчас и время последнего ответа сервера — для плашки «Нет связи — данные на 13:49». */
export function useLink(): State {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );
}

/** Связь вернулась — `fn` (обычно загрузка экрана). */
export function useReconnect(fn: () => void) {
  useEffect(() => {
    window.addEventListener("retail:online", fn);
    return () => window.removeEventListener("retail:online", fn);
  }, [fn]);
}

/** Ошибка «нет связи» — данные на экране остаются, плашку показывает каркас. */
export function isOffline(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: string }).code === "offline";
}
