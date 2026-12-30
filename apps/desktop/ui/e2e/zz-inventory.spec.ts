import { expect, test, type Page } from "@playwright/test";
import { apiAs, confirmWith, docMenu, pick, pickSetting, resetViews, scanCode, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Инвентаризация (ADR-0052; задача 6 пакета b1.14): частичная по шагам — бейдж, метка места, товары, «Место готово»,
 * сверка с пересортицей, проведение и «На проверке»; полная — отмена счёта и удаление. Товар и место — свои.
 */
const seed = readSeed();
// Компьютер — в часовом поясе магазина: после полуночи по Алматы день начатой инвентаризации у сервера и окна один.
test.use({ timezoneId: "Asia/Almaty" });
type Ref = { id: string; name: string };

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

async function pinOk(page: Page, title: string, ok = "Подтвердить") {
  const d = page.getByRole("dialog", { name: title });
  // Начало счёта — без PIN-кода (ADR-0119), остальное — с ним.
  if (title.startsWith("Начать")) {
    await expect(d.getByLabel("PIN-код")).toHaveCount(0);
    await d.getByRole("button", { name: ok, exact: true }).click();
  } else await confirmWith(d, "4821", ok);
  await expect(d).toHaveCount(0);
}

/** Свободное место и на нём проведённая приёмка: 37 × 2, 38 × 3. */
async function goods(page: Page) {
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const mark = Date.now() % 1_000_000;
  const name = `Туфли счёта ${mark}`;
  const zones = await call<{ id: string; locations: { rack: number }[] }[]>("GET", "/catalog/locations");
  const zone = zones[0];
  const rack = Math.max(0, ...zone.locations.map((l) => l.rack)) + 1;
  const place = await call<{ id: string; code: string; label_code: string }>("POST", "/catalog/locations", { zone_id: zone.id, rack, shelf: null, description: null });
  const refs = await call<{ categories: Ref[]; size_scales: (Ref & { values: { id: string; label: string }[] })[] }>("GET", "/catalog/references");
  const scale = refs.size_scales.find((s) => s.name === "Обувь RU");
  const size = (label: string) => scale?.values.find((v) => v.label === label)?.id;
  const doc = await call<{ id: string; version: number }>("POST", "/stock/receipts", { doc_date: new Date().toISOString().slice(0, 10), lines: [] });
  await call("POST", `/stock/receipts/${doc.id}/products`, {
    version: doc.version,
    name,
    article: `INV-${mark}`,
    category_id: refs.categories.find((c) => c.name === "Обувь")?.id,
    type_name: "Туфли",
    gender: "female",
    season: "demi",
    unit_cost: 1_000_000,
    sale_price: 2_400_000,
    location_id: place.id,
    sizes: [
      { size_value_id: size("37"), qty: 2 },
      { size_value_id: size("38"), qty: 3 },
    ],
  });
  await call("POST", `/stock/receipts/${doc.id}/post`, { confirmation: { by: "pin", pin: "4821", user_id: null } });
  return { name, place, article: `INV-${mark}` };
}

async function openList(page: Page) {
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("link", { name: "Инвентаризация", exact: true }).click();
  await expect(page.getByRole("table", { name: "Инвентаризации" }).or(page.getByText("Инвентаризаций пока нет")).first()).toBeVisible();
}

async function start(page: Page, kind: "Частичная" | "Полная") {
  await page.getByRole("button", { name: "Новая инвентаризация" }).first().click();
  const d = page.getByRole("dialog", { name: "Новая инвентаризация" });
  await d.getByRole("radio", { name: kind }).click();
  // По умолчанию касса продаёт и во время полной (ADR-0147).
  await expect(d.getByText("Продажи остановятся.")).toHaveCount(0);
  await d.getByRole("button", { name: "Начать счёт" }).click();
  await expect(page.getByRole("heading", { name: /^Инвентаризация № \d+$/ })).toBeVisible();
}

/** Товар без штрихкода: поиск → размер → количество. */
async function addByHand(page: Page, name: string, article: string, size: string, qty: number) {
  await page.getByLabel("Найти товар без штрихкода").fill(article);
  await page.getByRole("option", { name: `${name} · ${size}` }).click();
  const d = page.getByRole("dialog", { name: `${name} · ${size}` });
  await d.getByRole("textbox").fill(String(qty));
  await d.getByRole("button", { name: "Добавить", exact: true }).click();
  await expect(d).toHaveCount(0);
}

test("частичная: счёт вслепую, пересортица, «На проверке» и подтверждение", async ({ page }) => {
  await enter(page);
  const g = await goods(page);
  await openList(page);
  await start(page, "Частичная");
  const guide = page.getByRole("region", { name: "Порядок счёта" });
  const place = page.getByRole("region", { name: "Текущее место" });

  // 450: кто начал, тот и считает; дальше один шаг — метка места, без нажатий. Без сканера место выбирают из списка.
  await expect(guide.getByText(/^Ответственный: Дарья/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(place.getByText("Отсканируйте метку места")).toBeVisible();
  // Код набрали раньше, чем загрузился список мест: Enter не теряется.
  await page.route(/\/catalog\/locations$/, async (route) => {
    await new Promise((ok) => setTimeout(ok, 700));
    await route.continue();
  });
  await place.getByRole("button", { name: "Выбрать место из списка" }).click();
  const choose = page.getByRole("dialog", { name: "Выбор места хранения" });
  // Замечание 501: окно закрывается кнопкой, а не только Esc.
  await choose.getByRole("button", { name: "Отмена" }).click();
  await expect(choose).toHaveCount(0);
  await place.getByRole("button", { name: "Выбрать место из списка" }).click();
  await choose.getByLabel("Код места").fill(g.place.label_code.replace("LA", "ДФ"));
  await page.keyboard.press("Enter");
  await expect(choose).toHaveCount(0);
  await expect(place.getByText(g.place.code, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Место пустое" }).click();
  await expect(place.getByText("Отсканируйте метку места")).toBeVisible();
  await scanCode(page, g.place.label_code);
  await expect(place.getByText(g.place.code, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Место пустое" })).toBeVisible();

  // Числящегося количества при счёте нет; вручную — с пометкой; последнее отменяется.
  await addByHand(page, g.name, g.article, "37", 1);
  await addByHand(page, g.name, g.article, "38", 4);
  const lines = place.getByRole("table");
  await expect(lines.locator("tbody tr")).toHaveCount(2);
  await expect(lines.getByText("Вручную")).toHaveCount(2);
  await expect(page.getByText("Числится", { exact: true })).toHaveCount(0);
  await addByHand(page, g.name, g.article, "37", 5);
  await page.getByRole("button", { name: "Отменить последнее" }).click();
  await expect(page.getByRole("button", { name: "Место готово · 5 пар" })).toBeVisible();
  for (const width of [960, 640]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}: переполнение`).toBe(true);
    // «×» помещается без прокрутки таблицы вбок.
    const wrap = lines.locator("xpath=ancestor::div[contains(@class,'uk-table-wrap')][1]");
    await expect.poll(() => wrap.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), { message: `${width}: таблица шире окна` }).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // «Прервать» сохраняет посчитанное.
  await page.getByRole("button", { name: "Прервать и продолжить позже" }).click();
  // 480: полную не начать, пока эта не закончена, — видно сразу, до PIN-кода, со ссылкой на неё.
  await page.getByRole("button", { name: "Новая инвентаризация" }).first().click();
  const fresh = page.getByRole("dialog", { name: "Новая инвентаризация" });
  await expect(fresh.getByRole("button", { name: "Начать счёт" })).toBeVisible();
  await fresh.getByRole("radio", { name: "Полная" }).click();
  await expect(fresh.getByRole("alert")).toContainText("Не закончена инвентаризация №");
  await expect(fresh.getByRole("button", { name: "Начать счёт" })).toHaveCount(0);
  await expect(fresh.getByRole("button", { name: /^Открыть инвентаризацию № / })).toBeVisible();
  await fresh.getByRole("button", { name: "Отмена" }).click();
  await page.getByRole("table", { name: "Инвентаризации" }).locator("tbody tr", { hasText: "Идёт счёт" }).first().locator("a.uk-rowlink").click();
  await page.getByRole("button", { name: "Место готово · 5 пар" }).click();
  await expect(page.getByRole("region", { name: "Места", exact: true }).getByRole("button", { name: new RegExp(`^${g.place.code}`) })).toContainText("готово · 5 пар");
  await page.getByRole("button", { name: "Завершить счёт → сверка" }).click();

  // Сверка: 37 не хватает, 38 лишний — пересортица; зачёт снимается и возвращается.
  const diffs = page.getByRole("table", { name: "Расхождения" });
  await expect(diffs.locator("tbody tr")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Пересортица · 2" })).toBeVisible();
  await page.getByRole("button", { name: "Снять зачёт" }).click();
  await expect(page.getByRole("button", { name: "Недостача · 1" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Излишки · 1" })).toBeVisible();
  await page.getByRole("button", { name: "Вернуть зачёт" }).click();
  await expect(page.getByRole("button", { name: "Пересортица · 2" })).toBeVisible();
  await page.setViewportSize({ width: 640, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "сверка, 640: переполнение").toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Вернуться к счёту — посчитанное на месте.
  await page.getByRole("button", { name: "Счёт по местам" }).click();
  await expect(page.getByText("Посчитанные места · 1")).toBeVisible();
  await page.getByRole("button", { name: "Завершить счёт → сверка" }).click();
  await page.getByRole("button", { name: "Провести инвентаризацию" }).click();
  await pinOk(page, "Провести инвентаризацию");
  await expect(page.getByText(/^Проведена \d\d\.\d\d\.\d{4} в \d\d:\d\d\.$/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Сверка" })).toBeDisabled();

  // Печатные формы: отчёт, лист счёта, опись, ИНВ-18.
  await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
  const forms = page.getByRole("dialog");
  for (const f of ["Отчёт", "Лист счёта", "Инвентаризационная опись", "Сличительная ведомость (ИНВ-18)"]) await expect(forms.getByRole("radio", { name: f })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(forms).toHaveCount(0);

  // «На проверке»: строка пересортицы, отметка в карточке, подтверждение.
  // Переключателя над списком нет: у инвентаризации статус «На проверке · N», решение — в ней самой (ADR-0087).
  const docHash = new URL(page.url()).hash;
  await expect(page.locator(".uk-dh .uk-pill")).toHaveText("На проверке · 1");
  await page.evaluate(() => {
    window.location.hash = "#/stock/inventory";
  });
  const list = page.getByRole("table", { name: "Инвентаризации" });
  const waiting = list.locator("tbody tr", { has: page.locator(`a[href="${docHash}"]`) });
  await expect(waiting).toContainText("На проверке · 1");
  await expect(page.getByRole("radio", { name: /На проверке/ })).toHaveCount(0);
  await waiting.locator("a.uk-rowlink").click();
  const reviews = page.getByRole("table", { name: "На проверке" });
  const row = reviews.locator("tbody tr", { hasText: g.name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("37 ↔ 38");
  await expect(row).toContainText("1 ↔ 1");
  await row.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Подтвердить выбранные" }).click();
  await pinOk(page, "Подтвердить выбранные?");
  await expect(page.getByText("Остатки исправлены", { exact: true })).toBeVisible();
  // Итог говорит о подтверждённых строках, а не «остатки не изменены» (замечание 1133).
  await expect(page.locator(".uk-done")).toContainText("Остатки исправлены по подтверждённым строкам");
  await expect(reviews).toHaveCount(0);
  await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Проведена");

  const call = await apiAs(page, seed.users["Дарья"].badge);
  const found = await call<{ size_label: string; sku_id: string }[]>("GET", `/stock/inventories/goods?q=${g.article}`);
  expect(found.map((f) => f.size_label).sort()).toEqual(["37", "38"]);
});

test("смена сотрудника: место освобождают, следующий считает заново, отметка хранит обоих", async ({ page }) => {
  await enter(page);
  const g = await goods(page);
  await openList(page);
  await start(page, "Частичная");
  const id = /[0-9a-f-]{36}/.exec(page.url())?.[0];

  // Продавец начал место и ушёл; за тем же компьютером — владелец.
  const seller = seed.users["Татьяна"].badge;
  const call = await apiAs(page, seller);
  const step = (what: string, body: unknown) => call("POST", `/stock/inventories/${id}/${what}`, body);
  const found = await call<{ sku_id: string }[]>("GET", `/stock/inventories/goods?q=${g.article}`);
  await step("counter", { confirmation: { by: "badge", code: seller } });
  await step("place", { location_id: g.place.id });
  await step("add", { sku_id: found[0].sku_id, qty: 1 });
  await scanCode(page, seed.users["Дарья"].badge);
  const tile = page.getByRole("region", { name: "Места", exact: true }).getByRole("button", { name: new RegExp(`^${g.place.code}`) });
  await expect(tile).toContainText("считает Татьяна");

  await tile.click();
  await pinOk(page, `Освободить место ${g.place.code}?`, "Освободить место");
  await expect(tile).toContainText("не начато");
  const mark = page.getByRole("region", { name: "Передача места" });
  await expect(mark.getByRole("listitem")).toHaveCount(2);
  await expect(mark).toContainText(/Татьяна.*: с \d\d\.\d\d\.\d{4}, \d\d:\d\d по \d\d:\d\d · посчитано 1 пара · не вошло в итог, место освобождено: Дарья/);
  await expect(mark).toContainText("место ждёт другого сотрудника");

  await tile.click();
  await expect(page.getByRole("button", { name: "Место пустое" })).toBeVisible();
  await addByHand(page, g.name, g.article, "38", 3);
  await page.getByRole("button", { name: "Место готово · 3 пары" }).click();
  await expect(mark.getByRole("listitem")).toHaveCount(2);
  await expect(mark.getByRole("listitem").last()).toContainText(/Дарья.*посчитано 3 пары$/);
  await docMenu(page, "Отменить счёт");
  await pinOk(page, "Отменить счёт?", "Отменить счёт");
});

test("полная: не завершается без всех мест, отмена счёта — черновик, черновик удаляется", async ({ page }) => {
  await enter(page);
  await openList(page);
  await start(page, "Полная");
  await expect(page.getByText("Касса продаёт. Счёт завершается, когда посчитаны все места.")).toBeVisible();
  await page.getByRole("button", { name: "Сменить ответственного" }).click();
  // Неверный PIN-код — ошибка в окне, окно открыто.
  const who = page.getByRole("dialog", { name: "Ответственный за подсчёт" });
  await confirmWith(who, "0000", "Подтвердить");
  await expect(who.getByRole("alert")).toContainText("Неверный PIN-код");
  await pinOk(page, "Ответственный за подсчёт");
  const tiles = page.getByRole("region", { name: "Места", exact: true });
  await tiles.getByRole("button", { name: /не начато/ }).first().click();
  await expect(tiles.getByRole("button", { name: /считаете сейчас/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Место пустое" }).click();
  await expect(tiles.getByRole("button", { name: /готово · пусто/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Завершить счёт → сверка" })).toBeDisabled();
  await expect(page.getByText(/^Полная инвентаризация завершается после подсчёта всех мест\. Осталось мест: \d+$/)).toBeVisible();

  await docMenu(page, "Отменить счёт");
  await pinOk(page, "Отменить счёт?", "Отменить счёт");
  await expect(page.getByText("Черновик", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Начать счёт" })).toBeVisible();
  await docMenu(page, "Удалить черновик");
  await page.getByRole("dialog", { name: /^Удалить инвентаризацию № \d+\?$/ }).getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(page.getByText(/^Инвентаризация № \d+ удалена$/)).toBeVisible();
});

test("касса без связи (ADR-0062): программа называет её, владелец начинает полную вторым окном с PIN-кодом", async ({ page }) => {
  await enter(page);
  await openList(page);
  // Вторая касса с открытой сменой пропала: первый запрос сервер отклоняет, второй — решение владельца.
  const sent: boolean[] = [];
  await page.route(/\/stock\/inventories$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const { force } = route.request().postDataJSON() as { force: boolean };
    sent.push(force);
    if (force) return route.continue();
    await route.fulfill({
      status: 409,
      headers: { "access-control-allow-origin": "*" },
      json: { code: "registers_offline", message: "Нет связи с кассой: «Касса у входа». Восстановите связь и начните снова" },
    });
  });
  await page.getByRole("button", { name: "Новая инвентаризация" }).first().click();
  const d = page.getByRole("dialog", { name: "Новая инвентаризация" });
  await d.getByRole("radio", { name: "Полная" }).click();
  await d.getByRole("button", { name: "Начать счёт" }).click();
  const ask = page.getByRole("dialog", { name: "Касса без связи" });
  await expect(ask).toContainText("«Касса у входа»");
  await expect(ask).toContainText("остатки могут не сойтись");
  await pinOk(page, "Касса без связи", "Начать без этой кассы");
  await expect(page.getByRole("heading", { name: /^Инвентаризация № \d+$/ })).toBeVisible();
  expect(sent).toEqual([false, true]);
  const id = page.url().split("/").pop();
  const call = await apiAs(page, seed.users["Дарья"].badge);
  await call("POST", `/stock/inventories/${id}/cancel`, { confirmation: { by: "pin", pin: "4821", user_id: null } });
  await call("POST", `/stock/inventories/${id}/delete`, {});
});

test("продажи при полной инвентаризации (ADR-0147): настройка в «Общих» меняет предупреждение", async ({ page }) => {
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  await page.evaluate(() => {
    window.location.hash = "#/settings/general";
  });
  await pickSetting(page, "Продажи при полной инвентаризации", "Продажи остановлены");
  await expect(page.getByText("Касса не продаёт и не принимает возвраты, пока инвентаризацию не проведут.")).toBeVisible();
  try {
    await openList(page);
    await page.getByRole("button", { name: "Новая инвентаризация" }).first().click();
    const d = page.getByRole("dialog", { name: "Новая инвентаризация" });
    await d.getByRole("radio", { name: "Полная" }).click();
    await expect(d.getByText("Продажи остановятся.")).toBeVisible();
  } finally {
    await call("POST", "/core/settings/inventory", { stop_sales: false });
  }
});

test("проданное во время счёта (ADR-0147): отметка в сверке, пересчёт одной кнопкой; касса передала не всё — проводит владелец", async ({ page }) => {
  await enter(page);
  const g = await goods(page);
  await openList(page);
  await start(page, "Частичная");
  await expect(page.getByRole("region", { name: "Текущее место" })).toBeVisible();
  await scanCode(page, g.place.label_code);
  await addByHand(page, g.name, g.article, "37", 2);
  await addByHand(page, g.name, g.article, "38", 2);
  await page.getByRole("button", { name: "Место готово · 4 пары" }).click();
  // Продажу в эти минуты проверяют серверные тесты, здесь отметку ставит ответ.
  await page.route(/\/stock\/inventories\/[^/]+\/finish/, async (route) => {
    const r = await route.fetch();
    const doc = (await r.json()) as { review: { rows: { sold: boolean }[] } };
    doc.review.rows.forEach((x) => (x.sold = true));
    await route.fulfill({ response: r, json: doc });
  });
  const finish = page.getByRole("button", { name: "Завершить счёт → сверка" });
  await finish.click();
  await expect(page.getByText("Продано во время счёта: 1.")).toBeVisible();
  await expect(page.getByRole("table", { name: "Расхождения" })).toContainText("Продано во время счёта");
  await page.getByRole("button", { name: "Продано во время счёта · 1" }).click();
  await expect(page.getByRole("table", { name: "Расхождения" }).locator("tbody tr")).toHaveCount(1);
  await page.getByRole("button", { name: "Пересчитать", exact: true }).click();
  await expect(page.getByRole("region", { name: "Текущее место" }).getByText("Отсканируйте метку места")).toBeVisible();
  await scanCode(page, g.place.label_code);
  await addByHand(page, g.name, g.article, "37", 2);
  await addByHand(page, g.name, g.article, "38", 3);
  await page.getByRole("button", { name: "Место готово · 5 пар" }).click();
  await finish.click();
  await expect(page.getByText("Расхождений нет")).toBeVisible();

  const sent: boolean[] = [];
  await page.route(/\/stock\/inventories\/[^/]+\/post/, async (route) => {
    const { force } = route.request().postDataJSON() as { force?: boolean };
    sent.push(force ?? false);
    if (force) return route.continue();
    await route.fulfill({ status: 409, headers: { "access-control-allow-origin": "*" }, json: { code: "registers_offline", message: "Переданы не все продажи: «Касса у входа»" } });
  });
  await page.getByRole("button", { name: "Провести инвентаризацию" }).click();
  await confirmWith(page.getByRole("dialog", { name: "Провести инвентаризацию" }), "4821", "Подтвердить");
  await expect(page.getByRole("dialog", { name: "Касса без связи" })).toContainText("«Касса у входа»");
  await pinOk(page, "Касса без связи", "Провести без этой кассы");
  await expect(page.getByText(/^Проведена \d\d\.\d\d\.\d{4} в \d\d:\d\d\.$/)).toBeVisible();
  expect(sent).toEqual([false, true]);
});
