import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PosAsk, PosModal } from "./pos";

afterEach(cleanup);

describe("вопрос внутри окна кассы (замечание 1010)", () => {
  it("Esc отвечает «Отмена» и не закрывает окно под вопросом; второй Esc закрывает окно", () => {
    const onNo = vi.fn();
    const onClose = vi.fn();
    const modal = (ask: boolean) => (
      <PosModal title="Отложенные" onClose={onClose}>
        {ask && <PosAsk text="Удалить отложенный чек?" onYes={vi.fn()} onNo={onNo} />}
      </PosModal>
    );
    const { rerender } = render(modal(true));
    fireEvent.keyDown(window, { key: "Escape" });
    expect([onNo.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 0]);
    rerender(modal(false));
    fireEvent.keyDown(window, { key: "Escape" });
    expect([onNo.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 1]);
  });
});
