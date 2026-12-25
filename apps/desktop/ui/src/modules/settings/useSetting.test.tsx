import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { changed, useSetting } from "./useSetting";

interface S {
  a: number;
  b: number;
}

describe("настройка сохраняется сразу (ADR-0086)", () => {
  it("две правки подряд: вторая идёт поверх сохранённой первой", async () => {
    const load = () => Promise.resolve<S>({ a: 1, b: 1 });
    const save = vi.fn((s: S) => Promise.resolve(s));
    const { result } = renderHook(() => useSetting(load, save));
    await waitFor(() => expect(result.current.value).toEqual({ a: 1, b: 1 }));
    await act(async () => {
      const first = result.current.put({ a: 2 });
      const second = result.current.put({ b: 3 });
      expect(await first).toBeNull();
      expect(await second).toBeNull();
    });
    expect(save.mock.calls.map(([s]) => s)).toEqual([
      { a: 2, b: 1 },
      { a: 2, b: 3 },
    ]);
    expect(result.current.value).toEqual({ a: 2, b: 3 });
  });

  it("сервер отказал — прежнее значение и текст ошибки; следующая правка отказанное не несёт", async () => {
    const load = () => Promise.resolve<S>({ a: 1, b: 1 });
    const save = (s: S) => (s.a === 9 ? Promise.reject(new Error("Нельзя 9")) : Promise.resolve(s));
    const { result } = renderHook(() => useSetting(load, save));
    await waitFor(() => expect(result.current.value).not.toBeNull());
    await act(async () => {
      expect(await result.current.put({ a: 9 })).toBe("Нельзя 9");
    });
    expect(result.current.value).toEqual({ a: 1, b: 1 });
    await act(async () => {
      expect(await result.current.put({ b: 2 })).toBeNull();
    });
    expect(result.current.value).toEqual({ a: 1, b: 2 });
  });

  it("563: на сервер уходят только изменённые поля, список — целиком", () => {
    const was = { a: 1, list: ["x"], deep: { on: true, size: 2 }, note: "нет" as string | null };
    expect(changed(was, { a: 1, list: ["x"], deep: { on: false, size: 2 }, note: null })).toEqual({ deep: { on: false }, note: null });
    expect(changed(was, { ...was, list: ["x", "y"] })).toEqual({ list: ["x", "y"] });
    expect(changed(was, { ...was })).toEqual({});
  });
});
