import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useListColumns, type ListColumn } from "./listColumns";
import { prefs } from "./prefs";

interface Row {
  name: string;
  qty: number;
  sum: number;
}
const COLUMNS: ListColumn<Row>[] = [
  { key: "name", title: "Название", text: (r) => r.name },
  { key: "qty", title: "Количество", text: (r) => `${r.qty} пар`, cell: (r) => r.qty },
  { key: "sum", title: "Сумма", off: true, text: (r) => `${r.sum} ₸` },
];
const ROWS: Row[] = [{ name: "Туфли", qty: 3, sum: 500 }];

function Probe({ changed }: { changed?: () => void }) {
  const list = useListColumns("probe", COLUMNS, changed);
  return (
    <>
      {list.menu}
      <output>{JSON.stringify(list.sheet(ROWS))}</output>
    </>
  );
}
const sheet = () => JSON.parse(screen.getByRole("status").textContent ?? "{}") as { head: string[]; rows: string[][]; cells: unknown[][] };
const openMenu = () => fireEvent.click(screen.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }));

describe("столбцы списка (ТЗ, решение 23.12.2026)", () => {
  beforeEach(() => prefs.saveListView("probe", null));

  it("печать и Excel берут видимые столбцы, числа — числами", () => {
    render(<Probe />);
    expect(sheet()).toEqual({ head: ["Название", "Количество"], rows: [["Туфли", "3 пар"]], cells: [["Туфли", 3]] });
  });

  it("первый столбец закреплён, выключенный включается и попадает в печать", () => {
    const changed = vi.fn();
    render(<Probe changed={changed} />);
    openMenu();
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([[true, true], [true, false], [false, false]]);
    fireEvent.click(boxes[2]);
    expect(changed).toHaveBeenCalled();
    expect(sheet().head).toEqual(["Название", "Количество", "Сумма"]);
  });

  it("настроенный порядок берёт печать; «Вернуть исходный вид» возвращает состав, порядок и число строк", () => {
    prefs.saveListView("probe", { order: ["name", "sum", "qty", "старый"], hidden: [], perPage: 100 });
    render(<Probe />);
    expect(sheet().head).toEqual(["Название", "Сумма", "Количество"]);
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Вернуть исходный вид" }));
    expect(sheet().head).toEqual(["Название", "Количество"]);
    expect(prefs.listView("probe")).toBeNull();
  });
});
