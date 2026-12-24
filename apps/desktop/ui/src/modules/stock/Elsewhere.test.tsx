import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, RequestError } from "../../api/client";
import { Elsewhere } from "./Elsewhere";
import type { StockEnv } from "./env";

const env = { session: "s", onLock: vi.fn() } as unknown as StockEnv;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("документ начат на другом компьютере (вопрос 129)", () => {
  it("«Продолжить здесь» забирает документ и перечитывает его", async () => {
    const take = vi.spyOn(api, "takeDocument").mockResolvedValue(undefined);
    const taken = vi.fn();
    render(<Elsewhere env={env} id="d1" name="Склад" mayTake onTaken={taken} />);
    expect(screen.getByText(/начат на компьютере «Склад»/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Продолжить здесь" }));
    await waitFor(() => expect(taken).toHaveBeenCalledOnce());
    expect(take).toHaveBeenCalledWith("s", "d1");
  });

  it("отказ виден рядом, документ не перечитывается", async () => {
    vi.spyOn(api, "takeDocument").mockRejectedValue(new RequestError(409, "conflict", "Нет связи с сервером"));
    const taken = vi.fn();
    render(<Elsewhere env={env} id="d1" name="Склад" mayTake onTaken={taken} />);
    fireEvent.click(screen.getByRole("button", { name: "Продолжить здесь" }));
    expect(await screen.findByText("Нет связи с сервером")).toBeTruthy();
    expect(taken).not.toHaveBeenCalled();
  });

  it("без права — только просмотр, кнопки нет", () => {
    render(<Elsewhere env={env} id="d1" name="Склад" mayTake={false} onTaken={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
