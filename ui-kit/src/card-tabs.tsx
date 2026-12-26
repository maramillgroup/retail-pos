import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";

/** Лента вкладок карточки; `null` — основные данные. */
export interface CardTabsBar {
  sections: string[];
  current: string | null;
  onPick: (section: string | null) => void;
}

/** Телефон (ADR-0095): разделы карточки (`DocSection`) — вкладками, а не один под другим. Ленту рисует он сам. */
export const CardTabsView = createContext<ComponentType<CardTabsBar> | null>(null);

const Tabs = createContext<{ current: string | null; add: (section: string) => () => void } | null>(null);

export function CardTabs({ head, main, children }: { head: ReactNode; main: ReactNode; children?: ReactNode }) {
  const Bar = useContext(CardTabsView);
  const [sections, setSections] = useState<string[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const add = useCallback((section: string) => {
    setSections((l) => [...l, section]);
    return () => setSections((l) => l.filter((x) => x !== section));
  }, []);
  // Раздел исчез (истории больше нет) — основные данные, а не пустой экран.
  const current = picked !== null && sections.includes(picked) ? picked : null;
  const tabs = useMemo(() => ({ current, add }), [current, add]);
  if (!Bar)
    return (
      <>
        {head}
        {main}
        {children}
      </>
    );
  return (
    <div className="uk-card-tabs" data-section={current === null ? undefined : ""}>
      {sections.length > 0 && <Bar sections={sections} current={current} onPick={setPicked} />}
      {head}
      {current === null && main}
      <Tabs.Provider value={tabs}>{children}</Tabs.Provider>
    </div>
  );
}

/** Показать ли раздел: вне вкладок — всегда. */
export function useCardSection(section: string): boolean {
  const tabs = useContext(Tabs);
  const add = tabs?.add;
  useEffect(() => add?.(section), [add, section]);
  return !tabs || tabs.current === section;
}
