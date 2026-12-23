import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Набор 1 (ADR-0047) — касса и смена: 316, 318, 319, 321, 322, 323, 281, 354, 355, 356; 274 / 324 — «Продажи › Чеки» и
 * «Деньги › Касса». Проверки действиями, без снимков (ADR-0030).
 */
const seed = readSeed();


/** «Закрыть смену» — значок на полосе кассы (ТЗ ревизии 255, замечание 326). */
async function menuCloseShift(page: Page) {
  await page.locator(".uk-rmk__bar").getByRole("button", { name: "Закрыть смену" }).click();
}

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

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

async function openShift(page: Page) {
  await go(page, "#/pos");
  const open = page.getByRole("button", { name: "Открыть смену" });
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  await expect(open.or(sale)).toBeVisible();
  if (await open.isVisible()) {
    await page.getByLabel("Наличные в кассе на начало").fill("0");
    await open.click();
  }
  await expect(sale).toBeVisible();
}

/** Размер товара из списка под полем скана. */
async function addFound(page: Page, text = "Сапоги") {
  await page.getByLabel("Сканер или поиск товара").fill(text);
  const sizes = page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: /, размер / });
  await expect(sizes.first()).toBeVisible();
  const inStock = sizes.filter({ hasText: "·" });
  await ((await inStock.count()) ? inStock.first() : sizes.first()).click();
}

async function payCash(page: Page) {
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Наличные" }).click();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  const pay = page.getByRole("dialog", { name: /^Оплата наличными · / });
  await expect(noStock.or(pay)).toBeVisible();
  if (await noStock.isVisible()) {
    await noStock.getByLabel("PIN-код").fill("4821");
    await noStock.getByRole("button", { name: "Продать", exact: true }).click();
  }
  return pay;
}

test("набор 1: оплата, суммы с пробелами, отложенные, поиск, фокус, позиции", async ({ page }) => {
  await enter(page);
  await openShift(page);
  const scan = page.getByLabel("Сканер или поиск товара");

  // 322: пока сервер ищет — признак загрузки под полем.
  await scan.fill("Сап");
  await expect(page.getByRole("status", { name: /^(Ищем…|Ничего не найдено)$/ }).or(page.getByRole("listbox", { name: "Найденные товары" }))).toBeVisible();
  await scan.fill("нет такого товара");
  await expect(page.getByRole("status", { name: "Ничего не найдено" })).toBeVisible();

  // 281: после «+», «−» и × фокус — в поле скана; 323: «Позиций» — строки чека.
  await addFound(page);
  await expect(scan).toBeFocused();
  const table = page.getByRole("table", { name: "Чек" });
  await table.getByRole("button", { name: /^Больше: / }).first().click();
  await expect(scan).toBeFocused();
  await table.getByRole("button", { name: /^Меньше: / }).first().click();
  await expect(scan).toBeFocused();
  await addFound(page, "Ботильоны");
  await expect(page.getByText("Позиций", { exact: true }).locator("..")).toContainText("2");

  // 321: отложили, продолжили — в «Отложенных» его больше нет, пока он в работе.
  await page.getByRole("button", { name: /^Отложенные · \d+ F4$/ }).click();
  const heldDlg = page.getByRole("dialog", { name: "Отложенные чеки" });
  await heldDlg.getByRole("button", { name: /^Отложить текущий чек/ }).click();
  await expect(table.locator("tbody tr")).toHaveCount(0);
  const heldKey = page.getByRole("button", { name: /^Отложенные · \d+ F4$/ });
  // Счётчик обновляется после ответа сервера — ждём, пока отложенный чек в нём появится.
  await expect(heldKey).toHaveText(/Отложенные · [1-9]\d*/);
  const before = Number(((await heldKey.textContent()) ?? "").match(/·\s*(\d+)/)?.[1] ?? "0");
  await heldKey.click();
  // 323: в «Отложенных» — те же «2 позиции».
  await expect(heldDlg.getByText(/^2 позиции/).first()).toBeVisible();
  await heldDlg.getByRole("button", { name: "Продолжить" }).first().click();
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(page.getByRole("button", { name: `Отложенные · ${before - 1} F4` })).toBeVisible();

  // 316, 318: «Получено» с пробелами разрядов; ошибка «меньше» не держится после исправления.
  const pay = await payCash(page);
  const got = pay.getByLabel("Получено от покупателя");
  await got.pressSequentially("1", { delay: 300 });
  await got.fill("");
  await got.pressSequentially("100000", { delay: 150 });
  await expect(got).toHaveValue("100 000");
  await expect(pay.getByRole("alert")).toHaveCount(0);
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  const done = page.getByRole("dialog", { name: /^Чек № \d+ проведён$/ });
  await expect(done).toBeVisible();
  await done.getByRole("button", { name: "Готово" }).click();
  // Смену этого компьютера закрываем: сотрудник не может быть на двух сменах, а следующие сценарии — с другого.
  await closeShift(page);
});

async function closeShift(page: Page) {
  await menuCloseShift(page);
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  const expected = close.locator(".uk-rmk__row", { hasText: "Должно быть в кассе" }).locator("span").nth(1);
  await expect(expected).toBeVisible();
  await close.getByLabel("Посчитайте наличные в кассе").fill((await expected.innerText()).replace(/[^\d,]/g, ""));
  await close.getByRole("button", { name: "Закрыть смену" }).click();
  await close.getByRole("alertdialog").getByRole("button", { name: "Закрыть без Z-отчёта" }).click();
  const held = close.getByRole("alertdialog").filter({ hasText: /^Отложенных чеков: / });
  if (await held.isVisible().catch(() => false)) await held.getByRole("button", { name: "Удалить и закрыть" }).click();
  await page.getByRole("dialog", { name: /^Смена № \d+ закрыта$/ }).getByRole("button", { name: "Готово" }).click();
}

test("набор 1: закрытие смены, размен на завтра, «Наличные за смену», «Продажи › Чеки», «Деньги › Касса»", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await addFound(page);
  const pay = await payCash(page);
  await pay.getByRole("button", { name: "Без сдачи" }).click();
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  await page.getByRole("dialog", { name: /^Чек № \d+ проведён$/ }).getByRole("button", { name: "Готово" }).click();

  // 319: «Закрыть смену» в окне — главная кнопка набора рядом с «Отмена»; 354: размен не ввели — остаётся всё
  // посчитанное.
  await menuCloseShift(page);
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  const expected = close.locator(".uk-rmk__row", { hasText: "Должно быть в кассе" }).locator("span").nth(1);
  await expect(expected).toBeVisible();
  const sum = (await expected.innerText()).replace(/[^\d,]/g, "");
  await close.getByLabel("Посчитайте наличные в кассе").fill(sum);
  await expect(close.getByLabel("Посчитайте наличные в кассе")).toHaveValue(/\d \d{3}$/);
  await expect(close.getByRole("button", { name: "Отмена" })).toBeVisible();
  const btn = close.getByRole("button", { name: "Закрыть смену" });
  expect(await btn.evaluate((el) => el.className)).toContain("uk-rmk__btn--go");
  await btn.click();
  await close.getByRole("alertdialog").getByRole("button", { name: "Закрыть без Z-отчёта" }).click();
  const held = close.getByRole("alertdialog").filter({ hasText: /^Отложенных чеков: / });
  if (await held.isVisible().catch(() => false)) await held.getByRole("button", { name: "Удалить и закрыть" }).click();
  await page.getByRole("dialog", { name: /^Смена № \d+ закрыта$/ }).getByRole("button", { name: "Готово" }).click();
  // 354: новая смена — размен из посчитанного.
  const amount = sum.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  await expect(page.getByText(new RegExp(`Прошлую смену закрыли с разменом ${amount.replace(/ /g, "\\s")}\\s₸`))).toBeVisible();

  // 274 / 324: «Деньги › Касса» — смена в списке, строка открывает смену; 355, 356 — наличные и итоги.
  await go(page, "#/money");
  await expect(page.getByRole("group", { name: "Касса сейчас" })).toBeVisible();
  const shifts = page.getByRole("table", { name: "Смены" });
  // В строке теперь галочка выбора (замечание 370) — открываем по ссылке строки.
  await shifts.getByRole("button", { name: /^Смена № \d+/ }).first().click();
  await expect(page).toHaveURL(/#\/money\/shifts\/[0-9a-f-]{36}$/);
  const cash = page.getByRole("table", { name: "Наличные за смену" });
  await expect(cash.getByRole("row", { name: /Продажи наличными · \d+ чек/ })).toBeVisible();
  await expect(cash.getByRole("row", { name: /Должно быть в кассе/ })).toBeVisible();
  await expect(cash.getByRole("row", { name: /Посчитано при закрытии/ })).toContainText("сходится");
  await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Возвраты:");

  // «Продажи › Чеки» — чек в списке, строка открывает чек.
  await go(page, "#/sales");
  const checks = page.getByRole("table", { name: "Чеки" });
  await checks.getByRole("button", { name: /^Чек № \d+/ }).first().click();
  await expect(page).toHaveURL(/#\/sales\/checks\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: /^Чек № \d+/ })).toBeVisible();
  await expect(page.getByRole("table", { name: "Товары" })).toBeVisible();
});

test("328: Delete и Backspace вне поля ввода нигде не «Назад»", async ({ page }) => {
  await enter(page);
  for (const hash of ["#/home", "#/sales", "#/stock/products", "#/stock/receipts", "#/money", "#/settings/look", "#/notifications", "#/pos"]) {
    await go(page, hash);
    await expect(page).toHaveURL(new RegExp(`${hash.replace(/\//g, "\\/")}$`));
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Delete");
    await page.waitForTimeout(200);
    await expect(page, `${hash}: Backspace / Delete увели назад`).toHaveURL(new RegExp(`${hash.replace(/\//g, "\\/")}$`));
  }
});

test("326: «Заблокировать кассу» — экран блокировки, смена остаётся открытой", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await page.locator(".uk-rmk__bar").getByRole("button", { name: "Заблокировать кассу" }).click();
  await expect(page.getByRole("heading", { name: "Вход в систему" })).toBeVisible();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await go(page, "#/pos");
  // Смена не закрылась — сразу продажа, без «Открыть смену».
  await expect(page.getByRole("heading", { name: "Касса", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Открыть смену" })).toHaveCount(0);
  await closeShift(page);
});
