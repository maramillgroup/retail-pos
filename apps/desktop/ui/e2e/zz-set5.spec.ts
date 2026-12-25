import { expect, test, type Page } from "@playwright/test";
import { openSetting, pick, pickSetting, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания 1–359, набор 5 «Строки, настройки» (ADR-0047): тесты действий. */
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

test("310: «Числа» — выбор 0 / 1 / 2, пример в строке", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/settings/company";
  });
  const prices = await openSetting(page, "Знаков после запятой в ценах");
  await expect(prices.getByRole("radio")).toHaveText(["0", "1", "2"]);
  await pickSetting(page, "Знаков после запятой в ценах", "1");
  await expect(prices).toContainText("пример: 12 500,5 ₸");
  await pickSetting(page, "Знаков после запятой в процентах", "0");
  await expect(await openSetting(page, "Знаков после запятой в процентах")).toContainText("пример: 12 %");
  // Вернуть как было у демо-магазина: 2 и 2.
  await pickSetting(page, "Знаков после запятой в ценах", "2");
  await pickSetting(page, "Знаков после запятой в процентах", "2");
  await expect(prices).toContainText("пример: 12 500,50 ₸");
});

test("345, 350: «Настройки» открываются на первой вкладке; «PIN и защита» — после «Ролей и прав», перед «Печатью»", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  const tabs = page.getByRole("navigation", { name: "Разделы настроек" });
  await expect(tabs.locator('[aria-current="page"]')).toHaveText("Компания");
  const names = (await tabs.locator(".uk-stabs__tab").allInnerTexts()).map((t) => t.replace(/скоро/i, "").trim());
  expect(names.indexOf("PIN и защита")).toBe(names.indexOf("Роли и права") + 1);
  expect(names.indexOf("PIN и защита")).toBeLessThan(names.indexOf("Печать"));
});
