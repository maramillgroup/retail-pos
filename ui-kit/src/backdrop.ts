import { useRef, type MouseEvent } from "react";

/**
 * Щелчок по затемнению закрывает окно — по целому щелчку, начатому и законченному на затемнении. Закрытие на
 * нажатии кнопки мыши отдавало отпускание странице под окном: она прокручивалась или открывала строку (замечание
 * 348). Одно правило для всех окон и панелей.
 *
 * Окно, где вводят данные (PIN-код, скидка, оплата, возврат), щелчок мимо не закрывает: набранное пропадало от
 * случайного касания (замечание 444, ADR-0058). Такое окно передаёт `undefined` — щелчок ничего не делает и не
 * уводит курсор из поля; закрывают его кнопка и Esc.
 */
export function useBackdropClose(onClose: (() => void) | undefined) {
  const down = useRef(false);
  return {
    onMouseDown: (e: MouseEvent<HTMLElement>) => {
      down.current = e.target === e.currentTarget;
      // Без перевода фокуса и прокрутки страницы под окном.
      if (down.current) e.preventDefault();
    },
    onClick: (e: MouseEvent<HTMLElement>) => {
      const ok = down.current && e.target === e.currentTarget;
      down.current = false;
      if (ok) onClose?.();
    },
  };
}
