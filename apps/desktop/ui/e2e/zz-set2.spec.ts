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
  const card = page.locator(".uk-set-card").filter({ hasText: "Магазин и регион" });
  const tax = card.getByLabel("БИН / ИИН");
  await tax.fill("000000000000");
  await tax.blur();
  await expect(card.getByRole("alert")).toContainText("нулей");
  const left = (await tax.boundingBox())!.x;
  const hints = card.locator(".uk-set-row__hint");
  const n = await hints.count();
  expect(n).toBeGreaterThan(2);
  for (let i = 0; i < n; i++) {
    const b = await hints.nth(i).boundingBox();
    if (b && b.width > 0) expect(Math.abs(b.x - left), await hints.nth(i).innerText()).toBeLessThan(1.5);
  }
});
