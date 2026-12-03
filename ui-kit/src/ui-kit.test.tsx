import { fireEvent, render, screen } from "@testing-library/react";
import { DataTable, Pager, nextSort, sortRows, type Column } from "./table";
import { PinPad, pinPush } from "./pin";
import { ScanBuffer } from "./scanner";
import { Select } from "./components";

type Row = { id: string; name: string; qty: number };
const rows: Row[] = [
  { id: "1", name: "Сапоги", qty: 6 },
  { id: "2", name: "Ботильоны", qty: 12 },
  { id: "3", name: "Туфли", qty: 2 },
];
const columns: Column<Row>[] = [
  { key: "name", title: "Товар", sortValue: (r) => r.name, render: (r) => r.name },
  { key: "qty", title: "Кол-во", align: "right", sortValue: (r) => r.qty, render: (r) => r.qty },
];

describe("сортировка таблицы (8.4)", () => {
  it("клик по заголовку: ▲ → ▼ → по умолчанию", () => {
    const a = nextSort(null, "qty");
    expect(a).toEqual({ key: "qty", dir: "asc" });
    const b = nextSort(a, "qty");
    expect(b).toEqual({ key: "qty", dir: "desc" });
    expect(nextSort(b, "qty")).toBeNull();
    expect(nextSort(b, "name")).toEqual({ key: "name", dir: "asc" });
  });

  it("числа сравниваются как числа, текст — по-русски", () => {
    expect(sortRows(rows, columns, { key: "qty", dir: "asc" }).map((r) => r.qty)).toEqual([2, 6, 12]);
    expect(sortRows(rows, columns, { key: "name", dir: "desc" }).map((r) => r.name)).toEqual(["Туфли", "Сапоги", "Ботильоны"]);
    expect(sortRows(rows, columns, null)).toBe(rows);
  });

  it("DataTable сортирует по клику и выравнивает числа вправо", () => {
    render(<DataTable caption="Товары" columns={columns} rows={rows} rowKey={(r) => r.id} />);
    fireEvent.click(screen.getByRole("button", { name: /Кол-во/ }));
    const cells = screen.getAllByRole("cell").filter((c) => c.getAttribute("data-align") === "right");
    expect(cells.map((c) => c.textContent)).toEqual(["2", "6", "12"]);
    expect(screen.getByRole("columnheader", { name: /Кол-во/ }).getAttribute("aria-sort")).toBe("ascending");
  });
});

describe("Pager (8.3)", () => {
  it("скрыт, если записей не больше страницы", () => {
    const { container } = render(<Pager page={0} pageSize={50} total={50} onPage={() => {}} />);
    expect(container.textContent).toBe("");
  });
  it("показывает диапазон и листает", () => {
    const onPage = vi.fn();
    render(<Pager page={1} pageSize={50} total={248} onPage={onPage} />);
    expect(screen.getByText("51–100 из 248")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Следующая страница"));
    expect(onPage).toHaveBeenCalledWith(2);
  });
});

describe("PIN", () => {
  it("не длиннее 4 цифр и только цифры", () => {
    expect(pinPush("482", "1")).toBe("4821");
    expect(pinPush("4821", "5")).toBe("4821");
    expect(pinPush("", "a")).toBe("");
  });
  it("«Войти» доступна только при 4 цифрах; цифры с клавиатуры добавляются", () => {
    const onChange = vi.fn();
    const onSubmit = vi.fn();
    const { rerender } = render(<PinPad value="48" onChange={onChange} onSubmit={onSubmit} />);
    expect((screen.getByRole("button", { name: "Войти" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(window, { key: "2" });
    expect(onChange).toHaveBeenCalledWith("482");
    rerender(<PinPad value="4821" onChange={onChange} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole("button", { name: "Войти" }));
    expect(onSubmit).toHaveBeenCalled();
  });
});

describe("сканер (3.5)", () => {
  it("быстрый ввод с Enter — код, медленный — нет", () => {
    const b = new ScanBuffer(50, 4);
    let t = 1000;
    for (const ch of "B7K2M9Q4X1A3") {
      expect(b.push(ch, (t += 10))).toBeNull();
    }
    expect(b.push("Enter", (t += 10))).toBe("B7K2M9Q4X1A3");
    for (const ch of "4821") b.push(ch, (t += 300));
    expect(b.push("Enter", (t += 10))).toBeNull();
  });
});

describe("выпадающий список (8.4)", () => {
  it("подпись связана со списком, выбор передаётся наружу", () => {
    const picked: string[] = [];
    render(
      <Select label="Сотрудник" value="" onChange={(e) => picked.push(e.target.value)}>
        <option value="">Выберите себя</option>
        <option value="u1">Дарья С. — Владелец</option>
      </Select>,
    );
    fireEvent.change(screen.getByLabelText("Сотрудник"), { target: { value: "u1" } });
    expect(picked).toEqual(["u1"]);
    expect(screen.getByRole("option", { name: "Дарья С. — Владелец" })).toBeTruthy();
  });
});
