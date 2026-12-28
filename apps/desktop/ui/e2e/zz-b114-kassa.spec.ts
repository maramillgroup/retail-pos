import { expect, test, type Page } from "@playwright/test";
import { closeStep, closeShift, finishShift, leaveShift, menuCloseShift, pick, scanCode, typePin, openTill } from "./helpers";
import { readSeed } from "./seed";

/**
 * Касса и смены, замечания владельца к b1.13: 424, 429, 431–435 (ADR-0054), 379, 382, 386–392, 417, 420, 422, 425–427.
 * Проверки действиями (ADR-0030).
 */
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

/** Сценарий упал посреди смены — закрыть её, иначе они не смогут открыть её в следующих сценариях. */
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const api = `${(process.env.VITE_API_BASE ?? "http://127.0.0.1:8080").replace(/\/$/, "")}/api/v1`;
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  const login = await page.request.post(`${api}/auth/login/badge`, { headers: { "x-device-token": device ?? "" }, data: { code: seed.users["Дарья"].badge } });
  const headers = { authorization: `Bearer ${((await login.json()) as { session_token: string }).session_token}` };
  const state = (await (await page.request.get(`${api}/pos/state`, { headers })).json()) as { shift: unknown };
  if (!state.shift) return;
  const { cash_expected: cash } = (await (await page.request.get(`${api}/pos/shifts/current/report`, { headers })).json()) as { cash_expected: number };
  const data = { cash_counted: cash, cash_next: 0, diff_reason_id: null, diff_comment: null, z_sum: null, z_number: null, drop_held: true, confirmation: { by: "badge", code: seed.users["Дарья"].badge } };
  await page.request.post(`${api}/pos/shifts/current/close`, { headers, data });
});

/** Новая смена: Дарья и Татьяна (бейджем). */
async function openShift(page: Page) {
  await go(page, "#/pos");
  const dlg = page.getByRole("dialog", { name: "Открытие смены" });
  // Окно открылось и слушает сканер: курсор окно ставит вместе с этим.
  await expect(dlg).toBeFocused();
  await openTill(page, seed.users["Татьяна"].badge);
  await expect(page.getByRole("heading", { name: "Касса", exact: true })).toBeVisible();
  // Курсор в поле скана ставит сама касса: с этого места она слушает и клавиши F.
  await expect(page.getByLabel("Сканер или поиск товара")).toBeFocused();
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
  await expect(disc.locator(".uk-rmk__row", { hasText: "Скидка на строку" })).toContainText("₸");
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
  await expect(dlg.getByText(/кассир: Дарья С\. · продавец Татьяна/)).toBeVisible();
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

test("444, 445: окно с вводом щелчок мимо не закрывает, Esc закрывает; «Дальше» сразу после суммы открывает PIN-код", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await addFound(page);
  // Окно просмотра закрывается и щелчком мимо.
  const held = page.getByRole("dialog", { name: "Отложенные чеки" });
  await heldKey(page).click();
  await expect(held).toBeVisible();
  await page.mouse.click(8, 300);
  await expect(held).toHaveCount(0);

  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: "Скидка" }).click();
  const disc = page.getByRole("dialog", { name: /^Скидка · / });
  const sum = disc.getByLabel("Скидка на строку");
  // Расчёт сервера идёт полсекунды: «Дальше» нажата раньше ответа.
  await page.route("**/pos/quote", async (route) => {
    await new Promise((r) => setTimeout(r, 500));
    await route.continue();
  });
  await sum.fill("500");
  await page.mouse.click(8, 300);
  await expect(sum).toHaveValue("500");
  await sum.fill("600");
  await disc.getByRole("button", { name: "Дальше — PIN-код" }).click();
  const ask = page.getByRole("dialog", { name: "Ручная скидка" });
  await expect(ask).toContainText("600");
  await page.unroute("**/pos/quote");

  await ask.getByLabel("PIN-код").fill("48");
  await page.mouse.click(8, 300);
  await expect(ask.getByLabel("PIN-код")).toHaveValue("48");
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await closeShift(page);
});

test("434: продажа без остатка — неверный PIN-код оставляет окно, верный пропускает; другое количество — новый вопрос", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await addFound(page);
  await pick(page, "Продавец", /^Дарья/);
  const more = page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Больше: / });
  for (let i = 0; i < 30 && !(await page.getByRole("table", { name: "Чек" }).getByText(/в наличии \d+$/).first().isVisible()); i++) {
    await more.click();
    await page.waitForTimeout(150);
  }
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
  // Сразу после «+»: касса ждёт новый расчёт, а не открывает оплату по старому.
  await more.click();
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
  await expect(page.getByRole("region", { name: "Вход", exact: true })).toBeVisible();
  await login(page);
  await expect(page.getByRole("heading", { name: "Касса", exact: true })).toBeVisible();
  await expect(heldKey(page)).toHaveText(/Отложенные · 2/);
  // Автоблокировка — 30 минут без действий.
  await addFound(page);
  await page.clock.runFor(31 * 60_000);
  await expect(page.getByRole("region", { name: "Вход", exact: true })).toBeVisible();
  await login(page);
  await expect(heldKey(page)).toHaveText(/Отложенные · 3/);
  // «Закрыть смену» с набранным чеком — он тоже отложен, окно спросит об отложенных.
  await addFound(page);
  await closeShift(page);
});

test("118: программу закрыли с набранным чеком — после запуска он в «Отложенных» с именем набравшего", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await addFound(page);
  // Окно закрыли и открыли заново: память программы пуста, вход — с начала.
  await page.reload();
  await expect(page.getByRole("region", { name: "Вход", exact: true })).toBeVisible();
  await login(page);
  await go(page, "#/pos");
  await expect(heldKey(page)).toHaveText(/Отложенные · 1/);
  await expect(lines(page)).toHaveCount(0);
  await heldKey(page).click();
  const list = page.getByRole("dialog", { name: "Отложенные чеки" });
  await expect(list).toContainText("Дарья");
  await page.keyboard.press("Escape");
  // Перезапуск ещё раз — второго такого же чека нет.
  await page.reload();
  await login(page);
  await go(page, "#/pos");
  await expect(heldKey(page)).toHaveText(/Отложенные · 1/);
  await closeShift(page);
});

test("429, 1144: не на смене — «Оплатить» отмечает вошедшего само, чужое имя продавцом не подставляется", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await addFound(page);
  await page.locator(".uk-rmk__bar").getByRole("button", { name: "Состав смены" }).click();
  const crew = page.getByRole("dialog", { name: "Состав смены" });
  await crew.locator(".uk-rmk__staff", { hasText: "Дарья" }).getByRole("button", { name: "Окончание работы" }).click();
  // 900: со смены — только со своим кодом; чужой бейдж без права не снимает.
  const end = page.getByRole("dialog", { name: /^Дарья.* заканчивает работу\?$/ });
  await scanCode(page, seed.users["Татьяна"].badge);
  await expect(end.getByRole("alert")).toContainText("Со смены сотрудник уходит сам");
  await scanCode(page, seed.users["Дарья"].badge);
  await expect(end).toHaveCount(0);
  await expect(crew.locator(".uk-rmk__staff")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(seller(page)).not.toContainText("Татьяна");
  // «Оплатить» — вошедший снова на смене и он же продавец, без окна и PIN-кода (ADR-0113); оплата продолжается.
  await page.getByRole("button", { name: /^Оплатить / }).click();
  const pay = page.getByRole("dialog", { name: /^Оплата / });
  await expect(pay).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pay).toHaveCount(0);
  await expect(seller(page)).toContainText("Дарья");
  await page.locator(".uk-rmk__bar").getByRole("button", { name: "Состав смены" }).click();
  await expect(crew.locator(".uk-rmk__staff")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(crew).toHaveCount(0);
  // Касса закрыта с набранным чеком — он в «Отложенных».
  await leave(page);
  await go(page, "#/pos");
  await expect(heldKey(page)).toHaveText(/Отложенные · 1/);
  await closeShift(page);
});

test("903: «Окончание работы» последнего на смене ведёт к закрытию смены, без него он не уходит", async ({ page }) => {
  await enter(page);
  await openShift(page);
  const crew = page.getByRole("dialog", { name: "Состав смены" });
  const ends = (who: string) => crew.locator(".uk-rmk__staff", { hasText: who }).getByRole("button", { name: "Окончание работы" }).click();
  await page.locator(".uk-rmk__bar").getByRole("button", { name: "Состав смены" }).click();
  await ends("Татьяна");
  await scanCode(page, seed.users["Татьяна"].badge);
  await expect(crew.locator(".uk-rmk__staff")).toHaveCount(1);
  await ends("Дарья");
  const closing = page.getByRole("dialog", { name: "Закрытие смены" });
  await expect(closing).toContainText("уходит со смены последним");
  // Передумали — сотрудник остаётся на смене.
  await page.keyboard.press("Escape");
  await expect(closing).toHaveCount(0);
  await page.locator(".uk-rmk__bar").getByRole("button", { name: "Состав смены" }).click();
  await expect(crew.locator(".uk-rmk__staff", { hasText: "Дарья" })).toBeVisible();
  await page.keyboard.press("Escape");
  await closeShift(page);
});

test("1144: открытие смены — остаток прошлой смены и одна кнопка, без ввода суммы и PIN-кода", async ({ page }) => {
  await enter(page);
  await go(page, "#/pos");
  const dlg = page.getByRole("dialog", { name: "Открытие смены" });
  await expect(dlg.getByText(/^✓ Дарья/)).toBeVisible();
  await expect(dlg.getByRole("textbox")).toHaveCount(0);
  await expect(dlg.getByRole("status")).toHaveAccessibleName(/^В кассе.*: 0\s₸$/);
  // Общий компьютер: «Сменить сотрудника» — экран входа.
  await dlg.getByRole("button", { name: "Сменить сотрудника" }).click();
  await expect(page.getByRole("button", { name: "Войти" })).toBeVisible();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await go(page, "#/pos");
  await openTill(page);
  await closeShift(page);
});

test("447, 1144: «Отметить сотрудника» — те же кружки: сотрудник из списка, Enter, ошибка в окне, бейдж", async ({ page }) => {
  await enter(page);
  await go(page, "#/pos");
  await openTill(page);
  await page.locator(".uk-rmk__bar").getByRole("button", { name: "Состав смены" }).click();
  await page.getByRole("dialog", { name: "Состав смены" }).getByRole("button", { name: "Отметить сотрудника" }).click();
  const dlg = page.getByRole("dialog", { name: "Отметить сотрудника" });
  const pin = dlg.getByLabel("PIN-код");
  const ok = dlg.getByRole("button", { name: "Отметить на смене" });
  await ok.click();
  await expect(dlg.getByRole("alert")).toHaveText("Выберите сотрудника");
  // Кто уже на смене, того в списке нет.
  await dlg.getByRole("button", { name: "Сотрудник", exact: true }).click();
  await expect(page.getByRole("listbox", { name: "Сотрудник" }).getByRole("option", { name: /Дарья/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await pick(page, "Сотрудник", "Татьяна — Продавец");
  await expect(pin).toBeFocused();
  await pin.fill("12");
  await ok.click();
  await expect(dlg.getByRole("alert")).toHaveText("Введите PIN-код из 4 цифр или отсканируйте бейдж");
  await scanCode(page, seed.users["Татьяна"].badge);
  await expect(page.getByRole("dialog", { name: "Состав смены" }).locator(".uk-rmk__staff", { hasText: "Татьяна" })).toBeVisible();
  await page.keyboard.press("Escape");
  await closeShift(page);
});

/** Способ оплаты — «Карта», чек проведён; окно «Чек проведён» остаётся открытым. */
async function payCard(page: Page) {
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  await provePay(page, /^Оплата картой · /);
}

async function provePay(page: Page, title: RegExp) {
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  const pay = page.getByRole("dialog", { name: title });
  await expect(noStock.or(pay)).toBeVisible();
  if (await noStock.isVisible()) {
    await noStock.getByLabel("PIN-код").fill("4821");
    await noStock.getByRole("button", { name: "Продать", exact: true }).click();
  }
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  await expect(page.getByRole("dialog", { name: /^Чек № \d+ проведён$/ })).toBeVisible();
}

test("379, 390: «Оплатить» видна на 960 и 640 px при 115 %, окна кассы — по центру", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await addFound(page);
  const pay = page.getByRole("button", { name: /^Оплатить / });
  const keys = page.getByRole("navigation", { name: "Операции" });
  for (const [width, height, scale] of [[960, 700, "115"], [640, 700, "115"], [640, 700, "100"], [1300, 620, "115"]] as [number, number, string][]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((s) => (document.documentElement.dataset.scale = s), scale);
    const at = `${width} px, ${scale} %`;
    await expect(pay, at).toBeInViewport({ ratio: 0.99 });
    const [p, k] = [await pay.boundingBox(), await keys.boundingBox()];
    expect((p?.y ?? 0) + (p?.height ?? 0), at).toBeLessThanOrEqual((k?.y ?? 0) + 1);
  }
  await page.evaluate(() => (document.documentElement.dataset.scale = "100"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press("F8");
  const win = await page.getByRole("dialog", { name: "Внесение / изъятие" }).boundingBox();
  expect(Math.abs((win?.y ?? 0) + (win?.height ?? 0) / 2 - 450)).toBeLessThan(3);
  // 392: причина не выбрана — красная рамка у поля.
  await page.getByRole("dialog", { name: "Внесение / изъятие" }).getByRole("button", { name: "Провести" }).click();
  await expect(page.getByRole("dialog", { name: "Внесение / изъятие" }).getByRole("button", { name: "Причина", exact: true })).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Escape");
  await closeShift(page);
});

test("386, 387, 388: товар стрелками и Enter; «Штрихкод не найден» до следующего действия; «В магазине» — число", async ({ page }) => {
  await enter(page);
  await openShift(page);
  const scan = page.getByLabel("Сканер или поиск товара");
  await scan.fill("2999999999999");
  await scan.press("Enter");
  const missing = page.getByRole("alert").filter({ hasText: "2999999999999 не найден" });
  await expect(missing).toBeVisible();
  await scan.fill("Сапоги");
  const list = page.getByRole("listbox", { name: "Найденные товары" });
  await expect(list).toBeVisible();
  await expect(missing).toHaveCount(0);
  await scan.press("ArrowDown");
  const active = list.locator("[data-active]");
  await expect(active).toHaveCount(1);
  const first = await active.getAttribute("aria-label");
  await scan.press("ArrowRight");
  await expect(active).toHaveCount(1);
  expect(await active.getAttribute("aria-label")).not.toBe(first);
  await scan.press("Enter");
  await expect(lines(page)).toHaveCount(1);
  await expect(list).toHaveCount(0);
  await expect(lines(page).first().locator('td[data-c="st"]')).toHaveText(/^(−?\d+|последняя пара)$/);
  // Со сканом неизвестного кода ошибка уходит и от «+».
  await scan.fill("2999999999999");
  await scan.press("Enter");
  await expect(missing).toBeVisible();
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Больше: / }).click();
  await expect(missing).toHaveCount(0);
  await closeShift(page);
});

test("382, 417, 422: ошибка «Смешанной» — у поля и уходит сама; после чека — «Наличные»; возврат показывает суммы по способам", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await addFound(page);
  await pick(page, "Продавец", /^Татьяна/);
  const methods = page.getByRole("radiogroup", { name: "Способ оплаты" });
  await methods.getByRole("radio", { name: "Смешанная" }).click();
  const part = page.getByRole("complementary", { name: "Итог и оплата" }).getByLabel("Наличными");
  await page.getByRole("button", { name: /^Оплатить / }).click();
  await expect(part).toHaveAttribute("aria-invalid", "true");
  await part.fill("99999999");
  await expect(part).toHaveAttribute("aria-invalid", "true");
  await part.fill("1000");
  await expect(part).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.locator(".uk-rmk__check").getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: /^Оплатить / }).click();
  await provePay(page, /^Смешанная оплата · /);
  const done = page.getByRole("dialog", { name: /^Чек № \d+ проведён$/ });
  const no = ((await done.getByRole("heading").innerText()).match(/№ (\d+)/) ?? [])[1];
  // 391: курсор — сразу в поле номера.
  await done.getByRole("button", { name: "Отправить в WhatsApp" }).click();
  await expect(done.getByLabel("Телефон покупателя")).toBeFocused();
  await done.getByRole("button", { name: "Готово" }).click();
  await expect(methods.getByRole("radio", { name: "Наличные" })).toHaveAttribute("aria-checked", "true");

  // 420: возврат — из карточки чека; «История» с продажей.
  await go(page, "#/sales");
  await page.getByRole("table", { name: "Чеки" }).getByRole("button", { name: `Чек № ${no}`, exact: true }).click();
  await expect(page.getByRole("table", { name: "История чека" }).getByRole("row", { name: /Продажа/ })).toBeVisible();
  await page.getByRole("button", { name: "Оформить возврат" }).click();
  const ret = page.getByRole("dialog", { name: `Возврат по чеку № ${no}` });
  await expect(ret.getByText(/^Наличными 1\s000\s₸, картой [\d\s]+₸\.$/)).toBeVisible();
  await ret.getByRole("button", { name: /^Вернуть \d/ }).click();
  await expect(ret.getByRole("button", { name: "Причина возврата", exact: true })).toHaveAttribute("aria-invalid", "true");
  await pick(ret, "Причина возврата", "Не подошёл размер");
  await ret.getByRole("button", { name: /^Вернуть \d/ }).click();
  const ask = page.getByRole("dialog", { name: /^Вернуть / });
  await expect(ask).toContainText(/Наличными 1\s000\s₸, картой/);
  await ask.getByLabel("PIN-код").fill("4821");
  await ask.getByRole("button", { name: "Вернуть", exact: true }).click();
  const back = page.getByRole("dialog", { name: /^Возврат № \d+‑В проведён$/ });
  await back.getByRole("button", { name: "Готово" }).click();
  // 428: продавец возврата — из исходного чека.
  await page.keyboard.press("F7");
  const hist = page.getByRole("dialog", { name: "История чеков смены" });
  await hist.getByRole("button", { name: /^Возврат № / }).or(hist.getByRole("link", { name: /^Возврат № / })).first().click();
  await expect(page.getByRole("dialog", { name: /^Возврат № / }).locator(".uk-rmk__meta")).toContainText("Продавец: Татьяна");
  await page.keyboard.press("Escape");
  await closeShift(page);
});

test("425, 426, 427: скидку можно изменить и убрать; размен больше посчитанного — сразу у поля; «Изъято при закрытии»", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await addFound(page);
  const full = await total(page);
  const table = page.getByRole("table", { name: "Чек" });
  await table.getByRole("button", { name: "Скидка" }).click();
  const disc = page.getByRole("dialog", { name: /^Скидка · / });
  const apply = async (sum: string) => {
    await disc.getByLabel("Скидка на строку").fill(sum);
    await expect(disc.locator(".uk-rmk__row", { hasText: "Скидка на строку" })).toContainText(sum);
    await disc.getByRole("button", { name: "Дальше — PIN-код" }).click();
    const ask = page.getByRole("dialog", { name: "Ручная скидка" });
    await ask.getByLabel("PIN-код").fill("4821");
    await ask.getByRole("button", { name: "Применить" }).click();
    await expect(ask).toHaveCount(0);
  };
  await apply("500");
  const change = table.getByRole("button", { name: /^Изменить скидку: / });
  await expect(change).toContainText("500");
  await change.click();
  await expect(disc.getByLabel("Скидка на строку")).toHaveValue("500");
  await apply("700");
  await expect(change).toContainText("700");
  await change.click();
  await disc.getByRole("button", { name: "Убрать скидку" }).click();
  await expect(change).toHaveCount(0);
  await expect.poll(() => total(page)).toBe(full);
  await pick(page, "Продавец", /^Дарья/);
  await payCard(page);
  await page.getByRole("dialog", { name: /^Чек № \d+ проведён$/ }).getByRole("button", { name: "Готово" }).click();

  await menuCloseShift(page);
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  await close.getByLabel("Посчитайте наличные в кассе").fill("5000");
  await pick(close, "Причина расхождения", "Ошибка сдачи");
  await closeStep(close, "Размен на завтра");
  await close.getByLabel("Оставить на размен на завтра").fill("6000");
  await expect(close.getByLabel("Оставить на размен на завтра")).toHaveAttribute("aria-invalid", "true");
  await close.getByLabel("Оставить на размен на завтра").fill("2000");
  await expect(close.getByLabel("Оставить на размен на завтра")).not.toHaveAttribute("aria-invalid", "true");
  const done = await finishShift(page);
  const no = ((await done.getByRole("heading").innerText()).match(/№ (\d+)/) ?? [])[1];
  await leaveShift(page);
  await go(page, "#/money");
  await page.getByRole("table", { name: "Смены" }).getByRole("button", { name: `Смена № ${no}`, exact: true }).click();
  const fields = page.locator(".uk-card-scr__fields");
  await expect(fields.locator(".uk-card-scr__field", { hasText: "Оставлено на размен" })).toContainText(/2\s000\s₸/);
  await expect(fields.locator(".uk-card-scr__field", { hasText: "Изъято при закрытии" })).toContainText(/3\s000\s₸ · Дарья С\./);
});

test("381: «Чеки» — сначала всё время, сброс меняет и поле периода, выбор запоминается", async ({ page }) => {
  await enter(page);
  await go(page, "#/sales");
  const search = page.getByPlaceholder("Найти чек: номер, товар или скан штрихкода");
  await search.fill("такого товара нет");
  await page.getByRole("button", { name: "Очистить поиск" }).click();
  const filters = page.getByRole("button", { name: /^Фильтры/ }).first();
  await filters.click();
  const period = page.getByRole("button", { name: "Период", exact: true });
  await expect(period).toContainText("Всё время");
  await pick(page, "Период", "30 дней");
  await page.getByRole("button", { name: /^Показать \d/ }).click();
  await go(page, "#/home");
  await go(page, "#/sales");
  await filters.click();
  await expect(period).toContainText("30 дней");
});

test("406: «Сдача» и ошибки не сдвигают кнопки окон кассы", async ({ page }) => {
  await enter(page);
  await openShift(page);
  const top = async (dialog: string | RegExp, button: string) => Math.round((await page.getByRole("dialog", { name: dialog }).getByRole("button", { name: button, exact: true }).boundingBox())?.y ?? -1);
  // Внесение: ошибки суммы и причины.
  await page.keyboard.press("F8");
  const cash = page.getByRole("dialog", { name: "Внесение / изъятие" });
  const y1 = await top("Внесение / изъятие", "Провести");
  await cash.getByRole("button", { name: "Провести" }).click();
  await expect(cash.getByRole("alert")).toHaveCount(2);
  expect(await top("Внесение / изъятие", "Провести")).toBe(y1);
  await page.keyboard.press("Escape");
  // Оплата наличными: «Сдача» и «Получено меньше».
  await addFound(page);
  await pick(page, "Продавец", /^Дарья/);
  await page.getByRole("button", { name: /^Оплатить / }).click();
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  const pay = page.getByRole("dialog", { name: /^Оплата наличными · / });
  await expect(noStock.or(pay)).toBeVisible();
  if (await noStock.isVisible()) {
    await noStock.getByLabel("PIN-код").fill("4821");
    await noStock.getByRole("button", { name: "Продать", exact: true }).click();
  }
  const y2 = await top(/^Оплата наличными · /, "Провести оплату");
  await pay.getByLabel("Получено от покупателя").fill("1");
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  await expect(pay.getByRole("alert")).toBeVisible();
  expect(await top(/^Оплата наличными · /, "Провести оплату")).toBe(y2);
  await pay.getByLabel("Получено от покупателя").fill("900000");
  await expect(pay.getByRole("status", { name: /^Сдача: \d/ })).toBeVisible();
  expect(await top(/^Оплата наличными · /, "Провести оплату")).toBe(y2);
  await page.keyboard.press("Escape");
  // Закрытие смены: расхождение и причина.
  await menuCloseShift(page);
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  await expect(close.getByLabel("Посчитайте наличные в кассе")).toBeVisible();
  const y3 = await top("Закрытие смены", "Далее");
  await close.getByLabel("Посчитайте наличные в кассе").fill("100");
  await expect(close.getByText(/излишек/)).toBeVisible();
  await close.getByRole("button", { name: "Далее" }).click();
  await expect(close.getByRole("alert")).toContainText("выберите причину");
  expect(await top("Закрытие смены", "Далее")).toBe(y3);
  await page.keyboard.press("Escape");
  await closeShift(page);
});
