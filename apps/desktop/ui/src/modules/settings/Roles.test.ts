import { menuOf, sectionsOf } from "./Roles";

const perm = (code: string, section: string, title: string) => ({ code, section, title, granted: false, require_pin: false });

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
});
