import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { PeriodPick, monthOf, periodDates, periodOf, periodText } from "./period-pick";
import { PickList } from "./picklist";

const TODAY = "2026-12-27";

describe("период фильтра (ADR-0102)", () => {
  it("готовый срок хранится кодом, даты — от сегодняшнего дня", () => {
    expect(periodDates("", TODAY)).toEqual({ from: "", to: "" });
    expect(periodDates("yesterday", "2027-01-01")).toEqual({ from: "2026-12-31", to: "2026-12-31" });
    expect(periodDates("7", TODAY)).toEqual({ from: "2026-12-21", to: TODAY });
    expect(periodDates("30", TODAY)).toEqual({ from: "2026-11-28", to: TODAY });
    expect(periodDates("month", TODAY)).toEqual({ from: "2026-12-01", to: TODAY });
    expect(periodDates("month", "2027-01-05")).toEqual({ from: "2027-01-01", to: "2027-01-05" });
    expect(periodDates("2026-02", TODAY)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect([monthOf("2026-02-01..2026-02-28"), monthOf("2026-02-01..2026-02-27"), monthOf("quarter"), monthOf("")]).toEqual(["2026-02", "2026-02-01..2026-02-27", "quarter", ""]);
    expect(periodDates("last_month", "2026-03-31")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });

  it("подпись: срок, месяц целиком, даты", () => {
    expect(periodText("")).toBe("Всё время");
    expect(periodText("month")).toBe("Этот месяц");
    expect(periodText(periodOf("2026-11-01", "2026-11-30"))).toBe("Ноябрь 2026");
    expect(periodText(periodOf("2026-11-18", "2026-11-05"))).toBe("05.11 – 18.11.2026");
    expect(periodText(periodOf("2025-12-30", "2026-01-02"))).toBe("30.12.2025 – 02.01.2026");
    expect(periodText(periodOf("2026-11-05", "2026-11-05"))).toBe("05.11.2026");
  });

  function Field({ onChange }: { onChange: (v: string) => void }) {
    const [value, setValue] = useState("");
    return (
      <PeriodPick
        label="Период"
        value={value}
        today={TODAY}
        onChange={(v) => {
          setValue(v);
          onChange(v);
        }}
      />
    );
  }

  it("календарь: первый день, последний день, «Весь месяц»; будущие дни не выбираются", () => {
    const change = vi.fn();
    render(<Field onChange={change} />);
    const open = screen.getByRole("button", { name: "Выбрать даты" });
    fireEvent.click(open);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "28.12.2026" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "18.12.2026" }));
    expect(screen.getByRole("status").textContent).toBe("Нажмите последний день");
    fireEvent.click(screen.getByRole("button", { name: "05.12.2026" }));
    expect(change).toHaveBeenLastCalledWith("2026-12-05..2026-12-18");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Период" }).textContent).toBe("05.12 – 18.12.2026");
    fireEvent.click(open);
    fireEvent.click(screen.getByRole("button", { name: "Предыдущий месяц" }));
    fireEvent.click(screen.getByRole("button", { name: "Весь месяц" }));
    expect(change).toHaveBeenLastCalledWith("2026-11-01..2026-11-30");
  });
});

describe("список с выбором нескольких", () => {
  function List() {
    const [value, setValue] = useState("");
    const options: [string, string][] = [
      ["", "Все"],
      ["a", "Туфли"],
      ["b", "Ботинки"],
      ["c", "Сапоги"],
      ["d", "Сумки"],
    ];
    return <PickList label="Категория" many value={value} options={options} onChange={setValue} />;
  }

  it("отмечает и снимает, не закрываясь; отмечены все — «Все»", () => {
    render(<List />);
    const button = screen.getByRole("button", { name: "Категория" });
    const tap = (name: string) => fireEvent.click(screen.getByRole("option", { name }));
    const on = () => screen.getAllByRole("option", { selected: true }).map((o) => o.textContent);
    fireEvent.click(button);
    expect(on()).toEqual(["Все"]);
    tap("Ботинки");
    tap("Туфли");
    expect(on()).toEqual(["Туфли", "Ботинки"]);
    expect(button.textContent).toBe("Туфли, Ботинки");
    tap("Сапоги");
    expect(button.textContent).toBe("Выбрано: 3");
    tap("Сумки");
    expect(button.textContent).toBe("Все");
    tap("Сумки");
    tap("Все");
    expect(on()).toEqual(["Все"]);
  });
});
