import { expect, test, type Page } from "@playwright/test";
import { call, type Json } from "./demo-writeoffs";
import { clickPost, openSetting, pick, scanCode, skipLabels, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания заказчика к сборке b1.6 (части 1–8): тесты действий. */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

async function stockTab(page: Page, tab: string) {
  // «Поставщики» — в «Контрагентах» (ADR-0143).
  const [section, tabs] = tab === "Поставщики" ? ["Контрагенты", "Разделы контрагентов"] : ["Склад", "Разделы склада"];
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: section }).click();
  await page.getByRole("navigation", { name: tabs }).getByRole("link", { name: tab, exact: true }).click();
}

const found = (page: Page) => page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ });

test("66, 96, 109, 107: «Всего» без поиска, «Найдено» с поиском, без нулевых итогов, «Очистить поиск»; у общего поиска — подсказка клавиш", async ({ page }) => {
  await enter(page);
  await expect(page.locator(".uk-tsearch__kbd")).toHaveText(/^(⌘K|Ctrl K)$/);
  await stockTab(page, "Товары");
  // Без фильтров и поиска — «Всего». Поиск и фильтры сотрудника хранятся на сервере и могли остаться от прошлых тестов.
  await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("");
  for (let i = 0; i < 5 && (await page.getByRole("button", { name: /^Убрать фильтр/ }).count()); i++) await page.getByRole("button", { name: /^Убрать фильтр/ }).first().click();
  await expect(found(page)).toContainText(/^Всего: \d+ товар/);
  await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("нет-такого-товара-xyz");
  await expect(found(page)).toHaveText("Найдено: 0 товаров");
  await page.getByRole("button", { name: "Очистить поиск" }).click();
  await expect(found(page)).toContainText(/^Всего: /);

  await stockTab(page, "Поставщики");
  await page.getByPlaceholder("Поиск: название, БИН, контакт, телефон").fill("нет-такого-поставщика-xyz");
  await expect(found(page)).toHaveText("Найдено: 0 поставщиков");
  await expect(page.getByRole("button", { name: "Очистить поиск" })).toBeVisible();
});

test("111: слова поиска не подряд и в другом порядке находят товар", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  const table = page.getByRole("table", { name: "Товары" });
  const name = (await table.locator("tbody .uk-rowlink").first().innerText()).split("\n")[0].trim();
  const words = name.replace(/[,.]/g, " ").split(/\s+/).filter((w) => w.length > 2);
  test.skip(words.length < 2, "в названии одно слово");
  await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill(`${words[words.length - 1]} ${words[0]}`.replace(/ё/g, "е"));
  await expect(found(page)).toContainText(/^Найдено: [1-9]\d* товар/);
  await expect(table).toContainText(name);
});

test("100, 101: у «Выбрано» — «Печать этикеток» и «Снять выбор»; галочка «−» в заголовке снимает выбор", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  const table = page.getByRole("table", { name: "Товары" });
  // Поиск остаётся от прошлых тестов, а у товара без остатка печатать нечего.
  await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("");
  await expect(table.locator("tbody .uk-rowlink").nth(1)).toBeVisible();
  await table.getByRole("checkbox", { name: "Выбрать строку" }).first().check();
  const sel = page.locator(".uk-found__sel");
  await expect(sel).toContainText("Выбрано: 1");
  await expect(sel.getByRole("button", { name: "Печать этикеток" })).toBeVisible();
  await sel.getByRole("button", { name: "Снять выбор" }).click();
  await expect(sel).not.toContainText("Выбрано");
  // Часть строк выбрана — галочка в заголовке снимает выбор, а не выбирает все.
  await table.getByRole("checkbox", { name: "Выбрать строку" }).first().check();
  await table.getByRole("checkbox", { name: "Выбрать все строки на странице" }).click();
  await expect(sel).not.toContainText("Выбрано");
  await table.getByRole("checkbox", { name: "Выбрать все строки на странице" }).click();
  await expect(sel).toContainText("Выбрано");
  await sel.getByRole("button", { name: "Печать этикеток" }).click();
  await skipLabels(page);
});

test("81: цена «от» больше «до» — красные поля, кнопка остаётся «Показать …» и фильтр не применяется", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  await page.getByLabel("Цена от").fill("30 000");
  await page.getByLabel("Цена до").fill("10 000");
  await expect(page.getByLabel("Цена от")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Цена до")).toHaveAttribute("aria-invalid", "true");
  // Замечание 208 к b1.7: при ошибке «Показать» неактивна — фильтр не применяется.
  const show = page.getByRole("button", { name: /^Показать \d+ товар/ });
  await expect(show).toBeDisabled();
  await expect(page.getByLabel("Цена до")).toBeVisible();
});

test("103, 104: окно PIN — одного вида, буквы дают подсказку, место под ошибку есть заранее", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: "Конфиденциальность и безопасность" }).click();
  await page.getByRole("navigation", { name: "Части раздела «Конфиденциальность и безопасность»" }).getByRole("link", { name: "Устройства" }).click();
  await openSetting(page, "Отключение компьютера");
  await page.getByRole("button", { name: "Отвязать этот компьютер" }).click();
  const ask = page.getByRole("dialog", { name: "Отвязать этот компьютер?" });
  const before = (await ask.boundingBox())?.height ?? 0;
  // Кнопки действия нет: подтверждает четвёртая цифра (ADR-0118); Enter раньше неё называет ошибку.
  await expect(ask.getByRole("button", { name: "Отвязать" })).toHaveCount(0);
  await ask.getByLabel("PIN-код").press("Enter");
  await expect(ask.getByRole("alert")).toHaveText("Введите PIN-код из 4 цифр или отсканируйте бейдж");
  expect(Math.abs(((await ask.boundingBox())?.height ?? 0) - before)).toBeLessThan(2);
  await ask.getByLabel("PIN-код").pressSequentially("ab");
  await expect(ask.getByRole("alert")).toHaveText("В PIN-коде только цифры");
  await ask.getByLabel("PIN-код").pressSequentially("1");
  await expect(ask.getByRole("alert")).toHaveText("");
  await ask.getByRole("button", { name: "Отмена" }).click();
});

test("116, 117: второй скан закрывает «Штрихкод не найден» и сразу отрабатывается", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await scanCode(page, "4870000000777");
  const dialog = page.getByRole("dialog", { name: "Штрихкод не найден" });
  await expect(dialog).toContainText("4870000000777");
  await expect(dialog).toContainText("штрихкод будет привязан к первому размеру");
  await scanCode(page, "4870000000883");
  await expect(dialog).toContainText("4870000000883");
  // Окно подтверждения — общее для всей программы: «Отмена» (замечания 103, 246).
  await expect(dialog.locator(".uk-cf__text")).toBeVisible();
  await dialog.getByRole("button", { name: "Отмена" }).click();
});

test("122: «Поделиться» на 640 px — лист вписан в ширину, кнопки внизу окна", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  await page.setViewportSize({ width: 640, height: 800 });
  // Узкое окно: «Поделиться» — в «⋯ Ещё» (замечание 61 к b1.6).
  await page.getByRole("button", { name: "Ещё: фильтры, столбцы, поделиться" }).click();
  await page.getByRole("menuitem", { name: /^Поделиться/ }).click();
  const prev = page.getByLabel("Предварительный просмотр");
  await expect(prev).toBeVisible();
  // Лист виден целиком по ширине — уменьшен или помещается, но не обрезан.
  const sheet = await page.locator(".uk-sh__prev .uk-a4").boundingBox();
  expect((sheet?.x ?? 0) + (sheet?.width ?? 9999)).toBeLessThanOrEqual(640);
  expect(sheet?.x ?? -1).toBeGreaterThanOrEqual(0);
  const foot = await page.locator(".uk-sh__foot").boundingBox();
  expect((foot?.y ?? 0) + (foot?.height ?? 0)).toBeLessThanOrEqual(800);
  expect(foot?.y ?? 0).toBeGreaterThan(600);
  await page.locator(".uk-sh__foot").getByRole("button", { name: "Отмена" }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("74: «Новое место» — подсказка полки у поля, без «——» в пустом коде", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Места хранения");
  await page.getByRole("button", { name: "Новое место" }).click();
  const item = page.getByRole("menuitem", { name: "Новое место" });
  if (await item.count()) await item.click();
  const panel = page.getByRole("region", { name: "Новое место" });
  await expect(panel).toContainText("Необязательна: без неё код короче — A5");
  await expect(panel.getByLabel("Описание")).toHaveAttribute("placeholder", "например, у окна или у примерочной");
  await expect(panel).not.toContainText("L—");
  await panel.getByRole("button", { name: "Отмена" }).click();
});

test("89: карточка товара — «Переоценить» подписью, «Изменить» нет (ADR-0093)", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  await page.getByRole("table", { name: "Товары" }).locator("tbody .uk-rowlink").first().click();
  await expect(page.locator(".uk-tb__text", { hasText: "Переоценить" })).toBeVisible();
  await expect(page.locator(".uk-tb__text", { hasText: "Изменить" })).toHaveCount(0);
});

test("§8.6 «нет связи», 141–143, 313: данные остаются, в верхней полосе — красная точка «Нет связи · с ЧЧ:ММ» без плашки, связь вернулась — экран загружается сам", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  const table = page.getByRole("table", { name: "Товары" });
  await expect(table).toBeVisible();
  // Сервер недоступен целиком: и запросы экрана, и проверка связи.
  await page.route("**/api/v1/**", (r) => r.abort("internetdisconnected"));
  await stockTab(page, "Поставщики");
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Товары", exact: true }).click();
  // 313: индикатор в верхней полосе, без плашки поверх страницы; короткое уведомление о потере связи.
  const top = page.getByRole("banner", { name: "Верхняя полоса" });
  const dot = top.getByRole("img", { name: /^Нет связи · с \d\d:\d\d$/ });
  await expect(dot).toBeVisible();
  await expect(page.locator(".uk-shell__offline")).toHaveCount(0);
  await expect(page.getByText(/^Нет связи с сервером\. Данные на экране остаются/)).toBeVisible();
  // Последние данные — на экране; кнопки, которые меняют данные, неактивны.
  await expect(table).toBeVisible();
  await expect(page.locator(".uk-shell")).toHaveAttribute("data-offline", "true");
  // Связь вернулась — без «Повторить»: проверка раз в 5 секунд.
  await page.unroute("**/api/v1/**");
  await expect(dot).toHaveCount(0, { timeout: 15_000 });
  await expect(top.getByRole("img", { name: "На связи" })).toBeVisible();
  await expect(page.getByText("Связь восстановлена")).toBeVisible();
  await expect(table).toBeVisible();
});

test("144: связь пропала на «Сохранить» — панель остаётся с введённым, повтор после возврата связи сохраняет один раз", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Поставщики");
  await page.getByRole("button", { name: "Новый поставщик", exact: true }).click();
  const panel = page.getByRole("region", { name: "Новый поставщик" });
  const name = `ТОО «Связь ${Date.now() % 100000}»`;
  await panel.getByLabel(/^Название/).fill(name);
  await page.route("**/api/v1/catalog/suppliers", (r) => (r.request().method() === "POST" ? r.abort("internetdisconnected") : r.continue()));
  await panel.getByRole("button", { name: /^Сохранить/ }).click();
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel(/^Название/)).toHaveValue(name);
  await expect(panel).toContainText("Нет связи с сервером");
  await page.unroute("**/api/v1/catalog/suppliers");
  await expect(page.getByRole("banner", { name: "Верхняя полоса" }).getByRole("img", { name: "На связи" })).toBeVisible({ timeout: 15_000 });
  await panel.getByRole("button", { name: /^Сохранить/ }).click();
  await expect(panel).toHaveCount(0);
  await page.getByPlaceholder("Поиск: название, БИН, контакт, телефон").fill(name);
  await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toContainText("Найдено: 1 поставщик");
});

test("144: связь пропала на «Провести» с PIN — окно остаётся, повтор проводит один раз", async ({ page }) => {
  await enter(page);
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  const session = (await call(page.request, "POST", "/auth/login/badge", { device: device ?? "" }, { code: seed.users["Дарья"].badge })).session_token as string;
  const catalog = await call(page.request, "GET", "/stock/catalog", { session });
  const sku = ((catalog.rows as Json[])[0].sizes as Json[])[0].sku_id as string;
  const doc = await call(page.request, "POST", "/stock/receipts", { session }, { doc_date: new Date().toISOString().slice(0, 10), lines: [{ sku_id: sku, qty: 1 }] });
  await page.evaluate((id) => {
    window.location.hash = `#/stock/receipts/${id}`;
  }, doc.id as string);
  await clickPost(page);
  const dialog = page.getByRole("dialog", { name: "Провести приёмку" });
  await page.route("**/api/v1/stock/receipts/*/post", (r) => r.abort("internetdisconnected"));
  await dialog.getByRole("button", { name: "Подтвердить" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Нет связи с сервером");
  await page.unroute("**/api/v1/stock/receipts/*/post");
  await expect(page.getByRole("banner", { name: "Верхняя полоса" }).getByRole("img", { name: "На связи" })).toBeVisible({ timeout: 15_000 });
  await dialog.getByRole("button", { name: "Подтвердить" }).click();
  await skipLabels(page);
  await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Проведена");
  // Проведено один раз: в истории одна запись «Проведение», повторное проведение сервер не принимает.
  const history = (await call(page.request, "GET", `/stock/documents/${doc.id as string}/history`, { session })) as unknown as Json[];
  expect(history.filter((h) => h.action === "post")).toHaveLength(1);
  const again = await page.request.fetch(`${(process.env.VITE_API_BASE ?? "http://127.0.0.1:8080").replace(/\/$/, "")}/api/v1/stock/receipts/${doc.id as string}/post`, {
    method: "POST",
    headers: { authorization: `Bearer ${session}`, "x-device-token": device ?? "" },
    data: { confirmation: { by: "pin", pin: "4821", user_id: null } },
  });
  expect(again.ok()).toBe(false);
});

test("153: «Назад» и «Вперёд» неактивны, когда идти некуда", async ({ page }) => {
  await enter(page);
  const back = page.getByRole("button", { name: "Назад", exact: true });
  const fwd = page.getByRole("button", { name: "Вперёд", exact: true });
  await expect(back).toBeDisabled();
  await expect(fwd).toBeDisabled();
  await stockTab(page, "Товары");
  await expect(back).toBeEnabled();
  for (let i = 0; i < 5 && (await back.isEnabled()); i++) {
    await back.click();
    await page.waitForTimeout(200);
  }
  await expect(back).toBeDisabled();
  await expect(fwd).toBeEnabled();
});

test("37: скрытое меню выезжает при наведении на значок меню, держится на меню, увели мышь — закрывается; у края окна — нет", async ({ page }) => {
  await enter(page);
  const shell = page.locator(".uk-shell");
  const toggle = page.getByRole("button", { name: "Меню: полное, иконки или скрытое" });
  const sb = page.locator(".uk-sb");
  const nav = page.getByRole("navigation", { name: "Главное меню" });
  for (let i = 0; i < 3 && (await shell.getAttribute("data-menu")) !== "hidden"; i++) await toggle.click();
  await expect(shell).toHaveAttribute("data-menu", "hidden");
  await page.mouse.move(700, 500);
  await page.mouse.move(705, 505);
  await expect(sb).toHaveAttribute("data-peek", "false");
  // Левый край окна — меню не выезжает (на Mac там Dock).
  await page.mouse.move(1, 400);
  await page.waitForTimeout(700);
  await expect(sb).toHaveAttribute("data-peek", "false");
  // Наведение на значок — выезжает; переход на само меню — остаётся открытым.
  await toggle.hover();
  await expect(sb).toHaveAttribute("data-peek", "true");
  await expect(nav.getByRole("link", { name: "Склад" })).toBeVisible();
  // Меню выезжает 0,18 с — положение берётся, когда оно на месте.
  await page.waitForTimeout(400);
  const box = await nav.boundingBox();
  await page.mouse.move((box?.x ?? 0) + 40, (box?.y ?? 0) + 200, { steps: 5 });
  await page.waitForTimeout(800);
  await expect(sb).toHaveAttribute("data-peek", "true");
  // Увели мышь — закрывается через полсекунды.
  await page.mouse.move(900, 500, { steps: 5 });
  await expect(sb).toHaveAttribute("data-peek", "false");
  // Выбрал пункт — переход и меню закрывается.
  await toggle.hover();
  await expect(sb).toHaveAttribute("data-peek", "true");
  await nav.getByRole("link", { name: "Склад" }).click();
  await expect(sb).toHaveAttribute("data-peek", "false");
  // Узкое окно — так же, наведением.
  await page.setViewportSize({ width: 700, height: 800 });
  await page.mouse.move(600, 600);
  await toggle.hover();
  await expect(sb).toHaveAttribute("data-drawer", "open");
  await page.mouse.move(650, 700, { steps: 5 });
  await expect(sb).toHaveAttribute("data-drawer", "closed");
  await page.setViewportSize({ width: 1440, height: 900 });
});
