import { expect, test, type Page } from "@playwright/test";
import { typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечание 12 к сборке b1.1 (ADR-0031 п. 5): узкое окно — меню, «…», «Ещё ▾», поиск и «Вперёд» на месте. */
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

test("890 px: меню — значки, воронка на месте, ⚙ и «Поделиться» — в «…»; 640 px — «Ещё ▾», «Вперёд» и путь целиком", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Приход", exact: true }).click();
  await page.setViewportSize({ width: 890, height: 800 });
  await expect(page.locator(".shell")).toHaveAttribute("data-menu", "icons");
  await page.getByRole("button", { name: "Ещё: столбцы, поделиться" }).click();
  await page.getByRole("menuitem", { name: /^Столбцы/ }).click();
  await expect(page.locator(".uk-pop").getByText("Дата", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  // Воронка с цифрой — та же кнопка, что на широком окне (замечание 31 к b1.3).
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Показать/ })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 640, height: 800 });
  await expect(page.locator(".shell")).toHaveAttribute("data-menu", "hidden");
  await expect(page.getByRole("button", { name: "Вперёд" })).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Разделы склада" });
  await tabs.getByRole("button", { name: /▾$/ }).click();
  await tabs.getByRole("link", { name: "Поставщики" }).click();
  await expect(page.getByRole("navigation", { name: "Где вы" })).toContainText("Поставщики");
  // Текущая часть пути — словом, а не одной буквой (замечание 29 к b1.3).
  const last = page.getByRole("navigation", { name: "Где вы" }).locator('[aria-current="page"]');
  expect(await last.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});
