import { fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useIdleLock } from "./useIdleLock";

describe("автоблокировка (ТЗ 4.3)", () => {
  beforeEach(() => vi.useFakeTimers({ now: 0 }));
  afterEach(() => vi.useRealTimers());

  it("блокирует через N минут без действий, действие отодвигает", () => {
    const lock = vi.fn();
    renderHook(() => useIdleLock(5, true, lock));
    vi.advanceTimersByTime(4 * 60_000);
    fireEvent.keyDown(window, { key: "a" });
    vi.advanceTimersByTime(4 * 60_000);
    expect(lock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(61_000);
    expect(lock).toHaveBeenCalledTimes(1);
  });

  it("таймер в свёрнутом окне стоял: вернулись или тронули мышь — сразу замок (замечание 632)", () => {
    for (const back of [() => fireEvent.mouseMove(window), () => fireEvent(document, new Event("visibilitychange")), () => fireEvent.focus(window)]) {
      const lock = vi.fn();
      const { unmount } = renderHook(() => useIdleLock(5, true, lock));
      vi.setSystemTime(Date.now() + 20 * 60_000);
      expect(lock).not.toHaveBeenCalled();
      back();
      expect(lock).toHaveBeenCalledTimes(1);
      unmount();
    }
  });

  it("0 минут или не вошли — не блокирует", () => {
    const lock = vi.fn();
    renderHook(() => useIdleLock(0, true, lock));
    renderHook(() => useIdleLock(5, false, lock));
    vi.advanceTimersByTime(60 * 60_000);
    fireEvent.mouseMove(window);
    expect(lock).not.toHaveBeenCalled();
  });
});
