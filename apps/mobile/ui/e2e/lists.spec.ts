import { expect, test, type Page } from "@playwright/test";
import { fits, login, opener, register, swipe, watch } from "./helpers";

test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];
let open: (hash: string) => Promise<void>;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Телефон для списков");
  await login(page);
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

test("карточки: первая строка каждого списка открывается, все вкладки без ошибок, «Назад» возвращает в список", async () => {
  for (const list of ["stock/products", "stock/receipts", "stock/writeoffs", "stock/revaluations", "stock/suppliers", "sales/customers", "staff/employees"]) {
    await open(`#/${list}`);
    const row = page.locator(".m-rows .m-row").first();
    await expect(row, list).toBeVisible();
    await row.click();
    await expect(page.getByRole("button", { name: "Назад" }), list).toBeVisible();
    await expect(page.locator(".m-loading"), list).toHaveCount(0);
    await expect.soft(page.locator(".m-failed"), list).toHaveCount(0);
    const chips = page.locator(".m-app > .m-chips");
    if (await chips.count())
      for (const b of await chips.getByRole("button").all()) {
        await b.click();
        await fits(page, `${list}: вкладка`);
      }
    await fits(page, list);
    await page.getByRole("button", { name: "Назад" }).click();
    await expect(page.locator(".m-rows .m-row").first(), list).toBeVisible();
    expect.soft(errors.splice(0), list).toEqual([]);
  }
});

test("«+»: форма новой записи открывается и закрывается", async () => {
  for (const [at, title] of [
    ["stock/suppliers?new=1", "Новый поставщик"],
    ["stock/places?new=place", "Новое место"],
    ["stock/places?new=rack", "Новый стеллаж"],
    ["sales/promos?new=1", "Новая акция"],
    ["sales/orders?new=1", "Новый заказ"],
    ["money/expenses?new=1", "Новый расход"],
    ["staff/employees?new=1", "Новый сотрудник"],
  ] as const) {
    await open(`#/${at}`);
    await expect(page.locator(".m-head h1"), at).toHaveText(title);
    await expect(page.locator(".m-desk").getByRole("textbox").first(), at).toBeVisible();
    await fits(page, at);
    // Название — один раз, в шапке (замечание 835).
    const twice = page.locator(".uk-page > .uk-sp > .uk-sp__head .uk-sp__title");
    if (await twice.count()) expect.soft((await twice.first().boundingBox())?.width, at).toBeLessThanOrEqual(1);
    expect.soft(errors.splice(0), at).toEqual([]);
  }
});

test("расход: месяц — словом", async () => {
  await open("#/money/expenses");
  const row = page.locator(".m-rows .m-row").first();
  if (!(await row.count())) {
    await open("#/money/expenses?new=1");
    await page.getByLabel(/^Сумма/).first().fill("5000");
    await page.getByRole("button", { name: /^(Записать|Добавить|Сохранить)/ }).last().click();
    await open("#/money/expenses");
  }
  await row.click();
  await expect(page.locator(".m-facts", { hasText: "Месяц" })).toContainText(/[А-Я][а-я]+ 20\d\d/);
});

test("строка списка: сдвиг влево — действия, долгое нажатие — выделение", async () => {
  await open("#/stock/products");
  const row = page.locator(".m-rows .m-row").first();
  await swipe(page, row, -200);
  await expect(page.locator(".m-swipe__side[data-at=right]").first().getByRole("button", { name: "Поделиться" })).toBeVisible();
  await row.click();
  await swipe(page, row, 90);
  await page.locator(".m-swipe__side[data-at=left]").first().getByRole("button", { name: "Печать" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const box = await row.boundingBox();
  if (!box) throw new Error("нет строки");
  await page.mouse.move(box.x + 100, box.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
  await expect(row).toHaveAttribute("aria-pressed", "true");
  await fits(page, "выделение");
});

test("поиск, уведомления и «Этот телефон»", async () => {
  await open("#/search");
  await page.getByRole("searchbox").fill("туфли");
  await expect(page.locator(".m-row").first()).toBeVisible();
  await open("#/notifications");
  await expect(page.getByRole("heading", { name: "Уведомления" })).toBeVisible();
  await open("#/settings/phone");
  await page.getByRole("radio", { name: "Плотные строки" }).click();
  await open("#/stock/products");
  await expect(page.locator(".m-scroll")).toHaveAttribute("data-look", "compact");
  await fits(page, "плотные строки");
});

test("карточка сотрудника: разделы — лентой, на экране один", async () => {
  await open("#/staff/employees");
  await page.locator(".m-rows .m-row").first().click();
  const bar = page.getByRole("navigation", { name: "Разделы карточки" });
  await expect(bar.getByRole("button", { name: "Основное" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".m-desk .uk-ds")).toHaveCount(0);
  await expect(page.locator(".m-desk .uk-kpis")).toBeVisible();
  for (const name of ["Вход в программу", "Смены", "История"]) {
    await bar.getByRole("button", { name, exact: true }).click();
    await expect(page.locator(".m-desk .uk-ds")).toHaveCount(1);
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(page.locator(".m-desk .uk-kpis")).toBeHidden();
  }
  await bar.getByRole("button", { name: "Основное" }).click();
  await expect(page.locator(".m-desk .uk-kpis")).toBeVisible();
});
