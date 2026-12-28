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
  await page.getByLabel(/^Пароль(?! ещё)/).fill("long-password-1");
  await page.getByLabel("Пароль ещё раз").fill("long-password-1");
  await page.getByRole("button", { name: "Далее" }).click();
  await page.getByLabel(/^PIN.код$/).fill("4821");
  await page.getByLabel(/^PIN.код ещё раз$/).fill("4821");
  await fits(page, "свой PIN-код");
  await page.getByRole("button", { name: "Создать магазин" }).click();
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible({ timeout: 15_000 });

  await page.reload();
  await expect(page.locator(".m-entry__own")).toContainText("Дана");
  await expect(page.getByRole("heading", { name: "Обувь у дома" })).toBeVisible();
  await typePin(page, "4821");
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible({ timeout: 15_000 });
  expect(errors).toEqual([]);
});

test("ещё один магазин с телефона: владелец выбирает, какой подключить", async ({ page }) => {
  const errors = watch(page);
  const email = `several-${test.info().project.name}-${Date.now()}@e2e.test`;
  const menu = page.getByRole("button", { name: "Меню" });
  // Сервер проверки собран без оптимизации и пароли сверяет долго — отсюда ожидание до 15 секунд.
  const ownPin = async (pin: string) => {
    await page.getByLabel(/^PIN.код$/).fill(pin);
    await page.getByLabel(/^PIN.код ещё раз$/).fill(pin);
    await page.getByRole("button", { name: "Создать магазин" }).click();
  };
  const about = async (name: string) => {
    await page.goto("./");
    await page.getByRole("button", { name: "Создать магазин" }).click();
    for (const [label, text] of [["Название магазина", name], ["Город", "Астана"], ["Ваше имя", "Дана"], ["E-mail", email], [/^Пароль(?! ещё)/, "long-password-1"], ["Пароль ещё раз", "long-password-1"]] as const) await page.getByLabel(label).fill(text);
    await page.getByRole("button", { name: "Далее" }).click();
  };
  await about("Обувь у дома");
  await ownPin("4821");
  await expect(menu).toBeVisible({ timeout: 15_000 });

  await page.evaluate(() => localStorage.clear());
  await about("Обувь на рынке");
  await ownPin("7359");
  await expect(page.getByRole("heading", { name: "Какой магазин подключить?" })).toBeVisible();
  await fits(page, "какой магазин");
  await page.getByRole("button", { name: "Создать «Обувь на рынке»" }).click();
  await expect(menu).toBeVisible({ timeout: 15_000 });

  await page.evaluate(() => localStorage.clear());
  await page.goto("./");
  await page.getByRole("button", { name: "Войти как владелец" }).click();
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Пароль").fill("long-password-1");
  await page.getByRole("button", { name: "Далее" }).click();
  await page.getByRole("button", { name: /Обувь у дома/ }).click();
  await expect(page.getByRole("heading", { name: "Чей это телефон?" })).toBeVisible();
  await expect(page.getByText("Обувь у дома")).toBeVisible();
  await page.getByRole("button", { name: /^Владелец телефона/ }).click();
  await page.getByRole("radio", { name: /^Дана/ }).click();
  await page.getByRole("button", { name: "Подключить телефон" }).click();
  await expect(page.getByRole("heading", { name: "Обувь у дома" })).toBeVisible();
  // PIN-код принимается, когда программа уже знает, чей телефон.
  await expect(page.locator(".m-entry__own")).toContainText("Дана");
  await typePin(page, "4821");
  await expect(menu).toBeVisible({ timeout: 15_000 });
  expect(errors).toEqual([]);
});
