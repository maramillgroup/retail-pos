import { fireEvent, render, screen } from "@testing-library/react";
import { DataTable, Pager, nextSort, sortRows, type Column } from "./table";
import { PinPad, pinPush } from "./pin";
import { ScanBuffer } from "./scanner";
import { Select } from "./components";
import { isoToRu, maskRuDate, ruToIso } from "./date";
import { buildXlsx } from "./xlsx";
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

describe("форматы KZ (7.7)", () => {
  it("суммы: целые тенге, неразрывный пробел, знак после", () => {
    expect(formatMoney(2_400_000)).toBe("24\u00a0000\u00a0₸");
    expect(formatMoney(-3_000_000)).toBe("−30\u00a0000\u00a0₸");
    expect(formatMoney(150, true)).toBe("+2\u00a0₸");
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

describe("даты дд.мм.гггг (7.7)", () => {
  it("маска, разбор и обратно", () => {
    expect(maskRuDate("03122026")).toBe("03.12.2026");
    expect(maskRuDate("03.1")).toBe("03.1");
    expect(ruToIso("03.12.2026")).toBe("2026-12-03");
    expect(ruToIso("31.02.2026")).toBeNull();
    expect(ruToIso("3.12.2026")).toBeNull();
    expect(isoToRu("2026-12-03")).toBe("03.12.2026");
    expect(isoToRu(null)).toBe("");
  });
});

describe("выгрузка Excel (10.5)", () => {
  it("книга .xlsx — ZIP с листом, заголовками и числами", () => {
    const bytes = buildXlsx("Приходы", ["№", "Сумма"], [["№ 1", 60000], [null, 1.5]]);
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("xl/worksheets/sheet1.xml");
    expect(text).toContain('<c r="B2"><v>60000</v></c>');
    expect(text).toContain("<t xml:space=\"preserve\">№ 1</t>");
    expect(text).toContain('name="Приходы"');
  });
});
