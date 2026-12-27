import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiAs, pick, receiveShoe, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/** «Фото товара» в ⚙ (ADR-0097): выключено — в списке нет ни фото, ни пустого кружка. */
const seed = readSeed();

async function enter(page: Page, reset: boolean) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  if (reset) await resetViews(page, seed.users["Дарья"].badge);
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

async function photo(page: Page, scope: Page | Locator, on: boolean) {
  await scope.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
  await page.getByRole("dialog", { name: "Столбцы" }).getByLabel("Фото товара").setChecked(on);
  await page.keyboard.press("Escape");
}

test("«Фото товара» выключается в «Товарах» и в позициях приёмки отдельно и видно на другом компьютере", async ({ page, browser }) => {
  await enter(page, true);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const tag = `ФТ-${Date.now().toString().slice(-7)}`;
  await receiveShoe(call, `Лоферы ${tag}`, "37", tag);
  const [p] = await call<{ product_id: string }[]>("GET", `/stock/products?q=${encodeURIComponent(tag)}`);

  await go(page, "#/stock/products");
  const products = page.getByRole("table", { name: "Товары", exact: true });
  const thumbs = products.locator("tbody .uk-pc__thumb");
  await expect(thumbs.first()).toBeVisible();
  await photo(page, page, false);
  await expect(thumbs).toHaveCount(0);
  await expect(products.locator("tbody .uk-pc__name").first()).toBeVisible();

  // Позиции приёмки: свой выбор, фото пока на месте.
  await go(page, `#/stock/products/${p.product_id}`);
  await page.getByRole("table", { name: "История товара" }).getByRole("link", { name: /^Приёмка № / }).first().click();
  const line = page.getByRole("table", { name: "Позиции документа" }).locator("tbody .uk-pc__thumb");
  await expect(line).toHaveCount(1);
  await photo(page, page.getByRole("region", { name: "Позиции" }), false);
  await expect(line).toHaveCount(0);

  // Другой компьютер того же сотрудника: выбор пришёл с сервера; включается обратно.
  const other = await browser.newPage();
  await enter(other, false);
  await go(other, "#/stock/products");
  const there = other.getByRole("table", { name: "Товары", exact: true });
  await expect(there.locator("tbody .uk-pc__name").first()).toBeVisible();
  await expect(there.locator("tbody .uk-pc__thumb")).toHaveCount(0);
  await photo(other, other, true);
  await expect(there.locator("tbody .uk-pc__thumb").first()).toBeVisible();
  await other.close();
});
