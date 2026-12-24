import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания 1–359, набор 2 «Учёт, права, история» (ADR-0047): тесты действий. */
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

test("305: «Магазин и регион» — подсказки и ошибки начинаются с края поля", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: "Компания" }).click();
  const card = page.locator(".uk-set-card", { has: page.getByRole("heading", { name: "Магазин и регион" }) });
  const tax = card.getByLabel("БИН / ИИН");
  await tax.fill("000000000000");
  await tax.blur();
  await expect(card.getByRole("alert")).toContainText("нулей");
  const left = (await tax.boundingBox())?.x ?? -1;
  const hints = card.locator(".uk-set-row__hint");
  const n = await hints.count();
  expect(n).toBeGreaterThan(2);
  for (let i = 0; i < n; i++) {
    const b = await hints.nth(i).boundingBox();
    if (b && b.width > 0) expect(Math.abs(b.x - left), await hints.nth(i).innerText()).toBeLessThan(1.5);
  }
});

test("303, 304: управляющий — «Связь и копии» по праву «Компания», отвязка PIN-кодом владельца; «Помощник» и «Модули» без прав не видны", async ({ page }) => {
  await enter(page);
  const tabs = () => page.getByRole("navigation", { name: "Разделы настроек" });
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  // Владелец — все вкладки.
  await expect(tabs()).toContainText("Помощник");
  await expect(tabs()).toContainText("Модули");
  await expect(tabs().getByRole("link", { name: "Связь и копии" })).toBeVisible();

  await page.getByRole("button", { name: /Демо-магазин/ }).click();
  await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
  await pick(page, "Сотрудник", "Марина — Управляющий");
  await typePin(page, "7395");
  await page.getByRole("button", { name: "Войти" }).click();
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  await expect(tabs().getByRole("link", { name: "Компания" })).toBeVisible();
  await expect(tabs()).not.toContainText("Помощник");
  await expect(tabs()).not.toContainText("Модули");
  await tabs().getByRole("link", { name: "Связь и копии" }).click();
  await expect(page.getByText("Отвязать может только владелец своим PIN-кодом")).toBeVisible();
  await page.getByRole("button", { name: "Отвязать этот компьютер" }).click();
  await expect(page.getByRole("dialog", { name: "Отвязать этот компьютер?" })).toContainText("PIN-кодом владельца");
  await page.keyboard.press("Escape");
});
