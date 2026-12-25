import { useEffect, useSyncExternalStore } from "react";
import { setPinFree } from "@retail/ui-kit";

/**
 * Связь с сервером (§8.6 «нет связи»; замечания 141–143 к b1.6). Любой запрос без ответа сервера — «нет связи»;
 * любой ответ — связь есть. Пока связи нет, сервер проверяется раз в 5 секунд и сразу по событию `online` окна;
 * вернулась — событие `retail:online`, экраны загружаются заново сами.
 */
/**
 * `local` — программа работает со своим сервером на ПК (ADR-0044 п. 1): «нет связи» — связь ПК с сервером учёта, она
 * ничего не блокирует; `since` — с какого времени связи нет («Нет связи · с ЧЧ:ММ», замечание 313).
  *
 * `localFailed` — сервер на ПК есть в программе, но не запустился (ADR-0074): работа идёт напрямую с сервером учёта, без
 * интернета её нет.
 *
 * `serverOld` — сервер учёта старше программы: данные ждут его обновления на компьютере (483а).
 */
type State = { offline: boolean; lastOk: Date | null; since: Date | null; local: boolean; localFailed: boolean; serverOld: boolean };

let state: State = { offline: false, lastOk: null, since: null, local: false, localFailed: false, serverOld: false };
const subs = new Set<() => void>();
let probe: number | null = null;
let base = "";
let recheck: () => Promise<void> = async () => undefined;

function emit(next: State) {
  state = next;
  subs.forEach((f) => f());
}

/** Данные магазина заменены данными из резервной копии. */
export const RESTORED_EVENT = "retail:restored";

/** Адрес сервера для проверки связи — задаёт клиент API. */
export function setLinkBase(url: string) {
  base = url;
}

/** Сервер на ПК не запустился. */
export function markLocalFailed() {
  emit({ ...state, localFailed: true });
}

export function markOnline() {
  if (state.local) return;
  const now = new Date();
  if (state.offline) {
    emit({ ...state, offline: false, lastOk: now, since: null });
    if (probe !== null) window.clearInterval(probe);
    probe = null;
    window.dispatchEvent(new Event("retail:online"));
  } else state = { ...state, offline: false, lastOk: now };
}

export function markOffline() {
  if (state.offline || state.local) return;
  emit({ ...state, offline: true, since: new Date() });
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

/**
 * Сервер на ПК: связь с сервером учёта — из его состояния обмена (раз в 5 с). Связь вернулась — событие
 * `retail:online` (экраны перечитывают данные, как раньше).
 */
export function watchLocalSync(read: () => Promise<{ linked: boolean; online: boolean; offline_since: string | null; last_ok_at: string | null; epoch: string | null; server_old: boolean; pin_free: boolean }>) {
  state = { ...state, local: true };
  let epoch: string | null = null;
  const tick = async () => {
    try {
      const s = await read();
      setPinFree(s.pin_free);
      // Номер данных сменился — магазин восстановили из копии: войти нужно заново (ADR-0068).
      if (epoch !== null && s.epoch !== null && s.epoch !== epoch) window.dispatchEvent(new Event(RESTORED_EVENT));
      epoch = s.epoch ?? epoch;
      if (!s.linked) return;
      const offline = !s.online;
      const since = s.offline_since ? new Date(s.offline_since) : null;
      const lastOk = s.last_ok_at ? new Date(s.last_ok_at) : state.lastOk;
      if (offline !== state.offline || s.server_old !== state.serverOld || (since?.getTime() ?? 0) !== (state.since?.getTime() ?? 0)) {
        const back = state.offline && !offline;
        emit({ ...state, offline, serverOld: s.server_old, since: offline ? (since ?? state.since ?? new Date()) : null, lastOk });
        if (back) window.dispatchEvent(new Event("retail:online"));
      } else state = { ...state, lastOk };
    } catch {
      // сервер ПК не ответил — следующая проверка
    }
  };
  recheck = tick;
  void tick();
  window.setInterval(() => void tick(), 5000);
}

/**
 * Выход в сеть закрыли или открыли: проверять связь каждые полсекунды, пока она не станет такой, не дольше 10 с. Одной
 * проверки мало — сервер ПК сначала заканчивает начатый обмен.
 */
export async function recheckLink(offline: boolean) {
  for (let i = 0; i < 20 && state.offline !== offline; i++) {
    await new Promise((ok) => window.setTimeout(ok, 500));
    await recheck();
  }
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
