import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Настройки › Роли и права (п. 12 замечаний к b1.1): сняли у «Продавца» печать этикеток — у Татьяны в окне печати
 * нет формы «Этикетки товаров» (сервер ей отказывает — серверный тест role_permissions_are_saved_with_pin_and_checked_on_server).
 * Татьяна задала PIN 5937 в login.spec.ts.
 */
const seed = readSeed();

async function signIn(page: Page, who: string, pin: string) {
  await pick(page, "Сотрудник", who);
  await typePin(page, pin);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

async function switchUser(page: Page, who: string, pin: string) {
  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
  await signIn(page, who, pin);
}

async function setLabelsRight(page: Page, on: boolean) {
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: "Роли и права" }).click();
  await page.getByRole("button", { name: "Роль", exact: true }).click();
  await page.getByRole("listbox", { name: "Роль" }).getByRole("option", { name: /^Продавец/ }).click();
  await expect(page.getByRole("button", { name: "Роль", exact: true })).toContainText("Продавец");
  await page.getByRole("navigation", { name: "Разделы программы" }).getByRole("button", { name: "Склад", exact: true }).click();
  const box = page.getByRole("checkbox", { name: "Печать этикеток" });
  if (on) await box.check();
  else await box.uncheck();
  await page.getByRole("button", { name: "Сохранить роль" }).click();
  const dialog = page.getByRole("dialog", { name: /^Сохранить роль/ });
  await dialog.getByLabel("PIN-код").fill("4821");
  await dialog.getByRole("button", { name: "Сохранить роль" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Роль «Продавец» сохранена" })).toBeVisible();
}

async function labelsFormCount(page: Page) {
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Приёмка", exact: true }).click();
  const posted = page.getByRole("table", { name: "Приёмки" }).locator("tbody tr").filter({ hasText: "Проведён" }).first();
  await posted.locator("a.uk-rowlink").click();
  await expect(page.getByRole("heading", { level: 1, name: /^Приёмка № / })).toBeVisible();
  await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radiogroup", { name: "Печатная форма" })).toBeVisible();
  const count = await dialog.getByRole("radio", { name: "Этикетки товаров" }).count();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  return count;
}

test("12: сняли у «Продавца» печать этикеток — в окне печати у Татьяны нет формы «Этикетки товаров»; вернули — есть", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await signIn(page, "Дарья С. — Владелец", "4821");
  await setLabelsRight(page, false);

  await switchUser(page, "Татьяна — Продавец", "5937");
  expect(await labelsFormCount(page)).toBe(0);

  await switchUser(page, "Дарья С. — Владелец", "4821");
  await setLabelsRight(page, true);
  await switchUser(page, "Татьяна — Продавец", "5937");
  expect(await labelsFormCount(page)).toBeGreaterThan(0);
});

test("связанные права отмечаются и снимаются вместе; у продавца в «Уведомлениях» нет вкладки «Печать» (ADR-0081)", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await signIn(page, "Дарья С. — Владелец", "4821");
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: "Роли и права" }).click();
  await page.getByRole("button", { name: "Роль", exact: true }).click();
  await page.getByRole("listbox", { name: "Роль" }).getByRole("option", { name: /^Продавец/ }).click();
  await expect(page.getByRole("button", { name: "Роль", exact: true })).toContainText("Продавец");
  await page.getByRole("navigation", { name: "Разделы программы" }).getByRole("button", { name: "Персонал и финансы" }).click();
  const close = page.getByRole("checkbox", { name: "Закрыть и открыть месяц" });
  const profit = page.getByRole("checkbox", { name: "Прибыль и убытки" });
  await close.check();
  await expect(profit).toBeChecked();
  await profit.uncheck();
  await expect(close).not.toBeChecked();
  await close.check();
  await expect(page.getByRole("checkbox", { name: "Закрывать доступ сотруднику" })).toHaveCount(0);
  await page.getByRole("button", { name: "Отменить", exact: true }).click();
  await expect(page.getByRole("button", { name: "Сохранить роль" })).toHaveCount(0);

  await switchUser(page, "Татьяна — Продавец", "5937");
  await page.evaluate(() => {
    window.location.hash = "#/settings/notify";
  });
  const tabs = page.getByRole("navigation", { name: "Разделы настроек" });
  await expect(tabs.getByRole("link", { name: "Внешний вид" })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Печать" })).toHaveCount(0);
  // Без права «Настройки уведомлений» — только «Мои устройства» (ADR-0103).
  await expect(page.getByRole("region", { name: "Мои устройства" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Ошибки" })).toHaveCount(0);
  // «Запуск программы» общий для магазина: без права «Компания» во «Внешнем виде» его нет (ADR-0112).
  await tabs.getByRole("link", { name: "Внешний вид" }).click();
  await expect(page.getByRole("heading", { name: "Мои таблицы" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Запуск программы" })).toHaveCount(0);
});
