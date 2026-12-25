import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const status = (online: boolean) => ({ linked: true, online, offline_since: online ? null : "2026-12-24T11:00:00Z", last_ok_at: null, epoch: null, server_old: false, pin_free: false });

/** Значок связи после «Имитации отсутствия связи» (задача 442): не ждёт очередной проверки раз в 5 с. */
describe("recheckLink", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("сервер ПК заканчивал обмен 1,2 с — значок меняется следом", async () => {
    const link = await import("./link");
    let online = true;
    const read = vi.fn(() => Promise.resolve(status(online)));
    link.watchLocalSync(read);
    await vi.advanceTimersByTimeAsync(0);
    window.setTimeout(() => (online = false), 1200);
    let done = false;
    void link.recheckLink(true).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1100);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(400);
    expect(done).toBe(true);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("связь так и не изменилась — через 10 с проверки прекращаются", async () => {
    const link = await import("./link");
    link.watchLocalSync(() => Promise.resolve(status(true)));
    let done = false;
    void link.recheckLink(true).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(9_900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
  });
});
