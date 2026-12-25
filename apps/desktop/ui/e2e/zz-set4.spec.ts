import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания 1–359, набор 4 «Каркас, ширины, окна» (ADR-0047): тесты действий. */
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

test("37, 315: узкое окно — после нажатия на значок меню наведение снова открывает меню, и оно на экране", async ({ page }) => {
  await enter(page);
  const toggle = page.getByRole("button", { name: "Меню: полное, иконки или скрытое" });
  const nav = page.getByRole("navigation", { name: "Главное меню" });
  await page.setViewportSize({ width: 700, height: 800 });
  // Нажали — открыто; нажали ещё — закрыто; увели мышь и вернули — открывается наведением.
  await toggle.click();
  await expect(page.locator(".uk-sb")).toHaveAttribute("data-drawer", "open");
  await toggle.click();
  await expect(page.locator(".uk-sb")).toHaveAttribute("data-drawer", "closed");
  await page.mouse.move(500, 500, { steps: 5 });
  await page.mouse.move(600, 600, { steps: 5 });
  await toggle.hover();
  await expect(page.locator(".uk-sb")).toHaveAttribute("data-drawer", "open");
  await expect(nav.getByRole("link", { name: "Склад" })).toBeInViewport();
  await page.mouse.move(650, 700, { steps: 5 });
  await expect(page.locator(".uk-sb")).toHaveAttribute("data-drawer", "closed");

  // Широкое окно, скрытое меню: то же — наведение на значок показывает меню на экране.
  await page.setViewportSize({ width: 1440, height: 900 });
  const shell = page.locator(".uk-shell");
  while ((await shell.getAttribute("data-menu")) !== "hidden") await toggle.click();
  await page.mouse.move(900, 400, { steps: 5 });
  await page.mouse.move(800, 500, { steps: 5 });
  await toggle.hover();
  await expect(nav.getByRole("link", { name: "Склад" })).toBeInViewport();
  while ((await shell.getAttribute("data-menu")) !== "full") await toggle.click();
});

for (const [w, menu] of [
  [1330, "full"],
  [760, "full"],
] as const)
  test(`164, 165, 188, 261: ${w} px, меню ${menu} — «›» в строках приёмки, списания и товаров видно без прокрутки`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: 900 });
    await enter(page);
    for (const [tab, name] of [
      ["Приёмка", "Приёмки"],
      ["Списание", "Списания"],
      ["Товары", "Товары"],
    ] as const) {
      await stockTab(page, tab);
      const table = page.getByRole("table", { name, exact: true });
      await expect(table.locator("tbody tr").first()).toBeVisible();
      const wrap = table.locator("xpath=ancestor::div[contains(@class,'uk-table-wrap')][1]");
      await expect.poll(() => wrap.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), { message: tab }).toBe(true);
    }
  });

test("262: 640 px — «Выбрано» не сдвигает таблицу", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  // Узкое окно — после перехода: меню там открывается кнопкой.
  await page.setViewportSize({ width: 640, height: 900 });
  const table = page.getByRole("table", { name: "Товары", exact: true });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  // Экран перестраивается под 640 px не сразу («Фильтры» и «Поделиться» уходят в «⋯»): мерим, когда таблица встала на место.
  await expect(page.getByRole("button", { name: "Ещё: фильтры, столбцы, поделиться" })).toBeVisible();
  let last = -1;
  await expect
    .poll(
      async () => {
        const y = (await table.boundingBox())?.y ?? 0;
        const still = y === last;
        last = y;
        return still;
      },
      { intervals: [300] },
    )
    .toBe(true);
  const y0 = last;
  await table.locator("tbody tr").first().getByRole("checkbox").check();
  await expect(page.getByText(/^Выбрано:/)).toBeVisible();
  expect(Math.abs(((await table.boundingBox())?.y ?? 0) - y0)).toBeLessThan(2);
  await table.locator("tbody tr").first().getByRole("checkbox").uncheck();
});

for (const w of [640, 664])
  test(`191, 230: ${w} px — стрелка вкладок склада рядом с лентой, не поверх букв`, async ({ page }) => {
    await enter(page);
    await stockTab(page, "Места хранения");
    await page.setViewportSize({ width: w, height: 800 });
    await page.waitForTimeout(300);
    const tabs = page.getByRole("navigation", { name: "Разделы склада" });
    const strip = await tabs.locator(".uk-stabs__strip").boundingBox();
    for (const arrow of await tabs.locator(".uk-stabs__arrow").all()) {
      const a = await arrow.boundingBox();
      if (!a || !strip) continue;
      const overlap = Math.min(a.x + a.width, strip.x + strip.width) - Math.max(a.x, strip.x);
      expect(overlap).toBeLessThanOrEqual(0);
    }
  });

test("248: списание на 640 px — «×» и «›» в строке видны без прокрутки", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Списание");
  await page.getByRole("button", { name: "Новое списание", exact: true }).click();
  const menuItem = page.getByRole("menuitem", { name: "Новое списание", exact: true });
  if (await menuItem.count()) await menuItem.click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Найдите товар").fill("Сапоги");
  await panel.getByRole("button", { name: /, размер / }).first().click();
  await panel.getByRole("radio", { name: "Брак" }).click();
  await panel.getByRole("button", { name: /^Добавить в списание/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.setViewportSize({ width: 640, height: 900 });
  const table = page.getByRole("table", { name: "Позиции документа" });
  const row = table.locator("tbody tr").first();
  await expect(row.getByRole("button", { name: /^Убрать из документа/ })).toBeInViewport();
  const wrap = table.locator("xpath=ancestor::div[contains(@class,'uk-table-wrap')][1]");
  await expect.poll(() => wrap.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test("249: масштаб 115 %, 640 px — товары помещаются в окно, «›» виден", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  await page.setViewportSize({ width: 640, height: 900 });
  // Масштаб 115 % — как «Настройки › Внешний вид» (только на это окно, без сохранения).
  await page.evaluate(() => (document.documentElement.dataset.scale = "115"));
  const table = page.getByRole("table", { name: "Товары", exact: true });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  const wrap = table.locator("xpath=ancestor::div[contains(@class,'uk-table-wrap')][1]");
  await expect.poll(() => wrap.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.evaluate(() => delete document.documentElement.dataset.scale);
});

for (const w of [760, 800, 830])
  test(`102: карточка товара на ${w} px — подписи данных целиком`, async ({ page }) => {
    await enter(page);
    await stockTab(page, "Товары");
    await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("A-124");
    await page.getByRole("table", { name: "Товары" }).getByRole("link").first().click();
    await page.setViewportSize({ width: w, height: 900 });
    const labels = page.locator(".uk-card-scr__field dt");
    await expect(labels.first()).toBeVisible();
    for (const clipped of await labels.evaluateAll((dts) => dts.filter((d) => d.scrollWidth > d.clientWidth + 1).map((d) => d.textContent)))
      expect(clipped, "подпись обрезана").toBeNull();
  });

test("98: таблица шире окна — видна кнопка «›», она листает вправо", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  const table = page.getByRole("table", { name: "Приёмки" });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  // Окно уже наименьшей ширины таблицы — она прокручивается вбок, даже когда в списке одни черновики без номера.
  await page.setViewportSize({ width: 360, height: 800 });
  const more = page.getByRole("button", { name: "Прокрутить таблицу вправо" });
  await expect(more).toBeVisible();
  const wrap = table.locator("xpath=ancestor::div[contains(@class,'uk-table-wrap')][1]");
  const x0 = await wrap.evaluate((el) => el.scrollLeft);
  await more.click();
  await expect.poll(() => wrap.evaluate((el) => el.scrollLeft)).toBeGreaterThan(x0);
});

test("77: «Не больше 100 000 000 ₸» — одной строкой", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Цена продажи").fill("150000000");
  await panel.getByLabel("Цена продажи").blur();
  const err = panel.getByRole("alert").filter({ hasText: /Не больше 100.000.000/ }).first();
  await expect(err).toBeVisible();
  const lines = await err.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
  });
  expect(lines).toBe(1);
});

test("311: жест «назад» двумя пальцами с инерцией — один шаг", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  await stockTab(page, "Списание");
  await stockTab(page, "Переоценка");
  const crumbs = page.getByRole("navigation", { name: "Где вы" });
  await expect(crumbs).toContainText("Переоценка");
  // Пустое место страницы — под курсором нечего прокручивать вбок.
  await page.mouse.move(700, 120);
  // Одно движение: 1,5 с событий вбок, как тачпад с инерцией.
  for (let i = 0; i < 50; i++) {
    await page.mouse.wheel(-40, 0);
    await page.waitForTimeout(30);
  }
  // Шаг назад — на «Товары» (переход в «Склад» перед вкладкой — свой шаг); два шага привели бы в «Списание».
  await expect(crumbs).toHaveText("Склад›Товары");
  await page.waitForTimeout(500);
  await expect(crumbs).toHaveText("Склад›Товары");
});

test("313: индикатор связи на всех экранах — точка и «На связи», как в кассе", async ({ page }) => {
  await enter(page);
  const top = page.getByRole("banner", { name: "Верхняя полоса" });
  for (const tab of ["Товары", "Приёмка"]) {
    await stockTab(page, tab);
    await expect(top.getByRole("img", { name: "На связи" })).toBeVisible();
    await expect(top.locator(".uk-link__text")).toHaveText("На связи");
    expect(await top.locator(".uk-link__dot").evaluate((el) => getComputedStyle(el).animationName)).not.toBe("none");
  }
});

test("314: склад — «Всего» на всех вкладках без своих фильтров (период по умолчанию не в счёт)", async ({ page }) => {
  await enter(page);
  const found = () => page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ });
  for (const tab of ["Товары", "Приёмка", "Списание", "Переоценка", "Места хранения", "Поставщики"]) {
    await stockTab(page, tab);
    // Поиск и фильтры сотрудника хранятся на сервере и могли остаться от прошлых тестов.
    const search = page.getByRole("searchbox").first();
    if ((await search.count()) && (await search.inputValue())) await search.fill("");
    const open = page.getByRole("button", { name: "Фильтры", exact: true });
    await open.click();
    const reset = page.locator("#filters").getByRole("button", { name: "Сбросить" });
    if (await reset.count()) await reset.click();
    await page.locator("#filters").getByRole("button", { name: /^Показать/ }).click();
    await expect(found(), tab).toHaveText(/^Всего:/);
  }
});

test("231: «✎ Изменить» одного вида в ролях и в карточке товара", async ({ page }) => {
  await enter(page);
  const look = () =>
    page
      .getByRole("button", { name: "Изменить", exact: true })
      .first()
      .evaluate((el) => {
        const c = getComputedStyle(el);
        return `${el.className}|${c.backgroundColor}|${c.borderTopWidth}|${c.height}`;
      });
  await stockTab(page, "Товары");
  await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("A-124");
  await page.getByRole("table", { name: "Товары" }).getByRole("link").first().click();
  await page.mouse.move(5, 500);
  const card = await look();
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: "Роли и права" }).click();
  await expect(page.getByRole("button", { name: "Изменить", exact: true })).toBeVisible();
  await page.mouse.move(5, 500);
  expect(await look()).toBe(card);
});

test("45: телефон поставщика — подсказка маской, бледнее значения", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Поставщики");
  await page.getByRole("button", { name: "Новый поставщик", exact: true }).click();
  const card = page.getByRole("dialog", { name: "Новый поставщик" });
  const phone = card.getByLabel("Телефон");
  await expect(phone).toHaveAttribute("placeholder", "+7 7__ ___ __ __");
  const [ph, val] = await phone.evaluate((el) => [getComputedStyle(el, "::placeholder").color, getComputedStyle(el).color]);
  expect(ph).not.toBe(val);
  await card.getByRole("button", { name: "Отмена" }).click();
});

test("186: «Сменить пользователя» — «Отмена» возвращает к работе; после перезапуска последний сотрудник уже выбран", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: /Демо-магазин/ }).click();
  await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
  await expect(page.getByRole("heading", { name: "Вход в систему" })).toBeVisible();
  await page.getByRole("button", { name: "Отмена" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  // Перезапуск: сессия только в памяти — экран входа, Дарья уже выбрана, «Отмены» нет.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Вход в систему" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Сотрудник", exact: true })).toContainText("Дарья С. — Владелец");
  await expect(page.getByRole("button", { name: "Отмена" })).toHaveCount(0);
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
});
