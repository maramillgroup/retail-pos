/**
 * Esc закрывает окна программы и из полного экрана Mac не выводит (замечание 1355): система делает это, когда страница
 * не отменила нажатие. Отменяется последним — окна и списки проверяют `defaultPrevented` сами. Вызывается один раз, до
 * первого экрана: обработчики окон ставятся позже.
 */
export function keepFullScreen(): void {
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape") return;
      const last = () => {
        window.removeEventListener("keydown", last);
        e.preventDefault();
      };
      window.addEventListener("keydown", last);
      // Окно оставило нажатие себе — до последнего обработчика оно не дойдёт.
      for (const name of ["stopPropagation", "stopImmediatePropagation"] as const) {
        const stop = e[name].bind(e);
        e[name] = () => {
          last();
          stop();
        };
      }
    },
    true,
  );
}
