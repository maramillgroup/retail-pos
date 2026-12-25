/** Столько идёт появление логотипа и названия; программа загружалась дольше — ждать нечего. */
const INTRO_MS = 1300;
const FADE_MS = 280;

/**
 * Первый экран готов — заставка запуска (index.html, public/boot.js) гаснет. Она нажатий не перехватывает: программа под
 * ней уже работает, а любое нажатие убирает её сразу (ADR-0089).
 */
export function bootDone(): void {
  const boot = document.getElementById("boot");
  if (!boot || boot.dataset.done) return;
  boot.dataset.done = "true";
  boot.setAttribute("aria-hidden", "true");
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const events = ["keydown", "pointerdown"] as const;
  const end = () => {
    window.clearTimeout(timer);
    for (const e of events) window.removeEventListener(e, end, true);
    boot.classList.add("boot--end");
    window.setTimeout(() => boot.remove(), still ? 0 : FADE_MS);
  };
  const timer = window.setTimeout(end, still ? 0 : Math.max(0, INTRO_MS - (performance.now() - Number(boot.dataset.at ?? 0))));
  for (const e of events) window.addEventListener(e, end, true);
}
