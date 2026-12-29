/** Сообщения о результате и строка нового уведомления — свои и экранов компьютера. */
const TOASTS = ".m-toast, .uk-toast, .uk-ds__toast, .uk-undo, .uk-rmk__toast";
/** Окна: сообщение ищет место среди того, что видно в верхнем. */
const WINDOWS = ".m-window > *, .m-veil, .uk-scrim, .uk-sp-bg, .uk-cf-bg, .uk-sh-bg, .uk-pv-bg, .uk-rmk__scrim";
/** Что сообщение не закрывает. Строки списков не считаются: ими занят весь экран, и они прокручиваются. В окне строки — его выбор. */
const KEEP = "input, textarea, select, button, a[href], label, h1, h2, [role=alert], .uk-pin-input, .uk-cf__hint, .uk-cf__text, .m-dots, .m-pay";
const ROWS = ".m-row, .m-line, .uk-prow *";
const GAP = 8;
/** Столько после ввода уведомление ещё не показывается: нажатие, которое убрало курсор из поля, должно дойти до кнопки. */
const AFTER_TYPING = 500;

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

/** Поверх какого окна сообщение появилось: `null` — поверх экрана. Новый текст в той же строке — новое сообщение. */
const born = new WeakMap<Element, { text: string; over: Element | null }>();

/** Окно открыли уже после сообщения — оно о прежнем экране: в окне не мешает и из-за него не выглядывает (замечание 1401). */
function outdated(toast: HTMLElement, top: Element | null): boolean {
  const text = toast.textContent ?? "";
  const was = born.get(toast);
  if (!was || was.text !== text) born.set(toast, { text, over: top });
  return top !== null && born.get(toast)?.over !== top && !top.contains(toast);
}

function place() {
  const top = [...document.querySelectorAll<HTMLElement>(WINDOWS)].filter((w) => w.getClientRects().length > 0).at(-1) ?? null;
  const all = [...document.querySelectorAll<HTMLElement>(TOASTS)];
  for (const t of all) t.style.visibility = outdated(t, top) ? "hidden" : "";
  const toasts = all.filter((t) => t.style.visibility === "" && t.getClientRects().length > 0);
  if (toasts.length === 0) return;
  const app = document.querySelector(".m-app")?.getBoundingClientRect();
  if (!app) return;
  const taken: Span[] = [...(top ?? document).querySelectorAll<HTMLElement>(KEEP)]
    .filter((x) => (top !== null || !x.matches(ROWS)) && !x.closest(TOASTS))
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
  // Набирают в поле — новое уведомление ждёт (`style.css`). Появись оно сразу, как курсор ушёл из поля, — оказалось бы
  // под пальцем между нажатием и отпусканием, и кнопка не сработала бы (замечание 1140).
  const root = document.documentElement;
  let rest: number | undefined;
  const typing = () => {
    if (document.activeElement?.matches("input, textarea")) {
      window.clearTimeout(rest);
      rest = undefined;
      root.dataset.typing = "";
    } else if (root.dataset.typing !== undefined && rest === undefined) {
      rest = window.setTimeout(() => {
        rest = undefined;
        delete root.dataset.typing;
        soon();
      }, AFTER_TYPING);
    }
  };
  // Поле могло исчезнуть вместе с окном — тогда `focusout` не приходит.
  const seen = new MutationObserver(() => {
    typing();
    soon();
  });
  const left = () => window.setTimeout(typing);
  document.addEventListener("focusin", typing);
  document.addEventListener("focusout", left);
  seen.observe(document.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener("resize", soon);
  return () => {
    seen.disconnect();
    document.removeEventListener("focusin", typing);
    document.removeEventListener("focusout", left);
    window.clearTimeout(rest);
    delete root.dataset.typing;
    window.cancelAnimationFrame(frame);
    window.removeEventListener("resize", soon);
  };
}
