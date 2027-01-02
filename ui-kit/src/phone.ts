import { createContext, useContext, type ComponentType, type ReactNode } from "react";
import type { IconName } from "./icons";
import type { OptionGroup } from "./grouppick";
import type { MoreItem } from "./list";

/**
 * Телефон (ADR-0097): детали экрана рисует он сам — значки в своей шапке, фильтры отдельной страницей, меню листом снизу, таблицы
 * строками. Экран передаёт то же, что и на компьютере.
 */
export interface PhoneKit {
  /** Место для значков в шапке; `null` — шапка ещё не нарисована. */
  slot: HTMLElement | null;
  Tool: ComponentType<{ icon: IconName; label: string; badge?: number; ok?: boolean; onClick: () => void }>;
  Sheet: ComponentType<{ title: string; onClose: () => void; children: ReactNode }>;
  /** Страница «Фильтры» с закреплённой шапкой; `onReset` нет — сбрасывать нечего (ADR-0102). */
  Filters: ComponentType<{ found?: string | null; onReset?: () => void; onShow: () => void; invalid: boolean; showLabel: string; onClose: () => void; children: ReactNode }>;
  /** Поле фильтра: список раскрывается под полем (ADR-0136); несколько значений — через «;». */
  Choice: ComponentType<{ label: string; value: string; options: readonly (readonly [string, string, string?])[]; many?: boolean; empty?: string; onChange: (v: string) => void }>;
  /** Поле «Тип операции»: варианты группами, список раскрывается под полем. */
  Groups: ComponentType<{ label: string; groups: readonly OptionGroup[]; value: string; onChange: (v: string) => void }>;
  Period: ComponentType<{ label: string; value: string; today: string; future?: boolean; terms?: [string, string][]; onChange: (v: string) => void }>;
  Menu: ComponentType<{ title: string; items: MoreItem[]; onClose: () => void }>;
  /** Действия внизу экрана с подписями: все сразу, красное последним (ADR-0127). */
  Bar: ComponentType<{
    items: MoreItem[];
    /** Документ: у действия своё место внизу, завершающее — галочкой в шапке (ADR-0149). */
    doc?: boolean;
    /** Внизу окна или страницы поверх экрана, а не на месте меню программы. */
    inline?: boolean;
    /** Действия открытой формы: пока она на экране, действия экрана под ней не показаны. */
    form?: boolean;
    /** Шапка окна или страницы поверх экрана: галочка встаёт в неё, а не в шапку экрана. */
    head?: HTMLElement | null;
  }>;
  /** Строки товаров для выбора — те же, что в списках телефона. */
  Goods: ComponentType<{ rows: PhoneGoods[]; label?: string }>;
  /** Строка под названием экрана; `null` — вернуть шапку. `pick` — идёт выбор строк: «Выбрано: 2»; `edits` — черновик или правка: крестик вместо стрелки. */
  sub?: (text: string | null, pick?: { title?: string; onClose?: () => void; edits?: boolean }) => void;
  /** Открыть камеру для экрана, который ждёт код сканера (`useScanner`). */
  scan?: () => void;
  /** Экран открыт ради одного действия: сам он не показан, показано только окно или форма действия. `started` — уже открыто. */
  act?: { icon: IconName; started: boolean;
    /** Поля уже открывали: следующий просмотр — возврат к карточке. */
    opened?: boolean;
    onStart?: () => void; onMissing: (why?: string) => void };
}

export interface PhoneGoods {
  key: string;
  title: string;
  sub: string;
  value: string;
  photo: string | null;
  tag?: string;
  tone?: "ok" | "warn" | "bad" | "info" | "mute";
  /** Вместо фото — значок: место хранения. */
  icon?: IconName;
  /** Сдвиг вправо — обычное действие, влево — убрать (ADR-0149). */
  left?: PhoneSwipe[];
  right?: PhoneSwipe[];
  onHold?: () => void;
  /** Отметка отдельной кнопкой слева: нажатие на саму строку открывает её. */
  onCheck?: () => void;
  /** Вместо нажатия на строку — своё управление справа: «−», число, «+». */
  control?: ReactNode;
  /** Только что добавлен. */
  fresh?: boolean;
  /** Отмечен ли; нет — строка открывает товар. */
  picked?: boolean;
  /** Выбрать нельзя: уже в документе. */
  off?: boolean;
  onClick?: () => void;
}

export interface PhoneSwipe {
  key: string;
  label: string;
  icon: IconName;
  tone?: "main" | "bad";
  run: () => void;
}

export const PhoneContext = createContext<PhoneKit | null>(null);
export const usePhone = () => useContext(PhoneContext);
