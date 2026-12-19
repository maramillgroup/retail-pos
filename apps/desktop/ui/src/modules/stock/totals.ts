import { useEffect, useState } from "react";

/**
 * Итоги выбранных строк считает сервер (ТЗ §12.2; замечание 227): запрос — когда выбор меняется, с короткой паузой,
 * чтобы щелчки подряд не слали запрос на каждый. Пока ответа нет — `null` (в строке «Выбрано» — только число).
 */
export function useServerTotals<T>(ids: string[], load: (ids: string[]) => Promise<T>, deps: unknown[] = []): T | null {
  const key = [...ids].sort().join(",");
  const [value, setValue] = useState<{ key: string; v: T } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    const t = window.setTimeout(() => {
      load(key.split(","))
        .then((v) => {
          if (live) setValue({ key, v });
        })
        .catch(() => undefined);
    }, 150);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ...deps]);
  return value && value.key === key ? value.v : null;
}

/** Ответ сервера на ввод (наценка): тот же приём — пауза и последний ответ по последнему вводу. */
export function useServerValue<T>(args: string | null, load: () => Promise<T>): T | null {
  const [value, setValue] = useState<{ args: string; v: T } | null>(null);
  useEffect(() => {
    if (args === null) return;
    let live = true;
    const t = window.setTimeout(() => {
      load()
        .then((v) => {
          if (live) setValue({ args, v });
        })
        .catch(() => undefined);
    }, 150);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args]);
  return value && value.args === args ? value.v : null;
}

/** Итоги для листа печати и строки «Выбрано»: выбранные — ответ сервера по выбору, иначе — итог списка с сервера. */
export interface DocTotals {
  count: number;
  draft_count: number;
  qty: { unit_code: string; qty: number }[];
  total_cost: number | null;
  draft_cost: number | null;
  total_sale: number;
  total_change: number;
}

export function listTotals(d: {
  count: number;
  draft_count: number;
  qty: { unit_code: string; qty: number }[];
  total_cost: number | null;
  draft_cost: number | null;
  total_sale: number;
  total_change: number | null;
}): DocTotals {
  return { ...d, total_change: d.total_change ?? 0 };
}
