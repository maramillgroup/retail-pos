import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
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

test("310: «Числа» — выбор 0 / 1 / 2, пример строкой под полем", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/settings/company";
  });
  const card = page.locator(".uk-set-card").filter({ hasText: "Числа и округление" });
  await page.getByRole("button", { name: "Цены: знаков после запятой", exact: true }).click();
  await expect(page.getByRole("listbox", { name: "Цены: знаков после запятой" }).getByRole("option")).toHaveText(["0", "1", "2"]);
  await page.keyboard.press("Escape");
  await pick(page, "Цены: знаков после запятой", "1");
  await expect(card).toContainText("Пример: 12 500,5");
  await pick(page, "Проценты: знаков после запятой", "0");
  await expect(card).toContainText("Пример: 12 %");
  // Вернуть как было у демо-магазина: 2 и 2, не сохраняя.
  await pick(page, "Цены: знаков после запятой", "2");
  await pick(page, "Проценты: знаков после запятой", "2");
  await expect(card).toContainText("Пример: 12 500,50");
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
