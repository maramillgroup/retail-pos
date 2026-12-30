import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { useLeaveLock, watchOwnWindows } from "./leave";

let seen: DocumentVisibilityState = "visible";
const turn = (to: DocumentVisibilityState) =>
  act(() => {
    seen = to;
    document.dispatchEvent(new Event("visibilitychange"));
  });

beforeAll(() => {
  Object.defineProperty(document, "visibilityState", { get: () => seen, configurable: true });
  window.open = () => null;
  watchOwnWindows();
});
beforeEach(() => vi.useFakeTimers({ now: 0 }));
afterEach(() => {
  cleanup();
  vi.runAllTimers();
  vi.useRealTimers();
  seen = "visible";
});

const started = (minutes: number, active = true) => {
  const lock = vi.fn();
  renderHook(() => useLeaveLock(minutes, active, lock));
  return lock;
};

it("«Сразу»: свернули — замок ещё до возвращения", () => {
  const lock = started(0);
  expect(lock).not.toHaveBeenCalled();
  turn("hidden");
  expect(lock).toHaveBeenCalledTimes(1);
});

it("срок: вернулись раньше — работают дальше, позже — замок, даже если таймер стоял", () => {
  const lock = started(5);
  turn("hidden");
  vi.setSystemTime(4 * 60_000);
  turn("visible");
  expect(lock).not.toHaveBeenCalled();
  turn("hidden");
  vi.setSystemTime(9 * 60_000);
  turn("visible");
  expect(lock).toHaveBeenCalledTimes(1);
});

it("«Не блокировать» и экран входа: сворачивание ничего не меняет", () => {
  const off = started(-1);
  const out = started(0, false);
  turn("hidden");
  vi.advanceTimersByTime(60 * 60_000);
  turn("visible");
  expect(off).not.toHaveBeenCalled();
  expect(out).not.toHaveBeenCalled();
});

it("вошли, а программу уже свернули — замок", () => {
  seen = "hidden";
  expect(started(0)).toHaveBeenCalledTimes(1);
});

it("выбор фото и звонок открыла сама программа: замка нет, пока не прошло 5 минут", () => {
  const lock = started(0);
  const file = document.createElement("input");
  file.type = "file";
  document.body.append(file);
  file.click();
  turn("hidden");
  vi.setSystemTime(2 * 60_000);
  file.dispatchEvent(new Event("change"));
  turn("visible");
  expect(lock).not.toHaveBeenCalled();
  // Фото выбрано: следующий уход — обычный.
  turn("hidden");
  expect(lock).toHaveBeenCalledTimes(1);
  turn("visible");

  window.open("tel:+77010000000");
  turn("hidden");
  expect(lock).toHaveBeenCalledTimes(1);
  vi.setSystemTime(8 * 60_000);
  turn("visible");
  expect(lock).toHaveBeenCalledTimes(2);
  file.remove();
});
