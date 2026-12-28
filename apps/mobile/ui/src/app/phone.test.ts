import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { keepPageInPlace } from "./phone";

// Замечание 967: числа — с iPhone на iOS 27 после поворота на бок и обратно, полоса с часами 59 точек.
const view = Object.assign(new EventTarget(), { scale: 1, height: 793, offsetTop: 0 });
const back = vi.fn();
let pageTop = 0;

beforeAll(() => {
  vi.useFakeTimers();
  vi.stubGlobal("visualViewport", view);
  vi.stubGlobal("innerHeight", 793);
  vi.stubGlobal("scrollTo", back);
  document.documentElement.getBoundingClientRect = () => ({ top: pageTop }) as DOMRect;
  keepPageInPlace();
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
beforeEach(() => {
  vi.runAllTimers();
  Object.assign(view, { scale: 1, height: 793, offsetTop: 0 });
  pageTop = 0;
  back.mockClear();
});

test("после поворота сдвинутая страница встаёт на место, хотя scrollY — 0", () => {
  window.dispatchEvent(new Event("orientationchange"));
  // iPhone сдвигает страницу уже после события.
  vi.advanceTimersByTime(200);
  expect(back).not.toHaveBeenCalled();
  view.offsetTop = 59;
  pageTop = -59;
  vi.advanceTimersByTime(200);
  expect(back).toHaveBeenCalledWith(0, 0);
});

test("сдвиг, пропущенный при повороте, убирает первое касание", () => {
  pageTop = -59;
  document.dispatchEvent(new Event("touchstart"));
  expect(back).toHaveBeenCalledWith(0, 0);
});

test.each([
  ["страница на месте", {}],
  ["открыта клавиатура", { height: 457, offsetTop: 120 }],
  ["страница увеличена", { scale: 1.5, offsetTop: 40 }],
])("%s — программа ничего не двигает", (_, state) => {
  Object.assign(view, state);
  view.dispatchEvent(new Event("resize"));
  document.dispatchEvent(new Event("touchstart"));
  vi.runAllTimers();
  expect(back).not.toHaveBeenCalled();
});
