import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { deleteDraft, openDraftOf, useDropEmptyDraft } from "./drafts";

describe("удаление черновика (замечание 1011)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("удалён кнопкой — уход с экрана второй раз не удаляет; ушли сами — удаляет", async () => {
    const del = vi.spyOn(api, "deleteDocument").mockResolvedValue(undefined);
    const a = renderHook(() => useDropEmptyDraft("s", "revaluations", "a", true));
    await deleteDraft("s", "revaluations", "a");
    a.unmount();
    expect(del).toHaveBeenCalledTimes(1);
    renderHook(() => useDropEmptyDraft("s", "revaluations", "b", true)).unmount();
    expect(del).toHaveBeenCalledTimes(2);
  });

  it("удалить не вышло — уход с экрана попробует снова", async () => {
    const del = vi.spyOn(api, "deleteDocument").mockRejectedValue(new Error("нет связи"));
    const c = renderHook(() => useDropEmptyDraft("s", "revaluations", "c", true));
    await expect(deleteDraft("s", "revaluations", "c")).rejects.toThrow();
    c.unmount();
    expect(del).toHaveBeenCalledTimes(2);
  });

  it("переход из пустой приёмки на её же загрузку из Excel и обратно черновик не удаляет (1149)", () => {
    const del = vi.spyOn(api, "deleteDocument").mockResolvedValue(undefined);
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

  it("«Новая приёмка» сразу после ухода с пустой: сначала та удаляется, потом ищут открытый черновик", async () => {
    let gone: () => void = () => undefined;
    vi.spyOn(api, "deleteDocument").mockReturnValue(new Promise((done) => (gone = () => done(undefined))));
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
