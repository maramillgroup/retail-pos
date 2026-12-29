import { expect, test, type Page } from "@playwright/test";
import { openSetting, pick, typePin } from "./helpers";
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
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

test("305: «Компания» — подсказка и ошибка начинаются с края поля; Esc возвращает прежнее", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: "Профиль компании" }).click();
  const row = await openSetting(page, "БИН / ИИН");
  const tax = row.getByRole("textbox");
  const was = await tax.inputValue();
  await tax.fill("000000000000");
  await tax.press("Enter");
  await expect(row.getByRole("alert")).toContainText("нулей");
  const left = (await tax.boundingBox())?.x ?? -1;
  for (const note of [row.getByRole("alert"), row.locator(".uk-set-hint")]) expect(Math.abs(((await note.boundingBox())?.x ?? 0) - left)).toBeLessThan(1.5);
  await tax.press("Escape");
  await expect(tax).toHaveValue(was);
});

test("303, 304: управляющий — «Связь и копии» и «Этот компьютер» по праву «Компания», отвязка PIN-кодом владельца; «Помощник» без права не виден", async ({ page }) => {
  await enter(page);
  const tabs = () => page.getByRole("navigation", { name: "Разделы настроек" });
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  // Владелец — все вкладки.
  await expect(tabs()).toContainText("Помощник");
  await expect(tabs().getByRole("link", { name: "Связь и копии" })).toBeVisible();

  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Сменить сотрудника" }).click();
  await pick(page, "Сотрудник", "Марина — Управляющий");
  await typePin(page, "7395");
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  await expect(tabs().getByRole("link", { name: "Профиль компании" })).toBeVisible();
  await expect(tabs()).not.toContainText("Помощник");
  await expect(tabs().getByRole("link", { name: "Связь и копии" })).toBeVisible();
  // «Безопасность» у управляющего — только этот компьютер: списка устройств магазина без своего права нет (ADR-0112).
  await tabs().getByRole("link", { name: "Конфиденциальность и безопасность" }).click();
  await expect(page.getByRole("heading", { name: "Этот компьютер" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Устройства магазина" })).toHaveCount(0);
  await expect(await openSetting(page, "Отключение компьютера")).toContainText("Подтверждает владелец PIN-кодом");
  await page.getByRole("button", { name: "Отвязать этот компьютер" }).click();
  await expect(page.getByRole("dialog", { name: "Отвязать этот компьютер?" })).toContainText("PIN-кодом владельца");
  await page.keyboard.press("Escape");
});
