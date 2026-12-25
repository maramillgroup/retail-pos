import { useCallback, useEffect, useRef, useState } from "react";
import { useReconnect } from "../../api/link";
import { tr } from "../../i18n";
import { note } from "./saveNote";

const text = (e: unknown) => (e instanceof Error ? e.message : tr("common.save_failed"));

/**
 * Настройка, которая сохраняется сразу (ADR-0086): правка видна в строке тут же, сервер отказал — возвращается прежнее,
 * а текст ошибки получает строка. Правки идут по очереди, каждая — поверх сохранённого. `load` и `save` — постоянные
 * ссылки; сменился `load` (другая роль) — загружается заново.
 */
export function useSetting<T extends object>(load: () => Promise<T>, save: (v: T) => Promise<T>) {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saved = useRef<T | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);
  const live = useRef(load);
  const mounted = useRef(true);
  const reload = useCallback(async (): Promise<T | null> => {
    live.current = load;
    setError(null);
    try {
      const v = await load();
      if (live.current !== load) return null;
      saved.current = v;
      setValue(v);
      return v;
    } catch (e) {
      if (live.current === load) setError(e instanceof Error ? e.message : tr("settings.load_failed"));
      return null;
    }
  }, [load]);
  useEffect(() => {
    saved.current = null;
    setValue(null);
    void reload();
  }, [reload]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Связь вернулась — после правок, которые ещё сохраняются.
  useReconnect(
    useCallback(() => {
      queue.current = queue.current.then(() => reload());
    }, [reload]),
  );

  /** Действие над сохранённым: `null` — выполнено, иначе — текст ошибки. */
  const run = (act: (cur: T) => Promise<T>): Promise<string | null> => {
    const from = load;
    waiting.current += 1;
    const step = queue.current.then(async () => {
      let failed: string | null = null;
      try {
        if (saved.current === null || live.current !== from) return null;
        const next = await act(saved.current);
        if (live.current === from) saved.current = next;
        note(tr("settings.saved"));
      } catch (e) {
        failed = text(e);
        // Экран уже закрыт — строки с ошибкой нет, о неудаче сообщает общая строка внизу.
        if (!mounted.current) note(tr("settings.not_saved", { reason: failed }));
      } finally {
        waiting.current -= 1;
        // Есть ещё правки в очереди — на экране остаются они.
        if (live.current === from && (failed !== null || waiting.current === 0)) setValue(saved.current);
      }
      return failed;
    });
    queue.current = step;
    return step;
  };
  const put = (p: Partial<T>): Promise<string | null> => {
    setValue((v) => (v === null ? v : { ...v, ...p }));
    return run((cur) => save({ ...cur, ...p }));
  };
  return { value, error, reload, put, run };
}
