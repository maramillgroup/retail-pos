/**
 * Подсказки `data-tip` (§8.2): после нажатия подсказка гаснет и не появляется, пока мышь не уйдёт с кнопки
 * (замечание 178: «Назад», ⚙). Ставится один раз при загрузке ui-kit.
 */
let installed = false;

export function installTips() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener(
    "pointerdown",
    (e) => {
      const el = (e.target as Element | null)?.closest?.("[data-tip]");
      if (!el) return;
      el.setAttribute("data-tip-off", "");
      const back = (ev: Event) => {
        const to = (ev as PointerEvent).relatedTarget as Node | null;
        if (to && el.contains(to)) return;
        el.removeAttribute("data-tip-off");
        el.removeEventListener("pointerout", back);
      };
      el.addEventListener("pointerout", back);
    },
    true,
  );
}
