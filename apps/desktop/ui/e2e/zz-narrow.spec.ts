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

test("890 px: меню — значки, воронка, ⚙ и «Поделиться» в строке; 640 px — поиск лупой, вкладки прокруткой, путь целиком", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Приход", exact: true }).click();
  await page.setViewportSize({ width: 890, height: 800 });
  await expect(page.locator(".shell")).toHaveAttribute("data-menu", "icons");
  // §8.5 (замечание 12 к b1.4): значки списка остаются в строке.
  await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
  await expect(page.locator(".uk-pop").getByText("Дата", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Показать/ })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 640, height: 800 });
  await expect(page.locator(".shell")).toHaveAttribute("data-menu", "hidden");
  // Поиск — лупой, значки — в строке; «Вперёд» на узком окне скрыт (§8.5).
  await expect(page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" })).toBeVisible();
  await page.getByRole("button", { name: "Поиск", exact: true }).click();
  await expect(page.locator(".uk-ltb__search")).toBeFocused();
  await expect(page.getByRole("button", { name: "Вперёд" })).toBeHidden();
  const tabs = page.getByRole("navigation", { name: "Разделы склада" });
  // Вкладки — прокруткой вбок, без «Ещё ▾» (§8.5).
  await expect(tabs.getByRole("button", { name: /▾$/ })).toHaveCount(0);
  expect(await tabs.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await tabs.getByRole("link", { name: "Поставщики" }).click();
  await expect(page.getByRole("navigation", { name: "Где вы" })).toContainText("Поставщики");
  // Текущая часть пути — словом, а не одной буквой (замечание 29 к b1.3).
  const last = page.getByRole("navigation", { name: "Где вы" }).locator('[aria-current="page"]');
  expect(await last.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});
