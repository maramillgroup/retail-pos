import { beyondYours, capital, confirmsOf, mayAll, partsOf, sectionsOf, toggleRight, opensNothing, rightChanges } from "./Roles";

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

  it("571, 573: перед сохранением видно, что изменится и что раздела не будет", () => {
    const sell = { ...perm("pos.sell", "Касса", "продавать"), granted: true, opens: true };
    const back = { ...perm("pos.return", "Касса", "оформить возврат"), opens: false };
    const checks = { ...perm("sales.receipts.view", "Продажи", "чеки"), granted: true, scoped: true, scope: "all", opens: true };
    const all = [sell, back, checks];
    expect(rightChanges(all, new Set(["pos.return", "sales.receipts.view"]), new Set(["sales.receipts.view"]))).toEqual([
      ["Добавлено", ["оформить возврат"]],
      ["Снято", ["продавать"]],
      ["Только свои", ["чеки"]],
    ]);
    expect(opensNothing(all, new Set(["pos.return"]))).toBe(true);
    expect(opensNothing(all, new Set(["pos.sell"]))).toBe(false);
    // Сервер прежней версии о разделах не сообщает — предупреждения нет.
    expect(opensNothing([perm("pos.return", "Касса", "возврат")], new Set())).toBe(false);
  });

  it("ADR-0119: в вопросе перед сохранением — запреты, разрешения и PIN-код", () => {
    const back = { ...perm("pos.return", "Касса", "возврат"), granted: true, confirmable: true, askable: true, require_pin: true };
    const out = { ...perm("pos.cash_out", "Касса", "изъятие"), confirmable: true, askable: true };
    const was = confirmsOf({ permissions: [back, out], confirm_personal: false });
    expect([...was.pins]).toEqual(["pos.return"]);
    expect(rightChanges([back, out], new Set(["pos.return"]), new Set(), was)).toEqual([]);
    expect(rightChanges([back, out], new Set(["pos.return"]), new Set(), { pins: new Set(), denied: new Set(["pos.cash_out"]), personal: false, free: 0 })).toEqual([
      ["Запрещено", ["изъятие"]],
      ["Без PIN-кода", ["возврат"]],
    ]);
  });

  it("подзаголовки раздела по макету; неизвестное право — в карточке раздела (замечание 46 к b1.2)", () => {
    const stock = [perm("stock.products.view", "Склад", "товары"), perm("stock.receipt.post", "Склад", "провести приёмку"), perm("stock.new", "Склад", "новое право")];
    expect(partsOf(stock).map((p) => [p.title, p.items.map((i) => i.code)])).toEqual([
      ["Товары", ["stock.products.view"]],
      ["Операции", ["stock.receipt.post"]],
      ["Склад", ["stock.new"]],
    ]);
    expect(partsOf([perm("money.cash.view", "Финансы", "касса")]).map((p) => p.title)).toEqual(["Финансы"]);
    expect(capital("провести приёмку")).toBe("Провести приёмку");
  });
});
