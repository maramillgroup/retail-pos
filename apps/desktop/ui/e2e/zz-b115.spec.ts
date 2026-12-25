import { expect, test, type Page } from "@playwright/test";
import { apiAs, closeShift, docMenu, openSetting, pick, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Замечания к b1.15 (проверка на ноутбуке с Windows): 449, 461–471, 475. Экран 1366×768 с заголовком окна и панелью задач —
 * на страницу остаётся 1366×697.
 */
const seed = readSeed();
const LAPTOP = { width: 1366, height: 697 };
test.use({ timezoneId: "Asia/Almaty", viewport: LAPTOP });

async function register(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await resetViews(page, seed.users["Дарья"].badge);
}

async function enter(page: Page, who = "Дарья С. — Владелец", pin = "4821") {
  await register(page);
  await pick(page, "Сотрудник", who);
  await typePin(page, pin);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

/** Другой сотрудник на том же компьютере. */
async function relogin(page: Page, who = "Дарья С. — Владелец", pin = "4821") {
  await page.goto("/");
  await page.reload();
  await pick(page, "Сотрудник", who);
  await typePin(page, pin);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

/** Касса с открытой сменой; `true` — смену открыл этот тест, и закрыть её тоже ему. */
async function till(page: Page): Promise<boolean> {
  await go(page, "#/pos");
  const open = page.getByRole("button", { name: "Открыть смену" });
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  await expect(open.or(sale)).toBeVisible();
  const opened = await open.isVisible();
  if (opened) {
    await page.getByLabel("Наличные в кассе на начало").fill("10000");
    await open.click();
  }
  await expect(sale).toBeVisible();
  return opened;
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
const noWindowScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight);

/** Новый сотрудник с временным PIN-кодом; `close` — закрыть ему доступ. */
async function newcomer(page: Page) {
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const roles = await call<{ roles: { id: string; name: string }[] }>("GET", "/staff/employees");
  const role = roles.roles.find((r) => r.name === "Продавец")?.id;
  const name = `Новенькая ${Date.now() % 100000}`;
  const made = await call<{ user_id: string; temporary_pin: string }>("POST", "/staff/employees", {
    first_name: name,
    last_name: null,
    position: null,
    role_id: role,
    phone: null,
    whatsapp: null,
    hired_at: null,
    note: null,
    discount_max_bp: null,
    birth_date: null,
    personal_tax_id: null,
  });
  const close = () => call("POST", `/staff/employees/${made.user_id}/close`, { reason: "Проверка", confirmation: { by: "pin", pin: "4821", user_id: null } });
  return { name, pin: made.temporary_pin, close };
}

/** Проведённая приёмка одного товара (место `location`): 37 размер, 3 пары. */
async function goods(call: Awaited<ReturnType<typeof apiAs>>, location: string | null) {
  type Ref = { id: string; name: string };
  const refs = await call<{ categories: Ref[]; size_scales: (Ref & { values: { id: string; label: string }[] })[] }>("GET", "/catalog/references");
  const size = refs.size_scales.find((s) => s.name === "Обувь RU")?.values.find((v) => v.label === "37")?.id;
  const article = `B115-${Date.now() % 1_000_000}`;
  const doc = await call<{ id: string; version: number }>("POST", "/stock/receipts", { doc_date: new Date().toISOString().slice(0, 10), lines: [] });
  await call("POST", `/stock/receipts/${doc.id}/products`, {
    version: doc.version,
    name: "Туфли проверки",
    article,
    category_id: refs.categories.find((c) => c.name === "Обувь")?.id,
    type_name: "Туфли",
    gender: "female",
    season: "demi",
    unit_cost: 1_000_000,
    sale_price: 2_400_000,
    location_id: location,
    sizes: [{ size_value_id: size, qty: 3 }],
  });
  await call("POST", `/stock/receipts/${doc.id}/post`, { confirmation: { by: "pin", pin: "4821", user_id: null } });
  return article;
}

/** Сканер — клавиатура: быстрый набор и Enter; `keys` — физические клавиши, `chars` — что дала раскладка. */
async function scanKeys(page: Page, chars: string, keys: string[]) {
  await page.evaluate(
    ([c, k]) => {
      (document.activeElement as HTMLElement | null)?.blur();
      [...c].forEach((key, i) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, code: k[i], bubbles: true, cancelable: true })));
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
    },
    [chars, keys] as const,
  );
}

test("464, 449: вход целиком на экране 1366×768; цифры открывает и скрывает надпись под ними (ADR-0077)", async ({ page }) => {
  await register(page);
  expect(await noWindowScroll(page)).toBe(true);
  await expect(page.getByRole("button", { name: "Войти" })).toBeInViewport({ ratio: 1 });
  const zero = await page.getByRole("button", { name: "0", exact: true }).boundingBox();
  const keys = page.getByRole("button", { name: "Скрыть цифры" });
  const button = await keys.boundingBox();
  expect(zero && button && button.y >= zero.y + zero.height).toBe(true);
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await keys.click();
  await expect(page.getByRole("button", { name: "5", exact: true })).toHaveCount(0);
  await page.keyboard.type("4821");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
});

test("469: смена PIN-кода — Enter переводит в следующее поле и сохраняет; цифры одни на оба поля", async ({ page }) => {
  await register(page);
  const who = await newcomer(page);
  await page.reload();
  await pick(page, "Сотрудник", `${who.name} — Продавец`);
  await typePin(page, who.pin);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Задайте свой PIN-код" })).toBeVisible();
  const first = page.getByLabel("Новый PIN-код", { exact: true });
  const second = page.getByLabel("Новый PIN-код ещё раз");

  // Неполный PIN-код — ошибка у поля, курсор на месте.
  await expect(first).toBeFocused();
  await page.keyboard.type("59");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("ровно 4 цифры");
  await expect(first).toBeFocused();
  await first.fill("");

  // Экранные цифры: одна кнопка на оба поля, после четвёртой цифры — следующее поле, поля не сдвигаются.
  await page.getByRole("button", { name: "Показать цифры" }).click();
  await expect(page.getByRole("button", { name: "5", exact: true })).toHaveCount(1);
  expect(await noWindowScroll(page)).toBe(true);
  const before = await second.boundingBox();
  await typePin(page, "5937");
  await expect(first).toHaveValue("5937");
  await expect(second).toBeFocused();
  expect(await second.boundingBox()).toEqual(before);
  await typePin(page, "59");
  await expect(second).toHaveValue("59");
  await page.getByRole("button", { name: "Скрыть цифры" }).click();

  await second.fill("");
  await first.fill("");
  await first.focus();
  await page.keyboard.type("5937");
  await page.keyboard.press("Enter");
  await expect(second).toBeFocused();
  await page.keyboard.type("5937");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  await who.close();
});

test("466, 467, 468, 470: считает другой по своему PIN-коду, временный PIN-код назван временным, Enter добавляет товар, метка места — в русской раскладке", async ({ page }) => {
  await enter(page);
  const who = await newcomer(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  type Zone = { id: string; locations: { rack: number }[] };
  const zone = (await call<Zone[]>("GET", "/catalog/locations"))[0] ?? { ...(await call<Zone>("POST", "/catalog/locations/zones", { letter: "A", name: "Зал" })), locations: [] };
  const rack = Math.max(0, ...zone.locations.map((l) => l.rack)) + 1;
  const place = await call<{ id: string; code: string; label_code: string }>("POST", "/catalog/locations", { zone_id: zone.id, rack, shelf: 1, description: null });
  const article = await goods(call, place.id);
  const doc = await call<{ id: string }>("POST", "/stock/inventories", { kind: "partial", force: false, confirmation: { by: "pin", pin: "4821", user_id: null } });
  await go(page, `#/stock/inventory/${doc.id}`);

  await page.getByRole("button", { name: "Сменить ответственного" }).click();
  const ask = page.getByRole("dialog", { name: "Ответственный за подсчёт" });
  await pick(ask, "Сотрудник", `${who.name} — Продавец`);
  await ask.getByLabel("PIN-код").fill(who.pin);
  await ask.getByRole("button", { name: "Подтвердить" }).click();
  await expect(ask.getByRole("alert")).toContainText("PIN-код временный. Войдите под своим именем и задайте новый");
  // 470: вошла Дарья, считает Татьяна — по своему PIN-коду (задан в login.spec.ts); чужие цифры не подходят.
  await pick(ask, "Сотрудник", "Татьяна — Продавец");
  await ask.getByLabel("PIN-код").fill("4821");
  await ask.getByRole("button", { name: "Подтвердить" }).click();
  await expect(ask.getByRole("alert")).toContainText("Неверный PIN-код");
  await ask.getByLabel("PIN-код").fill("5937");
  await ask.getByRole("button", { name: "Подтвердить" }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByText(/^Ответственный: Татьяна/)).toBeVisible();
  // Обратно — Дарья: сразу выбран тот, кто считает сейчас.
  await page.getByRole("button", { name: "Сменить ответственного" }).click();
  await expect(ask.getByRole("button", { name: "Сотрудник", exact: true })).toContainText("Татьяна");
  await pick(ask, "Сотрудник", "Дарья С. — Владелец");
  await ask.getByLabel("PIN-код").fill("4821");
  await ask.getByRole("button", { name: "Подтвердить" }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByText(/^Ответственный: Дарья/)).toBeVisible();
  // 471: вошла Татьяна — считающего спрашивают снова, Дарья молча не остаётся; вернулась Дарья — считает дальше.
  await relogin(page, "Татьяна — Продавец", "5937");
  await go(page, `#/stock/inventory/${doc.id}`);
  await expect(page.getByRole("button", { name: /Отсканируйте свой бейдж/ })).toBeVisible();
  await expect(page.getByText(/^Ответственный: /)).toHaveCount(0);
  // 450: шаг виден и в разделе места, с кнопкой для тех, у кого нет бейджа.
  await page.getByRole("button", { name: "Ввести PIN-код" }).click();
  await expect(ask).toBeVisible();
  await page.keyboard.press("Escape");
  await relogin(page);
  await go(page, `#/stock/inventory/${doc.id}`);
  await expect(page.getByText(/^Ответственный: Дарья/)).toBeVisible();

  const ru: Record<string, string> = { L: "Д", A: "Ф", B: "И", C: "С", D: "В" };
  const chars = [...place.label_code];
  await scanKeys(page, chars.map((c) => ru[c] ?? c).join(""), chars.map((c) => (/[A-Z]/.test(c) ? `Key${c}` : c === "-" ? "Minus" : `Digit${c}`)));
  const current = page.getByRole("region", { name: "Текущее место" });
  await expect(current.getByText(place.code, { exact: true })).toBeVisible();

  await page.getByLabel("Найти товар без штрихкода").fill(article);
  await page.getByRole("option").first().click();
  const qty = page.getByRole("dialog");
  await expect(qty.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await expect(qty).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Место готово · 3 / })).toBeVisible();

  await docMenu(page, "Отменить счёт");
  const cancel = page.getByRole("dialog", { name: "Отменить счёт?" });
  await cancel.getByLabel("PIN-код").fill("4821");
  await cancel.getByRole("button", { name: "Отменить счёт" }).click();
  await expect(page.getByText("Черновик", { exact: true })).toBeVisible();
  await call("POST", `/stock/inventories/${doc.id}/delete`, {});
  await who.close();
});

test("470: у продавца в кассе продажу без остатка подтверждает владелец своим PIN-кодом", async ({ page }) => {
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const article = await goods(call, null);
  const opened = await till(page);
  await relogin(page, "Татьяна — Продавец", "5937");
  await go(page, "#/pos");
  // Продавец ещё не на смене — сначала «Начать работу» своим PIN-кодом.
  const start = page.getByRole("button", { name: "Начать работу" });
  const scan = page.getByLabel("Сканер или поиск товара");
  await expect(scan).toBeVisible();
  if (await start.isVisible()) {
    await page.getByLabel("PIN-код").fill("5937");
    await start.click();
    await expect(start).toHaveCount(0);
  }
  await scan.fill(article);
  await page.getByRole("button", { name: /, размер 37/ }).first().click();
  const check = page.getByRole("table", { name: "Чек" });
  const more = check.getByRole("button", { name: /^Больше: / });
  for (let n = 0; n < 3; n++) await more.click();
  await expect(check.getByText(/в наличии 3$/).first()).toBeVisible();
  // На смене двое (смену открыл владелец) — продавца чека выбирают.
  const seller = page.getByRole("button", { name: "Продавец", exact: true });
  if (await seller.isVisible()) await pick(page, "Продавец", "Татьяна");
  await page.keyboard.press("F2");
  const ask = page.getByRole("dialog", { name: "Нет на складе" });
  // У продавца права нет — выбран тот, у кого оно есть (замечание 617).
  await expect(ask.getByRole("button", { name: "Сотрудник", exact: true })).toContainText("Дарья С. — Владелец");
  await ask.getByLabel("PIN-код").fill("4821");
  await ask.getByRole("button", { name: "Продать" }).click();
  const pay = page.getByRole("dialog", { name: /^Оплата / });
  await expect(pay).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pay).toHaveCount(0);
  await check.getByRole("button", { name: /^Убрать/ }).click();
  await expect(page.getByText("Чек пуст")).toBeVisible();
  if (!opened) return;
  await relogin(page);
  await go(page, "#/pos");
  await closeShift(page);
});

test("465: нет мест хранения — сказано до PIN-кода, с переходом к новому месту", async ({ page }) => {
  await enter(page);
  await page.route(/\/catalog\/locations$/, (route) => (route.request().method() === "GET" ? route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: [] }) : route.continue()));
  await go(page, "#/stock/inventory");
  await page.getByRole("button", { name: "Новая инвентаризация" }).first().click();
  const none = page.getByRole("dialog", { name: "Нет мест хранения" });
  await expect(none).toBeVisible();
  await expect(page.getByLabel("PIN-код")).toHaveCount(0);
  await none.getByRole("button", { name: "Создать место" }).click();
  await expect(page.getByRole("region", { name: "Новое место" })).toBeVisible();
  await expect(page).toHaveURL(/#\/stock\/places$/);
});

test("461, 462: «Настройки › Печать» — одна полоса прокрутки; на бумаге фон белый", async ({ page }) => {
  await enter(page);
  await go(page, "#/settings/print");
  await expect(page.getByRole("heading", { name: "Чековый принтер" })).toBeVisible();
  await openSetting(page, "Логотип");
  await expect(page.locator('input[type="file"]')).toHaveCount(1);
  expect(await noWindowScroll(page)).toBe(true);
  await page.emulateMedia({ media: "print" });
  expect(await page.evaluate(() => [document.documentElement, document.body].map((e) => getComputedStyle(e).backgroundColor))).toEqual(["rgb(255, 255, 255)", "rgb(255, 255, 255)"]);
});

test("463: наименьшее окно кассы — под «Оплатить» ничего не просвечивает", async ({ page }) => {
  await enter(page);
  const opened = await till(page);
  await page.setViewportSize({ width: 640, height: 560 });
  const grid = page.locator(".uk-rmk__grid");
  const gap = () =>
    grid.evaluate((g) => {
      const bar = g.querySelector(".uk-rmk__paybar");
      return bar ? Math.round(g.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom) : null;
    });
  await expect.poll(gap).toBe(0);
  await grid.evaluate((g) => g.scrollTo(0, g.scrollHeight));
  await expect.poll(gap).toBe(0);
  await page.setViewportSize(LAPTOP);
  if (opened) await closeShift(page);
});

test("475: бейдж в русской раскладке — вход и продавец в кассе", async ({ page }) => {
  // Настоящий сканер шлёт клавиши, а буквы даёт раскладка Windows.
  const badge = seed.users["Дарья"].badge;
  const chars = [...badge];
  const typed = chars.map((c) => (/[A-Z]/.test(c) ? "ФИСВУАПРШОЛДЬТЩЗЙКЫЕГМЦЧНЯ"[c.charCodeAt(0) - 65] : c)).join("");
  await register(page);
  await scanKeys(page, typed, chars.map((c) => (/[A-Z]/.test(c) ? `Key${c}` : `Digit${c}`)));
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();

  const opened = await till(page);
  const scan = page.getByLabel("Сканер или поиск товара");
  await scan.fill(typed);
  await scan.press("Enter");
  await expect(page.getByText(/^Продавец: Дарья/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Продавец", exact: true })).toContainText("Дарья");
  if (opened) await closeShift(page);
});
