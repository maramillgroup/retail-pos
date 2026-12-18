import { expect, test, type Page } from "@playwright/test";
import { closePanel, pick, scanCode, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания заказчика к сборке b1.2: тесты действий. */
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

async function suppliers(page: Page) {
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Поставщики", exact: true }).click();
  await expect(page.getByRole("table", { name: "Поставщики" })).toBeVisible();
}

test("74: «Отправить журнал в поддержку» — журнал уходит на сервер", async ({ page }) => {
  await enter(page);
  await page.getByRole("button", { name: /Демо-магазин/ }).click();
  await page.getByRole("menuitem", { name: "Отправить журнал в поддержку" }).click();
  // Сначала — окно «что уходит» (замечание 35 к b1.3).
  const ask = page.getByRole("dialog", { name: "Отправить журнал в поддержку?" });
  await expect(ask).toContainText("без имён, телефонов, PIN-кодов и паролей");
  await ask.getByRole("button", { name: "Отправить", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Журнал отправлен в поддержку" })).toBeVisible();
});

test("72, 73: вид списка — на сервере у сотрудника: на другом компьютере столбцы те же", async ({ page, browser }) => {
  await enter(page);
  await suppliers(page);
  const city = page.getByRole("table", { name: "Поставщики" }).getByRole("columnheader", { name: "Город" });
  await expect(city).toHaveCount(1);
  await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
  await page.getByRole("dialog", { name: "Столбцы" }).getByLabel("Город").uncheck();
  await page.keyboard.press("Escape");
  await expect(city).toHaveCount(0);

  // Другой компьютер: своё хранилище окна пустое — вид приходит с сервера.
  const other = await browser.newPage();
  await enter(other);
  await suppliers(other);
  await expect(other.getByRole("table", { name: "Поставщики" }).getByRole("columnheader", { name: "Город" })).toHaveCount(0);
  await other.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
  await other.getByRole("dialog", { name: "Столбцы" }).getByLabel("Город").check();
  await other.close();
});

test("50: неизвестный штрихкод — «Создать товар с этим кодом»: форма нового товара, код в первом размере", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await expect(page.getByRole("navigation", { name: "Разделы склада" })).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await scanCode(page, "4870000000012");
  const dialog = page.getByRole("dialog", { name: "Штрихкод не найден" });
  await dialog.getByRole("button", { name: "Создать товар с этим кодом" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await expect(panel).toBeVisible();
  await pick(panel, "Размеры от", "37");
  await expect(panel.getByLabel("Заводской штрихкод, размер 37")).toHaveValue("4870000000012");
  await closePanel(panel);
});

test("43: на узком окне меню открывается кнопкой поверх затемнения и закрывается после выбора", async ({ page }) => {
  await enter(page);
  await page.setViewportSize({ width: 700, height: 800 });
  const sb = page.locator(".uk-sb");
  await expect(sb).toHaveAttribute("data-drawer", "closed");
  // Наведение открывает (замечание 37 к b1.6 — одинаково на любой ширине), нажатие закрепляет.
  await page.getByRole("button", { name: "Меню: полное, иконки или скрытое" }).hover();
  await expect(sb).toHaveAttribute("data-drawer", "open");
  await page.getByRole("button", { name: "Меню: полное, иконки или скрытое" }).click();
  await expect(sb).toHaveAttribute("data-drawer", "open");
  await expect(page.locator(".uk-sb__dim")).toBeVisible();
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await expect(sb).toHaveAttribute("data-drawer", "closed");
  await expect(page.getByRole("navigation", { name: "Разделы склада" })).toBeVisible();
});
