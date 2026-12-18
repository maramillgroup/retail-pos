import { expect, test } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Поздний ответ сервера не затирает свежий (найдено аудитом перед приёмкой В1): «Товары» открыты, список ещё
 * грузится — продавец сразу вводит артикул; когда старый ответ (весь список) приходит позже ответа на поиск, на экране
 * должен остаться найденный товар. Медленную связь изображает задержка ответа на список без поиска.
 */
const seed = readSeed();

test("поиск сразу после открытия списка: поздний ответ на весь список не затирает найденное", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();

  await page.route("**/api/v1/stock/catalog**", async (route) => {
    if (!new URL(route.request().url()).searchParams.get("q")) await new Promise((r) => setTimeout(r, 2000));
    await route.continue();
  });
  await page.evaluate(() => {
    window.location.hash = "#/stock/products";
  });
  await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("A-124");
  const found = page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ });
  await expect(found).toContainText(/^(Найдено|Всего): 1 товар/);
  await page.waitForTimeout(2500);
  await expect(found).toContainText(/^(Найдено|Всего): 1 товар/);
  await expect(page.getByRole("table", { name: "Товары" }).locator("tbody tr")).toHaveCount(1);
});
