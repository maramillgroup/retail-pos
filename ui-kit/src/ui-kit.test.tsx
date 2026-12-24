import { fireEvent, render, screen } from "@testing-library/react";
import { DataTable, Pager, nextSort, sortRows, type Column } from "./table";
import { PinEntry, pinPush } from "./pin";
import { ScanBuffer, scanChar } from "./scanner";
import { Select } from "./components";
import { Ean13, ean13CheckDigit, ean13Modules } from "./barcode";
import { formatDate, formatMoney, formatPercentBp, formatQty, parseMoney } from "./format";

type Row = { id: string; name: string; qty: number };
const rows: Row[] = [
  { id: "1", name: "Сапоги", qty: 6 },
  { id: "2", name: "Ботильоны", qty: 12 },
  { id: "3", name: "Туфли", qty: 2 },
];
const columns: Column<Row>[] = [
  { key: "name", title: "Товар", sortValue: (r) => r.name, render: (r) => r.name },
  { key: "qty", title: "Количество", align: "right", sortValue: (r) => r.qty, render: (r) => r.qty },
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
    fireEvent.click(screen.getByRole("button", { name: /Количество/ }));
    const cells = screen.getAllByRole("cell").filter((c) => c.getAttribute("data-align") === "right");
    expect(cells.map((c) => c.textContent)).toEqual(["2", "6", "12"]);
    expect(screen.getByRole("columnheader", { name: /Количество/ }).getAttribute("aria-sort")).toBe("ascending");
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
    fireEvent.click(screen.getByLabelText("Следующие"));
    expect(onPage).toHaveBeenCalledWith(2);
  });
});

describe("PIN", () => {
  it("не длиннее 4 цифр и только цифры", () => {
    expect(pinPush("482", "1")).toBe("4821");
    expect(pinPush("4821", "5")).toBe("4821");
    expect(pinPush("", "a")).toBe("");
  });
  it("вход и окна — одно поле: цифры с клавиатуры, Enter; цифры открывает «Показать цифры», на входе открыты сразу (447)", () => {
    const onChange = vi.fn();
    const onSubmit = vi.fn();
    const { rerender } = render(<PinEntry place="entry" value="48" onChange={onChange} onSubmit={onSubmit} />);
    const field = screen.getByLabelText("PIN-код");
    fireEvent.change(field, { target: { value: "482" } });
    expect(onChange).toHaveBeenLastCalledWith("482");
    fireEvent.click(screen.getByRole("button", { name: "7" }));
    expect(onChange).toHaveBeenLastCalledWith("487");
    fireEvent.click(screen.getByRole("button", { name: "Стереть цифру" }));
    expect(onChange).toHaveBeenLastCalledWith("4");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    rerender(<PinEntry place="dialog" value="48" onChange={onChange} />);
    expect(screen.getByLabelText("PIN-код")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "7" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Показать цифры" }));
    fireEvent.click(screen.getByRole("button", { name: "7" }));
    expect(onChange).toHaveBeenLastCalledWith("487");
    fireEvent.click(screen.getByRole("button", { name: "Скрыть цифры" }));
    expect(screen.queryByRole("button", { name: "7" })).toBeNull();
  });
  it("PIN-код не подошёл — кружки красные, пока не начали набирать снова (ADR-0077)", () => {
    const { container, rerender } = render(<PinEntry place="dialog" value="" invalid onChange={() => undefined} />);
    expect(container.querySelector("[data-invalid]")).not.toBeNull();
    rerender(<PinEntry place="dialog" value="4" invalid onChange={() => undefined} />);
    expect(container.querySelector("[data-invalid]")).toBeNull();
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

  it("метка места «LA2» — 3 знака — читается там, где её ждут (инвентаризация)", () => {
    for (const [min, want] of [
      [3, "LA2"],
      [4, null],
    ] as const) {
      const b = new ScanBuffer(50, min);
      let t = 1000;
      for (const ch of "LA2") b.push(ch, (t += 10));
      expect(b.push("Enter", (t += 10))).toBe(want);
    }
  });
});

describe("сканер при любой раскладке (468)", () => {
  const code = (keys: [string, string, boolean?][]) => keys.map(([key, c, shiftKey]) => scanChar({ key, code: c, shiftKey })).join("");
  it("русская раскладка: «ДФ1-1» — это LA1-1, и без кода клавиши тоже", () => {
    expect(code([["Д", "KeyL", true], ["Ф", "KeyA", true], ["1", "Digit1"], ["-", "Minus"], ["1", "Digit1"]])).toBe("LA1-1");
    expect(code([["Д", ""], ["Ф", ""], ["1", ""], ["-", ""], ["1", ""]])).toBe("LA1-1");
  });
  it("казахская раскладка: буквы на цифровом ряду — цифры", () => {
    expect(code([["Д", "KeyL", true], ["Ф", "KeyA", true], ["ә", "Digit2"], ["ө", "Minus"], ["қ", "Digit0"]])).toBe("LA2-0");
  });
  it("английская раскладка и цифровой блок — как есть", () => {
    expect(code([["L", "KeyL", true], ["a", "KeyA"], ["7", "Numpad7"], ["-", "NumpadSubtract"], ["/", "Slash"], ["Enter", "Enter"]])).toBe("La7-/Enter");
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
    // Список ui-kit, а не системный (замечание 10 к b1.4): подпись — у кнопки списка, выбор — щелчком.
    fireEvent.click(screen.getByLabelText("Сотрудник"));
    fireEvent.click(screen.getByRole("option", { name: "Дарья С. — Владелец" }));
    expect(picked).toEqual(["u1"]);
  });
});

describe("форматы KZ (7.7)", () => {
  it("суммы: целые тенге, неразрывный пробел, знак после", () => {
    expect(formatMoney(2_400_000)).toBe("24\u00a0000\u00a0₸");
    expect(formatMoney(-3_000_000)).toBe("−30\u00a0000\u00a0₸");
    expect(formatMoney(150, true)).toBe("+1,50\u00a0₸");
    expect(formatMoney(750_050)).toBe("7\u00a0500,50\u00a0₸");
    expect(formatMoney(0)).toBe("0\u00a0₸");
    expect(parseMoney("24 000")).toBe(2_400_000);
    expect(parseMoney("12000,50 ₸")).toBe(1_200_050);
    expect(parseMoney("abc")).toBeNull();
  });

  it("количество со склонением и даты", () => {
    const pair: [string, string, string] = ["пара", "пары", "пар"];
    expect(formatQty(1, pair)).toBe("1\u00a0пара");
    expect(formatQty(3, pair)).toBe("3\u00a0пары");
    expect(formatQty(12, pair)).toBe("12\u00a0пар");
    expect(formatQty(40, pair)).toBe("40\u00a0пар");
    expect(formatDate("2026-12-02")).toBe("02.12.2026");
    expect(formatPercentBp(10_000)).toBe("100\u00a0%");
    expect(formatPercentBp(3_333)).toBe("33,3\u00a0%");
  });
});

describe("EAN-13 (10.4)", () => {
  it("контрольная цифра и 95 модулей", () => {
    expect(ean13CheckDigit("200000001234")).toBe(6);
    const bits = ean13Modules("4006381333931");
    expect(bits?.length).toBe(95);
    expect(bits?.startsWith("101")).toBe(true);
    expect(bits?.slice(45, 50)).toBe("01010");
    expect(ean13Modules("4006381333932")).toBeNull();
  });

  it("неверный код выводится текстом", () => {
    render(<Ean13 code="L12345" />);
    expect(screen.getByText("L12345")).toBeTruthy();
    render(<Ean13 code="2000000012346" />);
    expect(screen.getByRole("img", { name: "Штрихкод 2000000012346" })).toBeTruthy();
  });
});
