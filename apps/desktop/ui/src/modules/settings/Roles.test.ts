import { beyondYours, capital, mayAll, partsOf, sectionsOf, toggleRight } from "./Roles";

const perm = (code: string, section: string, title: string) => ({ code, section, title, granted: false, require_pin: false, scoped: false, scope: "all" });

describe("Роли и права: разделы «N из M» (п. 12)", () => {
  const perms = [perm("home.view", "Главная", "открыть Главную"), perm("stock.products.view", "Склад", "товары"), perm("stock.labels.print", "Склад", "печать этикеток")];

  it("разделы в порядке матрицы, включено по разделу", () => {
    const s = sectionsOf(perms, new Set(["stock.labels.print"]));
    expect(s.map((x) => [x.title, x.count, x.items.length])).toEqual([
      ["Главная", 0, 1],
      ["Склад", 1, 2],
    ]);
  });

  it("связанные права отмечаются и снимаются вместе (ADR-0081)", () => {
    const linked = [perm("staff.timesheet.view", "Персонал", "табель"), { ...perm("staff.payroll.pay", "Персонал", "выплата"), requires: "staff.timesheet.view" }];
    const both = toggleRight(linked, new Set(), "staff.payroll.pay");
    expect([...both].sort()).toEqual(["staff.payroll.pay", "staff.timesheet.view"]);
    expect([...toggleRight(linked, both, "staff.payroll.pay")]).toEqual(["staff.timesheet.view"]);
    expect([...toggleRight(linked, both, "staff.timesheet.view")]).toEqual([]);
  });

  it("выдать можно только то, что есть у вошедшего; прежние права роли остаются (ADR-0081)", () => {
    const view = { ...perm("staff.timesheet.view", "Персонал", "табель"), scoped: true, yours: "own" };
    const pay = { ...perm("staff.payroll.pay", "Персонал", "выплата"), requires: "staff.timesheet.view", yours: "all" };
    const roles = { ...perm("settings.roles", "Настройки", "роли"), yours: "none" };
    const all = [view, pay, roles];
    expect(all.map((p) => beyondYours(all, p))).toEqual([false, true, true]);
    expect(mayAll(view)).toBe(false);
    expect(beyondYours(all, { ...roles, granted: true })).toBe(false);
    expect(mayAll({ ...view, granted: true })).toBe(true);
    // Владелец и сервер прежней версии — без предела.
    expect(beyondYours([], perm("settings.roles", "Настройки", "роли"))).toBe(false);
  });

  it("подзаголовки раздела по макету; неизвестное право — в карточке раздела (замечание 46 к b1.2)", () => {
    const stock = [perm("stock.products.view", "Склад", "товары"), perm("stock.receipt.post", "Склад", "провести приёмку"), perm("stock.new", "Склад", "новое право")];
    expect(partsOf(stock).map((p) => [p.title, p.items.map((i) => i.code)])).toEqual([
      ["Товары", ["stock.products.view"]],
      ["Операции", ["stock.receipt.post"]],
      ["Склад", ["stock.new"]],
    ]);
    expect(partsOf([perm("money.cash.view", "Деньги", "касса")]).map((p) => p.title)).toEqual(["Деньги"]);
    expect(capital("провести приёмку")).toBe("Провести приёмку");
  });
});
