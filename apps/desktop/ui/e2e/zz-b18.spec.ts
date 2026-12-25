import { expect, test, type Page } from "@playwright/test";
import { call, type Json } from "./demo-writeoffs";
import { clickPost, openSetting, pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания заказчика к сборке b1.7 (п. 154–222): тесты действий; ошибки вида — на 1440 / 960 / 640. */
const seed = readSeed();
const WIDTHS = [1440, 960, 640] as const;

async function enter(page: Page, who = "Дарья С. — Владелец", pin = "4821") {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", who);
  await typePin(page, pin);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const TAB_KEYS: Record<string, string> = {
  Товары: "products",
  Приёмка: "receipts",
  Списание: "writeoffs",
  Переоценка: "revaluations",
  "Места хранения": "places",
  Поставщики: "suppliers",
};

/** Вкладка склада по адресу: на узком окне часть вкладок — за краем ленты. */
async function stockTab(page: Page, tab: string) {
  await page.evaluate((key) => {
    window.location.hash = `#/stock/${key}`;
  }, TAB_KEYS[tab]);
}

test("423 (вместо 176): «Поиск по всему приложению» — на любой ширине: полем или лупой", async ({ page }) => {
  await enter(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByLabel("Поиск по всему приложению").or(page.getByRole("button", { name: "Открыть поиск" })).filter({ visible: true })).toHaveCount(1);
  }
});

test("209: «Сбросить» в фильтрах — только когда есть что сбрасывать", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Поставщики");
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  const panel = page.locator("#filters");
  // Фильтры сотрудника хранятся на сервере и могли остаться от прошлых тестов.
  if (await panel.getByRole("button", { name: "Сбросить" }).count()) await panel.getByRole("button", { name: "Сбросить" }).click();
  await expect(panel.getByRole("button", { name: "Сбросить" })).toHaveCount(0);
  await pick(page, "Приёмки", "Были за год");
  await expect(panel.getByRole("button", { name: "Сбросить" })).toBeVisible();
  await panel.getByRole("button", { name: "Сбросить" }).click();
  await expect(panel.getByRole("button", { name: "Сбросить" })).toHaveCount(0);
});

test("182: места хранения — количество с единицей («0 пар»)", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Места хранения");
  const table = page.getByRole("table", { name: "Места хранения" });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  const col = await table.locator("thead th").allInnerTexts();
  const i = col.findIndex((t) => t.trim() === "Количество");
  expect(i).toBeGreaterThan(-1);
  for (const t of await table.locator(`tbody tr td:nth-child(${i + 1})`).allInnerTexts()) expect(t.trim()).toMatch(/^\d+ (пара|пары|пар)$/);
});

test("167: в фильтре периода будущая дата — ошибка, в календаре дни после сегодня серые", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  const to = page.getByLabel("Период по");
  await to.fill("25.12.2099");
  await expect(page.getByRole("alert").filter({ hasText: "Дата позже сегодняшней" })).toBeVisible();
  await expect(to).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("button", { name: /^Показать/ })).toBeDisabled();
  await page.getByRole("button", { name: "Неделя" }).click();
  await page.getByRole("button", { name: "Календарь: по" }).click();
  const days = page.locator(".uk-cal__day");
  const today = await page.locator('.uk-cal__day[aria-current="date"]').count();
  expect(today).toBe(1);
  // Все дни после сегодняшнего в календаре неактивны.
  const late = await days.evaluateAll((els) => {
    const i = els.findIndex((e) => e.getAttribute("aria-current") === "date");
    return els.slice(i + 1).filter((e) => !(e as HTMLButtonElement).disabled).length;
  });
  expect(late).toBe(0);
});

/** Подсказка `data-tip` у элемента видна (псевдоэлемент ::after нарисован). */
const tipShown = (el: import("@playwright/test").Locator) => el.evaluate((n) => getComputedStyle(n, "::after").display !== "none" && getComputedStyle(n, "::after").content !== "none");

test("178: после нажатия подсказка гаснет («Назад», ⚙), пока мышь не уйдёт", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Поставщики");
  const gear = page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" });
  await gear.hover();
  expect(await tipShown(gear)).toBe(true);
  await gear.click();
  await page.keyboard.press("Escape");
  expect(await tipShown(gear)).toBe(false);
  const back = page.getByRole("button", { name: "Назад" });
  await back.hover();
  await back.click();
  expect(await tipShown(back)).toBe(false);
  await page.mouse.move(700, 600);
  await back.hover();
  expect(await tipShown(back)).toBe(true);
});

test("177, 163: меню «Значки» — подсказка общего вида справа от значка; у значка меню подсказка не под выехавшим меню", async ({ page }) => {
  await enter(page);
  const toggle = page.getByRole("button", { name: "Меню: полное, иконки или скрытое" });
  const nav = page.getByRole("navigation", { name: "Главное меню" });
  await toggle.click();
  await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "icons");
  await page.mouse.move(700, 600);
  const item = nav.getByRole("link", { name: "Склад" });
  await expect(item).not.toHaveAttribute("title", /.*/);
  await item.hover();
  expect(await tipShown(item)).toBe(true);
  const side = await item.evaluate((n) => {
    const r = n.getBoundingClientRect();
    const tip = getComputedStyle(n, "::after");
    // Подсказка — `fixed`: положение от края окна плюс сдвиг (замечание 419).
    return { left: parseFloat(tip.left) + new DOMMatrix(tip.transform).m41, right: r.right };
  });
  // Справа от значка, не поверх соседнего снизу.
  expect(side.left).toBeGreaterThanOrEqual(side.right);
  // Скрытое меню: наведение на значок меню выдвигает его — подсказки значка нет.
  await toggle.click();
  await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "hidden");
  // Меню выехало (как при наведении на значок) — подсказки значка нет.
  await page.evaluate(() => document.querySelector(".uk-sb")?.setAttribute("data-peek", "true"));
  await toggle.hover();
  await page.evaluate(() => document.querySelector(".uk-sb")?.setAttribute("data-peek", "true"));
  expect(await tipShown(toggle)).toBe(false);
  // Вернуть полное меню для следующих тестов.
  await toggle.click();
});

async function newReceipt(page: Page) {
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("171: пустые цены в «Добавить товар» — пустое поле, а не «0 ₸»; подсказка места — по кодам магазина", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  for (const label of ["Закупочная цена, за ед.", "Цена продажи"]) {
    const f = panel.getByLabel(label);
    await expect(f).toHaveValue("");
    expect((await f.getAttribute("placeholder")) ?? "").not.toMatch(/0\s*₸/);
  }
  await expect(panel.getByLabel("Место")).toHaveAttribute("placeholder", /^начните вводить: \S+$/);
});

test("205: в переоценке фото — только при причине «Мелкий дефект»", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Переоценка");
  await page.getByRole("button", { name: "Новая переоценка", exact: true }).click();
  const menuItem = page.getByRole("menuitem", { name: "Новая переоценка", exact: true });
  if (await menuItem.count()) await menuItem.click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Найдите товар").fill("Сапоги");
  await panel.getByRole("button", { name: /, размер / }).first().click();
  await panel.getByRole("radio", { name: "Ошибка в цене" }).click();
  await expect(panel.getByRole("button", { name: "Добавить фото" })).toHaveCount(0);
  await panel.getByRole("radio", { name: "Мелкий дефект" }).click();
  await expect(panel.getByRole("button", { name: "Добавить фото" })).toBeVisible();
});

test("192–195: без связи — последние данные списков, одна плашка, кнопки изменений серые и не нажимаются, «Роли» без вечной загрузки", async ({ page }) => {
  await enter(page);
  // Списки открыты до обрыва — потом показываются последние данные (192).
  const caption: Record<string, string> = { Приёмка: "Приёмки", Списание: "Списания", "Места хранения": "Места хранения", Поставщики: "Поставщики" };
  for (const tab of ["Приёмка", "Списание", "Места хранения", "Поставщики"]) {
    await stockTab(page, tab);
    await expect(page.getByRole("table", { name: caption[tab] })).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  }
  await page.route("**/api/v1/**", (r) => r.abort("internetdisconnected"));
  for (const tab of ["Приёмка", "Списание", "Места хранения", "Поставщики"]) {
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: tab, exact: true }).click();
    await expect(page.getByRole("banner", { name: "Верхняя полоса" }).getByText(/^Нет связи · с \d\d:\d\d$/)).toBeVisible();
    await expect(page.getByRole("table", { name: caption[tab] }), tab).toBeVisible();
    // Одна общая отметка в верхней полосе, без второй красной в списке (193).
    await expect(page.getByRole("button", { name: "Повторить" })).toHaveCount(0);
  }
  // «+» серый и не открывает ничего (194).
  const plus = page.getByRole("button", { name: "Новый поставщик", exact: true });
  expect(Number(await plus.evaluate((n) => getComputedStyle(n).opacity))).toBeLessThan(1);
  await plus.click({ force: true });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // «Роли» без данных — «нет связи», а не полосы загрузки (195).
  await page.evaluate(() => {
    window.location.hash = "#/settings/roles";
  });
  await expect(page.getByText("Нет связи с сервером — роли появятся, когда связь вернётся")).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.unroute("**/api/v1/**");
  await expect(page.getByRole("banner", { name: "Верхняя полоса" }).getByRole("img", { name: "На связи" })).toBeVisible({ timeout: 15_000 });
});

test("186: «Смена пользователя» — прежний сотрудник уже выбран, вернуться можно только его PIN-кодом", async ({ page }) => {
  await enter(page);
  await page.locator(".uk-store__btn").first().click();
  await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
  await expect(page.getByRole("heading", { name: "Вход в систему" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Сотрудник", exact: true })).toContainText("Дарья С. — Владелец");
  await typePin(page, "0000");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("alert")).toContainText("Неверный PIN-код");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
});

test("189: до первого экрана программы — экран загрузки на фоне программы, а не белое окно", async ({ page }) => {
  // Скрипт программы задерживается — видно то, что показывает окно до него.
  await page.route("**/assets/*.js", async (r) => {
    await new Promise((ok) => setTimeout(ok, 1500));
    await r.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.getByRole("status", { name: "Загрузка программы" })).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe("rgb(255, 255, 255)");
  await page.unroute("**/assets/*.js");
  await expect(page.getByRole("heading", { name: /Регистрация компьютера|Вход в систему/ })).toBeVisible();
});

test("174: шапка проведённого документа — главная кнопка с подписью, «Поделиться», остальное в «⋯»", async ({ page }) => {
  await enter(page);
  for (const [tab, caption] of [
    ["Приёмка", "Приёмки"],
    ["Списание", "Списания"],
    ["Переоценка", "Переоценки"],
  ] as const) {
    await stockTab(page, tab);
    const posted = page.getByRole("table", { name: caption }).getByRole("row").filter({ hasText: "Проведён" }).first();
    await posted.locator("a.uk-rowlink").first().click();
    const head = page.locator(".uk-dh");
    await expect(head.getByRole("button", { name: "Поделиться: печать, PDF, Excel" })).toBeVisible();
    // «Отменить проведение» — не красный значок в шапке, а пункт «⋯».
    await expect(head.getByRole("button", { name: "Отменить проведение" })).toHaveCount(0);
    await head.getByRole("button", { name: "Ещё", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Отменить проведение" })).toBeVisible();
    await page.keyboard.press("Escape");
  }
});

test("202: навигация — Ctrl/⌘ [ ], Ctrl/⌘ 1…8, Alt+← →, боковые кнопки мыши, свайп по тачпаду", async ({ page }) => {
  await enter(page);
  const hash = () => page.evaluate(() => window.location.hash);
  await stockTab(page, "Поставщики");
  await expect.poll(hash).toContain("suppliers");
  // Разделы меню по порядку: 1 — первый после кассы.
  await page.keyboard.press("Control+Digit1");
  await expect.poll(hash).toBe("#/home");
  await page.keyboard.press("Control+BracketLeft");
  await expect.poll(hash).toContain("suppliers");
  await page.keyboard.press("Control+BracketRight");
  await expect.poll(hash).toBe("#/home");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect.poll(hash).toContain("suppliers");
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(hash).toBe("#/home");
  // Боковая кнопка мыши «назад».
  await page.evaluate(() => window.dispatchEvent(new MouseEvent("mouseup", { button: 3, bubbles: true })));
  await expect.poll(hash).toContain("suppliers");
  await page.evaluate(() => window.dispatchEvent(new MouseEvent("mouseup", { button: 4, bubbles: true })));
  await expect.poll(hash).toBe("#/home");
  // Свайп двумя пальцами вправо — назад.
  await page.mouse.move(700, 450);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(-60, 0);
  await expect.poll(hash).toContain("suppliers");
});

/** Таблицы, которые не помещаются в окно: подпись, на сколько px, ширины столбцов — для поиска причины. */
async function wideTables(page: Page): Promise<string[]> {
  return page.locator(".uk-table-wrap").evaluateAll((ws) =>
    ws
      .filter((w) => w.scrollWidth > w.clientWidth + 1)
      .map((w) => {
        const cols = [...w.querySelectorAll("thead th")].map((th) => `${(th.textContent ?? "").trim() || "□"} ${Math.round(th.getBoundingClientRect().width)}`);
        return `«${w.querySelector("caption")?.textContent ?? "таблица"}»: шире на ${w.scrollWidth - w.clientWidth} px (окно ${w.clientWidth}; ${cols.join(", ")})`;
      }),
  );
}

test("164, 165, 188, 191: на 1330 / 960 / 760 / 640 главные столбцы списков и документов видны без прокрутки, вкладки склада видны", async ({ page }) => {
  await enter(page);
  const found: string[] = [];
  const lists: [string, string][] = [
    ["Товары", "Товары"],
    ["Приёмка", "Приёмки"],
    ["Списание", "Списания"],
    ["Переоценка", "Переоценки"],
    ["Места хранения", "Места хранения"],
    ["Поставщики", "Поставщики"],
  ];
  for (const width of [1330, 960, 760, 640]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [tab, caption] of lists) {
      await stockTab(page, tab);
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
      await expect(page.getByRole("table", { name: caption })).toBeVisible();
      for (const w of await wideTables(page)) found.push(`${width} · ${tab}: ${w}`);
      // Документ и карточка из списка: первая строка.
      if (tab !== "Места хранения" && tab !== "Поставщики") {
        await page.getByRole("table", { name: caption }).locator("tbody a.uk-rowlink").first().click();
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
        await expect(page.locator(".uk-table-wrap").first()).toBeVisible();
        for (const w of await wideTables(page)) found.push(`${width} · ${tab} › открыт: ${w}`);
      }
    }
    // Вкладки склада (165, ADR-0036 п. 8): открытая видна целиком, у края со скрытыми вкладками — стрелка.
    await stockTab(page, "Поставщики");
    const tabs = page.getByRole("navigation", { name: "Разделы склада" });
    await expect(tabs.getByRole("link", { name: "Поставщики", exact: true })).toHaveAttribute("aria-current", "page");
    const check = () => tabs.evaluate((nav) => {
      const strip = nav.querySelector(".uk-stabs__strip");
      const cur = nav.querySelector('[aria-current="page"]');
      if (!strip || !cur) return ["нет ленты"];
      const s = strip.getBoundingClientRect();
      const c = cur.getBoundingClientRect();
      const out: string[] = [];
      if (c.left < s.left - 1 || c.right > s.right + 1) out.push("открытая вкладка за краем");
      const hiddenRight = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1;
      if (hiddenRight !== Boolean(nav.querySelector('[aria-label="Вкладки правее"]'))) out.push("стрелка › не по краю");
      const hiddenLeft = strip.scrollLeft > 1;
      if (hiddenLeft !== Boolean(nav.querySelector('[aria-label="Вкладки левее"]'))) out.push("стрелка ‹ не по краю");
      return out;
    });
    // Стрелки появляются после прокрутки ленты к открытой вкладке — дождаться.
    await expect.poll(check, { timeout: 3000 }).toEqual([]).catch(() => undefined);
    const cut = await check();
    if (cut.length) found.push(`${width} · вкладки склада обрезаны: ${cut.join(", ")}`);
  }
  expect(found).toEqual([]);
});

test("191: карточка товара на 760 px — поля в 2 столбца, на 1440 — в 3", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  await page.getByRole("table", { name: "Товары" }).locator("tbody a.uk-rowlink").first().click();
  const fields = page.locator(".uk-card-scr__fields");
  const columns = () => fields.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
  await expect(fields).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(columns).toBe(3);
  await page.setViewportSize({ width: 760, height: 900 });
  await expect.poll(columns).toBe(2);
});

test("184, 185: продавец в чужом черновике — сразу «только просмотр» с причиной, панель товара без правки", async ({ page }) => {
  await enter(page);
  // Черновик приёмки владельца — через API.
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  const owner = (await call(page.request, "POST", "/auth/login/badge", { device: device ?? "" }, { code: seed.users["Дарья"].badge })).session_token as string;
  const catalog = await call(page.request, "GET", "/stock/catalog", { session: owner });
  const sku = ((catalog.rows as Json[])[0].sizes as Json[])[0].sku_id as string;
  const doc = await call(page.request, "POST", "/stock/receipts", { session: owner }, { doc_date: new Date().toISOString().slice(0, 10), lines: [{ sku_id: sku, qty: 1 }] });
  // Входит продавец.
  await page.locator(".uk-store__btn").first().click();
  await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
  await pick(page, "Сотрудник", "Татьяна — Продавец");
  await typePin(page, "5937");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  await page.evaluate((id) => {
    window.location.hash = `#/stock/receipts/${id}`;
  }, doc.id as string);
  await expect(page.getByText(/^Черновик сотрудника Дарья С\. — только просмотр\. Менять можно только свои черновики/)).toBeVisible();
  await page.getByRole("table", { name: "Позиции документа" }).locator("tbody tr").first().click();
  const view = page.getByRole("dialog", { name: "Товар" });
  await expect(view).toBeVisible();
  await expect(view.getByRole("button", { name: "Сохранить" })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Изменить товар" })).toHaveCount(0);
});

test("187: продавец в «Персонале» видит только про себя", async ({ page }) => {
  await enter(page, "Татьяна — Продавец", "5937");
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Персонал" }).click();
  // Свой табель вместо «скоро» (ADR-0070); вкладки «Сотрудники» и чужих строк нет.
  const sheet = page.getByRole("table", { name: "Табель" });
  await expect(sheet.getByRole("rowheader")).toHaveText([/^Татьяна/]);
  await expect(page.getByRole("link", { name: "Сотрудники" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Выплатить" })).toHaveCount(0);
});

test("179: у владельца раздел «Главная» полный — блок продавца не считается недостающим", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/settings/roles";
  });
  await pick(page, "Роль", /^Владелец/);
  await page.getByRole("navigation", { name: "Разделы программы" }).getByRole("button", { name: "Система" }).click();
  await expect(await openSetting(page, "Все права")).toContainText(/Разрешено (\d+) из \1$/);
  const blocks = page.getByRole("region", { name: "Блоки на Главной" }).getByRole("checkbox");
  await expect(blocks).toHaveCount(7);
  for (const b of await blocks.all()) await expect(b).toBeChecked();
});

test("168, 170: «Добавить товар» — кнопка не гаснет, нажатие показывает все ошибки и ведёт к первой; неверное количество не входит в «Итого»", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  const add = panel.getByRole("button", { name: /^Добавить в приёмку/ });
  await expect(add).toBeEnabled();
  await add.click();
  for (const text of ["Введите название", "Укажите количество хотя бы по одному размеру", "Введите цену продажи"]) {
    await expect(panel.getByRole("alert").filter({ hasText: text })).toBeVisible();
  }
  await expect(panel.getByLabel(/^Название\*?$/)).toBeFocused();
  // Размеры 37–38: 100 000 и 1,5 — неверные, в итог не входят.
  await panel.getByLabel(/^Название\*?$/).fill("Проверка итога");
  await panel.getByLabel(/^Тип\*?$/).fill("Ботильоны");
  await pick(panel, "Размеры от", "37");
  await pick(panel, "Размеры до", "38");
  const qty = (size: string) => panel.getByRole("group", { name: `Количество, размер ${size}`, exact: true }).getByRole("textbox");
  // 14, 16, 238: ошибка количества не сдвигает форму и пишется один раз.
  const below = panel.getByText("Цена и место", { exact: true });
  // Положение заголовка внутри прокручиваемой панели — не зависит от прокрутки.
  const at = () =>
    below.evaluate((el) => {
      const body = el.closest(".uk-sp__body");
      return body ? el.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop : 0;
    });
  // Обе строки размеров уже нарисованы — иначе вторая сама сдвинет форму.
  await expect(qty("38")).toBeVisible();
  const y0 = await at();
  await qty("37").fill("100000");
  await qty("38").fill("1,5");
  await expect(panel.getByText(/^Итого:/)).toHaveText(/Итого: 0 пар/);
  await add.click();
  await expect(panel.locator(".uk-szt__err").first()).toContainText(/^Размер 3[78]:/);
  await expect(panel.getByText("Исправьте количество в размерах")).toHaveCount(0);
  await expect(panel.getByText("Количество по размеру — не больше 999")).toHaveCount(0);
  expect(Math.abs((await at()) - y0)).toBeLessThan(2);
  await qty("38").fill("2");
  await expect(panel.getByText(/^Итого:/)).toHaveText(/Итого: 2 пары/);
});

test("169: ошибка количества — под таблицей размеров, не поверх штрихкода; «100 000» видно в поле целиком", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel(/^Тип\*?$/).fill("Ботильоны");
  await pick(panel, "Размеры от", "37");
  const qty = panel.getByLabel("Количество, размер 37: количество");
  await qty.fill("100000");
  await expect(qty).toHaveValue(/^100\s000$/);
  expect(await qty.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const err = panel.getByRole("alert").filter({ hasText: "Размер 37: Не больше 999" });
  await expect(err).toBeVisible();
  const code = panel.getByLabel("Заводской штрихкод, размер 37");
  const [a, b] = [await err.boundingBox(), await code.boundingBox()];
  expect(a && b && (a.y >= b.y + b.height || a.y + a.height <= b.y || a.x >= b.x + b.width || a.x + a.width <= b.x)).toBe(true);
});

test("175: «Мой профиль» — без «Отмена · Сохранить» посреди панели; PIN-код — кнопкой «Сменить PIN-код»", async ({ page }) => {
  await enter(page);
  await page.locator(".uk-store__btn").first().click();
  await page.getByRole("menuitem", { name: "Мой профиль" }).click();
  const profile = page.getByRole("dialog", { name: "Мой профиль" });
  await expect(profile.getByRole("button", { name: "Сохранить" })).toHaveCount(0);
  await expect(profile.getByLabel("Текущий PIN-код")).toHaveCount(0);
  await profile.getByRole("button", { name: "Сменить PIN-код" }).click();
  await expect(profile.getByLabel("Текущий PIN-код")).toBeVisible();
  await profile.getByRole("button", { name: "Отмена" }).click();
  await expect(profile.getByLabel("Текущий PIN-код")).toHaveCount(0);
  await expect(profile.getByRole("button", { name: "Сменить PIN-код" })).toBeVisible();
});

test("206: дубль артикула — у поля «Артикул» сразу вместе с другими ошибками", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel(/^Артикул\*?$/).fill("A-124");
  await panel.getByRole("button", { name: /^Добавить в приёмку/ }).click();
  await expect(panel.getByRole("alert").filter({ hasText: /Артикул A-124 уже есть/ })).toBeVisible();
  await expect(panel.getByRole("alert").filter({ hasText: "Введите цену продажи" })).toBeVisible();
  await expect(panel.getByLabel(/^Артикул\*?$/)).toHaveAttribute("aria-invalid", "true");
  // Сверху панели красной строки нет — ошибка у поля.
  await expect(panel.locator(".uk-sp__body > .uk-banner--error")).toHaveCount(0);
});

test("198: удаление черновика списания без фото — без слов «вместе с фото»", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Списание");
  await page.getByRole("button", { name: "Новое списание", exact: true }).click();
  const menuItem = page.getByRole("menuitem", { name: "Новое списание", exact: true });
  if (await menuItem.count()) await menuItem.click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Найдите товар").fill("Сапоги");
  await panel.getByRole("button", { name: /, размер / }).first().click();
  await panel.getByRole("radio", { name: "Порча" }).click();
  await panel.getByRole("button", { name: /^Добавить в списание/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(/^Сохранено · \d\d:\d\d$/)).toBeVisible();
  await page.locator(".uk-dh").getByRole("button", { name: "Ещё", exact: true }).click();
  await page.getByRole("menuitem", { name: "Удалить черновик" }).click();
  const ask = page.getByRole("dialog", { name: /^Удалить черновик списания/ });
  await expect(ask).toContainText("Черновик будет удалён. Остатки не изменятся.");
  await ask.getByRole("button", { name: "Удалить" }).click();
  // 245: после удаления — сообщение «Черновик списания … удалён».
  await expect(page.locator(".uk-toast")).toHaveText(/^Черновик списания( № \d+)? удалён$/);
});

test("200: переоценка — закупочная и себестоимость столбиком под ценой, предупреждение после них, «₸» вплотную к полю", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Переоценка");
  await page.getByRole("button", { name: "Новая переоценка", exact: true }).click();
  const menuItem = page.getByRole("menuitem", { name: "Новая переоценка", exact: true });
  if (await menuItem.count()) await menuItem.click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Найдите товар").fill("Сапоги");
  await panel.getByRole("button", { name: /, размер / }).first().click();
  await panel.getByLabel("Новая цена").fill("100");
  const price = await panel.getByLabel("Новая цена").boundingBox();
  // Блок закупочной и себестоимости; подсказка про размеры без остатка (250) — отдельный блок с role="note".
  const facts = panel.locator('.uk-rv-facts:not([role="note"])');
  const warn = panel.getByRole("status").filter({ hasText: /^Ниже закупочной/ });
  await expect(facts).toBeVisible();
  await expect(warn).toBeVisible();
  const [f, w] = [await facts.boundingBox(), await warn.boundingBox()];
  expect(price && f && f.y >= price.y + price.height).toBe(true);
  expect(f && w && w.y >= f.y + f.height).toBe(true);
  const sign = await panel.locator(".uk-rv-money-field > span[aria-hidden]").boundingBox();
  expect(price && sign && sign.x - (price.x + price.width) <= 12).toBe(true);
});

test("207: место — занятая полка: ошибка у «Полки», без чужой метки; смена кода — «перепечатайте метку»", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Места хранения");
  const table = page.getByRole("table", { name: "Места хранения" });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  const codes = (await table.locator("tbody tr td:nth-child(2)").allInnerTexts()).map((t) => t.trim());
  // Два места одной зоны и стеллажа с полками: A1-1 и A1-2.
  const parsed = codes.map((c) => /^([A-Z])(\d+)-(\d+)$/.exec(c)).filter((m): m is RegExpExecArray => m !== null);
  const pair = parsed.flatMap((a) => parsed.filter((b) => b !== a && b[1] === a[1] && b[2] === a[2]).map((b) => [a, b] as const))[0];
  test.skip(!pair, "нет двух мест на одном стеллаже");
  if (!pair) return;
  const [a, b] = pair;
  await table.getByRole("row").filter({ hasText: a[0] }).first().click();
  const panel = page.getByRole("dialog", { name: `Место ${a[0]}` });
  await panel.getByLabel("Полка").fill(b[3]);
  await expect(panel.getByRole("alert").filter({ hasText: `Место ${b[0]} уже есть` })).toBeVisible();
  const shelfRow = panel.locator(".uk-sp__row").filter({ has: panel.getByLabel("Полка") });
  await expect(shelfRow.getByRole("alert")).toBeVisible();
  await expect(panel.getByText("Метка появится, когда выберете свободный стеллаж или полку")).toBeVisible();
  await panel.getByLabel("Полка").fill("98");
  await expect(panel.getByRole("status").filter({ hasText: `Код места изменится: ${a[0]} → ${a[1]}${a[2]}-98` })).toBeVisible();
});

test("208: ошибка цены «от больше до» не раздвигает панель фильтров", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  const panel = page.locator("#filters");
  // Замер — когда панель дозагрузилась (размеры приходят с сервера) и перестала меняться.
  await expect(panel.getByRole("group", { name: "Размеры" }).getByRole("button").first()).toBeVisible();
  let before = 0;
  await expect
    .poll(async () => {
      const h = (await panel.boundingBox())?.height ?? 0;
      const same = h === before;
      before = h;
      return same;
    }, { intervals: [300] })
    .toBe(true);
  await page.getByLabel("Цена от").fill("30 000");
  await page.getByLabel("Цена до").fill("10 000");
  await expect(page.getByRole("alert").filter({ hasText: "Цена «от» больше цены «до»" })).toBeVisible();
  const after = (await panel.boundingBox())?.height ?? 0;
  expect(Math.abs(after - before)).toBeLessThan(2);
  await page.getByLabel("Цена до").fill("");
  await page.getByLabel("Цена от").fill("");
});

test("210: этикетки выбранных в списке товаров — окно печати сразу на «Этикетки товаров»", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  const table = page.getByRole("table", { name: "Товары" });
  const boxes = table.locator("tbody").getByRole("checkbox");
  await boxes.nth(0).check();
  await page.getByRole("button", { name: "Печать этикеток" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: "Этикетки товаров" })).toBeChecked();
  await expect(dialog.locator(".uk-lbl").first()).toBeVisible();
});

test("211: товар без остатка — в карточке «0 пар», как в списке; «Переоценить» неактивна с причиной", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  const table = page.getByRole("table", { name: "Товары" });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  // Строка с остатком 0 — по столбцу «Остаток».
  const heads = (await table.locator("thead th").allInnerTexts()).map((t) => t.trim());
  const col = heads.indexOf("Остаток");
  const rows = table.locator("tbody tr");
  let row = -1;
  for (let i = 0; i < (await rows.count()); i++) {
    if ((await rows.nth(i).locator("td").nth(col).innerText()).trim() === "0") {
      row = i;
      break;
    }
  }
  test.skip(row < 0, "в списке нет товара без остатка");
  await rows.nth(row).locator("a.uk-rowlink").first().click();
  await expect(page.getByRole("region", { name: "Фото и данные" })).toContainText("Остаток0 пар");
  const revalue = page.locator(".uk-dh").getByRole("button", { name: "Переоценить" });
  await expect(revalue).toBeDisabled();
  await expect(revalue).toHaveAttribute("data-tip", "Нет остатка, переоценка невозможна");
});

async function excelScreen(page: Page) {
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка из Excel" }).click();
  await expect(page.getByRole("heading", { name: "Новая приёмка из Excel" })).toBeVisible();
}

test("213, 218–221: загрузка из Excel — кнопки шагов, «Что будет», подсказки полей, вопрос при «Отмене», испорченный файл", async ({ page }) => {
  await enter(page);
  await excelScreen(page);
  // 213: шаг — блок с кнопкой.
  await expect(page.getByRole("button", { name: "Скачать шаблон" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Выбрать файл" })).toBeVisible();
  // Файл: строка без названия, пустая строка, строка с ценой 0.
  const csv = ["Артикул;Название;Категория;Размеры;Цена продажи", "EX-1;;Обувь;37;20000", "   ;  ;  ;  ;  ", "EX-0;Цена ноль;Обувь;38;0"].join("\n");
  await page.getByLabel("Файл приёмки").setInputFiles({ name: "проверка.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  const map = page.getByRole("dialog", { name: "Сопоставьте столбцы" });
  if (await map.isVisible().catch(() => false)) await map.getByRole("button", { name: "Проверить строки" }).click();
  const table = page.getByRole("table").filter({ has: page.getByRole("columnheader", { name: "Результат" }) });
  await expect(table).toBeVisible();
  // 217: пустой строки нет; 214: цена 0 — ошибка.
  await expect(page.getByRole("radio", { name: /^С ошибками · 2$/ })).toBeVisible();
  await expect(table).toContainText("Цена продажи должна быть больше нуля");
  // 218: поле исправления подписано.
  await expect(table.getByLabel("Название, строка 2")).toHaveAttribute("placeholder", "введите название");
  // 219: «Отмена» с загруженными строками — вопрос.
  await page.getByRole("button", { name: "Отмена" }).click();
  const ask = page.getByRole("dialog", { name: "Отменить загрузку?" });
  await expect(ask).toContainText("проверка.csv");
  await ask.getByRole("button", { name: "Продолжить" }).click();
  await expect(ask).toHaveCount(0);
  // 221: испорченный файл — прошлого файла и его строк больше нет, причина сказана.
  await page.getByLabel("Файл приёмки").setInputFiles({ name: "сломан.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("это не xlsx") });
  await expect(page.getByText(/^Файл «сломан\.xlsx» не читается/)).toBeVisible();
  await expect(page.getByText(/проверка\.csv/)).toHaveCount(0);
  await expect(page.getByText("Загрузите файл — здесь появятся строки")).toBeVisible();
});

test("222: «Провести приёмку» предупреждает, что изменится цена товара в каталоге", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Найти в базе").fill("A-124");
  await panel.getByLabel("Найти в базе").press("Enter");
  await panel.getByRole("group", { name: /^Количество, размер / }).first().getByRole("button", { name: "Больше" }).click();
  const price = panel.getByLabel("Цена продажи");
  const now = Number((await price.inputValue()).replace(/\D/g, ""));
  await price.fill(String(now + 1000));
  await panel.getByRole("button", { name: /^Добавить в приёмку/ }).click();
  // Цена изменится на весь остаток — «Точно?» (замечание 3 к b1.3).
  // Окно появляется после ответа сервера (наценку считает сервер, замечание 227) — дождаться.
  const sure = page.getByRole("dialog").filter({ hasText: "Цена продажи изменится" });
  await sure.getByRole("button", { name: "Да, всё верно" }).click();
  await expect(page.getByRole("dialog", { name: "Добавить товар" })).toHaveCount(0);
  await expect(page.getByText(/^Сохранено · \d\d:\d\d$/)).toBeVisible();
  await clickPost(page);
  const dialog = page.getByRole("dialog", { name: "Провести приёмку" });
  await expect(dialog).toContainText("Изменится цена: 1 товар");
  await dialog.getByRole("button", { name: "Отмена" }).click();
});

test("172, 309: «Пол новых товаров» в настройках нет — пол выбирается у каждого товара; в «Товарах» — столбец «Пол» в ⚙ и фильтр", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/settings/company";
  });
  await expect(page.getByRole("heading", { name: "Магазин", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Пол новых товаров", exact: true })).toHaveCount(0);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await expect(panel.getByRole("button", { name: "Пол", exact: true })).not.toContainText("Женское");
  await panel.getByRole("button", { name: "Пол", exact: true }).click();
  for (const g of ["Женское", "Мужское", "Унисекс", "Детское"]) await expect(page.getByRole("option", { name: g })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("button", { name: "Сезон", exact: true })).toContainText("не указан");
  await panel.getByRole("button", { name: "Отмена" }).click();
  const ask = page.getByRole("dialog", { name: "Изменения не сохранены" });
  if (await ask.count()) await ask.getByRole("button", { name: "Закрыть без сохранения" }).click();

  await stockTab(page, "Товары");
  const table = page.getByRole("table", { name: "Товары", exact: true });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Пол" })).toHaveCount(0);
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  await expect(page.locator("#filters").getByRole("button", { name: "Пол", exact: true })).toBeVisible();
});

async function newWriteoffPanel(page: Page) {
  await stockTab(page, "Списание");
  await page.getByRole("button", { name: "Новое списание", exact: true }).click();
  const menuItem = page.getByRole("menuitem", { name: "Новое списание", exact: true });
  if (await menuItem.count()) await menuItem.click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Найдите товар").fill("Сапоги");
  await panel.getByRole("button", { name: /, размер / }).first().click();
  return panel;
}

test("196, 197, 199: списание — «Не хватает» под таблицей без прыжка строки, себестоимость за то, что есть; ошибка «своими словами» видна", async ({ page }) => {
  await enter(page);
  const panel = await newWriteoffPanel(page);
  const row = panel.locator('.uk-szt tbody tr[data-on="true"]');
  const before = (await row.boundingBox())?.height ?? 0;
  const stock = Number((await row.locator("td").nth(1).innerText()).replace(/\D/g, ""));
  // Выбран размер — уже 1; добавить до «остаток + 1».
  for (let i = 0; i < stock; i++) await row.getByRole("button", { name: "Больше" }).click();
  // 199: «Не хватает 1» — строкой под таблицей, строка размера не раздвигается.
  await expect(panel.getByRole("status").filter({ hasText: /: Не хватает 1$/ })).toBeVisible();
  expect(Math.abs(((await row.boundingBox())?.height ?? 0) - before)).toBeLessThan(2);
  // 241: поле с «Не хватает» — красное и толстое, как любая ошибка количества, а не тонкое коричневое.
  const look = await row.getByRole("textbox").evaluate((el) => {
    const c = getComputedStyle(el);
    const probe = document.createElement("span");
    probe.style.color = "var(--danger)";
    document.body.append(probe);
    const danger = getComputedStyle(probe).color;
    probe.remove();
    return { border: c.borderTopColor, danger, shadow: c.boxShadow };
  });
  expect(look.border).toBe(look.danger);
  expect(look.shadow).not.toBe("none");
  // 197: «Другое» без текста — ошибка у поля и видна, а не под нижней панелью.
  await panel.getByRole("radio", { name: "Другое" }).click();
  await panel.getByRole("button", { name: /^Добавить в списание/ }).click();
  const err = panel.getByRole("alert").filter({ hasText: "Напишите причину своими словами" });
  await expect(err).toBeInViewport();
  await panel.getByLabel(/^Своя причина/).fill("пятно на носке");
  await panel.getByRole("button", { name: /^Добавить в списание/ }).click();
  await expect(page.getByRole("dialog", { name: "Добавить товар" })).toHaveCount(0);
  // 196: в строке — себестоимость за то, что есть на складе, так и написано.
  await expect(page.getByRole("table", { name: "Позиции документа" })).toContainText(`за ${stock} из ${stock + 1}`);
});

test("173: «Изменения не сохранены» — окном подтверждения поверх панели, панель не сдвигается", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel(/^Название\*?$/).fill("Несохранённое");
  // Поле — по ссылке на элемент: под окном подтверждения панель скрыта от чтения с экрана.
  const field = await panel.getByLabel(/^Название\*?$/).elementHandle();
  const top = (await field?.boundingBox())?.y ?? 0;
  await page.keyboard.press("Escape");
  const ask = page.getByRole("dialog", { name: "Изменения не сохранены" });
  await expect(ask).toBeVisible();
  expect(Math.abs(((await field?.boundingBox())?.y ?? 0) - top)).toBeLessThan(2);
  await ask.getByRole("button", { name: "Закрыть без сохранения" }).click();
  await expect(panel).toHaveCount(0);
});

test("166: между «Всего / Найдено» и таблицей нет пустой полосы", async ({ page }) => {
  await enter(page);
  for (const [tab, caption] of [
    ["Приёмка", "Приёмки"],
    ["Поставщики", "Поставщики"],
  ] as const) {
    await stockTab(page, tab);
    const found = page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ });
    await expect(found).toBeVisible();
    // Строка итогов — высотой с кнопку (в ней же «Выбрано»), под ней сразу таблица.
    const f = await page.locator(".uk-found").filter({ has: found }).boundingBox();
    const t = await page.getByRole("table", { name: caption }).boundingBox();
    expect(f && t && t.y - (f.y + f.height) < 24, `${tab}: ${f && t ? t.y - (f.y + f.height) : "?"} px`).toBe(true);
  }
});

test("159, 160: цифры в окне PIN-кода открывает «Показать цифры», компьютер помнит (447); «Компания» — язык с «скоро»", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/settings/sync";
  });
  // 447: цифры открывает надпись под кружками, выбор помнит компьютер; галочки в настройках больше нет.
  await expect(page.getByRole("checkbox", { name: "Показывать цифры в окне PIN-кода" })).toHaveCount(0);
  const ask = page.getByRole("dialog", { name: "Отвязать этот компьютер?" });
  const five = ask.getByRole("button", { name: "5", exact: true });
  const open = async () => {
    await openSetting(page, "Отключение компьютера");
    await page.getByRole("button", { name: "Отвязать этот компьютер" }).click();
  };
  await open();
  await expect(five).toHaveCount(0);
  await ask.getByRole("button", { name: "Показать цифры" }).click();
  await five.click();
  await expect(ask.getByLabel("PIN-код")).toHaveValue("5");
  await ask.getByRole("button", { name: "Отмена" }).click();
  await page.reload();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/settings/sync";
  });
  await open();
  await expect(five).toBeVisible();
  await ask.getByRole("button", { name: "Скрыть цифры" }).click();
  await expect(five).toHaveCount(0);
  await ask.getByRole("button", { name: "Отмена" }).click();
  await page.evaluate(() => {
    window.location.hash = "#/settings/company";
  });
  const list = await openSetting(page, "Язык программы и чека");
  await expect(list.getByRole("radio", { name: /^Русский/ })).toBeChecked();
  await expect(list.getByRole("radio", { name: /^Казахский · скоро/ })).toBeDisabled();
});

test("212: место у размера — в карточке товара у каждого размера своё, сохраняется", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  const link = page.getByRole("table", { name: "Товары" }).locator("tbody a.uk-rowlink").first();
  const href = await link.getAttribute("href");
  await link.click();
  const first = page.getByRole("table", { name: "Размеры" }).getByRole("button", { name: /^Место, размер / }).first();
  await expect(first).toBeVisible();
  // Другое место, чем сейчас: тесты до этого могли уже поставить место.
  const was = (await first.innerText()).trim();
  await first.click();
  const opt = page.getByRole("listbox", { name: /^Место, размер / }).getByRole("option").filter({ hasNotText: /^нет$/ }).filter({ hasNotText: new RegExp(`^${was}$`) }).first();
  const pickName = (await opt.innerText()).split("\n")[0].trim();
  await opt.click();
  await expect(first).toContainText(pickName);
  // Ушли и вернулись — место осталось (сохранено на сервере).
  await stockTab(page, "Поставщики");
  await expect(page.getByRole("table", { name: "Поставщики" })).toBeVisible();
  await page.evaluate((h) => {
    window.location.hash = h ?? "";
  }, href);
  await expect(page.getByRole("table", { name: "Размеры" }).getByRole("button", { name: /^Место, размер / }).first()).toContainText(pickName);
});

test("165: вкладки на узком окне — стрелки ‹ › у скрытого края, колесо мыши листает вбок, всё помещается — стрелок нет", async ({ page }) => {
  await enter(page);
  await page.setViewportSize({ width: 640, height: 800 });
  await stockTab(page, "Товары");
  const tabs = page.getByRole("navigation", { name: "Разделы склада" });
  const strip = tabs.locator(".uk-stabs__strip");
  await expect(tabs.getByRole("button", { name: "Вкладки правее" })).toBeVisible();
  await expect(tabs.getByRole("button", { name: "Вкладки левее" })).toHaveCount(0);
  // Колесо обычной мыши над лентой — вбок, страница не уходит «Назад».
  await strip.hover();
  await page.mouse.wheel(0, 400);
  await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expect(tabs.getByRole("button", { name: "Вкладки левее" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Где вы" })).toContainText("Товары");
  // Открытая вкладка сама встаёт в видимую часть.
  await stockTab(page, "Товары");
  await strip.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await stockTab(page, "Приёмка");
  await expect.poll(() => tabs.getByRole("link", { name: "Приёмка", exact: true }).evaluate((a) => {
    const s = a.parentElement?.getBoundingClientRect();
    const c = a.getBoundingClientRect();
    return Boolean(s && c.left >= s.left - 1 && c.right <= s.right + 1);
  })).toBe(true);
  // Всё помещается — стрелок нет.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(tabs.getByRole("button", { name: /^Вкладки (левее|правее)$/ })).toHaveCount(0);
  // Те же «Вкладки» — в настройках.
  await page.setViewportSize({ width: 640, height: 800 });
  await page.evaluate(() => {
    window.location.hash = "#/settings/sync";
  });
  const set = page.getByRole("navigation", { name: "Разделы настроек" });
  await expect(set.locator(".uk-stabs__strip")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
});
