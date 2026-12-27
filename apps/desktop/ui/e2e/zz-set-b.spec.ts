import { expect, test, type Page } from "@playwright/test";
import { pick, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания заказчика к сборке b1.1, набор Б (одинаковость): тесты действий, чтобы не вернулось. */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

async function stockTab(page: Page, tab: string) {
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: tab, exact: true }).click();
}

test("10, 55, 264: убрали последнюю таблетку фильтра — пустой полосы не остаётся", async ({ page }) => {
  // Чистый список: виды Дарьи с сервера сброшены до входа (замечание 73 к b1.2).
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await resetViews(page, seed.users["Дарья"].badge);
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  await stockTab(page, "Приёмка");
  const table = page.getByRole("table", { name: "Приёмки" });
  await expect(table).toBeVisible();
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  await pick(page, "Период", "Этот месяц");
  await pick(page, "Статус", "Проведён");
  await page.getByRole("button", { name: /^Показать/ }).click();
  const chips = page.getByRole("button", { name: /^Убрать фильтр/ });
  await expect(chips.first()).toBeVisible();
  for (let n = await chips.count(); n > 0; n--) await chips.first().click();
  await expect(chips).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toBeVisible();
  // Полоса таблеток исчезла вместе с последней (решение владельца в замечании 264 заменяет замечание 10).
  await expect(page.locator(".uk-chips")).toHaveCount(0);
});

test("11: подсказка типа в панели товара — свой список с фоном, выбор щелчком", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  const type = panel.getByRole("combobox", { name: /^Тип/ });
  await type.fill("Бот");
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  const bg = await list.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg, "у списка подсказок нет фона").not.toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  const first = list.getByRole("option").first();
  const name = (await first.textContent()) ?? "";
  await first.click();
  await expect(type).toHaveValue(name);
  await expect(list).toHaveCount(0);
});
