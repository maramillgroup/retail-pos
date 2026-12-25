/** Сколько ждать, пока экран загрузится до прежней высоты, мс. */
const WAIT = 5000;

/**
 * Экран перерисовывается целиком и на время загрузки становится коротким — вернуть прокрутку на прежнее место, как
 * только высоты хватит (замечание 512). Человек прокрутил или нажал сам, перешёл на другой экран — не мешать.
 */
export function keepScroll(): void {
  const box = document.querySelector<HTMLElement>(".uk-frame__main");
  const top = box?.scrollTop ?? 0;
  if (!box || top === 0) return;
  const hash = window.location.hash;
  const until = performance.now() + WAIT;
  let stop = false;
  const cancel = () => (stop = true);
  const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  for (const e of events) window.addEventListener(e, cancel, { capture: true, passive: true });
  const step = () => {
    const live = !stop && window.location.hash === hash && performance.now() < until;
    if (live) box.scrollTop = top;
    if (live && box.scrollTop < top - 1) return void requestAnimationFrame(step);
    // Сразу после перерисовки высота ещё прежняя — ждём, пока экран сменится.
    if (live && performance.now() < until - WAIT + 500) return void requestAnimationFrame(step);
    for (const e of events) window.removeEventListener(e, cancel, { capture: true });
  };
  requestAnimationFrame(step);
}
