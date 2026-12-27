import { createContext, useContext, type ComponentType, type ReactNode } from "react";
import type { IconName } from "./icons";
import type { MoreItem } from "./list";

/**
 * Телефон (ADR-0097): детали экрана рисует он сам — значки в своей шапке, фильтры и меню листом снизу, таблицы
 * строками. Экран передаёт то же, что и на компьютере.
 */
export interface PhoneKit {
  /** Место для значков в шапке; `null` — шапка ещё не нарисована. */
  slot: HTMLElement | null;
  Tool: ComponentType<{ icon: IconName; label: string; badge?: number; onClick: () => void }>;
  Sheet: ComponentType<{ title: string; onClose: () => void; children: ReactNode }>;
  Menu: ComponentType<{ title: string; items: MoreItem[]; onClose: () => void }>;
}

export const PhoneContext = createContext<PhoneKit | null>(null);
export const usePhone = () => useContext(PhoneContext);
