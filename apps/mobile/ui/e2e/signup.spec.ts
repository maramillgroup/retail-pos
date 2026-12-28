import { expect, test } from "@playwright/test";
import { fits, typePin, watch } from "./helpers";

// Магазин создают с телефона (ADR-0110): телефон становится личным телефоном владельца.
test("новый магазин с телефона: владелец сразу в нём, потом входит без выбора имени", async ({ page }) => {
  const errors = watch(page);
  await page.goto("./");
  await page.getByRole("button", { name: "Создать магазин" }).click();
  await expect(page.getByRole("heading", { name: "Новый магазин" })).toBeVisible();
  await fits(page, "новый магазин");
  await page.getByLabel("Название магазина").fill("Обувь у дома");
  await page.getByLabel("Город").fill("Астана");
  await page.getByLabel("Ваше имя").fill("Дана");
  await page.getByLabel("E-mail").fill(`phone-${test.info().project.name}-${Date.now()}@e2e.test`);
  await page.getByLabel("Пароль").fill("long-password-1");
  await page.getByRole("button", { name: "Далее" }).click();
  await page.getByLabel(/^PIN.код$/).fill("4821");
  await page.getByLabel(/^PIN.код ещё раз$/).fill("4821");
  await fits(page, "свой PIN-код");
  await page.getByRole("button", { name: "Создать магазин" }).click();
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible();

  await page.reload();
  await expect(page.locator(".m-entry__own")).toContainText("Дана");
  await expect(page.getByRole("heading", { name: "Обувь у дома" })).toBeVisible();
  await typePin(page, "4821");
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible();
  expect(errors).toEqual([]);
});
