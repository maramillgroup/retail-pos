import { expect, test, type Page } from "@playwright/test";
import { resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания заказчика к сборке b1.1, набор Б (одинаковость): тесты действий, чтобы не вернулось. */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await page.getByLabel("Сотрудник").selectOption({ label: "Дарья С. — Владелец" });
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

async function stockTab(page: Page, tab: string) {
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: tab, exact: true }).click();
}

test("10: убрали последнюю таблетку фильтра — таблица не прыгает вверх", async ({ page }) => {
  // Чистый список: виды Дарьи с сервера сброшены до входа (замечание 73 к b1.2).
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await resetViews(page, seed.users["Дарья"].badge);
  await page.getByLabel("Сотрудник").selectOption({ label: "Дарья С. — Владелец" });
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  await stockTab(page, "Приход");
  const table = page.getByRole("table", { name: "Приходы" });
  await expect(table).toBeVisible();
  const chips = page.getByRole("button", { name: /^Убрать фильтр/ });
  await expect(chips.first()).toBeVisible();
  const before = (await table.boundingBox())?.y ?? 0;
  for (let n = await chips.count(); n > 0; n--) await chips.first().click();
  await expect(chips).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Найдено:" })).toBeVisible();
  const after = (await table.boundingBox())?.y ?? 0;
  expect(Math.abs(after - before), "таблица сдвинулась").toBeLessThan(2);
});

test("11: подсказка типа в панели товара — свой список с фоном, выбор щелчком", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приход");
  await page.getByRole("button", { name: "Новый приход", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новый приход", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Сохранить" }).click();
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
