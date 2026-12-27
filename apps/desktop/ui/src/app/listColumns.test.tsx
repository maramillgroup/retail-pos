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

  it("«Фото товара»: выключается в ⚙ своего списка, сохраняется, «Вернуть исходный вид» включает", () => {
    const withPhoto: ListColumn<Row>[] = [
      { ...COLUMNS[0], photo: true, render: (r, photo) => <b data-testid="cell">{photo ? "фото " : ""}{r.name}</b> },
      COLUMNS[1],
    ];
    function List() {
      const list = useListColumns("probe", withPhoto);
      return (
        <>
          {list.menu}
          {list.columns[0].render(ROWS[0])}
        </>
      );
    }
    // Вид, настроенный до появления пункта: фото остаётся включённым.
    prefs.saveListView("probe", { order: ["name", "qty"], hidden: ["qty"], perPage: 25 });
    const first = render(<List />);
    openMenu();
    expect((screen.getByLabelText("Фото товара") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId("cell").textContent).toBe("фото Туфли");
    fireEvent.click(screen.getByLabelText("Фото товара"));
    expect(screen.getByTestId("cell").textContent).toBe("Туфли");
    // Другой столбец включили — фото остаётся выключенным, в том числе после перезапуска.
    fireEvent.click(screen.getByLabelText("Количество"));
    first.unmount();
    render(<List />);
    expect(screen.getByTestId("cell").textContent).toBe("Туфли");
    expect(prefs.listView("probe")).toEqual({ order: ["name", "qty"], hidden: [], perPage: 25, photo: false });
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Вернуть исходный вид" }));
    expect(screen.getByTestId("cell").textContent).toBe("фото Туфли");
  });

  it("в списке без фото пункта «Фото товара» нет", () => {
    render(<Probe />);
    openMenu();
    expect(screen.queryByLabelText("Фото товара")).toBeNull();
  });
});
