import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SuggestInput } from "./suggest";

function Field({ onKey }: { onKey?: () => void }) {
  const [v, setV] = useState("");
  return (
    <div onKeyDown={onKey}>
      <label htmlFor="t">Тип</label>
      <SuggestInput id="t" value={v} options={["Ботильоны", "Ботинки", "Сапоги"]} onChange={setV} />
    </div>
  );
}

describe("SuggestInput — подсказки вместо datalist (замечание 11 к b1.1)", () => {
  it("по введённому тексту — свои подсказки; ↓ и Enter выбирают", () => {
    render(<Field />);
    const input = screen.getByLabelText("Тип") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "бот" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Ботильоны", "Ботинки"]);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("Ботинки");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("щелчок по подсказке выбирает; Esc закрывает только подсказки", () => {
    const outer = vi.fn();
    render(<Field onKey={outer} />);
    const input = screen.getByLabelText("Тип") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "са" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "с" } });
    fireEvent.mouseDown(screen.getByRole("option", { name: "Сапоги" }));
    expect(input.value).toBe("Сапоги");
  });
});
