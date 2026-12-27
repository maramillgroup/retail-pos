import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PickList } from "./picklist";

afterEach(cleanup);

describe("список выбора и клавиша Tab (замечание 1020)", () => {
  it("Tab закрывает раскрытый список и ничего не выбирает", () => {
    const onChange = vi.fn();
    render(<PickList label="Продавец" value="" options={[["", "Все"], ["1", "Дарья"]]} onChange={onChange} />);
    const btn = screen.getByRole("button", { name: "Продавец" });
    fireEvent.click(btn);
    fireEvent.keyDown(btn, { key: "ArrowDown" });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(btn, { key: "Tab" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(btn);
  });
});
