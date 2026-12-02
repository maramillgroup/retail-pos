import { expect, test, type Page } from "@playwright/test";
import { readSeed } from "./seed";

const seed = readSeed();
const WIDTHS = [1440, 960, 640] as const;
const THEMES = ["light", "dark"] as const;

/** Скриншоты для отчёта о проверке (ТЗ 12.6, шаг 6): 3 ширины × 2 темы. */
async function shots(page: Page, name: string) {
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme });
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow, `${name} ${w}px ${theme}: горизонтальное переполнение`).toBe(false);
      await page.screenshot({ path: `e2e/screenshots/${name}-${w}-${theme}.png`, fullPage: true });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function typePin(page: Page, pin: string) {
  for (const d of pin) await page.getByRole("button", { name: d, exact: true }).click();
}

test.describe.serial("вход в приложение ПК (веха В0)", () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
  });

  test("первый запуск: регистрация компьютера владельцем", async () => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Регистрация компьютера" })).toBeVisible();
    await shots(page, "01-register");
    await page.getByLabel("E-mail владельца").fill(seed.email);
    await page.getByLabel("Пароль").fill("неверный-пароль");
    await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
    await expect(page.getByRole("alert")).toContainText("Неверный e-mail или пароль");
    await page.getByLabel("Пароль").fill(seed.password);
    await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
    await expect(page.getByRole("heading", { name: "Вход в систему" })).toBeVisible();
  });

  test("экран блокировки: сотрудники и вход по временному PIN", async () => {
    await expect(page.getByRole("radio")).toHaveCount(3);
    await shots(page, "02-lock");
    await page.getByRole("radio", { name: "Владелец Д." }).click();
    await typePin(page, seed.users["Владелец"].pin === "0000" ? "1111" : "0000");
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByRole("alert")).toContainText("Неверный PIN-код");
    await typePin(page, seed.users["Владелец"].pin);
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByRole("heading", { name: "Задайте свой PIN-код" })).toBeVisible();
  });

  test("обязательная смена временного PIN: простой отклоняется", async () => {
    await shots(page, "03-change-pin");
    await page.getByLabel("Новый PIN-код", { exact: true }).fill("1234");
    await page.getByLabel("Новый PIN-код ещё раз").fill("1234");
    await page.getByRole("button", { name: "Сохранить" }).click();
    await expect(page.getByRole("alert")).toContainText("Слишком простой PIN-код");
    await page.getByLabel("Новый PIN-код", { exact: true }).fill("4821");
    await page.getByLabel("Новый PIN-код ещё раз").fill("4821");
    await page.getByRole("button", { name: "Сохранить" }).click();
    await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  });

  test("владелец: все разделы меню, Настройки › Роли и права", async () => {
    const menu = page.getByRole("navigation", { name: "Главное меню" });
    await expect(menu.getByRole("link")).toHaveText(["РМК", "Главная", "Продажи", "Склад", "Деньги", "Аналитика", "Персонал", "Помощник", "Настройки"]);
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Главная");
    await page.setViewportSize({ width: 960, height: 900 });
    await expect(page.locator(".shell")).toHaveAttribute("data-menu", "icons");
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator(".shell")).toHaveAttribute("data-menu", "full");
    await shots(page, "04-shell-owner");
    await menu.getByRole("link", { name: "Настройки" }).click();
    const table = page.getByRole("table", { name: "Роли магазина" });
    await expect(table.getByRole("row")).toHaveCount(4);
    await table.getByRole("button", { name: /Прав включено/ }).click();
    await expect(table.getByRole("row").nth(1)).toContainText("Продавец");
    await shots(page, "05-roles");
  });

  test("меню значков и смена своего PIN из меню магазина", async () => {
    await page.getByRole("button", { name: "Меню: полное, значки или скрытое" }).click();
    await expect(page.locator(".shell")).toHaveAttribute("data-menu", "icons");
    await page.getByRole("button", { name: "Меню: полное, значки или скрытое" }).click();
    await page.getByRole("button", { name: "Меню: полное, значки или скрытое" }).click();
    await expect(page.locator(".shell")).toHaveAttribute("data-menu", "full");
    await page.getByRole("button", { name: /Демо-магазин/ }).click();
    await page.getByRole("menuitem", { name: "Сменить свой PIN-код" }).click();
    await expect(page.getByRole("dialog", { name: "Сменить свой PIN-код" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("смена пользователя: продавец входит по бейджу (сканер) и видит только свои разделы", async () => {
    await page.getByRole("button", { name: /Демо-магазин/ }).click();
    await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
    await expect(page.getByRole("heading", { name: "Вход в систему" })).toBeVisible();
    await page.keyboard.type(seed.users["Дана"].badge, { delay: 5 });
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Задайте свой PIN-код" })).toBeVisible();
    await page.getByLabel("Временный PIN-код").fill(seed.users["Дана"].pin);
    await page.getByLabel("Новый PIN-код", { exact: true }).fill("5937");
    await page.getByLabel("Новый PIN-код ещё раз").fill("5937");
    await page.getByRole("button", { name: "Сохранить" }).click();
    const menu = page.getByRole("navigation", { name: "Главное меню" });
    await expect(menu.getByRole("link")).toHaveText(["РМК", "Главная", "Продажи", "Склад", "Персонал", "Помощник"]);
    await shots(page, "06-shell-seller");
    // Раздел, закрытый правами, не открывается и по прямому адресу (сессия хранится в памяти — без перезагрузки).
    await page.evaluate(() => {
      window.location.hash = "#/money";
    });
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Главная");
  });
});
