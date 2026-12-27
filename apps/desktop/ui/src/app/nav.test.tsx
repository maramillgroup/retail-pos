import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { goBack, leaveScreen, replaceHash, setHashQuietly, startHistory, useNavButtons } from "./nav";

function Probe() {
  const { canBack, canForward } = useNavButtons();
  return <output>{`${canBack ? "назад" : "—"} ${canForward ? "вперёд" : "—"}`}</output>;
}
const state = () => screen.getByRole("status").textContent;
const go = async (f: () => void) => {
  await act(async () => {
    const moved = new Promise((r) => window.addEventListener("hashchange", r, { once: true }));
    f();
    await moved;
  });
};

describe("«Назад» и «Вперёд» верхней полосы", () => {
  beforeEach(() => window.history.pushState(null, "", "/#/home"));

  it("новый экран — «Назад», возврат — «Вперёд», новый экран после возврата — снова «Назад»", async () => {
    render(<Probe />);
    expect(state()).toBe("— —");
    await go(() => (window.location.hash = "#/stock"));
    expect(state()).toBe("назад —");
    await go(() => window.history.back());
    expect(state()).toBe("— вперёд");
    await go(() => (window.location.hash = "#/sales"));
    expect(state()).toBe("назад —");
  });

  it("замена экрана записи не добавляет", async () => {
    render(<Probe />);
    await go(() => (window.location.hash = "#/stock/receipts/1"));
    await go(() => replaceHash("#/stock/receipts"));
    expect(window.location.hash).toBe("#/stock/receipts");
    await go(() => window.history.back());
    expect(window.location.hash).toBe("#/home");
    expect(state()).toBe("— вперёд");
  });

  it("440: после смены пользователя «Назад» работает и ведёт на прежний экран", async () => {
    const first = render(<Probe />);
    await go(() => (window.location.hash = "#/stock"));
    await go(() => (window.location.hash = "#/sales"));
    first.unmount();
    leaveScreen();
    expect(window.location.hash).toBe("");
    setHashQuietly("#/home");
    render(<Probe />);
    expect(state()).toBe("назад —");
    await go(() => window.history.back());
    expect(window.location.hash).toBe("#/sales");
    expect(state()).toBe("назад вперёд");
  });

  it("440: замок на «Главной» лишней записи не добавляет; соседние записи с одним адресом пропускаются", async () => {
    const first = render(<Probe />);
    await go(() => (window.location.hash = "#/stock"));
    await go(() => (window.location.hash = "#/home"));
    first.unmount();
    const len = window.history.length;
    leaveScreen();
    expect(window.history.length).toBe(len);
    setHashQuietly("#/stock");
    render(<Probe />);
    await act(async () => window.history.back());
    await waitFor(() => expect(window.location.hash).toBe("#/home"));
    await waitFor(() => expect(state()).toBe("— вперёд"));
  });

  it("вошёл другой сотрудник — «Назад» не ведёт на экраны прежнего (замечание 620)", async () => {
    const { rerender } = render(<Probe />);
    await go(() => (window.location.hash = "#/settings"));
    expect(state()).toBe("назад —");
    startHistory();
    rerender(<Probe />);
    expect(state()).toBe("— —");
    goBack();
    await new Promise((r) => setTimeout(r, 50));
    expect(window.location.hash).toBe("#/settings");
    // Свои экраны нового сотрудника листаются как обычно.
    await go(() => (window.location.hash = "#/pos"));
    expect(state()).toBe("назад —");
    await go(goBack);
    expect(window.location.hash).toBe("#/settings");
    expect(state()).toBe("— вперёд");
  });

  it("окно перешло само, мимо кнопки, — экран прежнего сотрудника не остаётся открытым (замечание 1021)", async () => {
    render(<Probe />);
    await go(() => (window.location.hash = "#/settings"));
    await go(() => (window.location.hash = "#/finance"));
    startHistory();
    await act(async () => window.history.back());
    await waitFor(() => expect(window.location.hash).toBe("#/finance"));
    await new Promise((r) => setTimeout(r, 50));
    expect(window.location.hash).toBe("#/finance");
    expect(state()).toBe("— —");
  });
});
