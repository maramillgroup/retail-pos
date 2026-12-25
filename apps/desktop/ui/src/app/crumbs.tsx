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

/** Путь с открытой страницей документа: «Склад › Места хранения › Место А1»; список под ней — по нажатию. */
export function withPage(crumbs: Crumb[], page: { title: string; exit: () => void } | null): Crumb[] {
  const last = crumbs[crumbs.length - 1];
  if (!page || !last || last.label === page.title) return crumbs;
  return [...crumbs.slice(0, -1), { label: last.label, onClick: page.exit }, { label: page.title }];
}
