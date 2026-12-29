import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, RequestError, type PosState } from "../../api/client";
import { ActorContext } from "../../app/security";
import type { PosEnv } from "./env";
import { OtherShifts } from "./OtherShifts";

const env = { session: "s", onLock: vi.fn() } as unknown as PosEnv;
const actor = { security: { confirm: [] }, permissions: ["pos.shift.open_close"] } as never;
const state = (over: Partial<PosState> = {}): PosState => ({
  shift: null,
  staff: [],
  held: [],
  cash_suggested: null,
  inventory: null,
  offline: false,
  shared_sales: false,
  elsewhere: [
    {
      shift: { id: "sh", number: 1_000_012, opened_at: "2026-12-25T04:00:00Z", opened_by: "Дарья С.", status: "open", overdue: false, cash_start: 0, cash_now: 4_500_000, sales_count: 1, sales_total: 0, returns_total: 0 },
      device_id: "dev-1",
      computer: "Касса 1",
      staff: ["Айгерим Н."],
      staff_ids: ["u-2"],
      seen_at: "2026-12-25T09:05:00Z",
      online: false,
    },
  ],
  ...over,
});
const show = (pos: PosState, onTaken = vi.fn()) => {
  render(
    <ActorContext.Provider value={actor}>
      <OtherShifts env={env} pos={pos} onTaken={onTaken} onAsk={vi.fn()} />
    </ActorContext.Provider>,
  );
  return onTaken;
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("смена открыта на другом компьютере (ADR-0082)", () => {
  it("без пересчёта наличных не продолжается; разница видна и не мешает", async () => {
    const now = state({ elsewhere: [] });
    const take = vi.spyOn(api, "takeShift").mockResolvedValue(undefined);
    vi.spyOn(api, "posState").mockResolvedValue(now);
    const taken = show(state());
    fireEvent.click(screen.getByRole("button", { name: "Продолжить здесь" }));
    expect(screen.getByText(/«Касса 1» было на связи в/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Продолжить смену" }));
    expect(take).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Посчитайте наличные в кассе"), { target: { value: "50 000" } });
    expect(screen.getByText(/излишек 5\s000/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Продолжить смену" }));
    await waitFor(() => expect(taken).toHaveBeenCalledWith(now));
    expect(take).toHaveBeenCalledWith("s", { shift_id: "sh", device_id: "dev-1", cash_counted: 5_000_000, confirmation: null });
  });

  it("отказ сервера виден в окне", async () => {
    vi.spyOn(api, "takeShift").mockRejectedValue(new RequestError(409, "conflict", "Смену уже продолжили на устройстве «Склад»"));
    const taken = show(state());
    fireEvent.click(screen.getByRole("button", { name: "Продолжить здесь" }));
    fireEvent.change(screen.getByLabelText("Посчитайте наличные в кассе"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Продолжить смену" }));
    expect(await screen.findByText("Смену уже продолжили на устройстве «Склад»")).toBeTruthy();
    expect(taken).not.toHaveBeenCalled();
  });

  it("без связи кнопки нет, а что делать — написано", () => {
    show(state({ offline: true }));
    expect(screen.queryByRole("button", { name: "Продолжить здесь" })).toBeNull();
    expect(screen.getByText(/Без связи откройте новую смену/)).toBeTruthy();
  });
});
