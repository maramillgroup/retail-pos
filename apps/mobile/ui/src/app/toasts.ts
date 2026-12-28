/** Сообщения о результате и строка нового уведомления — свои и экранов компьютера. */
const TOASTS = ".m-toast, .uk-toast, .uk-ds__toast, .uk-undo, .uk-rmk__toast";
/** Окна: сообщение ищет место среди того, что видно в верхнем. */
const WINDOWS = ".m-veil, .uk-scrim, .uk-sp-bg, .uk-cf-bg, .uk-sh-bg, .uk-pv-bg, .uk-rmk__scrim";
/** Что сообщение не закрывает. Строки списков не считаются: ими занят весь экран, и они прокручиваются. */
const KEEP = "input, textarea, select, button, a[href], label, h1, h2, [role=alert], .uk-pin-input, .uk-cf__hint, .uk-cf__text, .m-dots";
const ROWS = ".m-row, .m-line, .uk-prow *";
const GAP = 8;

export interface Span {
  top: number;
  bottom: number;
}

/**
 * Верх сообщения высотой `height`: снизу вверх первое место, где оно не ложится на `taken` (замечание 1114). Места
 * нет — у верхнего края: там шапка, и нажатия проходят сквозь него.
 */
export function freeTop(height: number, area: Span, taken: Span[]): number {
  let bottom = area.bottom - GAP;
  while (bottom - height >= area.top + GAP) {
    const over = taken.filter((r) => r.bottom + GAP > bottom - height && r.top - GAP < bottom);
    if (over.length === 0) return bottom - height;
    bottom = Math.min(...over.map((r) => r.top)) - GAP;
  }
  return area.top + GAP;
}

function place() {
  const toasts = [...document.querySelectorAll<HTMLElement>(TOASTS)].filter((t) => t.getClientRects().length > 0);
  if (toasts.length === 0) return;
  const app = document.querySelector(".m-app")?.getBoundingClientRect();
  if (!app) return;
  const top = [...document.querySelectorAll<HTMLElement>(WINDOWS)].filter((w) => w.getClientRects().length > 0).at(-1);
  const taken: Span[] = [...(top ?? document).querySelectorAll<HTMLElement>(KEEP)]
    .filter((x) => !x.matches(ROWS) && !x.closest(TOASTS))
    .map((x) => x.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0 && r.bottom > app.top && r.top < app.bottom);
  for (const t of toasts) {
    t.style.bottom = "auto";
    t.style.top = "0px";
    const { top: zero, height } = t.getBoundingClientRect();
    const at = freeTop(height, app, taken);
    t.style.top = `${at - zero}px`;
    taken.push({ top: at, bottom: at + height });
  }
}

/** Следит за сообщениями, пока открыта программа: появилось сообщение или изменился экран — место ищется заново. */
export function placeToasts(): () => void {
  let frame = 0;
  const soon = () => {
    window.cancelAnimationFrame(frame);
    frame = window.requestAnimationFrame(place);
  };
  const seen = new MutationObserver(soon);
  seen.observe(document.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener("resize", soon);
  return () => {
    seen.disconnect();
    window.cancelAnimationFrame(frame);
    window.removeEventListener("resize", soon);
  };
}
