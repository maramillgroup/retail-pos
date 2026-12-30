import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, RequestError, type DocumentView } from "../../api/client";
import { deleteDraft, openDraftOf, useDropEmptyDraft, useFollow } from "./drafts";

describe("удаление черновика (замечание 1011)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("удалён кнопкой — уход с экрана второй раз не удаляет; ушли сами — удаляет", async () => {
    const del = vi.spyOn(api, "deleteDocument").mockResolvedValue(undefined);
    const drop = vi.spyOn(api, "dropEmptyDraft").mockResolvedValue(undefined);
    const a = renderHook(() => useDropEmptyDraft("s", "revaluations", "a", true));
    await deleteDraft("s", "revaluations", "a");
    a.unmount();
    expect(del).toHaveBeenCalledTimes(1);
    expect(drop).not.toHaveBeenCalled();
    renderHook(() => useDropEmptyDraft("s", "revaluations", "b", true)).unmount();
    expect(drop).toHaveBeenCalledTimes(1);
  });

  it("удалить не вышло — уход с экрана попробует снова", async () => {
    vi.spyOn(api, "deleteDocument").mockRejectedValue(new Error("нет связи"));
    const drop = vi.spyOn(api, "dropEmptyDraft").mockRejectedValue(new Error("нет связи"));
    const c = renderHook(() => useDropEmptyDraft("s", "revaluations", "c", true));
    await expect(deleteDraft("s", "revaluations", "c")).rejects.toThrow();
    c.unmount();
    expect(drop).toHaveBeenCalledTimes(1);
  });

  it("переход из пустой приёмки на её же загрузку из Excel и обратно черновик не удаляет (1149)", () => {
    const del = vi.spyOn(api, "dropEmptyDraft").mockResolvedValue(undefined);
    const leave = (hash: string) => {
      const d = renderHook(() => useDropEmptyDraft("s", "receipts", "d", true));
      window.location.hash = hash;
      d.unmount();
    };
    leave("#/stock/receipts/d/excel");
    leave("#/stock/receipts/d");
    expect(del).not.toHaveBeenCalled();
    leave("#/stock/receipts");
    expect(del).toHaveBeenCalledTimes(1);
  });

  it("поиск поверх пустого черновика его не удаляет: вернулись — черновик на месте, ушли дальше — удалён", () => {
    const del = vi.spyOn(api, "dropEmptyDraft").mockResolvedValue(undefined);
    const to = (hash: string) => {
      window.history.replaceState(null, "", hash);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    };
    const search = () => {
      const d = renderHook(() => useDropEmptyDraft("s", "writeoffs", "g", true));
      window.history.replaceState(null, "", "#/search");
      d.unmount();
    };
    search();
    to("#/stock/writeoffs/g");
    to("#/home");
    expect(del).not.toHaveBeenCalled();
    search();
    to("#/scan");
    expect(del).not.toHaveBeenCalled();
    to("#/stock/products/p");
    to("#/home");
    expect(del).toHaveBeenCalledTimes(1);
  });

  it("«Новая приёмка» сразу после ухода с пустой: сначала та удаляется, потом ищут открытый черновик", async () => {
    let gone: () => void = () => undefined;
    vi.spyOn(api, "dropEmptyDraft").mockReturnValue(new Promise((done) => (gone = () => done(undefined))));
    const list = vi.spyOn(api, "documents").mockResolvedValue({ rows: [] } as never);
    renderHook(() => useDropEmptyDraft("s", "receipts", "e", true)).unmount();
    const open = openDraftOf("s", "receipts", "u");
    await Promise.resolve();
    expect(list).not.toHaveBeenCalled();
    gone();
    expect(await open).toBeNull();
    expect(list).toHaveBeenCalledTimes(1);
  });
});

describe("черновик открыт на двух устройствах (ADR-0137)", () => {
  const doc = (version: number) => ({ id: "f", status: "draft", version, editable: true, others: [] }) as unknown as DocumentView;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("чужая правка показывается сама, но не поверх начатой своей", async () => {
    const get = vi.spyOn(api, "document").mockResolvedValue(doc(1));
    const changed = vi.fn();
    const h = renderHook(({ quiet }) => useFollow("s", "receipts", doc(1), quiet, changed), { initialProps: { quiet: true } });
    await vi.advanceTimersByTimeAsync(5000);
    expect(changed).not.toHaveBeenCalled();
    get.mockResolvedValue(doc(2));
    await vi.advanceTimersByTimeAsync(5000);
    expect(changed).toHaveBeenCalledWith(doc(2));
    h.rerender({ quiet: false });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("черновик удалили на другом устройстве — открывается список", async () => {
    vi.spyOn(api, "document").mockRejectedValue(new RequestError(404, "not_found", "Не найдено"));
    window.location.hash = "#/stock/receipts/f";
    renderHook(() => useFollow("s", "receipts", doc(1), true, vi.fn()));
    await vi.advanceTimersByTimeAsync(5000);
    expect(window.location.hash).toBe("#/stock/receipts");
  });
});
