import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ConfirmDialog, ConfirmPeopleContext } from "./confirm";
import { setPinFree } from "./pin";
import { PickList } from "./picklist";
import { ColumnsMenu, FilterChips, FilterPanel, FoundLine, ListToolbar, PlusButton } from "./list";
import { DataTable, flexTableMin, type Column } from "./table";
import { ExcelSheet, PrintExportDialog, SheetPages, sheetOrientation, type PrintChoice } from "./share";
import { TopBar } from "./frame";
import { NotifyBanner, NotifyLevel, NotifyRow, type NotifyItem } from "./notify";
import { buildXlsx, buildXlsxBook, cellText, tableSheet } from "./xlsx";
import { formatPhone, phoneError, phoneText } from "./format";
import { code128Modules } from "./barcode";
import { PhotoViewer } from "./sizes";
import { AppFrame } from "./frame";
import { FormPanel } from "./panel";
import { osNotifyAllowed } from "./native";
import { SettingSwitch } from "./setting-lines";

type Row = { id: string; no: string };
const rows: Row[] = [
  { id: "1", no: "№ 13" },
  { id: "2", no: "№ 12" },
];
const cols: Column<Row>[] = [{ key: "no", title: "№", render: (r) => r.no }];

describe("строка инструментов списка (макет ReceiptList)", () => {
  it("воронка показывает число фильтров и открывает панель", () => {
    const toggle = vi.fn();
    render(<ListToolbar search="" onSearch={() => {}} placeholder="Поиск" filterCount={2} filtersOpen={false} onToggleFilters={toggle} columns={null} onShare={() => {}} />);
    const btn = screen.getByRole("button", { name: "Фильтры" });
    expect(btn.textContent).toBe("2");
    fireEvent.click(btn);
    expect(toggle).toHaveBeenCalled();
  });

  it("«+» с одним способом — сразу действие, с несколькими — меню", () => {
    const one = vi.fn();
    const { unmount } = render(<PlusButton label="Новое списание" items={[{ label: "Новое списание", onClick: one }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Новое списание" }));
    expect(one).toHaveBeenCalled();
    unmount();
    const excel = vi.fn();
    render(
      <PlusButton
        label="Новая приёмка"
        items={[
          { label: "Новая приёмка", onClick: () => {} },
          { label: "Из Excel", onClick: excel },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Новая приёмка" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Из Excel" }));
    expect(excel).toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("таблетка фильтра снимается крестиком", () => {
    const off = vi.fn();
    render(<FilterChips chips={[{ key: "p", label: "Ноябрь 2026", onRemove: off }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Убрать фильтр «Ноябрь 2026»" }));
    expect(off).toHaveBeenCalled();
  });

  it("«Найдено» с итогами и «Выбрано»", () => {
    render(<FoundLine count="6 приёмок" rest={["64 пары", "сумма закупа 1 051 000 ₸"]} selected={["1", "10 пар"]} />);
    expect(screen.getByRole("status").textContent).toBe("Найдено: 6 приёмок · 64 пары · сумма закупа 1 051 000 ₸");
    expect(screen.getByText("Выбрано: 1 · 10 пар")).toBeTruthy();
  });

  it("421: «·» — в конце части, а не в начале перенесённой строки", () => {
    const { container } = render(<FoundLine count="3 чека" rest={["6 пар", "на 90 000 ₸"]} />);
    const parts = [...container.querySelectorAll(".uk-found__part")].map((p) => (p.textContent ?? "").trim());
    expect(parts).toEqual(["Найдено: 3 чека ·", "6 пар ·", "на 90 000 ₸"]);
  });

  it("меню ⚙: «Строк на странице» и «Вернуть исходный вид» закреплены под перечнем", () => {
    const reset = vi.fn();
    const many = Array.from({ length: 15 }, (_, i) => ({ key: `c${i}`, title: `Столбец ${i}` }));
    render(<ColumnsMenu columns={many} order={many.map((c) => c.key)} hidden={[]} perPage={50} onChange={() => {}} onReset={reset} />);
    fireEvent.click(screen.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }));
    const menu = screen.getByRole("dialog", { name: "Столбцы" });
    expect(menu.querySelectorAll(".uk-cols__list .uk-cols__row").length).toBe(15);
    const foot = menu.querySelector(".uk-cols__foot");
    expect(foot?.contains(screen.getByRole("radio", { name: "50" }))).toBe(true);
    const back = screen.getByRole("button", { name: "Вернуть исходный вид" });
    expect(foot?.contains(back)).toBe(true);
    fireEvent.click(back);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("панель фильтров закрывается по Esc (ТЗ 8.8)", () => {
    const close = vi.fn();
    render(
      <FilterPanel onReset={() => {}} onShow={() => {}} showLabel="Показать" onClose={close}>
        <span>поля</span>
      </FilterPanel>,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("меню столбцов: первый столбец не скрывается, остальные скрываются", () => {
    const change = vi.fn();
    render(
      <ColumnsMenu
        columns={[
          { key: "no", title: "№", locked: true },
          { key: "d", title: "Дата" },
        ]}
        order={["no", "d"]}
        hidden={[]}
        perPage={50}
        onChange={change}
        onReset={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }));
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes[0].disabled).toBe(true);
    fireEvent.click(boxes[1]);
    expect(change).toHaveBeenCalledWith({ order: ["no", "d"], hidden: ["d"], perPage: 50 });
    fireEvent.click(screen.getByRole("radio", { name: "100" }));
    expect(change).toHaveBeenLastCalledWith({ order: ["no", "d"], hidden: [], perPage: 100 });
  });

  it("меню ⚙ — в body поверх страницы (не внутри карточки с таблицей), закрывается по Esc и щелчку мимо", () => {
    const { container } = render(
      <div className="uk-ds">
        <ColumnsMenu columns={[{ key: "no", title: "№", locked: true }]} order={["no"]} hidden={[]} onChange={() => {}} onReset={() => {}} />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }));
    const menu = screen.getByRole("dialog", { name: "Столбцы" });
    expect(container.contains(menu)).toBe(false);
    expect(menu.parentElement).toBe(document.body);
    expect(menu.style.position).toBe("fixed");
    fireEvent.mouseDown(menu);
    expect(screen.queryByRole("dialog", { name: "Столбцы" })).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Столбцы" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("dialog", { name: "Столбцы" })).toBeNull();
  });
});

describe("таблица (макеты списков)", () => {
  it("вся строка — ссылка, в конце «›»", () => {
    const { container } = render(<DataTable caption="Приёмки" columns={cols} rows={rows} rowKey={(r) => r.id} rowHref={(r) => `#/receipts/${r.id}`} rowLabel={(r) => `Приёмка ${r.no}`} />);
    expect(screen.getByRole("link", { name: "Приёмка № 13" }).getAttribute("href")).toBe("#/receipts/1");
    expect(container.querySelectorAll("td.uk-table__chev").length).toBe(2);
  });

  it("строка нажимается по любой ячейке, а не только по названию; флажок выбора строку не открывает", () => {
    type R2 = { id: string; no: string; sum: string };
    const two: Column<R2>[] = [
      { key: "no", title: "№", render: (r) => r.no },
      { key: "sum", title: "Сумма", render: (r) => r.sum },
    ];
    const click = vi.fn();
    const sel = vi.fn();
    render(<DataTable caption="Приёмки" columns={two} rows={[{ id: "1", no: "№ 13", sum: "48 000 ₸" }]} rowKey={(r) => r.id} onRowClick={click} selected={new Set()} onSelect={sel} />);
    fireEvent.click(screen.getByText("48 000 ₸"));
    expect(click).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("checkbox", { name: "Выбрать строку" }));
    expect(click).toHaveBeenCalledTimes(1);
    expect(sel).toHaveBeenCalled();
    window.location.hash = "";
    render(<DataTable caption="Списания" columns={two} rows={[{ id: "7", no: "№ 7", sum: "12 000 ₸" }]} rowKey={(r) => r.id} rowHref={(r) => `#/stock/writeoffs/${r.id}`} />);
    fireEvent.click(screen.getByText("12 000 ₸"));
    expect(window.location.hash).toBe("#/stock/writeoffs/7");
  });

  it("↑ ↓ переходят по строкам списка, Enter открывает строку (ТЗ 8.8)", () => {
    render(<DataTable caption="Приёмки" columns={cols} rows={rows} rowKey={(r) => r.id} rowHref={(r) => `#/receipts/${r.id}`} rowLabel={(r) => `Приёмка ${r.no}`} />);
    const first = screen.getByRole("link", { name: "Приёмка № 13" });
    const second = screen.getByRole("link", { name: "Приёмка № 12" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "ArrowUp" });
    expect(document.activeElement).toBe(first);
  });

  it("«выбрать все» выбирает и снимает выбор", () => {
    const sel = vi.fn();
    const { rerender } = render(<DataTable caption="Приёмки" columns={cols} rows={rows} rowKey={(r) => r.id} selected={new Set()} onSelect={sel} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Выбрать все строки на странице" }));
    expect([...sel.mock.calls[0][0]]).toEqual(["1", "2"]);
    rerender(<DataTable caption="Приёмки" columns={cols} rows={rows} rowKey={(r) => r.id} selected={new Set(["1", "2"])} onSelect={sel} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Выбрать все строки на странице" }));
    expect([...sel.mock.calls[1][0]]).toEqual([]);
  });

  it("378: наименьшая ширина таблицы оставляет «Товару» 160 px, остальное прокручивается", () => {
    const flex: Column<Row>[] = [
      { key: "no", title: "Товар", flex: true, render: (r) => r.no },
      { key: "id", title: "Цена", width: 100, render: (r) => r.id },
    ];
    expect(flexTableMin(flex, false, false, 0)).toBe(260);
    expect(flexTableMin(flex, false, false)).toBe(308);
    expect(flexTableMin(flex, true, false)).toBe(352);
  });

  it("скрытые столбцы не выводятся, порядок — как задан", () => {
    const two: Column<Row>[] = [...cols, { key: "id", title: "Код", render: (r) => r.id }];
    render(<DataTable caption="Т" columns={two} rows={rows} rowKey={(r) => r.id} order={["id", "no"]} hidden={["no"]} />);
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Код"]);
  });
});

describe("окно подтверждения (макеты WriteoffDoc, ReceiptDone)", () => {
  it("без 4 цифр PIN не отправляет; с PIN — отправляет", async () => {
    const ok = vi.fn().mockResolvedValue(undefined);
    render(<ConfirmDialog variant="pin" title="Провести списание" okLabel="Подтвердить" danger={false} onConfirm={ok} onClose={() => {}} />);
    // Кнопки действия нет: подтверждает четвёртая цифра (ADR-0118). Enter раньше неё называет ошибку.
    expect(screen.queryByRole("button", { name: "Подтвердить" })).toBeNull();
    fireEvent.submit(screen.getByRole("dialog"));
    expect(ok).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("PIN");
    fireEvent.change(screen.getByLabelText("PIN-код"), { target: { value: "12a34" } });
    await waitFor(() => expect(ok).toHaveBeenCalledWith({ by: "pin", pin: "1234", user_id: null }, ""));
  });

  it("Enter сразу после четвёртой цифры не подтверждает второй раз", async () => {
    const ok = vi.fn(() => new Promise<void>(() => {}));
    render(<ConfirmDialog title="Внесение" okLabel="Провести" onConfirm={ok} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("PIN-код"), { target: { value: "1234" } });
    fireEvent.submit(screen.getByRole("dialog"));
    fireEvent.submit(screen.getByRole("dialog"));
    await new Promise((r) => setTimeout(r, 150));
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it("«Проверка без PIN-кодов»: окно то же, поля PIN-кода нет, причина по-прежнему обязательна (ADR-0079)", async () => {
    const ok = vi.fn().mockResolvedValue(undefined);
    setPinFree(true);
    try {
      render(<ConfirmDialog title="Отменить проведение?" okLabel="Отменить проведение" reasonLabel="Причина" onConfirm={ok} onClose={() => {}} />);
      expect(screen.queryByLabelText("PIN-код")).toBeNull();
      expect(screen.getByText("Проверка без PIN-кодов: вводить код не нужно")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Отменить проведение" }));
      expect(ok).not.toHaveBeenCalled();
      expect(screen.getByRole("alert").textContent).toBe("Укажите причину");
      fireEvent.change(screen.getByLabelText("Причина"), { target: { value: "Ошибка в цене" } });
      fireEvent.click(screen.getByRole("button", { name: "Отменить проведение" }));
      await Promise.resolve();
      expect(ok).toHaveBeenCalledWith({ by: "pin", pin: "0000", user_id: null }, "Ошибка в цене");
    } finally {
      setPinFree(false);
    }
  });

  it("курсор — в окне, а не в поле под ним: в PIN-коде, а без PIN-кодов на самом окне (замечание 523)", () => {
    const under = document.body.appendChild(document.createElement("input"));
    const show = () => render(<ConfirmDialog title="Вернуть?" okLabel="Вернуть" onConfirm={vi.fn()} onClose={() => {}} />);
    try {
      under.focus();
      const { unmount } = show();
      expect(document.activeElement).toBe(screen.getByLabelText("PIN-код"));
      unmount();
      setPinFree(true);
      under.focus();
      show();
      expect(document.activeElement).toBe(screen.getByRole("dialog"));
    } finally {
      setPinFree(false);
      under.remove();
    }
  });

  it("Enter на самом окне подтверждает; удаление без PIN-кода — только кнопкой", () => {
    const ok = vi.fn().mockResolvedValue(undefined);
    const { unmount } = render(<ConfirmDialog title="Сохранить?" okLabel="Сохранить" danger={false} pin={false} onConfirm={ok} onClose={() => {}} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Enter" });
    expect(ok).toHaveBeenCalledTimes(1);
    unmount();
    render(<ConfirmDialog title="Удалить?" okLabel="Удалить" pin={false} onConfirm={ok} onClose={() => {}} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Enter" });
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it("выбор сотрудника на месте ещё до загрузки списка — окно не прыгает (замечания 104, 470)", () => {
    const me = { id: "u1", label: "Дарья — Владелец" };
    const other = { id: "u2", label: "Татьяна — Продавец" };
    const dialog = (people: { id: string; label: string }[], loading: boolean) => (
      <ConfirmPeopleContext.Provider value={{ people, loading, me: "u1", refresh: () => {} }}>
        <ConfirmDialog anyone title="Отвязать этот компьютер?" okLabel="Отвязать" onConfirm={vi.fn()} onClose={() => {}} />
      </ConfirmPeopleContext.Provider>
    );
    const { rerender } = render(dialog([me], true));
    expect(screen.getByLabelText("Сотрудник").textContent).toContain("Дарья");
    rerender(dialog([me, other], false));
    expect(screen.getByLabelText("Сотрудник").textContent).toContain("Дарья");
    // В магазине один сотрудник — выбирать не из кого.
    rerender(dialog([me], false));
    expect(screen.queryByLabelText("Сотрудник")).toBeNull();
  });

  it("подтверждают только те, у кого есть право: вошедший без него — сразу выбран тот, кому можно (замечание 617)", async () => {
    const people = [
      { id: "u1", label: "Татьяна — Продавец", rights: ["pos.sell"] },
      { id: "u2", label: "Марина — Управляющий", rights: ["pos.sell", "pos.cash_in_out"] },
    ];
    const ok = vi.fn().mockResolvedValue(undefined);
    render(
      <ConfirmPeopleContext.Provider value={{ people, me: "u1", refresh: () => {} }}>
        <ConfirmDialog anyone right="pos.cash_in_out" title="Внесение" okLabel="Провести" onConfirm={ok} onClose={() => {}} />
      </ConfirmPeopleContext.Provider>,
    );
    const who = screen.getByRole("button", { name: "Сотрудник" });
    expect(who.textContent).toContain("Марина");
    fireEvent.click(who);
    expect(screen.queryByRole("option", { name: /Татьяна/ })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: /Марина/ }));
    fireEvent.change(screen.getByLabelText("PIN-код"), { target: { value: "1234" } });
    await waitFor(() => expect(ok).toHaveBeenCalledWith({ by: "pin", pin: "1234", user_id: "u2" }, ""));
  });

  it("снять со смены: подтверждает сам сотрудник, он выбран сразу, или тот, у кого есть право (замечание 900)", () => {
    const people = [
      { id: "u1", label: "Татьяна — Продавец", rights: ["pos.sell"] },
      { id: "u2", label: "Дана — Продавец", rights: ["pos.sell"] },
      { id: "u3", label: "Марина — Управляющий", rights: ["pos.sell", "pos.shift.staff_end"] },
    ];
    render(
      <ConfirmPeopleContext.Provider value={{ people, me: "u1", refresh: () => {} }}>
        <ConfirmDialog anyone right="pos.shift.staff_end" self="u2" title="Закончить смену" okLabel="Закончить" onConfirm={vi.fn()} onClose={() => {}} />
      </ConfirmPeopleContext.Provider>,
    );
    const who = screen.getByRole("button", { name: "Сотрудник" });
    expect(who.textContent).toContain("Дана");
    fireEvent.click(who);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Дана — Продавец", "Марина — Управляющий"]);
  });

  it("подпись «Выберите» — не пункт списка причин (замечание 616)", () => {
    render(<ConfirmDialog title="Отменить?" okLabel="Да" reasonLabel="Причина" reasons={["ошибка в цене"]} onConfirm={vi.fn()} onClose={() => {}} />);
    const box = screen.getByRole("button", { name: "Причина" });
    expect(box.textContent).toContain("Выберите");
    fireEvent.click(box);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Ошибка в цене", "Другое"]);
  });

  it("ошибка сервера остаётся в окне", async () => {
    const fail = vi.fn().mockRejectedValue(new Error("Неверный PIN-код"));
    render(<ConfirmDialog title="Отменить проведение приёмки?" okLabel="Отменить проведение" onConfirm={fail} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("PIN-код"), { target: { value: "1234" } });
    expect(await screen.findByText("Неверный PIN-код")).toBeTruthy();
  });

  it("причина из справочника: без выбора — «Выберите причину», «Другое» — своими словами", async () => {
    const ok = vi.fn().mockResolvedValue(undefined);
    render(<ConfirmDialog title="Отменить проведение приёмки?" okLabel="Отменить проведение" reasonLabel="Причина отмены" reasons={["ошибка в цене"]} onConfirm={ok} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("PIN-код"), { target: { value: "1234" } });
    const go = () => fireEvent.click(screen.getByRole("button", { name: "Отменить проведение" }));
    go();
    expect(screen.getByRole("alert").textContent).toBe("Выберите причину");
    fireEvent.click(screen.getByRole("button", { name: "Причина отмены" }));
    fireEvent.click(screen.getByRole("option", { name: "Другое" }));
    go();
    expect(screen.getByRole("alert").textContent).toBe("Напишите причину");
    fireEvent.change(screen.getByLabelText("Причина своими словами"), { target: { value: "  пересорт " } });
    go();
    await Promise.resolve();
    expect(ok).toHaveBeenCalledWith({ by: "pin", pin: "1234", user_id: null }, "пересорт");
  });

  it("бейдж подтверждает сканом, хотя курсор стоит в поле PIN-кода; быстро набранный PIN-код — не бейдж (447)", async () => {
    const ok = vi.fn().mockResolvedValue(undefined);
    render(<ConfirmDialog title="Провести" okLabel="Провести" onConfirm={ok} onClose={() => {}} />);
    const field = screen.getByLabelText("PIN-код");
    expect(document.activeElement).toBe(field);
    const type = (code: string) => [...code, "Enter"].forEach((key) => fireEvent.keyDown(field, { key }));
    type("4821");
    expect(ok).not.toHaveBeenCalled();
    type("B7K2M9Q4X1A3");
    await vi.waitFor(() => expect(ok).toHaveBeenCalledWith({ by: "badge", code: "B7K2M9Q4X1A3" }, ""));
  });

  it("щелчок мимо: окно с PIN-кодом или причиной остаётся, простой вопрос закрывается (444)", () => {
    const miss = () => {
      const bg = screen.getByRole("dialog").parentElement as HTMLElement;
      fireEvent.mouseDown(bg);
      fireEvent.click(bg);
    };
    for (const [props, closed] of [
      [{ variant: "pin" as const }, 0],
      [{ pin: false, reasonLabel: "Причина" }, 0],
      [{ pin: false }, 1],
      [{ blocked: "Товар уже продан" }, 1],
    ] as const) {
      const close = vi.fn();
      const { unmount } = render(<ConfirmDialog title="Окно" okLabel="Да" onConfirm={vi.fn()} onClose={close} {...props} />);
      miss();
      expect(close).toHaveBeenCalledTimes(closed);
      if (!closed) {
        fireEvent.keyDown(window, { key: "Escape" });
        expect(close).toHaveBeenCalledTimes(1);
      }
      unmount();
    }
  });

  it("действие невозможно — причина и одна кнопка «Закрыть», без PIN", () => {
    const close = vi.fn();
    render(<ConfirmDialog title="Отменить проведение приёмки?" okLabel="Отменить проведение" reasons={[]} blocked="Товар уже продан" onConfirm={vi.fn()} onClose={close} />);
    expect(screen.getByRole("alert").textContent).toBe("Товар уже продан");
    expect(screen.queryByLabelText("PIN-код")).toBeNull();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Закрыть"]);
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    expect(close).toHaveBeenCalled();
  });
});

describe("окно «Печать и экспорт» (ADR-0049)", () => {
  const book = [tableSheet({ name: "Приёмка", header: ["№"], rows: [["№ 13"]] }), tableSheet({ name: "История изменений", header: ["Действие"], rows: [["Проведение"]] })];
  const preview = (c: PrintChoice) =>
    c.file === "xlsx" ? (
      <ExcelSheet sheets={book} />
    ) : (
      <SheetPages
        preview
        docs={[{ title: "Приёмки", subtitle: "Весь список", head: ["№"], rows: [["№ 13"]], signatures: true }]}
        settings={{ orientation: "portrait", margins: "normal", logo: true, signatures: true }}
        storeName="Магазин"
        storeLine="г. Астана"
        date="24.11.2026"
      />
    );
  const open = (p: Partial<Parameters<typeof PrintExportDialog>[0]> = {}) => {
    const done = vi.fn();
    const close = vi.fn();
    render(
      <PrintExportDialog
        title="Приёмка № 13"
        subtitle="20.11.2026"
        forms={[
          { key: "form", title: "Приёмка", kind: "sheet" },
          { key: "z1", title: "Приходный ордер (З-1)", kind: "sheet" },
          { key: "labels", title: "Этикетки товаров", kind: "labels" },
        ]}
        parts={[{ key: "hist", label: "История изменений" }]}
        preview={preview}
        onDone={done}
        onClose={close}
        {...p}
      />,
    );
    return { done, close };
  };

  it("329: главная кнопка называется как «Вывод»; «Формат» — только у файла; печать — всегда лист", () => {
    const { done } = open();
    expect(screen.queryByRole("radiogroup", { name: "Формат" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Печать" }));
    expect(done.mock.calls[0][0]).toEqual({ output: "print", file: "pdf", form: "form", parts: [] });
    fireEvent.click(screen.getByRole("radio", { name: "Сохранить" }));
    fireEvent.click(screen.getByRole("radio", { name: "Excel" }));
    expect(screen.queryByRole("button", { name: "Печать" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(done.mock.calls[1][0]).toMatchObject({ output: "save", file: "xlsx" });
    fireEvent.click(screen.getByRole("radio", { name: "Печать" }));
    fireEvent.click(screen.getByRole("button", { name: "Печать" }));
    expect(done.mock.calls[2][0]).toMatchObject({ output: "print", file: "pdf" });
  });

  it("форма — одна из списка; у этикеток нет «Формата» и «Добавить»", () => {
    const { done } = open();
    fireEvent.click(screen.getByRole("radio", { name: "Сохранить" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "История изменений" }));
    fireEvent.click(screen.getByRole("radio", { name: "Приходный ордер (З-1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(done.mock.calls[0][0]).toMatchObject({ form: "z1", parts: ["hist"] });
    fireEvent.click(screen.getByRole("radio", { name: "Этикетки товаров" }));
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Формат" })).toBeNull();
  });

  it("недоступная форма не выбирается и объясняет почему; начальная форма — заданная", () => {
    open({ initialForm: "labels", forms: [{ key: "form", title: "Приёмка", kind: "sheet", disabled: "Нет строк" }, { key: "labels", title: "Этикетки товаров", kind: "labels" }] });
    expect((screen.getByRole("radio", { name: "Приёмка" }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Нет строк")).toBeTruthy();
    expect((screen.getByRole("radio", { name: "Этикетки товаров" }) as HTMLInputElement).checked).toBe(true);
  });

  it("закреплённая часть карточки всегда в составе; Esc закрывает; крестика нет", () => {
    const { done, close } = open({ parts: [{ key: "card", label: "Карточка — основные данные", locked: true }], partsLabel: "Части" });
    expect((screen.getByRole("checkbox", { name: "Карточка — основные данные" }) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Печать" }));
    expect(done.mock.calls[0][0].parts).toEqual(["card"]);
    expect(screen.queryByRole("button", { name: "Закрыть" })).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(close).toHaveBeenCalled();
  });

  it("предпросмотр Excel: буквы столбцов, номера строк, вкладка на каждую часть", () => {
    render(<ExcelSheet sheets={book} />);
    expect(screen.getByRole("columnheader", { name: "A" })).toBeTruthy();
    expect(screen.getByText("№ 13")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "История изменений" }));
    expect(screen.getByText("Проведение")).toBeTruthy();
    expect(screen.queryByText("№ 13")).toBeNull();
  });

  it("ориентация — по числу столбцов: до 7 — книжная", () => {
    expect(sheetOrientation(7)).toBe("portrait");
    expect(sheetOrientation(8)).toBe("landscape");
  });
});

describe("верхняя полоса (макет TopBar)", () => {
  it("путь: последняя часть — текущая страница; меню магазина открывается и закрывается по Esc", () => {
    render(
      <TopBar
        crumbs={[{ label: "Склад", href: "#/stock" }, { label: "Приёмка № 13" }]}
        onToggleMenu={() => {}}
        onBack={() => {}}
        onForward={() => {}}
        userName="Михаил"
        userLine="Владелец"
        menu={[{ label: "Сменить сотрудника" }, { label: "Другие магазины — позже", later: true }]}
      />,
    );
    expect(screen.getByRole("link", { name: "Склад" })).toBeTruthy();
    expect(screen.getByText("Приёмка № 13").getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "Михаил" }));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Сменить сотрудника"]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("уведомления (замечания 398, 400, 401)", () => {
  const item: NotifyItem = { id: "1", section: "pos", level: "warning", title: "Возврат", sub: "", time: "18.12, 16:00", group: "Ранее", unread: true, opens: true };
  it("«›» — только когда есть что открыть; нажимается любая строка", () => {
    const open = vi.fn();
    const { rerender } = render(<NotifyRow item={item} onOpen={open} />);
    expect(screen.getByRole("button").textContent).toContain("›");
    rerender(<NotifyRow item={{ ...item, opens: false }} onOpen={open} />);
    expect(screen.getByRole("button").textContent).not.toContain("›");
    fireEvent.click(screen.getByRole("button"));
    expect(open).toHaveBeenCalledTimes(1);
  });
  it("плашка показывает время события", () => {
    render(<NotifyBanner item={item} more={0} onOpen={() => {}} onMore={() => {}} onClose={() => {}} />);
    expect(screen.getByRole("status").textContent).toContain("18.12, 16:00");
  });
  it("метка уровня одна: «Ошибка» — красная, «Предупреждение» — жёлтая, «Информация» — серая", () => {
    for (const [level, text, kind] of [["error", "Ошибка", "danger"], ["warning", "Предупреждение", "warn"], ["info", "Информация", "mute"]]) {
      const { unmount } = render(<NotifyLevel level={level} />);
      expect(screen.getByText(text).className).toBe(`uk-pill uk-pill--${kind}`);
      unmount();
    }
  });
});

describe("выгрузка в Excel (ТЗ 10.5)", () => {
  it("книга .xlsx — ZIP с листом, строкой заголовка, названиями столбцов и числами", () => {
    const bytes = buildXlsx("Приёмки", ["№", "Сумма"], [["№ 1", 60000], [null, 1.5]], "Приёмки · Весь список");
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("xl/worksheets/sheet1.xml");
    expect(text).toContain('<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Приёмки · Весь список</t></is></c>');
    expect(text).toContain('<c r="B3"><v>60000</v></c>');
    expect(text).toContain('name="Приёмки"');
  });

  it("суммы — числами с форматом ₸ и строка «Итого» (замечание 20 к b1.3)", () => {
    const text = new TextDecoder().decode(buildXlsx("Приёмки", ["№", "Сумма закупа"], [["№ 1", "7\u00a0500,50\u00a0₸"], ["№ 2", "−1\u00a0000\u00a0₸"]]));
    expect(text).toContain('<c r="B2" s="2"><v>7500.5</v></c>');
    expect(text).toContain('<c r="B3" s="2"><v>-1000</v></c>');
    expect(text).toContain("Итого");
    expect(text).toContain('<c r="B4" s="6"><f>SUM(B2:B3)</f><v>6500.5</v></c>');
  });

  const xmlOf = (sheet: Parameters<typeof tableSheet>[0]) => new TextDecoder().decode(buildXlsxBook([tableSheet(sheet)]));

  it("даты и проценты — числами со своим форматом, шапка закреплена", () => {
    const text = xmlOf({ name: "Смены", header: ["Дата", "Открыта", "Наценка"], rows: [["24.11.2026", "24.11.2026, 12:00", "25 %"]] });
    expect(text).toContain('<c r="A2" s="3"><v>46350</v></c>');
    expect(text).toContain('<c r="B2" s="4"><v>46350.5</v></c>');
    expect(text).toContain('<c r="C2" s="5"><v>25</v></c>');
    expect(text).toContain('<pane ySplit="1" topLeftCell="A2"');
  });

  it("черновики в «Итого» не входят; артикул остаётся текстом", () => {
    const sheet = tableSheet({
      name: "Приёмки",
      title: "Приёмки",
      header: ["№", "Сумма закупа"],
      rows: [
        ["№ 1", "100 ₸"],
        ["Черновик", "900 ₸"],
        ["№ 3", "20 ₸"],
      ],
      total: ["Итого", "120 ₸"],
      counted: [true, false, true],
    });
    const text = new TextDecoder().decode(buildXlsxBook([sheet]));
    expect(text).toContain("<f>SUM(B3,B5)</f><v>120</v>");
    expect(cellText(sheet.rows[3][1])).toMatch(/^120\s₸$/);
    expect(xmlOf({ name: "Товары", header: ["Артикул"], rows: [["00123"]] })).toContain('<t xml:space="preserve">00123</t>');
  });

  it("листы с одинаковыми и запрещёнными именами получают разные допустимые имена", () => {
    const s = (name: string) => ({ name, header: ["№"], rows: [] });
    const text = new TextDecoder().decode(buildXlsxBook([s("Приёмка 1/2"), s("Приёмка 1/2")]));
    expect(text).toContain('name="Приёмка 1 2"');
    expect(text).toContain('name="Приёмка 1 2 2"');
  });

  it("фото — снимком в первом столбце своей строки", () => {
    const text = new TextDecoder().decode(buildXlsxBook([{ name: "Фото", header: ["Фото", "Товар"], rows: [[null, "Ботинки"]], images: [{ row: 0, jpeg: new Uint8Array([1, 2]), src: "" }] }]));
    expect(text).toContain("xl/media/image1_1.jpeg");
    expect(text).toContain("<xdr:row>1</xdr:row>");
  });
});

describe("телефон для показа", () => {
  it("номер Казахстана — группами, другой — как есть", () => {
    expect(formatPhone("+77011112233")).toBe("+7 701 111 22 33");
    expect(formatPhone("+7 701 111 22 33")).toBe("+7 701 111 22 33");
    expect(formatPhone("+996555123456")).toBe("+996555123456");
    expect(formatPhone(null)).toBe("");
  });
  it("маска при наборе и ошибка у поля (замечание 6 к b1.3)", () => {
    expect(phoneText("8701")).toBe("+7 701");
    expect(phoneText("87011112233")).toBe("+7 701 111 22 33");
    expect(phoneText("701111")).toBe("+7 701 111");
    // Набор по одной цифре: «7», «70», «701» — номер, а не код страны.
    let typed = "";
    for (const c of "7011112233") typed = phoneText(typed + c);
    expect(typed).toBe("+7 701 111 22 33");
    typed = "";
    for (const c of "87011112233") typed = phoneText(typed + c);
    expect(typed).toBe("+7 701 111 22 33");
    expect(phoneText("+7701111223")).toBe("+7 701 111 22 3");
    expect(phoneText("+996555")).toBe("+996555");
    expect(phoneError("+7 701 111 22 3")).toBe("Номер неполный: +7 и 10 цифр");
    expect(phoneError("+7701111223344")).toBe("Лишние цифры: +7 и 10 цифр");
    expect(phoneError("+7 701 111 22 33")).toBeNull();
    expect(phoneError("")).toBeNull();
  });
});

describe("Code128 (метка места)", () => {
  it("старт B, символы, контрольный, стоп: 11 модулей на символ, стоп — 13; начинается и кончается полосой", () => {
    const m = code128Modules("LA1");
    expect(m).not.toBeNull();
    expect(m?.length).toBe(11 * 5 + 13);
    expect(m?.[0]).toBe(true);
    expect(m?.[m.length - 1]).toBe(true);
    expect(code128Modules("Место")).toBeNull();
  });
});

describe("фото крупно (ADR-0020)", () => {
  it("«1 из 3», стрелки по кругу, Esc закрывает", () => {
    const close = vi.fn();
    render(<PhotoViewer urls={["a", "b", "c"]} title="Фото брака" onClose={close} />);
    expect(screen.getByRole("dialog", { name: "Фото брака" }).textContent).toContain("1 из 3");
    fireEvent.click(screen.getByRole("button", { name: "Предыдущее фото" }));
    expect(screen.getByRole("dialog").textContent).toContain("3 из 3");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByRole("dialog").textContent).toContain("1 из 3");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(close).toHaveBeenCalled();
  });

  it("одно фото — без стрелок и счётчика", () => {
    render(<PhotoViewer urls={["a"]} title="Фото брака" onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: "Следующее фото" })).toBeNull();
    expect(screen.getByRole("dialog").textContent).not.toContain("из");
  });
});

describe("коды у поля (замечание 8 к b1.4) — как на сервере", () => {
  it("штрихкод и БИН", async () => {
    const { barcodeError, taxIdError, taxIdForm } = await import("./codes");
    expect(barcodeError("4600000000015")).toBeNull();
    expect(barcodeError("2000000000017")).toContain("контрольная цифра");
    expect(barcodeError("abc-1234")).toBeNull();
    expect(barcodeError("абв-1234")).toContain("латинские");
    expect(barcodeError("2001")).toContain("EAN-13");
    // 5-я цифра: у БИН юридического лица — 4 или 5, у ИИН — десяток дня рождения (замечание 590).
    expect([taxIdForm("060240000017"), taxIdForm("060240000018"), taxIdForm("")]).toEqual(["too", null, null]);
    expect(taxIdError("123456789013")).toBeNull();
    expect(taxIdError("123456789012")).toContain("контрольная цифра");
    expect(taxIdError("12345abc")).toBe("БИН или ИИН — 12 цифр");
    expect(taxIdError("000000000000")).toContain("нулей");
  });

  it("115: поиск по штрихкоду с ошибкой — не просто «Ничего не найдено»", async () => {
    const { notFoundText } = await import("./codes");
    expect(notFoundText("4600000000016")).toContain("не сходится контрольная цифра");
    expect(notFoundText("4600000000015")).toBe("Ничего не найдено");
    expect(notFoundText("ботинки", "Ничего не найдено на складе")).toBe("Ничего не найдено на складе");
    expect(notFoundText("D-101")).toBe("Ничего не найдено");
  });
});

describe("FormPanel", () => {
  it("только просмотр: щелчок по выбору не делает панель «изменённой» — Esc закрывает без вопроса", () => {
    const close = vi.fn();
    render(
      <FormPanel readOnly title="Товар" onClose={close}>
        <span role="radio" aria-checked="true">
          Брак
        </span>
      </FormPanel>,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Брак" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(close).toHaveBeenCalled();
    expect(screen.queryByText("Изменения не сохранены. Закрыть?")).toBeNull();
  });
  it("изменение: после выбора Esc спрашивает «Изменения не сохранены»", () => {
    const close = vi.fn();
    render(
      <FormPanel title="Изменить" onClose={close} primary={{ label: "Сохранить", onClick: () => undefined }}>
        <span role="radio" aria-checked="false">
          Брак
        </span>
      </FormPanel>,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Брак" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByText(/Изменения не сохранены/)).toBeTruthy();
  });

  // Документ на весь экран (ADR-0088).
  it("страница: просмотр с «Изменить», правка с «Отмена» и «Сохранить», список под ней скрыт", () => {
    const edit = vi.fn();
    const close = vi.fn();
    const cancel = vi.fn();
    const page = (editing: boolean) => (
      <AppFrame topbar={null} sidebar={null}>
        <p>Список мест</p>
        <FormPanel place="page" readOnly={!editing} onEdit={edit} onCancel={editing ? cancel : undefined} title="Место А1" onClose={close} primary={{ label: "Сохранить", onClick: () => undefined }}>
          <input aria-label="Описание" />
        </FormPanel>
      </AppFrame>
    );
    const { rerender } = render(<AppFrame topbar={null} sidebar={null}>{null}</AppFrame>);
    rerender(page(false));
    const form = screen.getByRole("region", { name: "Место А1" });
    expect(form.closest("main")?.hasAttribute("data-covered")).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Сохранить" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
    expect(edit).toHaveBeenCalled();
    rerender(page(true));
    expect(screen.queryByRole("button", { name: "Изменить" })).toBeNull();
    expect(screen.getByRole("button", { name: "Сохранить" })).toBeTruthy();
    // Изменили — Esc спрашивает; «Не сохранять» возвращает к просмотру, а не к списку.
    fireEvent.input(screen.getByRole("textbox", { name: "Описание" }), { target: { value: "у окна" } });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(cancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Не сохранять" }));
    expect(close).not.toHaveBeenCalled();
  });
  it("557: ошибка страницы — в закреплённой шапке, под названием", () => {
    render(
      <FormPanel place="page" title="Новый расход" onClose={() => undefined} error="Месяц закрыт" primary={{ label: "Сохранить", onClick: () => undefined }}>
        <span />
      </FormPanel>,
    );
    expect(screen.getByRole("alert").closest("header")?.contains(screen.getByRole("heading", { name: "Новый расход" }))).toBe(true);
  });
  it("Esc закрывает верхнюю из двух панелей, нижняя остаётся", () => {
    const below = vi.fn();
    const above = vi.fn();
    render(
      <>
        <FormPanel title="Поставщик и дата" place="inline" onClose={below} primary={{ label: "Сохранить", onClick: () => undefined }}>
          <span />
        </FormPanel>
        <FormPanel title="Новый поставщик" place="window" onClose={above} primary={{ label: "Сохранить", onClick: () => undefined }}>
          <span />
        </FormPanel>
      </>,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(above).toHaveBeenCalled();
    expect(below).not.toHaveBeenCalled();
  });
});

describe("набор кнопок (ADR-0036 п. 1, замечание 154)", () => {
  it("семь видов по §8.3 и плитка выбора — других нет", async () => {
    const kit = await import("./index");
    const { BUTTON_KINDS } = kit;
    expect(BUTTON_KINDS.map((k) => k[0])).toEqual(["Главная", "Вторичная", "Опасная", "Текстовая", "Значок", "Сегменты", "Таблетка", "Плитка выбора"]);
    // Старого набора «других видов» больше нет.
    expect("Press" in kit).toBe(false);
  });
});

describe("DocTotals", () => {
  it("109: в документе без строк итогов нет — не «Количество: 0 · Сумма закупа: 0 ₸»", async () => {
    const { DocTotals } = await import("./document");
    const items = [
      { label: "Количество", value: "0" },
      { label: "Сумма закупа", value: "0 ₸" },
    ];
    const { rerender } = render(<DocTotals empty items={items} />);
    expect(screen.queryByRole("region", { name: "Итоги" })).toBeNull();
    rerender(<DocTotals items={[{ label: "Количество", value: "2" }]} />);
    expect(screen.getByRole("region", { name: "Итоги" }).textContent).toBe("Количество: 2");
  });
});

describe("filtersDiffer", () => {
  it("209: порядок полей и пустые значения не делают фильтры «изменёнными»", async () => {
    const { filtersDiffer } = await import("./list");
    expect(filtersDiffer({ a: "", b: "x", c: null }, { b: "x", a: null })).toBe(false);
    expect(filtersDiffer({ from: "01.12.2026", rest: { s: "" } }, { rest: {}, from: "01.12.2026" })).toBe(false);
    expect(filtersDiffer({ status: "posted" }, { status: "" })).toBe(true);
  });
});

describe("список выбора", () => {
  const options: [string, string][] = [
    ["a", "Не подошёл размер"],
    ["b", "Брак"],
    ["c", "Не понравился"],
  ];
  const active = () => document.querySelector(".uk-pick__opt--active")?.textContent ?? null;

  it("519: открыт мышью — курсор на кнопке, стрелка и Enter выбирают", () => {
    const pick = vi.fn();
    render(<PickList label="Причина" value="" options={options} onChange={pick} />);
    const btn = screen.getByRole("button", { name: "Причина" });
    // Как на Mac: щелчок сам курсор на кнопку не ставит.
    fireEvent.click(btn);
    expect(document.activeElement).toBe(btn);
    fireEvent.keyDown(btn, { key: "ArrowDown" });
    expect(active()).toBe("Не подошёл размер");
    fireEvent.keyDown(btn, { key: "Enter" });
    expect(pick).toHaveBeenCalledWith("a");
  });

  it("529: ничего не выбрано — ни один пункт не подсвечен; выбранный и подсказанный — подсвечены", () => {
    const show = (value: string, anchor?: string) => {
      const { unmount } = render(<PickList label="Причина" value={value} anchor={anchor} options={options} onChange={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: "Причина" }));
      const now = active();
      unmount();
      return now;
    };
    expect(show("")).toBeNull();
    expect(show("c")).toBe("Не понравился");
    expect(show("", "b")).toBe("Брак");
  });
});

describe("уведомления, которые запретила система (замечание 640)", () => {
  it("программа узнаёт о запрете, предупреждение — под включённым переключателем", async () => {
    const w = window as unknown as Record<string, unknown>;
    const invoke = vi.fn().mockResolvedValue(false);
    w.__TAURI_INTERNALS__ = { invoke };
    try {
      expect(await osNotifyAllowed()).toBe(false);
      expect(invoke.mock.calls[0][0]).toBe("os_notify_allowed");
    } finally {
      delete w.__TAURI_INTERNALS__;
    }
    expect(await osNotifyAllowed()).toBeNull();
    render(<SettingSwitch name="Системные уведомления" on warning="macOS запретила" onSave={async () => null} />);
    expect(screen.getByRole("status").textContent).toBe("macOS запретила");
  });
});
