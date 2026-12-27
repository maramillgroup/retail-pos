import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { filterTexts, useFilters, type FilterDef } from "./filters";

interface F {
  period: string;
  status: string;
  who: string;
  price: string;
}
const NONE: F = { period: "", status: "", who: "", price: "" };
/** Порядок объявления — нарочно не тот, что на экране. */
const DEFS: FilterDef<F>[] = [
  { key: "price", label: "Цена", at: "money", type: "own", text: (f) => (f.price ? `от ${f.price}` : ""), none: { price: "" } },
  { key: "who", label: "Поставщик", at: "who", type: "many", options: [["a", "Анна"], ["b", "Борис"], ["c", "Вера"], ["d", "Глеб"]] },
  { key: "status", label: "Статус", at: "status", type: "one", options: [["draft", "Черновик"], ["posted", "Проведён"]] },
  { key: "period", label: "Период", at: "period", type: "period" },
];
const labels = (f: Partial<F>) => filterTexts(DEFS, { ...NONE, ...f }).map((c) => c.label);

describe("фильтры списков — одна система (ADR-0102)", () => {
  it("таблетки: один порядок, до двух названий, дальше — число", () => {
    expect(labels({})).toEqual([]);
    expect(labels({ price: "100", who: "b;a", status: "draft", period: "month" })).toEqual(["Этот месяц", "Черновик", "Борис, Анна", "от 100"]);
    expect(labels({ who: "a;b;c" })).toEqual(["Поставщик: 3"]);
  });

  function List({ clear }: { clear: () => void }) {
    const [filters, setFilters] = useState<F>({ ...NONE, period: "month", who: "a" });
    const bar = useFilters<F>({
      defs: DEFS,
      filters,
      setFilters,
      clear: () => {
        clear();
        setFilters(NONE);
      },
      none: NONE,
      forms: ["товар", "товара", "товаров"],
      count: 5,
      countOf: (f) => (f.who ? 2 : 24),
    });
    return (
      <>
        <button onClick={bar.toolbar.onToggleFilters}>Фильтры · {bar.toolbar.filterCount}</button>
        {bar.panel}
        <output>{JSON.stringify(filters)}</output>
      </>
    );
  }

  it("панель: поля по порядку, «Найдено» заранее, «Сбросить» снимает всё, и период", () => {
    vi.useFakeTimers();
    const clear = vi.fn();
    const { container } = render(<List clear={clear} />);
    fireEvent.click(screen.getByRole("button", { name: "Фильтры · 2" }));
    expect([...container.querySelectorAll(".uk-fp__label")].map((l) => l.textContent)).toEqual(["Период", "Статус", "Поставщик"]);
    act(() => void vi.advanceTimersByTime(300));
    vi.useRealTimers();
    expect(container.querySelector(".uk-fp__title small")?.textContent).toBe("Найдено: 5 товаров");
    fireEvent.click(screen.getByRole("button", { name: "Сбросить" }));
    expect(screen.queryByRole("button", { name: "Сбросить" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Показать/ }));
    expect(clear).toHaveBeenCalledTimes(1);
    expect(container.querySelector("output")?.textContent).toBe(JSON.stringify(NONE));
    expect(container.querySelector(".uk-fp")).toBeNull();
  });
});
