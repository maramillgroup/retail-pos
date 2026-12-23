import { expect, test, type Page } from "@playwright/test";
import { closeShift, pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Касса: серьёзные замечания владельца к b1.13 — 424, 429, 431–435 (ADR-0054). Проверки действиями (ADR-0030). */
const seed = readSeed();

async function login(page: Page) {
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
}

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await login(page);
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

/** Сценарий упал посреди смены — снять сотрудников со смены, иначе они не смогут открыть её в следующих сценариях. */
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const api = `${(process.env.VITE_API_BASE ?? "http://127.0.0.1:8080").replace(/\/$/, "")}/api/v1`;
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  const login = await page.request.post(`${api}/auth/login/badge`, { headers: { "x-device-token": device ?? "" }, data: { code: seed.users["Дарья"].badge } });
  const headers = { authorization: `Bearer ${((await login.json()) as { session_token: string }).session_token}` };
  const state = (await (await page.request.get(`${api}/pos/state`, { headers })).json()) as { staff: { user_id: string }[] };
  for (const p of state.staff) await page.request.post(`${api}/pos/staff/${p.user_id}/end`, { headers, data: {} });
});

/** Новая смена: Дарья и Татьяна (бейджем). */
async function openShift(page: Page) {
  await go(page, "#/pos");
  const dlg = page.getByRole("dialog", { name: "Открытие смены" });
  await dlg.getByLabel("Бейдж или PIN").fill(seed.users["Татьяна"].badge);
  await dlg.getByLabel("Бейдж или PIN").press("Enter");
  await expect(dlg.getByText(/^✓ Татьяна/)).toBeVisible();
  await dlg.getByLabel("Наличные в кассе на начало (размен)").fill("0");
  await dlg.getByRole("button", { name: "Открыть смену" }).click();
  await expect(page.getByRole("heading", { name: "Касса", exact: true })).toBeVisible();
}

async function addFound(page: Page, text = "Сапоги") {
  await page.getByLabel("Сканер или поиск товара").fill(text);
  const sizes = page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: /, размер / });
  await expect(sizes.first()).toBeVisible();
  const inStock = sizes.filter({ hasText: "·" });
  await ((await inStock.count()) ? inStock.first() : sizes.first()).click();
  await expect(page.getByRole("status", { name: /^Итого: / })).not.toHaveAttribute("aria-label", /^Итого: 0\s₸$/);
}

/** «←» — и дождаться, что касса закрылась: меню под ней видно и раньше. */
async function leave(page: Page) {
  await page.getByRole("button", { name: "На главную" }).click();
  await expect(page.getByRole("heading", { name: "Касса", exact: true })).toHaveCount(0);
}

const lines = (page: Page) => page.getByRole("table", { name: "Чек" }).locator("tbody tr");
const heldKey = (page: Page) => page.getByRole("button", { name: /^Отложенные · \d+ F4$/ });
const seller = (page: Page) => page.getByRole("button", { name: "Продавец", exact: true });
const total = async (page: Page) => (await page.getByRole("status", { name: /^Итого: / }).getAttribute("aria-label")) ?? "";

test("424, 435: неверный PIN-код скидку не применяет; отложенный чек хранит скидку и продавца, оплата — без PIN-кода", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await addFound(page);
  const before = await total(page);
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: "Скидка" }).click();
  const disc = page.getByRole("dialog", { name: /^Скидка · / });
  await disc.getByLabel("Скидка на строку").fill("500");
  await expect(disc.locator(".uk-rmk__row", { hasText: "Скидка на строку" })).toBeVisible();
  await disc.getByRole("button", { name: "Дальше — PIN-код" }).click();
  const ask = page.getByRole("dialog", { name: "Ручная скидка" });
  await ask.getByLabel("PIN-код").fill("0000");
  await ask.getByRole("button", { name: "Применить" }).click();
  await expect(ask.getByRole("alert")).toContainText("Неверный PIN-код");
  expect(await total(page)).toBe(before);
  await ask.getByLabel("PIN-код").fill("4821");
  await ask.getByRole("button", { name: "Применить" }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => total(page)).not.toBe(before);
  const discounted = await total(page);

  await pick(page, "Продавец", /^Татьяна/);
  await heldKey(page).click();
  const dlg = page.getByRole("dialog", { name: "Отложенные чеки" });
  await dlg.getByRole("button", { name: /^Отложить текущий чек/ }).click();
  await expect(lines(page)).toHaveCount(0);
  await expect(heldKey(page)).toHaveText(/Отложенные · 1/);
  await heldKey(page).click();
  // Имя набравшего и продавец — в строке отложенного.
  await expect(dlg.getByText(/кто набрал: Дарья С\. · продавец Татьяна/)).toBeVisible();
  await dlg.getByRole("button", { name: "Продолжить" }).click();
  await expect(lines(page)).toHaveCount(1);
  await expect.poll(() => total(page)).toBe(discounted);
  await expect(seller(page)).toContainText("Татьяна");

  // Скидку сервер уже подтвердил — оплата проходит сразу.
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  const pay = page.getByRole("dialog", { name: /^Оплата картой · / });
  await expect(noStock.or(pay)).toBeVisible();
  if (await noStock.isVisible()) {
    await noStock.getByLabel("PIN-код").fill("4821");
    await noStock.getByRole("button", { name: "Продать", exact: true }).click();
  }
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  const done = page.getByRole("dialog", { name: /^Чек № \d+ проведён$/ });
  await expect(done).toBeVisible();
  await done.getByRole("button", { name: "Готово" }).click();
  await expect(heldKey(page)).toHaveText(/Отложенные · 0/);
  await closeShift(page);
});

test("434: продажа без остатка — неверный PIN-код оставляет окно, верный пропускает; другое количество — новый вопрос", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await addFound(page);
  await pick(page, "Продавец", /^Дарья/);
  const more = page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Больше: / });
  for (let i = 0; i < 30 && !(await page.getByRole("table", { name: "Чек" }).getByText(/нет на складе/).first().isVisible()); i++) {
    await more.click();
    await page.waitForTimeout(150);
  }
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
  await page.waitForTimeout(500);
  await page.keyboard.press("F2");
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  await noStock.getByLabel("PIN-код").fill("0000");
  await noStock.getByRole("button", { name: "Продать", exact: true }).click();
  await expect(noStock.getByRole("alert")).toContainText("Неверный PIN-код");
  await noStock.getByLabel("PIN-код").fill("4821");
  await noStock.getByRole("button", { name: "Продать", exact: true }).click();
  const pay = page.getByRole("dialog", { name: /^Оплата картой · / });
  await expect(pay).toBeVisible();
  await pay.getByRole("button", { name: "Отмена" }).click();
  // То же количество уже подтверждено; прибавили пару — спрашивает снова.
  await page.keyboard.press("F2");
  await expect(pay).toBeVisible();
  await pay.getByRole("button", { name: "Отмена" }).click();
  const before = await total(page);
  await more.click();
  await expect.poll(() => total(page)).not.toBe(before);
  await page.keyboard.press("F2");
  await noStock.getByLabel("PIN-код").fill("4821");
  await noStock.getByRole("button", { name: "Продать", exact: true }).click();
  await expect(pay).toBeVisible();
  await pay.getByRole("button", { name: "Отмена" }).click();
  await closeShift(page);
});

test("431, 432, 433: замок, «←» и автоблокировка — чек в «Отложенных»; после входа снова касса", async ({ page }) => {
  await page.clock.install();
  await enter(page);
  await openShift(page);
  // Выход из кассы стрелкой.
  await addFound(page);
  await leave(page);
  await go(page, "#/pos");
  await expect(heldKey(page)).toHaveText(/Отложенные · 1/);
  await expect(lines(page)).toHaveCount(0);
  // Замок.
  await addFound(page);
  await page.locator(".uk-rmk__bar").getByRole("button", { name: "Заблокировать кассу" }).click();
  await expect(page.getByRole("heading", { name: "Вход в систему" })).toBeVisible();
  await login(page);
  await expect(page.getByRole("heading", { name: "Касса", exact: true })).toBeVisible();
  await expect(heldKey(page)).toHaveText(/Отложенные · 2/);
  // Автоблокировка — 30 минут без действий.
  await addFound(page);
  await page.clock.runFor(31 * 60_000);
  await expect(page.getByRole("heading", { name: "Вход в систему" })).toBeVisible();
  await login(page);
  await expect(heldKey(page)).toHaveText(/Отложенные · 3/);
  // «Закрыть смену» с набранным чеком — он тоже отложен, окно спросит об отложенных.
  await addFound(page);
  await closeShift(page);
});

test("429: не на смене — касса предлагает «Начать работу», чужое имя продавцом не подставляется", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await addFound(page);
  await page.locator(".uk-rmk__bar").getByRole("button", { name: "Состав смены" }).click();
  const crew = page.getByRole("dialog", { name: "Состав смены" });
  await crew.locator(".uk-rmk__staff", { hasText: "Дарья" }).getByRole("button", { name: "Окончание работы" }).click();
  await crew.getByRole("alertdialog").getByRole("button", { name: "Подтвердить" }).click();
  await expect(crew.locator(".uk-rmk__staff")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(seller(page)).not.toContainText("Татьяна");
  // «Оплатить» — окно «Начать работу»; чужой бейдж не подходит, свой PIN-код — на смене.
  await page.getByRole("button", { name: /^Оплатить / }).click();
  const start = page.getByRole("dialog", { name: "Начать работу" });
  const field = start.getByLabel("Бейдж или PIN");
  await field.fill(seed.users["Татьяна"].badge);
  await start.getByRole("button", { name: "Начать работу" }).click();
  await expect(start.getByRole("alert")).toContainText("бейдж другого сотрудника");
  // Заново вошли в кассу — предложение сразу.
  await page.keyboard.press("Escape");
  await leave(page);
  await go(page, "#/pos");
  await expect(start).toBeVisible();
  await field.fill("4821");
  await start.getByRole("button", { name: "Начать работу" }).click();
  await expect(start).toHaveCount(0);
  // Набранный до этого чек — в «Отложенных».
  await expect(heldKey(page)).toHaveText(/Отложенные · 1/);
  await closeShift(page);
});
