import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ManyList } from "./manylist";

afterEach(cleanup);

describe("список с несколькими отметками (ADR-0102)", () => {
  const options = [
    { key: "all", label: "Все", on: false },
    { key: "r1", label: "Владелец", group: "Роли", on: true },
    { key: "r2", label: "Кладовщик", group: "Роли", on: false, why: "нет права" },
  ];
  it("отметка не закрывает список; недоступный пункт не нажимается; Esc закрывает", () => {
    const onPick = vi.fn();
    render(<ManyList label="Кому" text="Владелец" options={options} onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: "Кому: Владелец" }));
    fireEvent.click(screen.getByRole("option", { name: "Все" }));
    fireEvent.click(screen.getByRole("option", { name: /Кладовщик/ }));
    expect(onPick.mock.calls).toEqual([["all"]]);
    expect(screen.getByRole("option", { name: "Владелец" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByText("Роли")).toHaveLength(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });
  it("стрелки ведут по пунктам, пробел отмечает", () => {
    const onPick = vi.fn();
    render(<ManyList label="Кому" text="Владелец" options={options} onPick={onPick} />);
    const btn = screen.getByRole("button");
    fireEvent.click(btn);
    fireEvent.keyDown(btn, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement ?? btn, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement ?? btn, { key: " " });
    expect(onPick.mock.calls).toEqual([["r1"]]);
  });
});
