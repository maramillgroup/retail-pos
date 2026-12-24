import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LeaveGuardHost, useLeaveGuard } from "./leave";
import { TopBarSearch, type SearchSection } from "./topsearch";

const FOUND: SearchSection[] = [
  {
    key: "products",
    title: "Товары",
    rows: [
      { key: "1", icon: "tag", title: "Сапоги", sub: "SRCH-77 · Сапоги", side: "24 000 ₸", href: "#/stock/products/1" },
      { key: "2", icon: "tag", title: "Туфли", href: "#/stock/products/2" },
    ],
    more: [{ key: "products", label: "Показать все ›", href: "#/stock/products?q=с" }],
  },
];

function Search({ sections = FOUND, ready = true, pickFirst, dirty = false }: { sections?: SearchSection[]; ready?: boolean; pickFirst?: boolean; dirty?: boolean }) {
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  useLeaveGuard(dirty);
  return (
    <>
      <TopBarSearch value={value} onChange={setValue} open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} sections={value ? sections : []} ready={ready} pickFirst={pickFirst} />
      <LeaveGuardHost />
    </>
  );
}

const field = () => screen.getByRole("combobox", { name: "Поиск по всему приложению" });
const type = (v: string) => {
  fireEvent.focus(field());
  fireEvent.change(field(), { target: { value: v } });
};

describe("общий поиск верхней полосы (замечание 423)", () => {
  it("первая находка выбрана сразу; ↑↓ идут до «Показать все», Enter открывает", () => {
    window.location.hash = "";
    render(<Search />);
    type("с");
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
    for (let i = 0; i < 5; i++) fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(options[2].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(field(), { key: "ArrowUp" });
    expect(field().getAttribute("aria-activedescendant")).toBe(options[1].id);
    const click = vi.fn((e: Event) => e.preventDefault());
    options[1].addEventListener("click", click);
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("Enter раньше ответа ждёт его, а не открывает старое", () => {
    const pick = vi.fn();
    const rows = [{ key: "x", icon: "doc" as const, title: "Приёмка № 1", onPick: pick }];
    const sections = [{ key: "documents", title: "Документы", rows }];
    const { rerender } = render(<Search sections={sections} ready={false} />);
    type("1");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(pick).not.toHaveBeenCalled();
    rerender(<Search sections={sections} ready />);
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it("штрихкод открывается сам", () => {
    const pick = vi.fn();
    render(<Search sections={[{ key: "products", title: "Товары", rows: [{ key: "x", icon: "tag", title: "Сапоги", onPick: pick }] }]} pickFirst />);
    type("4870001234567");
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it("Esc закрывает поиск и не доходит до окна под ним; щелчок мимо закрывает", () => {
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    render(<Search />);
    type("с");
    // Не отменено — браузер сам стёр бы поле поиска, и список открылся бы снова.
    expect(fireEvent.keyDown(field(), { key: "Escape" })).toBe(false);
    window.removeEventListener("keydown", outer);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Открыть поиск" }));
    expect(screen.getByRole("listbox", { name: "Результаты поиска" })).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("несохранённые изменения: переход из поиска сначала спрашивает", async () => {
    window.location.hash = "#/stock/receipts/7";
    render(<Search dirty />);
    type("с");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(window.location.hash).toBe("#/stock/receipts/7");
    fireEvent.click(screen.getByRole("button", { name: "Уйти без сохранения" }));
    await waitFor(() => expect(window.location.hash).toBe("#/stock/products/1"));
  });
});
