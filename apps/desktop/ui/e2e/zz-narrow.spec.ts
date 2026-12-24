import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечание 12 к сборке b1.1 (ADR-0031 п. 5): узкое окно — меню, значки в строке, поиск лупой, вкладки прокруткой (§8.5). */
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

test("890 px: поиск виден, «Фильтры», ⚙ и «Поделиться» — в «⋯», «+» на месте; 640 px — то же, вкладки прокруткой, путь целиком", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Приёмка", exact: true }).click();
  await page.setViewportSize({ width: 890, height: 800 });
  await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "icons");
  // §8.5 в редакции заказчика (замечание 61 к b1.6): строка поиска видна всегда, остальное — в «⋯».
  await expect(page.locator(".uk-ltb__search")).toBeVisible();
  await expect(page.getByRole("button", { name: "Новая приёмка", exact: true })).toBeVisible();
  const more = page.getByRole("button", { name: "Ещё: фильтры, столбцы, поделиться" });
  await more.click();
  await page.getByRole("menuitem", { name: "Столбцы" }).click();
  await expect(page.locator(".uk-pop").getByText("Дата", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await more.click();
  await page.getByRole("menuitem", { name: /^Фильтры/ }).click();
  await expect(page.getByRole("button", { name: /^Показать/ })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 640, height: 800 });
  await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "hidden");
  await expect(page.locator(".uk-ltb__search")).toBeVisible();
  await expect(page.getByRole("button", { name: "Вперёд" })).toBeHidden();
  const tabs = page.getByRole("navigation", { name: "Разделы склада" });
  // Вкладки, которые не помещаются, — лента с прокруткой и стрелкой ‹ › у скрытого края (ADR-0036 п. 8).
  await expect(tabs.getByRole("button", { name: "Вкладки левее" })).toHaveCount(0);
  await tabs.getByRole("button", { name: "Вкладки правее" }).click();
  await expect(tabs.getByRole("button", { name: "Вкладки левее" })).toBeVisible();
  await tabs.getByRole("link", { name: "Поставщики", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Где вы" })).toContainText("Поставщики");
  // Текущая часть пути — словом, а не одной буквой (замечание 29 к b1.3).
  const last = page.getByRole("navigation", { name: "Где вы" }).locator('[aria-current="page"]');
  expect(await last.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});
