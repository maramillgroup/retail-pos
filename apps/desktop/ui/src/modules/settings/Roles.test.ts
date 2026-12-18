import { capital, menuOf, partsOf, sectionsOf } from "./Roles";

const perm = (code: string, section: string, title: string) => ({ code, section, title, granted: false, require_pin: false, scoped: false, scope: "all" });

describe("Роли и права: разделы «N из M» и предпросмотр меню (п. 12)", () => {
  const perms = [perm("home.view", "Главная", "открыть Главную"), perm("stock.products.view", "Склад", "товары"), perm("stock.labels.print", "Склад", "печать этикеток")];

  it("разделы в порядке матрицы, включено по разделу", () => {
    const s = sectionsOf(perms, new Set(["stock.labels.print"]));
    expect(s.map((x) => [x.title, x.count, x.items.length])).toEqual([
      ["Главная", 0, 1],
      ["Склад", 1, 2],
    ]);
  });

  it("меню роли — разделы, где есть хоть одно право", () => {
    expect(menuOf(new Set(["home.view", "stock.labels.print"]))).toEqual(["Главная", "Склад"]);
    expect(menuOf(new Set())).toEqual([]);
  });

  it("подзаголовки раздела по макету; неизвестное право — в «Прочее» (замечание 46 к b1.2)", () => {
    const stock = [perm("stock.products.view", "Склад", "товары"), perm("stock.receipt.post", "Склад", "провести приход"), perm("stock.new", "Склад", "новое право")];
    expect(partsOf("Склад", stock).map((p) => [p.title, p.items.map((i) => i.code)])).toEqual([
      ["Товары", ["stock.products.view"]],
      ["Операции", ["stock.receipt.post"]],
      ["Прочее", ["stock.new"]],
    ]);
    expect(partsOf("Деньги", [perm("money.cash.view", "Деньги", "касса")]).map((p) => p.title)).toEqual(["Доступ"]);
    expect(capital("провести приход")).toBe("Провести приход");
  });
});
