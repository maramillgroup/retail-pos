import { createContext, useContext, useEffect, type ReactNode } from "react";
import type { Crumb } from "@retail/ui-kit";

/** Путь в верхней полосе («Склад › Приход › Приход № 13», ТЗ 8.1) задаёт открытый экран. */
const CrumbsContext = createContext<(c: Crumb[] | null) => void>(() => undefined);

export function CrumbsProvider({ set, children }: { set: (c: Crumb[] | null) => void; children: ReactNode }) {
  return <CrumbsContext.Provider value={set}>{children}</CrumbsContext.Provider>;
}

/**
 * Экран сообщает свой путь; пока экран открыт, путь виден в верхней полосе. `enabled = false` — путь задаёт
 * вложенный экран (документ внутри раздела).
 */
export function useCrumbs(crumbs: Crumb[], enabled = true) {
  const set = useContext(CrumbsContext);
  const key = JSON.stringify(crumbs);
  useEffect(() => {
    if (!enabled) return;
    set(JSON.parse(key) as Crumb[]);
    return () => set(null);
  }, [key, set, enabled]);
}
