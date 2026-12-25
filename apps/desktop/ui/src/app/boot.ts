/** Анимация не идёт (окно свёрнуто, холст не рисуется) — дольше этого программа её не ждёт. */
const LIMIT_MS = 6000;
const FADE_MS = 280;

/**
 * Первый экран готов — заставка запуска (index.html, public/boot.js) доигрывает и гаснет. Она нажатий не перехватывает:
 * программа под ней уже работает, а любое нажатие убирает её сразу (ADR-0089).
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
    boot.removeEventListener("boot:played", end);
    for (const e of events) window.removeEventListener(e, end, true);
    boot.classList.add("boot--end");
    window.setTimeout(() => boot.remove(), still ? 0 : FADE_MS);
  };
  const timer = window.setTimeout(end, still || boot.dataset.played || boot.dataset.skip ? 0 : LIMIT_MS);
  boot.addEventListener("boot:played", end);
  for (const e of events) window.addEventListener(e, end, true);
}
