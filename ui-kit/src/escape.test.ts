// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepFullScreen } from "./escape";

const press = (key: string) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  document.body.dispatchEvent(e);
  return e;
};

describe("Esc в полном экране Mac (замечание 1355)", () => {
  keepFullScreen();
  const offs: (() => void)[] = [];
  const on = (target: EventTarget, fn: (e: Event) => void, capture = false) => {
    target.addEventListener("keydown", fn, capture);
    offs.push(() => target.removeEventListener("keydown", fn, capture));
  };
  afterEach(() => offs.splice(0).forEach((f) => f()));

  it("система нажатия не видит, а окно узнаёт о нём раньше отмены", () => {
    const seen: boolean[] = [];
    on(document, (e) => seen.push(e.defaultPrevented));
    on(window, (e) => seen.push(e.defaultPrevented));
    expect(press("Escape").defaultPrevented).toBe(true);
    expect(seen).toEqual([false, false]);
  });

  it("окно оставило нажатие себе — отменено всё равно", () => {
    const later = vi.fn();
    on(document, (e) => e.stopPropagation());
    on(window, later);
    expect(press("Escape").defaultPrevented).toBe(true);
    expect(later).not.toHaveBeenCalled();
  });

  it("другие клавиши — как были", () => {
    expect(press("Enter").defaultPrevented).toBe(false);
  });
});
