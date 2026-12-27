import { expect, test } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Период в фильтрах списков (ADR-0102): готовые сроки и календарь своих дат — неверную дату ввести нельзя. */
const seed = readSeed();

test("период в фильтрах приёмок", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Приёмка", exact: true }).click();
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();

  const panel = page.locator("#filters");
  const period = panel.getByRole("button", { name: "Период", exact: true });
  await expect(period).toHaveText("Всё время");
  await pick(page, "Период", "Прошлый месяц");
  await expect(period).toHaveText("Прошлый месяц");

  // Свои даты: первый день, последний день — в любом порядке.
  await panel.getByRole("button", { name: "Выбрать даты" }).click();
  const cal = page.getByRole("dialog", { name: "Выбрать даты" });
  await cal.getByRole("button", { name: /^15\./ }).click();
  await expect(cal.getByRole("status")).toHaveText("Нажмите последний день");
  await cal.getByRole("button", { name: /^05\./ }).click();
  await expect(cal).toHaveCount(0);
  await expect(period).toHaveText(/^05\.\d\d – 15\.\d\d\.\d{4}$/);

  // Месяц целиком; Esc закрывает календарь, а не панель.
  await panel.getByRole("button", { name: "Выбрать даты" }).click();
  await cal.getByRole("button", { name: "Предыдущий месяц" }).click();
  await cal.getByRole("button", { name: "Весь месяц" }).click();
  await expect(period).toHaveText(/^[А-ЯЁ][а-яё]+ \d{4}$/);
  await panel.getByRole("button", { name: "Выбрать даты" }).click();
  await page.keyboard.press("Escape");
  await expect(cal).toHaveCount(0);
  await expect(panel).toBeVisible();

  // «Сбросить» снимает и период.
  await panel.getByRole("button", { name: "Сбросить" }).click();
  await expect(period).toHaveText("Всё время");
  await panel.getByRole("button", { name: /^Показать/ }).click();
  await expect(page.getByRole("button", { name: /^Убрать фильтр/ })).toHaveCount(0);
});
