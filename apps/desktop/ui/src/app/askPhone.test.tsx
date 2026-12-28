// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RequestError, api, type AskView } from "../api/client";
import { AskWait } from "./AskPhone";

const about = { session: "s", title: "Внесение", lines: [], amount: 50_000, percent_bp: null };
const view = (status: string): AskView =>
  ({ id: "a1", permission: "pos.cash_in_out", title: "Внесение", lines: [], amount: 50_000, asked_by: "Татьяна", device: "Касса", asked_at: "2026-12-29T00:00:00Z", status: status as AskView["status"], decided_by: null, decided_by_id: null, decided_via: null, decided_at: null, to: ["Дарья С."] });
const tick = () => act(() => vi.advanceTimersByTimeAsync(2100));
const show = (onAllowed = vi.fn(() => Promise.resolve()), onAgain = vi.fn()) => ({ onAllowed, onAgain, ...render(<AskWait about={about} first={view("waiting")} onAgain={onAgain} onAllowed={onAllowed} onClose={vi.fn()} />) });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(api, "askCancel").mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("разрешили — действие выполняется один раз; связь прервалась на нём — «Повторить»", async () => {
  vi.spyOn(api, "askView").mockResolvedValue({ ...view("allowed"), decided_by: "Дарья С." });
  const run = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("Нет связи")).mockResolvedValue(undefined);
  const { unmount } = show(run);
  await tick();
  await tick();
  expect(run).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert").textContent).toBe("Нет связи");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Повторить" })));
  expect(run).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenLastCalledWith("a1");
  unmount();
  expect(api.askCancel).not.toHaveBeenCalled();
});

test("никто не ответил — «Отправить ещё раз» создаёт новый запрос", async () => {
  vi.spyOn(api, "askView").mockResolvedValue(view("expired"));
  const next = { ...view("waiting"), id: "a2" };
  const ask = vi.spyOn(api, "ask").mockResolvedValue(next);
  const { onAgain, onAllowed } = show();
  await tick();
  expect(screen.getByRole("status").textContent).toContain("Никто не ответил");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Отправить ещё раз" })));
  expect(ask).toHaveBeenCalledWith("s", expect.objectContaining({ permission: "pos.cash_in_out", amount: 50_000 }));
  expect(onAgain).toHaveBeenCalledWith(next);
  expect(onAllowed).not.toHaveBeenCalled();
});

test("окно закрыли, пока ждали, — запрос отменяется; связь пропала — ждём дальше", async () => {
  const get = vi.spyOn(api, "askView").mockRejectedValueOnce(new RequestError(0, "", "нет связи")).mockResolvedValue(view("waiting"));
  const { unmount } = show();
  await tick();
  expect(screen.getByRole("alert")).toBeTruthy();
  await tick();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(get).toHaveBeenCalledTimes(2);
  unmount();
  expect(api.askCancel).toHaveBeenCalledWith("s", "a1");
});
