import { useEffect, useState } from "react";
import { RequestError } from "../../api/client";

/**
 * Загрузка отчёта: пока идёт новая — на экране прежние цифры. `key` — чем отличаются запросы; `everyMs` — обновлять
 * самому, пока экран открыт.
 */
export function useReport<T>(key: string, load: () => Promise<T>, failed: string, onLock: (reason: string | null) => void, everyMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    load()
      .then((r) => {
        if (!live) return;
        setData(r);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!live) return;
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setError(e instanceof RequestError ? e.message : failed);
      });
    const again = everyMs ? window.setTimeout(() => setTick((x) => x + 1), everyMs) : undefined;
    return () => {
      live = false;
      window.clearTimeout(again);
    };
    // `load` новая на каждую перерисовку — запрос определяет `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  return { data, error, retry: () => setTick((x) => x + 1) };
}
