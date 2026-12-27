import { expect, test, type Page } from "@playwright/test";
import { fits, login, readSeed, register, typePin, watch } from "./helpers";

test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

test("подключение и вход: неверный PIN-код не пускает, верный открывает программу", async () => {
  await register(page);
  await fits(page, "вход");
  await page.getByRole("group", { name: "Сотрудник" }).getByRole("button", { name: /Дарья/ }).click();
  await typePin(page, readSeed().pin === "0000" ? "1111" : "0000");
  await expect(page.getByRole("alert")).toContainText("Неверный PIN-код");
  await login(page);
});

test("меню: у владельца все разделы, каждый подраздел открывается без ошибок", async () => {
  test.setTimeout(180_000);
  await page.getByRole("button", { name: "Меню" }).click();
  const menu = page.getByRole("dialog");
  await expect(menu.getByRole("button")).toHaveText(["КАССА", "Главная", "Продажи", "Склад", "Финансы", "Аналитика", "Персонал", "Помощник", "Настройки", "Сменить сотрудника"]);
  await fits(page, "меню");
  await page.goBack();
  await expect(menu).toBeHidden();
  for (const section of ["Продажи", "Склад", "Финансы", "Аналитика", "Персонал", "Помощник", "Настройки"]) {
    await page.getByRole("button", { name: "Меню" }).click();
    await menu.getByRole("button", { name: section, exact: true }).click();
    const chips = page.getByRole("navigation", { name: section, exact: true });
    await expect(chips).toBeVisible();
    const names = await chips.getByRole("button").allInnerTexts();
    expect(names.length, section).toBeGreaterThan(0);
    for (const name of names) {
      await chips.getByRole("button", { name, exact: true }).click();
      await expect(chips.locator("[aria-current]")).toHaveText(name);
      await expect(page.locator(".m-loading")).toHaveCount(0);
      await page.waitForTimeout(250);
      await expect.soft(page.locator(".m-failed"), `${section} › ${name}`).toHaveCount(0);
      await fits(page, `${section} › ${name}`);
      expect.soft(errors.splice(0), `${section} › ${name}`).toEqual([]);
    }
  }
});
