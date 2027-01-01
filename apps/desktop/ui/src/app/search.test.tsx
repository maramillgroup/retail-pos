import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Me, SearchHit } from "../api/client";
import { useKeptCard, useLinkedRow, useListState } from "./listState";
import { prefs } from "./prefs";
import { findPages, hitRow, keepsRecent, pagesOf, resultSections } from "./searchModel";

const HIT: SearchHit = { kind: "product", id: "p1", sku_id: null, number: null, name: "Сапоги", notes: ["SRCH-77", "Сапоги"], sizes: ["37", "38"], qty: 5, places: ["A1"], amount: 2_400_000, at: null, status: null };
const nbsp = (s?: string) => s?.replace(/\u00a0/g, " ");

describe("общий поиск: строки (ТЗ §9.10)", () => {
  it("товар — размеры в наличии, место и цена; без остатка — «нет в наличии»", () => {
    const r = hitRow(HIT);
    expect([r.title, r.sub, nbsp(r.side), r.href]).toEqual(["Сапоги", "SRCH-77 · Сапоги · в наличии 37, 38 · место A1", "24 000 ₸", "#/stock/products/p1"]);
    expect(hitRow({ ...HIT, qty: 0, sizes: [], places: [] }).sub).toBe("SRCH-77 · Сапоги · нет в наличии");
    expect(hitRow({ ...HIT, sku_id: "s1" }).href).toBe("#/stock/products/p1?sku=s1");
  });

  it("чек, возврат и документ: номер, дата, статус только у непроведённого", () => {
    const empty = { ...HIT, name: "", notes: [], sizes: [], places: [], qty: null };
    const ret = hitRow({ ...empty, kind: "return", id: "c2", number: 5, at: "2026-12-23T10:00:00Z" });
    expect([ret.title, nbsp(ret.side), ret.href]).toEqual(["Возврат № 5‑В", "−24 000 ₸", "#/sales/checks/c2"]);
    const doc = { ...empty, kind: "receipt", id: "d1", number: 13, amount: null, at: "2026-12-02", notes: ["Обувь Опт"] };
    expect(hitRow({ ...doc, status: "posted" })).toMatchObject({ title: "Приёмка № 13", sub: "02.12.2026 · Обувь Опт", href: "#/stock/receipts/d1", pill: undefined });
    expect(hitRow({ ...doc, status: "draft" }).pill?.text).toBe("Черновик");
    expect(hitRow({ ...doc, kind: "inventory", status: "counting" })).toMatchObject({ title: "Инвентаризация № 13", href: "#/stock/inventory/d1", pill: { text: "Идёт счёт" } });
  });

  it("заказ — номер, получатель, статус (замечание 1009)", () => {
    const r = hitRow({ ...HIT, kind: "order", id: "o1", name: "", number: 8, notes: ["Айжан"], at: "2026-12-23T10:00:00Z", status: "new" });
    expect([r.title, nbsp(r.side), r.pill?.text, r.href]).toEqual(["Заказ № 8", "24 000 ₸", "Новый", "#/sales/orders/o1"]);
  });

  it("«Показать все» ведёт в список с запросом; у документов — в список своего вида", () => {
    const [g, d] = resultSections({
      open: false,
      groups: [
        { kind: "products", hits: [HIT], more: [{ list: "products", q: "сапоги 38" }] },
        { kind: "documents", hits: [], more: [{ list: "receipt", q: "" }, { list: "writeoff", q: "3" }] },
      ],
    });
    expect(new URLSearchParams(g.more?.[0].href.split("?")[1]).get("q")).toBe("сапоги 38");
    expect(d.more?.map((m) => [m.label, m.href])).toEqual([
      ["Показать все: Приёмка ›", "#/stock/receipts"],
      ["Показать все: Списание ›", "#/stock/writeoffs?q=3"],
    ]);
  });
});

describe("общий поиск: разделы и настройки — по правам", () => {
  const owner: Pick<Me, "menu" | "permissions"> = {
    menu: [
      { section: "stock", title: "Склад" },
      { section: "partners", title: "Контрагенты" },
      { section: "settings", title: "Настройки" },
    ],
    permissions: ["stock.products.view", "stock.receipt.draft", "settings.company", "settings.roles"],
  };
  const titles = (me: typeof owner, q: string) => findPages(pagesOf(me), q)[0]?.rows.map((r) => r.title) ?? [];

  it("раздел, вкладка, карточка настроек", () => {
    expect(titles(owner, "склад")).toEqual(["Склад"]);
    expect(titles(owner, "постав")).toEqual(["Поставщики"]);
    // ADR-0143: раздел — по названию, поставщики — по новому адресу.
    expect(findPages(pagesOf(owner), "контрагенты")[0]?.rows.map((r) => r.href)).toEqual(["#/partners", "#/settings/customers"]);
    expect(findPages(pagesOf(owner), "постав")[0]?.rows[0].href).toBe("#/partners/suppliers");
    expect(titles(owner, "принтер")).toEqual(["Принтер этикеток", "Чековый принтер", "Печать"]);
    expect(titles(owner, "настройки роли")).toEqual(["Роли и права"]);
    expect(titles(owner, "п")).toEqual([]);
    // 599: строка внутри карточки и другие слова; строка — в пути.
    expect(titles(owner, "роль")).toEqual(["Роли и права", "Конфиденциальность и безопасность"]);
    const row = (q: string) => findPages(pagesOf(owner), q)[0]?.rows.map((r) => [r.title, r.sub?.split(" › ").pop()]);
    expect(row("часы работы")).toEqual([["Магазин", "Часы работы"]]);
    // «Запуск программы» — во «Внешнем виде» (ADR-0112).
    expect(findPages(pagesOf(owner), "запуск программы")[0]?.rows.map((r) => r.href)).toEqual(["#/settings/look"]);
    // Числа и продажи — в «Общих», отвязка — в «Устройствах»; на телефоне «Этого компьютера» нет.
    const hrefs = (q: string, phone = false) => findPages(pagesOf(owner, phone), q)[0]?.rows.map((r) => r.href) ?? [];
    expect(hrefs("числа и округление")[0]).toBe("#/settings/general");
    expect(hrefs("продажи сотрудников")).toEqual(["#/settings/general"]);
    expect(hrefs("этот компьютер")).toEqual(["#/settings/security/devices"]);
    expect(hrefs("этот компьютер", true)).toEqual([]);
    expect(hrefs("устройства магазина")).toEqual([]);
    expect(row("ндс")?.[0]).toEqual(["Организация", "Плательщик НДС"]);
    // «Печать» — тремя частями (ADR-0112 п. 10).
    expect(hrefs("чековый принтер")).toEqual(["#/settings/print"]);
    expect(hrefs("принтер этикеток")).toEqual(["#/settings/print/labels"]);
    expect(hrefs("форма по умолчанию")).toEqual(["#/settings/print/docs"]);
    // 1316: средства проверки находятся, только когда они есть на этом компьютере.
    const all = { ...owner, permissions: [...owner.permissions, "settings.security"] };
    const tools = (q: string, tests: boolean) => findPages(pagesOf(all, false, tests), q)[0]?.rows.map((r) => r.href) ?? [];
    expect(tools("имитация отсутствия связи", true)).toEqual(["#/settings/sync"]);
    expect(tools("проверка без pin", true)).toEqual(["#/settings/security/login"]);
    expect(tools("имитация отсутствия связи", false)).toEqual([]);
  });

  it("без права раздел не находится, личные настройки — у каждого", () => {
    const seller = { menu: [{ section: "stock" as const, title: "Склад" }], permissions: ["stock.products.view"] };
    expect(titles(seller, "поставщики")).toEqual([]);
    expect(titles(seller, "роли")).toEqual([]);
    expect(titles(seller, "принтер")).toEqual([]);
    expect(titles(seller, "запуск программы")).toEqual([]);
    expect(titles(seller, "внешний вид")).toEqual(["Внешний вид"]);
  });

  it("вкладки новых разделов находятся по их правам (ADR-0081)", () => {
    const menu = (["money", "analytics", "staff", "assistant"] as const).map((section) => ({ section, title: { money: "Финансы", analytics: "Аналитика", staff: "Персонал", assistant: "Помощник" }[section] }));
    const all = { menu, permissions: ["money.expenses.manage", "money.profit.view", "analytics.view", "staff.timesheet.view", "ai.tickets.all", "settings.security"] };
    expect(titles(all, "расходы")).toEqual(["Расходы"]);
    // Прежнее название раздела (ADR-0100).
    expect(titles(all, "деньги")).toEqual(["Финансы"]);
    expect(titles(all, "прибыль")).toEqual(["Прибыль"]);
    expect(titles(all, "аналитика размеры")).toEqual(["Размеры"]);
    expect(titles(all, "табель")).toEqual(["Табель и зарплата"]);
    expect(titles(all, "обращения")).toEqual(["Обращения"]);
    expect(titles(all, "автоблок")).toEqual(["Автоблокировка"]);
    expect(titles({ menu, permissions: [] }, "прибыль")).toEqual([]);
  });

  it("коды и телефоны в «Последние запросы» не попадают", () => {
    expect(["сапоги", "D-101", "4870001234567", "+7 701 555 44 33", "3"].map(keepsRecent)).toEqual([true, true, false, false, false]);
  });
});

describe("список, открытый из общего поиска", () => {
  const ALL = { period: "", supplier: "" };
  const MONTH = { period: "month", supplier: "" };
  const go = (hash: string) =>
    act(() => {
      window.history.replaceState(null, "", hash);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
  beforeEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "#/stock/receipts");
  });

  it("период и фильтры не прячут найденное и не запоминаются; очистили поиск — всё прежнее", () => {
    const save = vi.spyOn(prefs, "saveListState").mockImplementation(() => undefined);
    const { result } = renderHook(() => useListState("receipts", ALL));
    act(() => {
      result.current.setFilters(MONTH);
      result.current.setSearch("туфли");
    });
    save.mockClear();
    go("#/stock/receipts?q=%D0%BE%D0%B1%D1%83%D0%B2%D1%8C");
    expect([result.current.search, result.current.filters]).toEqual(["обувь", ALL]);
    expect(save).not.toHaveBeenCalled();
    act(() => result.current.setSearch(""));
    expect(result.current.filters).toEqual(MONTH);
    expect(window.location.hash).toBe("#/stock/receipts");
  });

  it("«Назад» на список без запроса возвращает его прежний поиск", () => {
    vi.spyOn(prefs, "saveListState").mockImplementation(() => undefined);
    const { result } = renderHook(() => useListState("receipts", ALL));
    act(() => {
      result.current.setFilters(MONTH);
      result.current.setSearch("туфли");
    });
    go("#/stock/receipts?q=1");
    go("#/stock/receipts");
    expect([result.current.search, result.current.filters]).toEqual(["туфли", MONTH]);
  });

  it("без выбора сотрудника фильтров нет; сохранённые до единой системы не берутся (ADR-0102)", () => {
    vi.spyOn(prefs, "saveListState").mockImplementation(() => undefined);
    const load = vi.spyOn(prefs, "listState").mockReturnValue({ filters: { from: "2026-12-01", supplier: "a" }, search: "туфли", period: "month" });
    expect(renderHook(() => useListState("receipts", ALL)).result.current).toMatchObject({ filters: ALL, search: "туфли" });
    load.mockReturnValue({ v: 2, filters: MONTH });
    expect(renderHook(() => useListState("receipts", ALL)).result.current.filters).toEqual(MONTH);
  });

  it("по ссылке — только её фильтр; сняли — прежний вид, «Сбросить» — без фильтров", () => {
    const save = vi.spyOn(prefs, "saveListState").mockImplementation(() => undefined);
    vi.spyOn(prefs, "listState").mockReturnValue({ v: 2, filters: MONTH });
    const open = () => renderHook(() => useListState("receipts", ALL, { supplier: "a" })).result;
    const a = open();
    expect(a.current.filters).toEqual({ period: "", supplier: "a" });
    expect(save).not.toHaveBeenCalled();
    act(() => a.current.setFilters({ ...a.current.filters, supplier: "" }));
    expect(a.current.filters).toEqual(MONTH);
    const b = open();
    act(() => b.current.clearFilters());
    expect(b.current.filters).toEqual(ALL);
  });

  it("карточка строки из адреса открывается один раз", () => {
    window.history.replaceState(null, "", "#/partners/suppliers?q=1&id=b");
    const open = vi.fn();
    const { rerender } = renderHook(({ rows }: { rows?: string[] }) => useLinkedRow(rows, (r) => r, open), { initialProps: {} as { rows?: string[] } });
    expect(open).not.toHaveBeenCalled();
    rerender({ rows: ["a", "b"] });
    rerender({ rows: ["b"] });
    expect(open.mock.calls).toEqual([["b"]]);
    expect(window.location.hash).toBe("#/partners/suppliers?q=1");
  });

  it("556: карточка, открытая в списке, возвращается с «Назад»; закрытая — нет", () => {
    window.history.replaceState({ retailNav: 3 }, "", "#/partners/suppliers");
    const open = vi.fn();
    type P = { id: string | null; rows?: string[] };
    const mount = () => renderHook(({ id, rows }: P) => useKeptCard("suppliers", id, rows, (r) => r, open), { initialProps: { id: null } as P });
    const first = mount();
    first.rerender({ id: null, rows: ["a", "b"] });
    first.rerender({ id: "b", rows: ["a", "b"] });
    expect(window.history.state).toMatchObject({ retailNav: 3, retailCard: { id: "b" } });
    first.unmount();
    expect(open).not.toHaveBeenCalled();

    const again = mount();
    again.rerender({ id: null, rows: ["a", "b"] });
    expect(open.mock.calls).toEqual([["b"]]);
    again.rerender({ id: "b", rows: ["a", "b"] });
    again.rerender({ id: null, rows: ["a", "b"] });
    again.unmount();
    mount().rerender({ id: null, rows: ["a", "b"] });
    expect(open).toHaveBeenCalledTimes(1);
    expect(window.history.state).toEqual({ retailNav: 3 });
  });
});
