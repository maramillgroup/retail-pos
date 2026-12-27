import { describe, expect, it, vi } from "vitest";
import { loadRest } from "./portions";

const rows = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => ({ id: String(from + i) }));
const part = (from: number, to: number, count = 1200) => ({ rows: rows(from, to), count });

describe("список порциями (замечание 1012)", () => {
  it("догружает все строки, а короткий список второй раз не спрашивает", async () => {
    const next = vi.fn((offset: number) => Promise.resolve(part(offset, Math.min(offset + 500, 1200))));
    const all = await loadRest(part(0, 500), next, () => true);
    expect(all.rows.map((r) => r.id)).toEqual(rows(0, 1200).map((r) => r.id));
    expect(next.mock.calls).toEqual([[500], [1000]]);
    next.mockClear();
    await loadRest(part(0, 20, 20), next, () => true);
    expect(next).not.toHaveBeenCalled();
  });

  it("новый чек во время загрузки не удваивает строку", async () => {
    const all = await loadRest(part(0, 500, 600), () => Promise.resolve(part(499, 601, 601)), () => true);
    expect(all.rows).toHaveLength(601);
    expect(all.count).toBe(601);
  });

  it("список больше не нужен — дальше не грузит", async () => {
    const next = vi.fn((offset: number) => Promise.resolve(part(offset, offset + 500)));
    await loadRest(part(0, 500), next, () => false);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
