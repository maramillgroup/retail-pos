import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания 1–359, набор 3 «Документы склада» (ADR-0047): тесты действий. */
const seed = readSeed();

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

async function stockTab(page: Page, tab: string) {
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: tab, exact: true }).click();
}

async function newReceipt(page: Page) {
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("76, 212, 252: список «Место» открывается вниз и не закрывает «Цену продажи»", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  const place = panel.getByLabel("Место");
  await place.scrollIntoViewIfNeeded();
  await place.click();
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  const [p, l, price] = await Promise.all([place.boundingBox(), list.boundingBox(), panel.getByLabel("Цена продажи").boundingBox()]);
  expect(l && p && l.y).toBeGreaterThanOrEqual((p?.y ?? 0) + (p?.height ?? 0));
  expect((l?.y ?? 0) >= (price?.y ?? 0) + (price?.height ?? 0)).toBe(true);
  await page.keyboard.press("Escape");
});

test("239: «Добавить в …» без количества — одинаково в приёмке и списании: активна, без «· 0», нажатие говорит, чего не хватает", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const receipt = page.getByRole("dialog", { name: "Добавить товар" });
  const addR = receipt.getByRole("button", { name: /^Добавить в приёмку/ });
  await expect(addR).toHaveText("Добавить в приёмку");
  await expect(addR).toBeEnabled();
  const look = (b: typeof addR) => b.evaluate((el) => `${el.className}|${getComputedStyle(el).opacity}|${getComputedStyle(el).backgroundColor}`);
  const lookR = await look(addR);
  await receipt.getByRole("button", { name: "Отмена" }).click();

  await stockTab(page, "Списание");
  await page.getByRole("button", { name: "Новое списание", exact: true }).click();
  const menuItem = page.getByRole("menuitem", { name: "Новое списание", exact: true });
  if (await menuItem.count()) await menuItem.click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const writeoff = page.getByRole("dialog", { name: "Добавить товар" });
  const addW = writeoff.getByRole("button", { name: /^Добавить в списание/ });
  await expect(addW).toHaveText("Добавить в списание");
  await expect(addW).toBeEnabled();
  // Вид одинаковый: тот же класс, цвет и прозрачность кнопки (без наведения мыши).
  expect(await look(addW)).toBe(lookR);
  await addW.click();
  await expect(writeoff.getByRole("alert").filter({ hasText: "Найдите товар" })).toBeVisible();
});

test("240: поиск товара в приёмке и в списании — одна и та же строка найденного товара", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const receipt = page.getByRole("dialog", { name: "Добавить товар" });
  await receipt.getByLabel("Найти в базе").fill("Сапоги");
  const rowR = receipt.getByRole("option").first();
  await expect(rowR.locator(".uk-wo-result")).toBeVisible();
  await expect(rowR.locator(".uk-wo-result__thumb")).toHaveCount(1);
  await expect(rowR.locator(".uk-wo-result__go")).toHaveText("›");
  const heightR = (await rowR.boundingBox())?.height ?? 0;
  await receipt.getByRole("button", { name: "Отмена" }).click();
  const ask = page.getByRole("dialog", { name: "Изменения не сохранены" });
  if (await ask.count()) await ask.getByRole("button", { name: "Закрыть без сохранения" }).click();

  await stockTab(page, "Списание");
  await page.getByRole("button", { name: "Новое списание", exact: true }).click();
  const menuItem = page.getByRole("menuitem", { name: "Новое списание", exact: true });
  if (await menuItem.count()) await menuItem.click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const writeoff = page.getByRole("dialog", { name: "Добавить товар" });
  await writeoff.getByLabel("Найдите товар").fill("Сапоги");
  const rowW = writeoff.getByRole("option").first();
  await expect(rowW.locator(".uk-wo-result__go")).toHaveText("›");
  await expect(rowW.locator(".uk-wo-result__thumb")).toHaveCount(1);
  expect(heightR).toBeGreaterThan(50);
});

test("242: переоценка — поле «%» вровень с новой ценой: та же высота и верх", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Переоценка");
  await page.getByRole("button", { name: "Новая переоценка", exact: true }).click();
  const menuItem = page.getByRole("menuitem", { name: "Новая переоценка", exact: true });
  if (await menuItem.count()) await menuItem.click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Найдите товар").fill("Сапоги");
  await panel.getByRole("option").first().click();
  // Оба поля — одним замером: панель может прокручиваться к полю цены, пока идут два отдельных замера.
  await expect(panel.getByRole("textbox", { name: "Изменение, %", exact: true })).toBeVisible();
  const [price, pct] = await panel.locator(".uk-rv-price").evaluate((row) =>
    ["Новая цена", "Изменение, %"].map((name) => {
      const r = row.querySelector(`input[aria-label="${name}"]`)?.getBoundingClientRect();
      return { y: r?.top ?? -999, height: r?.height ?? -999 };
    }),
  );
  expect(Math.abs(price.height - pct.height)).toBeLessThan(1);
  expect(Math.abs(price.y - pct.y)).toBeLessThan(1);
});

test("243: причина в списании — наведение и фокус на таблетке не выглядят как выбор", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Списание");
  await page.getByRole("button", { name: "Новое списание", exact: true }).click();
  const menuItem = page.getByRole("menuitem", { name: "Новое списание", exact: true });
  if (await menuItem.count()) await menuItem.click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Найдите товар").fill("Сапоги");
  await panel.getByRole("button", { name: /, размер / }).first().click();
  const chosen = panel.getByRole("radio", { name: "Порча" });
  const other = panel.getByRole("radio", { name: "Брак" });
  await chosen.click();
  await expect(chosen).toHaveAttribute("aria-checked", "true");
  const bg = (l: typeof chosen) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  const picked = await bg(chosen);
  await other.hover();
  expect(await bg(other)).not.toBe(picked);
  await other.focus();
  expect(await bg(other)).not.toBe(picked);
  await expect(other).toHaveAttribute("aria-checked", "false");
});

test("244: подпись под заголовком серая в приёмке и списании; рядом «✎ Изменить шапку»", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  const meta = page.locator(".uk-dh__meta");
  const color = () => meta.evaluate((el) => getComputedStyle(el.firstChild instanceof Element ? el.firstChild : el).color);
  const metaColor = await meta.evaluate((el) => getComputedStyle(el).color);
  await expect(meta.getByRole("button", { name: "Изменить шапку" })).toBeVisible();
  await meta.getByRole("button", { name: "Изменить шапку" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await color()).toBe(metaColor);

  await stockTab(page, "Списание");
  await page.getByRole("button", { name: "Новое списание", exact: true }).click();
  const menuItem = page.getByRole("menuitem", { name: "Новое списание", exact: true });
  if (await menuItem.count()) await menuItem.click();
  await expect(page.locator(".uk-dh__meta")).toBeVisible();
  expect(await page.locator(".uk-dh__meta").evaluate((el) => getComputedStyle(el).color)).toBe(metaColor);
  // 411: шапка меняется и у списания.
  await expect(page.locator(".uk-dh__meta").getByRole("button", { name: "Изменить шапку" })).toBeVisible();
});

test("251: списание — «Комментарий» вровень со «Своей причиной»", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Списание");
  await page.getByRole("button", { name: "Новое списание", exact: true }).click();
  const menuItem = page.getByRole("menuitem", { name: "Новое списание", exact: true });
  if (await menuItem.count()) await menuItem.click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Найдите товар").fill("Сапоги");
  await panel.getByRole("button", { name: /, размер / }).first().click();
  await panel.getByRole("radio", { name: "Другое" }).click();
  const own = await panel.getByLabel(/^Своя причина/).boundingBox();
  const comment = await panel.getByLabel("Комментарий").boundingBox();
  expect(Math.abs((own?.x ?? 0) - (comment?.x ?? 1))).toBeLessThan(1);
});

test("256: история черновика — длинный комментарий переносится, таблица не уходит за правый край", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  // Длинная накладная попадает в историю изменений шапки.
  await page.locator(".uk-dh__meta").getByRole("button", { name: "Изменить шапку" }).click();
  const head = page.getByRole("dialog");
  const invoice = head.getByLabel(/накладн/i).first();
  await invoice.fill("Накладная-поставщика-очень-длинная-без-пробелов-1234567890-ABCDEFGHIJ");
  await head.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const history = page.getByRole("table", { name: /История/ }).last();
  await expect(history).toBeVisible();
  const wrap = history.locator("xpath=ancestor::div[contains(@class,'uk-table-wrap')][1]");
  expect(await wrap.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test("263: история в карточке товара — даты одним начертанием у строк с документом и без", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("A-124");
  await page.getByRole("table", { name: "Товары" }).getByRole("link").first().click();
  const history = page.getByRole("table", { name: "История товара" });
  await expect(history.getByRole("row").nth(1)).toBeVisible();
  const weights = await history.locator("tbody tr td:first-child").evaluateAll((cells) =>
    cells.map((td) => getComputedStyle(td.querySelector("a, button") ?? td).fontWeight),
  );
  expect(new Set(weights).size).toBe(1);
});

test("209: «Приёмка» — после сброса и повторного входа «Сбросить» в фильтрах нет", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  const open = () => page.getByRole("button", { name: "Фильтры", exact: true }).click();
  const panel = page.locator("#filters");
  await open();
  if (await panel.getByRole("button", { name: "Сбросить" }).count()) await panel.getByRole("button", { name: "Сбросить" }).click();
  // Фильтры сохраняются на сервер за сотрудником — дождаться записи, иначе после перезагрузки вернутся прежние.
  const saved = page.waitForResponse((r) => r.url().includes("/prefs") && r.request().method() !== "GET", { timeout: 5000 });
  await panel.getByRole("button", { name: /^Показать/ }).click();
  await saved.catch(() => undefined);
  await page.waitForLoadState("networkidle");
  // Сохранённые фильтры возвращаются с сервера — «Сбросить» всё равно нет.
  await page.reload();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  await stockTab(page, "Приёмка");
  await open();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button", { name: "Сбросить" })).toHaveCount(0);
});

test("108, 119: позиции приёмки — добавили и убрали строку, столбцы не меняют ширину", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  const addByArticle = async (article: string, clicks: number) => {
    await page.getByRole("button", { name: "Добавить товар" }).click();
    const panel = page.getByRole("dialog", { name: "Добавить товар" });
    await panel.getByLabel("Найти в базе").fill(article);
    await panel.getByLabel("Найти в базе").press("Enter");
    for (let i = 0; i < clicks; i++) await panel.getByRole("group", { name: /^Количество, размер / }).first().getByRole("button", { name: "Больше" }).click();
    await panel.getByRole("button", { name: /^Добавить в приёмку · / }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText(/^Сохранено · \d\d:\d\d$/)).toBeVisible();
  };
  const table = page.getByRole("table", { name: "Позиции документа" });
  const widths = () => table.locator("thead th").evaluateAll((ths) => ths.map((th) => Math.round(th.getBoundingClientRect().width)));
  await addByArticle("A-124", 1);
  const one = await widths();
  await addByArticle("BT-001", 12);
  await expect(table.locator("tbody tr")).toHaveCount(2);
  const two = await widths();
  expect(two).toEqual(one);
  await table.locator("tbody tr").last().getByRole("button", { name: /^Убрать из документа/ }).click();
  await expect(table.locator("tbody tr")).toHaveCount(1);
  expect(await widths()).toEqual(one);
});

/** Сколько строк текста занимает каждая ячейка столбца. */
const cellLines = async (table: import("@playwright/test").Locator, title: string) => {
  const col = (await table.locator("thead th").allInnerTexts()).findIndex((t) => t.trim() === title);
  expect(col).toBeGreaterThan(-1);
  return table.locator(`tbody tr td:nth-child(${col + 1})`).evaluateAll((tds) =>
    tds.map((td) => {
      const range = document.createRange();
      range.selectNodeContents(td);
      return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top / 8))).size;
    }),
  );
};

test("82, 181, 397: приёмки — «Товары» не больше двух строк, «Количество» в одну", async ({ page }) => {
  // Широкое окно: столбец не прячется по ширине.
  await page.setViewportSize({ width: 1920, height: 900 });
  await enter(page);
  await stockTab(page, "Приёмка");
  const table = page.getByRole("table", { name: "Приёмки" });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  for (const n of await cellLines(table, "Товары")) expect(n).toBeLessThanOrEqual(2);
  for (const n of await cellLines(table, "Количество")) expect(n).toBe(1);
});

test("⚙: новые столбцы выключены, низ окна виден всегда, «Вернуть исходный вид» не трогает фильтры", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  const table = page.getByRole("table", { name: "Приёмки" });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  const heads = () => table.locator("thead th").allInnerTexts().then((t) => t.map((x) => x.trim()).filter(Boolean));
  const gear = page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).first();
  const search = page.getByRole("searchbox").first();
  await gear.click();
  const menu = page.getByRole("dialog", { name: "Столбцы" });
  await menu.getByRole("button", { name: "Вернуть исходный вид" }).click();
  const before = await heads();
  expect(await menu.getByRole("checkbox").count()).toBeLessThanOrEqual(15);
  await expect(menu.getByRole("checkbox", { name: "Комментарий" })).not.toBeChecked();
  await menu.getByRole("checkbox", { name: "Автор" }).check();
  await expect(table.getByRole("columnheader", { name: /^Автор/ })).toBeVisible();
  await menu.getByRole("radio", { name: "25" }).click();
  await page.keyboard.press("Escape");
  await search.fill("а");
  await page.setViewportSize({ width: 1024, height: 480 });
  await gear.click();
  // Низкое окно: перечень прокручивается, обе настройки внизу видны целиком.
  const back = menu.getByRole("button", { name: "Вернуть исходный вид" });
  await expect(back).toBeInViewport({ ratio: 1 });
  await expect(menu.getByRole("radio", { name: "25" })).toBeInViewport({ ratio: 1 });
  expect(await menu.locator(".uk-cols__list").evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await back.click();
  await expect(menu.getByRole("radio", { name: "50" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("а");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(heads).toEqual(before);
  await search.fill("");
});

test("378: позиции приёмки — «Товар» не уже 160 px на 640 px и крупном тексте, остальное прокручивается", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  await page.getByRole("table", { name: "Приёмки" }).locator("tbody tr", { hasText: "Проведён" }).first().locator("a.uk-rowlink").click();
  const lines = page.getByRole("table", { name: "Позиции документа" });
  await expect(lines.locator("tbody tr").first()).toBeVisible();
  for (const [width, scale] of [[640, "115"], [640, "100"], [760, "90"], [1280, "90"]] as [number, string][]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate((s) => (document.documentElement.dataset.scale = s), scale);
    await expect.poll(() => lines.locator("thead th[data-flex]").evaluate((th) => parseFloat(getComputedStyle(th).width)), `${width} px, ${scale} %`).toBeGreaterThanOrEqual(160);
  }
});

test("59: печать приёмки — под таблицей «В ценах продажи» и наценка", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Найти в базе").fill("BT-001");
  await panel.getByLabel("Найти в базе").press("Enter");
  await panel.getByRole("group", { name: /^Количество, размер / }).first().getByRole("button", { name: "Больше" }).click();
  // Наценка считается от закупочной цены — указать её.
  await panel.getByLabel(/^Закупочная цена/).fill("12000");
  await panel.getByRole("button", { name: /^Добавить в приёмку · / }).click();
  await expect(page.getByRole("dialog", { name: "Добавить товар" })).toHaveCount(0);
  await expect(page.getByText(/^Сохранено · \d\d:\d\d$/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Наценка:");
  await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
  const summary = page.getByRole("dialog").locator(".uk-a4__summary");
  await expect(summary).toContainText("В ценах продажи:");
  await expect(summary).toContainText("Наценка:");
  await page.keyboard.press("Escape");
});

test("300–302: Excel — размеры «36-38», «Что будет» видно на 800 px, шаг 1 без скачивания без ✓", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 800 });
  await enter(page);
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка из Excel" }).click();
  await expect(page.getByRole("heading", { name: "Новая приёмка из Excel" })).toBeVisible();
  const csv = ["Артикул;Название;Категория;Размеры;Цена продажи", "EX-R;Ряд размеров;Обувь;36-38;20000", "EX-P;Цена большая;Обувь;37;150000000000"].join("\n");
  await page.getByLabel("Файл приёмки").setInputFiles({ name: "ряд.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  const map = page.getByRole("dialog", { name: "Сопоставьте столбцы" });
  if (await map.isVisible().catch(() => false)) await map.getByRole("button", { name: "Проверить строки" }).click();
  // 302: свой файл без образца — у шага 1 нет ✓, у шага 2 есть.
  await expect(page.getByText("Шаг 1", { exact: true })).toBeVisible();
  await expect(page.getByText("Шаг 2 ✓", { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: /^Все · / }).click();
  const table = page.getByRole("table").filter({ has: page.getByRole("columnheader", { name: "Что будет" }) });
  // 300: «36-38» — три размера.
  await expect(table.getByRole("row").filter({ hasText: "Ряд размеров" })).toContainText("36 · 37 · 38");
  // 301: «Что будет» в окне без прокрутки вбок.
  const head = await table.getByRole("columnheader", { name: "Что будет" }).boundingBox();
  expect((head?.x ?? 9999) + (head?.width ?? 0)).toBeLessThanOrEqual(800);
  // Поле исправления цены вмещает число целиком.
  await page.getByRole("radio", { name: /^С ошибками · / }).click();
  const fix = table.getByLabel(/^Цена, строка/);
  if (await fix.count()) {
    await fix.fill("150 000 000");
    expect(await fix.evaluate((el: HTMLInputElement) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
});

test("348: щелчок по затемнению закрывает «Добавить товар», страница не прокручивается и строка под ним не открывается", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await enter(page);
  await newReceipt(page);
  const scroller = () =>
    page.evaluate(() => {
      const main = document.querySelector(".uk-frame__main, main");
      return { win: window.scrollY, main: main ? main.scrollTop : 0, hash: window.location.hash };
    });
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await expect(panel).toBeVisible();
  const before = await scroller();
  // Затемнение слева от панели.
  const box = await panel.boundingBox();
  await page.mouse.click(Math.max(20, (box?.x ?? 400) / 2), 300);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await scroller()).toEqual(before);
});

test("348: окно подтверждения — щелчок по затемнению закрывает только его", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.locator(".uk-dh").getByRole("button", { name: "Ещё", exact: true }).click();
  await page.getByRole("menuitem", { name: "Удалить черновик" }).click();
  const ask = page.getByRole("dialog", { name: /^Удалить черновик приёмки/ });
  await expect(ask).toBeVisible();
  const before = await page.evaluate(() => window.location.hash);
  await page.mouse.click(10, 300);
  await expect(ask).toHaveCount(0);
  expect(await page.evaluate(() => window.location.hash)).toBe(before);
});
