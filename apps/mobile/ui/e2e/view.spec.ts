import { expect, test, type Page } from "@playwright/test";
import { fits, login, opener, register } from "./helpers";

// Вид всех экранов: надписи видны и стоят по центру кнопок и переключателей, ничего не уходит за край (замечания
// владельца 27.12.2026: «кнопки кривые, в переключателях текст не центрирован»). Проверяется в Chromium и WebKit.
let page: Page;
let open: ReturnType<typeof opener>;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  open = opener(page);
  await page.goto("/phone/");
  await register(page, "Вид экранов");
  await login(page);
});
test.afterAll(() => page.close());

const LISTS = ["stock/products", "stock/receipts", "stock/writeoffs", "stock/repricing", "stock/inventory", "stock/places", "stock/suppliers", "sales/checks", "sales/customers", "sales/orders", "sales/promos", "money/cash", "money/expenses", "staff/employees", "staff/timesheet", "notifications"];
const PAGES = ["home", "money/profit", "analytics/overview", "analytics/goods", "analytics/stock", "analytics/sizes", "analytics/sellers", "settings", "settings/roles", "settings/look", "settings/notify", "settings/phone", "assistant"];
const FORMS = ["sales/orders", "sales/promos", "sales/customers", "money/expenses", "staff/employees", "stock/places", "stock/suppliers"];

for (const at of PAGES)
  test(`экран ${at}`, async () => {
    await open(`#/${at}`);
    await page.waitForTimeout(400);
    await fits(page, at);
  });

for (const at of LISTS)
  test(`список ${at}: строки, фильтры, карточка`, async () => {
    await open(`#/${at}`);
    await page.waitForTimeout(400);
    await fits(page, at);
    const filters = page.getByRole("button", { name: "Фильтры", exact: true });
    if (await filters.count()) {
      await filters.click();
      await expect(page.getByRole("button", { name: "Показать", exact: true })).toBeVisible();
      await page.waitForTimeout(400);
      await fits(page, `${at}, фильтры`);
      await page.getByRole("dialog").getByRole("button", { name: "Закрыть", exact: true }).first().click();
    }
    if (at === "notifications" || !(await page.locator(".m-swipe").count())) return;
    await page.locator(".m-swipe").first().click();
    await page.waitForTimeout(400);
    const tabs = page.locator(".m-chips button");
    for (let i = 0; i < Math.max(1, await tabs.count()); i++) {
      if (await tabs.count()) await tabs.nth(i).click();
      await page.waitForTimeout(300);
      await fits(page, `${at}, карточка, вкладка ${i + 1}`);
    }
  });

for (const at of FORMS)
  test(`новая запись ${at}`, async () => {
    await open(`#/${at}?new=1`);
    await page.waitForTimeout(400);
    await fits(page, `${at}, новая запись`);
  });
