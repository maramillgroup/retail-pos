import { expect, test, type Page } from "@playwright/test";
import { apiAs, pick, printHtml, receiveShoe, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/** «История» разделов (ADR-0135): вкладка — последняя, карточка операции, операции группами, свои действия без права. */
const seed = readSeed();
const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await resetViews(page, seed.users["Дарья"].badge);
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}
const card = (page: Page) => page.locator(".uk-sp");

test("«История» — последней вкладкой в шести разделах; приёмка: карточка, изменения, «Открыть»", async ({ page }) => {
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const doc = await receiveShoe(call, "Туфли для истории", "37", `HIST-${Date.now() % 100000}`);
  for (const [part, name] of [["sales", "Продажи"], ["partners", "Контрагенты"], ["money", "Финансы"], ["staff", "Персонал"], ["settings", "Настройки"], ["stock", "Склад"]] as const) {
    await go(page, `#/${part}/history`);
    const tabs = page.locator(".uk-stabs").first().locator(".uk-stabs__tab, a, span[aria-disabled]");
    await expect(tabs.last(), name).toHaveText("История");
    await expect(page.locator(".uk-stabs [aria-current]").first(), name).toHaveText("История");
    await expect(page.locator(".uk-err"), name).toHaveCount(0);
  }
  await page.getByRole("searchbox", { name: "Поиск" }).last().fill("туфли для истории");
  const row = page.getByRole("table").getByRole("button", { name: /Проведена приёмка/ }).first();
  await row.click();
  await expect(card(page)).toContainText("Кто выполнил");
  await expect(card(page)).toContainText("Туфли для истории · 37");
  await expect(card(page)).toContainText("Дарья");
  await card(page).getByRole("button", { name: "Открыть" }).click();
  await expect(page).toHaveURL(new RegExp(`#/stock/receipts/${doc}`));
});

test("фильтр «Тип операции»: группа отмечается целиком, внутри — по одной", async ({ page }) => {
  await enter(page);
  await go(page, "#/stock/history");
  await page.getByRole("button", { name: /^Фильтры/ }).click();
  const field = page.getByRole("button", { name: "Тип операции", exact: true });
  await field.click();
  const list = page.getByRole("group", { name: "Тип операции" });
  await list.getByRole("checkbox", { name: /^Проведение/ }).first().click();
  await expect(list.getByRole("checkbox", { name: /^Проведение/ }).first()).toHaveAttribute("aria-checked", "true");
  await list.getByRole("button", { name: /показать операции/ }).first().click();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(field).toContainText("Проведение");
  await page.getByRole("button", { name: /^Показать \d+/ }).click();
  await expect(page.getByRole("button", { name: /Проведение/ }).first()).toBeVisible();
  await expect(page.getByRole("table").getByRole("row").nth(1)).toContainText(/Провед/);
});

test("печать списка попадает в историю раздела, блокировка — в «Персонал»", async ({ page }) => {
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  await go(page, "#/stock/receipts");
  await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
  await printHtml(page);
  await expect.poll(async () => (await call<{ rows: { section_code: string; op: string }[] }>("GET", "/history/stock?op=print")).rows[0]?.section_code).toBe("receipts");
  await go(page, "#/home");
  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Заблокировать" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await expect.poll(async () => (await call<{ rows: unknown[] }>("GET", "/history/staff?op=logout")).rows.length).toBeGreaterThan(0);
});

test("продавец видит в «Истории» только свои действия", async ({ page }) => {
  await enter(page);
  const seller = Object.entries(seed.users).at(-1) ?? ["", { pin: "", badge: "" }];
  const call = await apiAs(page, seller[1].badge);
  const list = await call<{ rows: { user: string }[]; options: { users: unknown[] } }>("GET", "/history/sales");
  expect(list.options.users).toEqual([]);
  expect(list.rows.every((r) => r.user.startsWith(seller[0]))).toBe(true);
});

test("ADR-0143: «Контрагенты» — «Покупатели», «Поставщики», «История»; прежние адреса открывают новое место", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Контрагенты" }).click();
  const tabs = page.getByRole("navigation", { name: "Разделы контрагентов" });
  await expect(tabs.getByRole("link")).toHaveText(["Покупатели", "Поставщики", "История"]);
  await go(page, "#/stock/suppliers");
  await expect(page).toHaveURL(/#\/partners\/suppliers$/);
  await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Контрагенты›Поставщики");
  await expect(page.getByRole("table", { name: "Поставщики" })).toBeVisible();
  await go(page, "#/sales/customers");
  await expect(page).toHaveURL(/#\/partners\/customers$/);
  await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Контрагенты›Покупатели");
  for (const [hash, name] of [["#/stock/products", "Разделы склада"], ["#/sales/checks", "Разделы продаж"]] as const) {
    await go(page, hash);
    const own = page.getByRole("navigation", { name });
    await expect(own.getByRole("link").first()).toBeVisible();
    await expect(own.getByRole("link", { name: /^(Покупатели|Поставщики)$/ })).toHaveCount(0);
  }
});
