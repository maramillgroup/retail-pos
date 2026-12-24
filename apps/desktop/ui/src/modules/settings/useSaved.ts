import { useCallback, useEffect, useState } from "react";
import { scrollToFirstError, useLeaveGuard } from "@retail/ui-kit";
import { tr } from "../../i18n";

/**
 * Настройка магазина с кнопкой «Сохранить»: загрузка, правка, сохранение, «Сохранено», вопрос при уходе с
 * несохранённым. `load` и `save` — постоянные ссылки (обёрнуты в `useCallback` или объявлены вне компонента).
 */
export function useSaved<T>(load: () => Promise<T>, save: (v: T) => Promise<T>) {
  const [saved, setSaved] = useState<T | null>(null);
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const adopt = useCallback((v: T) => {
    setSaved(v);
    setValue(v);
  }, []);
  const reload = useCallback(() => {
    setError(null);
    load()
      .then(adopt)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : tr("settings.load_failed")));
  }, [load, adopt]);
  useEffect(reload, [reload]);
  const changed = value !== null && JSON.stringify(value) !== JSON.stringify(saved);
  useLeaveGuard(changed);
  return {
    value,
    error,
    busy,
    changed,
    done: done && !changed,
    reload,
    set: (p: Partial<T>) => {
      setDone(false);
      setError(null);
      setValue((v) => (v === null ? v : { ...v, ...p }));
    },
    revert: () => setValue(saved),
    /** `ok` — проверка формы: `false` — показать первую ошибку и не сохранять. */
    submit: async (ok = true) => {
      if (value === null) return;
      if (!ok) return scrollToFirstError();
      setBusy(true);
      setError(null);
      try {
        adopt(await save(value));
        setDone(true);
      } catch (e) {
        setError(e instanceof Error ? e.message : tr("common.save_failed"));
      } finally {
        setBusy(false);
      }
    },
  };
}
