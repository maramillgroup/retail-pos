import { expect, test } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечание 17 к сборке b1.1: период — неверная дата и «с» позже «по» красным, быстрые периоды, календарь. */
const seed = readSeed();

test("17: период в фильтрах приёмок", async ({ page }) => {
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

  const from = page.getByLabel("Период с");
  const to = page.getByLabel("Период по");
  await from.fill("35.13.2026");
  await expect(from).toHaveAttribute("aria-invalid", "true");
  // Понятный текст ошибки (замечание 27 к b1.2).
  await expect(page.getByRole("alert")).toContainText("Такой даты нет");
  // Кнопка не меняется (замечание 81 к b1.6): «Показать …», нажатие не применяет неверный период.
  await expect(page.getByRole("button", { name: /^Показать / })).toBeVisible();

  await from.fill("17.12.2026");
  await to.fill("01.12.2026");
  await expect(page.getByRole("alert")).toHaveText("Дата «с» позже даты «по»");
  await expect(to).toHaveAttribute("aria-invalid", "true");

  await page.getByRole("group", { name: "Быстрый период" }).getByRole("button", { name: "Прошлый месяц" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(from).toHaveValue(/^01\.\d\d\.\d{4}$/);

  await page.getByRole("button", { name: "Календарь: по" }).click();
  const cal = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Следующий месяц" }) });
  await expect(cal).toBeVisible();
  await cal.getByRole("button", { name: "15", exact: true }).click();
  await expect(to).toHaveValue(/^15\.\d\d\.\d{4}$/);
});
