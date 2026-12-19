import { expect, test, type Page } from "@playwright/test";
import { call, type Json } from "./demo-writeoffs";
import { pick, typePin } from "./helpers";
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

async function stockTab(page: Page, tab: string) {
  await page.evaluate(() => {
    window.location.hash = "#/stock";
  });
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: tab, exact: true }).click();
}

test("176: «Поиска по всему приложению» нет до В6 — ни на одной ширине", async ({ page }) => {
  await enter(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByLabel("Поиск по всему приложению")).toHaveCount(0);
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
  await pick(page, "Приходы", "Были за год");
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
  await stockTab(page, "Приход");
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
    return { left: parseFloat(getComputedStyle(n, "::after").left), width: r.width };
  });
  // Справа от значка, не поверх соседнего снизу.
  expect(side.left).toBeGreaterThanOrEqual(side.width);
  // Скрытое меню: наведение на значок меню выдвигает его — подсказки значка нет.
  await toggle.click();
  await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "hidden");
  await page.mouse.move(700, 600);
  await toggle.hover();
  await expect(page.locator('.uk-sb[data-peek="true"]')).toHaveCount(1);
  expect(await tipShown(toggle)).toBe(false);
  // Вернуть полное меню для следующих тестов.
  await toggle.click();
});

async function newReceipt(page: Page) {
  await stockTab(page, "Приход");
  await page.getByRole("button", { name: "Новый приход", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новый приход", exact: true }).click();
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
    expect(await f.getAttribute("placeholder")).not.toMatch(/0\s*₸/);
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
  for (const tab of ["Приход", "Списание", "Места хранения", "Поставщики"]) {
    await stockTab(page, tab);
    await expect(page.locator(".uk-table-wrap table").first()).toBeVisible();
  }
  await page.route("**/api/v1/**", (r) => r.abort("internetdisconnected"));
  for (const tab of ["Приход", "Списание", "Места хранения", "Поставщики"]) {
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: tab, exact: true }).click();
    await expect(page.locator(".uk-shell__offline")).toContainText(/Нет связи с сервером — данные на \d\d:\d\d/);
    await expect(page.locator(".uk-table-wrap table").first(), tab).toBeVisible();
    // Одна общая плашка, без второй красной в списке (193).
    await expect(page.getByRole("button", { name: "Повторить" })).toHaveCount(0);
  }
  // «+» серый и не открывает ничего (194).
  const plus = page.getByRole("button", { name: "Новый поставщик", exact: true });
  expect(Number(await plus.evaluate((n) => getComputedStyle(n).opacity))).toBeLessThan(1);
  await plus.click({ force: true });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // «Роли» без данных — «нет связи», а не полосы загрузки (195).
  await page.evaluate(() => {
    window.location.hash = "#/settings";
  });
  await expect(page.getByText("Нет связи с сервером — роли появятся, когда связь вернётся")).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.unroute("**/api/v1/**");
  await expect(page.locator(".uk-shell__offline")).toHaveCount(0, { timeout: 15_000 });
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
  await page.goto("/");
  await expect(page.getByRole("status", { name: "Загрузка программы" })).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe("rgb(255, 255, 255)");
  await page.unroute("**/assets/*.js");
  await expect(page.getByRole("heading", { name: /Регистрация компьютера|Вход в систему/ })).toBeVisible();
});

test("174: шапка проведённого документа — главная кнопка с подписью, «Поделиться», остальное в «⋯»", async ({ page }) => {
  await enter(page);
  for (const [tab, caption] of [
    ["Приход", "Приходы"],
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
    if (tab !== "Списание") await expect(head.getByLabel("Печать этикеток")).toContainText("Этикетки");
  }
});

test("202: навигация — Ctrl/⌘ [ ], Ctrl/⌘ 1…8, Alt+← →, боковые кнопки мыши, свайп по тачпаду", async ({ page }) => {
  await enter(page);
  const hash = () => page.evaluate(() => window.location.hash);
  await stockTab(page, "Поставщики");
  await expect.poll(hash).toContain("suppliers");
  // Разделы меню по порядку: 1 — первый после РМК.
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
    ["Приход", "Приходы"],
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
    // Вкладки склада не обрезаны (165): каждая видна целиком или в «Ещё».
    await stockTab(page, "Товары");
    const tabs = page.getByRole("navigation", { name: "Разделы склада" });
    const cut = await tabs.locator("a, span").evaluateAll((els) => {
      const box = els[0]?.closest("nav")?.getBoundingClientRect();
      return box ? els.filter((e) => e.getBoundingClientRect().right > box.right + 1).map((e) => (e.textContent ?? "").trim()) : [];
    });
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
  // Черновик прихода владельца — через API.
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
  await expect(page.getByText("Здесь будут ваш табель и начисления")).toBeVisible();
  await expect(page.getByText(/сотрудники, табель и зарплата/)).toHaveCount(0);
});

test("179: у владельца раздел «Главная» полный — блок продавца не считается недостающим", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/settings";
  });
  await pick(page, "Роль", /^Владелец/);
  const all = page.getByRole("checkbox", { name: "Весь раздел «Главная»" });
  await expect(all).toBeChecked();
  expect(await all.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(false);
  await expect(page.locator(".uk-roles__sec").filter({ has: all })).toContainText(/блоков 7 из 7/);
});
