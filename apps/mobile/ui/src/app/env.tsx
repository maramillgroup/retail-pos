import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { RequestError, type Me } from "@desktop/api/client";
import type { Units } from "@desktop/modules/stock/kinds";
import { tr } from "../i18n";

/** Кто вошёл и как показать сообщение — для всех экранов. */
export interface Env {
  session: string;
  me: Me;
  onLock: (reason: string | null, locked?: boolean) => void;
  /** «Сменить сотрудника»: экран входа со стрелкой назад к прежнему. */
  onSwitch: () => void;
  toast: (text: string) => void;
  can: (right: string) => boolean;
  /** Окно поверх экрана: форма или подтверждение. */
  show: (window: (close: () => void) => ReactNode) => void;
  /** Единицы: «пара», «шт.» — для количеств словами. */
  units: Units;
}

export const EnvContext = createContext<Env | null>(null);

export function useEnv(): Env {
  const env = useContext(EnvContext);
  if (!env) throw new Error("EnvContext");
  return env;
}

/** Текст ошибки сервера; `null` — вход устарел, показан экран входа. */
export function failText(env: Pick<Env, "onLock">, e: unknown, fallback: string): string | null {
  if (e instanceof RequestError && e.status === 401) {
    env.onLock(tr("app.session_ended"));
    return null;
  }
  if (e instanceof RequestError && e.offline) return tr("m.no_link");
  return e instanceof RequestError ? e.message : fallback;
}

/** Данные экрана: `key` — чем отличаются запросы; пока идёт новый — на экране прежние. */
export function useLoad<T>(key: string, load: () => Promise<T>) {
  const env = useEnv();
  const [state, setState] = useState<{ key: string; data: T } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    load().then(
      (data) => {
        if (!live) return;
        setState({ key, data });
        setError(null);
      },
      (e: unknown) => live && setError(failText(env, e, tr("m.load_failed"))),
    );
    return () => {
      live = false;
    };
    // `load` новая на каждую перерисовку — запрос определяет `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data: state?.data ?? null, stale: state !== null && state.key !== key, error, reload };
}
