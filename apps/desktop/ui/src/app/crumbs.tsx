import { createContext, useContext, useEffect } from "react";

/** Часть пути в верхней полосе (ТЗ 8.1): «Склад › Приход › Приход № 13»; с адресом — нажимается. */
export interface Crumb {
  label: string;
  href?: string;
}

export const CrumbsContext = createContext<(crumbs: Crumb[] | null) => void>(() => undefined);

/** Экран сообщает свой путь; при уходе с экрана путь возвращается к разделу. */
export function useCrumbs(crumbs: Crumb[] | null) {
  const set = useContext(CrumbsContext);
  const key = JSON.stringify(crumbs);
  useEffect(() => {
    set(crumbs);
    return () => set(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set, key]);
}
