import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import type { SellersReport } from "../../api/client";
import { prefs } from "../../app/prefs";
import { Sellers, sellersForms } from "./Sellers";

const seller = (name: string, revenue: number) => ({ user_id: name, name, shifts: 1, checks: 2, revenue: { value: revenue, delta: null, percent_bp: null }, average: revenue / 2, per_check: 100, discount_bp: 0, returns: 0 });
const report = { rows: [seller("Айгерим", 100), seller("Дарья", 300), seller("Марина", 200)] } as unknown as SellersReport;
const table = () => sellersForms(report)("Отчёт", "", "файл")[0].table;

beforeEach(() => prefs.saveListView("analytics.sellers", null));

it("538: отчёт печатает столбцы, их порядок и сортировку, как на экране", () => {
  prefs.saveListView("analytics.sellers", { order: ["name", "revenue", "shifts", "checks", "change", "average", "per", "discount", "returns"], hidden: ["shifts", "checks", "change", "per", "discount", "returns"], perPage: 50 });
  render(<Sellers r={report} staff />);
  expect(table()?.head).toEqual(["Продавец", "Выручка", "Средний чек"]);
  expect(table()?.rows.map((r) => r[0])).toEqual(["Айгерим", "Дарья", "Марина"]);
  // ▲, затем ▼ — по выручке.
  const sort = () => fireEvent.click(screen.getByRole("button", { name: /^Выручка/ }));
  sort();
  sort();
  expect(table()?.rows.map((r) => r[0])).toEqual(["Дарья", "Марина", "Айгерим"]);
});

it("строка продавца открывает карточку сотрудника — кому она доступна", () => {
  const { rerender } = render(<Sellers r={report} staff />);
  expect(screen.getByRole("link", { name: "Дарья" }).getAttribute("href")).toBe("#/staff/employees/Дарья");
  rerender(<Sellers r={report} staff={false} />);
  expect(screen.queryAllByRole("link")).toHaveLength(0);
});
