import { useState } from "react";
import { prefs, type ListView } from "./prefs";

/**
 * Столбцы списка для сотрудника: `keys` — порядок по умолчанию, `off` — выключенные по умолчанию. В сохранённом виде
 * убранные из программы столбцы пропадают, новые добавляются в конец выключенными — настроенный вид не меняется.
 */
export function mergeView(saved: ListView | null, keys: string[], off: string[]): ListView {
  if (!saved) return { order: keys, hidden: off, perPage: 50 };
  const fresh = keys.filter((k) => !saved.order.includes(k));
  return {
    order: [...saved.order.filter((k) => keys.includes(k)), ...fresh],
    hidden: [...saved.hidden.filter((k) => keys.includes(k)), ...fresh.filter((k) => !saved.hidden.includes(k))],
    perPage: saved.perPage,
    ...(saved.photo === false ? { photo: false } : {}),
  };
}

/** Вид списка: `save(null)` — «Вернуть исходный вид» (фильтры не меняются). */
export function useListView(list: string, keys: string[], off: string[]): [ListView, (v: ListView | null) => void] {
  const [view, setView] = useState<ListView>(() => mergeView(prefs.listView(list), keys, off));
  return [
    view,
    (v) => {
      setView(v ?? mergeView(null, keys, off));
      prefs.saveListView(list, v);
    },
  ];
}
