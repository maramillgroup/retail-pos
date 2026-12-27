import { expect, test, type Locator, type Page } from "@playwright/test";
import { fits, login, opener, register, swipe, watch } from "./helpers";

test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];
let open: (hash: string) => Promise<void>;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Телефон для списков");
  await login(page);
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

test("карточки: первая строка каждого списка открывается, все вкладки без ошибок, «Назад» возвращает в список", async () => {
  for (const list of ["stock/products", "stock/receipts", "stock/writeoffs", "stock/revaluations", "stock/suppliers", "sales/customers", "staff/employees"]) {
    await open(`#/${list}`);
    const row = page.locator(".m-rows .m-row").first();
    await expect(row, list).toBeVisible();
    await row.click();
    await expect(page.getByRole("button", { name: "Назад" }), list).toBeVisible();
    await expect(page.locator(".m-loading"), list).toHaveCount(0);
    await expect.soft(page.locator(".m-failed"), list).toHaveCount(0);
    const chips = page.locator(".m-app > .m-chips");
    if (await chips.count())
      for (const b of await chips.getByRole("button").all()) {
        await b.click();
        await fits(page, `${list}: вкладка`);
      }
    await fits(page, list);
    await page.getByRole("button", { name: "Назад" }).click();
    await expect(page.locator(".m-rows .m-row").first(), list).toBeVisible();
    expect.soft(errors.splice(0), list).toEqual([]);
  }
});

test("«+»: форма новой записи открывается и закрывается", async () => {
  for (const [at, title] of [
    ["stock/suppliers?new=1", "Новый поставщик"],
    ["stock/places?new=place", "Новое место"],
    ["stock/places?new=rack", "Новый стеллаж"],
    ["sales/promos?new=1", "Новая акция"],
    ["sales/orders?new=1", "Новый заказ"],
    ["money/expenses?new=1", "Новый расход"],
    ["staff/employees?new=1", "Новый сотрудник"],
  ] as const) {
    await open(`#/${at}`);
    await expect(page.locator(".m-head h1"), at).toHaveText(title);
    await expect(page.locator(".m-desk").getByRole("textbox").first(), at).toBeVisible();
    await fits(page, at);
    // Название — один раз, в шапке (замечание 835).
    const twice = page.locator(".uk-page > .uk-sp > .uk-sp__head .uk-sp__title");
    if (await twice.count()) expect.soft((await twice.first().boundingBox())?.width, at).toBeLessThanOrEqual(1);
    expect.soft(errors.splice(0), at).toEqual([]);
  }
});

test("расход: месяц — словом", async () => {
  await open("#/money/expenses");
  const row = page.locator(".m-rows .m-row").first();
  if (!(await row.count())) {
    await open("#/money/expenses?new=1");
    await page.getByLabel(/^Сумма/).first().fill("5000");
    await page.getByRole("button", { name: /^(Записать|Добавить|Сохранить)/ }).last().click();
    await open("#/money/expenses");
  }
  await row.click();
  await expect(page.locator(".m-facts", { hasText: "Месяц" })).toContainText(/[А-Я][а-я]+ 20\d\d/);
});

test("строка списка: сдвиг влево — действия, долгое нажатие — выделение", async () => {
  await open("#/stock/products");
  const row = page.locator(".m-rows .m-row").first();
  await swipe(page, row, -200);
  await expect(page.locator(".m-swipe__side[data-at=right]").first().getByRole("button", { name: "Поделиться" })).toBeVisible();
  await row.click();
  await swipe(page, row, 90);
  await page.locator(".m-swipe__side[data-at=left]").first().getByRole("button", { name: "Печать" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const box = await row.boundingBox();
  if (!box) throw new Error("нет строки");
  await page.mouse.move(box.x + 100, box.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
  await expect(row).toHaveAttribute("aria-pressed", "true");
  await fits(page, "выделение");
});

test("сдвинута только одна строка: другая, прокрутка и нажатие мимо её закрывают", async () => {
  await open("#/");
  await open("#/stock/products");
  const rows = page.locator(".m-rows .m-row");
  const opened = page.locator(".m-swipe__side[data-at=right]:not([hidden])");
  await swipe(page, rows.nth(0), -200);
  await expect(opened).toHaveCount(1);
  await swipe(page, rows.nth(2), -200);
  await expect(opened).toHaveCount(1);
  await expect(page.locator(".m-swipe").nth(2).locator(".m-swipe__side[data-at=right]")).toBeVisible();
  // Нажатие на соседнюю строку закрывает сдвинутую и ничего не открывает.
  await rows.nth(0).click();
  await expect(opened).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Склад" })).toBeVisible();
  await swipe(page, rows.nth(1), -200);
  await expect(opened).toHaveCount(1);
  await page.locator(".m-scroll").evaluate((el) => el.dispatchEvent(new Event("scroll")));
  await expect(opened).toHaveCount(0);
});

/** Найдено по надписи в шапке фильтров: «Найдено: 24 товара». */
const foundOf = async (w: Locator) => Number(/\d+/.exec((await w.locator(".m-head small").innerText()).replace(/\s/g, ""))?.[0]);

test("фильтры: период готовым сроком и своими днями, «Сбросить» снимает всё", async () => {
  await open("#/stock/receipts");
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  const w = page.getByRole("dialog", { name: "Фильтры" });
  await expect(w.getByRole("button", { name: /^Период/ })).toContainText("Всё время");
  await expect(w.getByRole("button", { name: "Сбросить" })).toBeDisabled();
  const all = await foundOf(w);
  await w.getByRole("button", { name: /^Период/ }).click();
  await page.getByRole("dialog", { name: "Период" }).getByRole("radio", { name: "30 дней" }).click();
  await expect(w.getByRole("button", { name: /^Период/ })).toContainText("30 дней");
  await w.getByRole("button", { name: /даты/i }).click();
  const days = page.getByRole("dialog", { name: "Период" });
  await fits(page, "календарь фильтра");
  await days.getByRole("button", { name: "Весь месяц" }).click();
  await days.getByRole("button", { name: "Готово" }).click();
  await expect(w.getByRole("button", { name: /^Период/ })).toContainText(/[А-Я][а-я]+ 20\d\d/);
  await w.getByRole("button", { name: /^Показать/ }).click();
  await expect(w).toHaveCount(0);
  // Выбор остаётся и при переходе в другой раздел.
  await open("#/money/expenses");
  await open("#/stock/receipts");
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  await expect(w.getByRole("button", { name: /^Период/ })).toContainText(/[А-Я][а-я]+ 20\d\d/);
  await w.getByRole("button", { name: "Сбросить" }).click();
  await expect(w.getByRole("button", { name: /^Период/ })).toContainText("Всё время");
  await expect.poll(() => foundOf(w)).toBe(all);
  await w.getByRole("button", { name: /^Показать/ }).click();
});

test("фильтры: несколько значений, «Назад» ничего не меняет", async () => {
  await open("#/stock/products");
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  const w = page.getByRole("dialog", { name: "Фильтры" });
  const all = await foundOf(w);
  const category = w.getByRole("button", { name: /^Категория/ });
  const pick = async (n: number) => {
    await category.click();
    const list = page.getByRole("dialog", { name: "Категория" });
    await list.getByRole("checkbox").nth(n).click();
    await expect(list.getByRole("checkbox").nth(n)).toHaveAttribute("aria-checked", "true");
    await list.getByRole("button", { name: "Готово" }).click();
  };
  await pick(3);
  await expect.poll(() => foundOf(w)).toBeLessThan(all);
  const one = await foundOf(w);
  await pick(9);
  await expect.poll(() => foundOf(w)).toBeGreaterThan(one);
  await w.getByRole("button", { name: "Назад" }).click();
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  await expect(category).toContainText("Все");
  await expect.poll(() => foundOf(w)).toBe(all);
  await w.getByRole("button", { name: "Назад" }).click();
});

for (const [name, below] of [["Android", 0], ["iPhone", 330]] as const)
  test(`фильтры: шапка с галочкой видна при открытой клавиатуре — ${name}`, async () => {
    const own = page.viewportSize() ?? { width: 393, height: 852 };
    await open("#/stock/products");
    await page.getByRole("button", { name: "Фильтры", exact: true }).click();
    const w = page.getByRole("dialog", { name: "Фильтры" });
    const to = w.getByRole("textbox").last();
    await to.scrollIntoViewIfNeeded();
    await to.click();
    // Android уменьшает страницу на высоту клавиатуры, iPhone — только видимую часть.
    if (!below) await page.setViewportSize({ width: own.width, height: own.height - 330 });
    const keyboard = await page.addStyleTag({ content: `:root{--view-bottom:${below}px !important}` });
    await to.fill("50000");
    await to.scrollIntoViewIfNeeded();
    const seen = own.height - 330;
    for (const el of [w.getByRole("button", { name: "Назад" }), w.getByRole("button", { name: "Сбросить" }), w.getByRole("button", { name: /^Показать/ }), to]) {
      const b = await el.boundingBox();
      expect(b && b.y >= 0 && b.y + b.height <= seen + 1, JSON.stringify(b)).toBe(true);
    }
    await w.getByRole("button", { name: /^Показать/ }).click();
    await expect(w).toHaveCount(0);
    await page.setViewportSize(own);
    await page.getByRole("button", { name: "Фильтры", exact: true }).click();
    await w.getByRole("button", { name: "Сбросить" }).click();
    await w.getByRole("button", { name: /^Показать/ }).click();
    await keyboard.evaluate((el: Element) => el.remove());
  });

test("«Табель и зарплата»: месяц строками, в карточке — расчёт, табель и выплаты", async () => {
  await open("#/staff/timesheet");
  await expect(page.locator(".m-desk")).toHaveCount(0);
  await page.locator(".m-rows .m-row").first().click();
  const bar = page.locator(".m-chips").first();
  for (const name of ["Табель", "Выплаты", "Расчёт"]) {
    await bar.getByRole("button", { name, exact: true }).click();
    await fits(page, name);
  }
  await expect(page.locator(".m-facts", { hasText: "К выплате" })).toBeVisible();
  // «Назад» телефона закрывает окно, карточка под ним остаётся.
  await page.getByRole("button", { name: "Выплатить" }).click();
  const pay = page.getByRole("dialog", { name: "Выплата" });
  await expect(pay).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expect(pay).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Выплатить" })).toBeVisible();
});

test("«Фото товара» — у каждого списка своё, в «⋯»", async () => {
  const photos = page.locator(".m-row .m-photo");
  const pick = async (name: string) => {
    await page.locator(".m-head").getByRole("button", { name: /^(Ещё|Действия)/ }).click();
    await page.getByRole("dialog").getByRole("button", { name }).click();
  };
  await open("#/stock/products");
  await expect(photos.first()).toBeVisible();
  await pick("Убрать фото товара");
  await expect(page.locator(".m-row").first()).toBeVisible();
  await expect(photos).toHaveCount(0);
  // В приёмке фото остались, выключаются отдельно.
  await open("#/stock/receipts");
  await page.locator(".m-row", { hasText: "Проведён" }).first().click();
  await expect(photos.first()).toBeVisible();
  await pick("Убрать фото товара");
  await expect(photos).toHaveCount(0);
  await pick("Показывать фото товара");
  await expect(photos.first()).toBeVisible();
  // Выбор запоминается за списком.
  await open("#/stock/products");
  await expect(page.locator(".m-row").first()).toBeVisible();
  await expect(photos).toHaveCount(0);
  await pick("Показывать фото товара");
  await expect(photos.first()).toBeVisible();

});

test("правка сотрудника: форма закрывает карточку, название — в шапке", async () => {
  await open("#/staff/employees");
  await page.locator(".m-rows .m-row").first().click();
  await page.locator(".m-head").getByRole("button", { name: "Изменить" }).click();
  await expect(page.getByRole("heading", { name: "Изменить сотрудника" }).first()).toBeVisible();
  await expect(page.locator(".m-desk .uk-kpis")).toBeHidden();
  await expect(page.locator(".m-head").getByRole("button", { name: "Изменить" })).toHaveCount(0);
  await page.locator(".m-head").getByRole("button", { name: "Назад" }).click();
  await expect(page.locator(".m-desk .uk-kpis")).toBeVisible();
});

test("поиск, уведомления и «Этот телефон»", async () => {
  await open("#/search");
  await page.getByRole("searchbox").fill("туфли");
  await expect(page.locator(".m-row").first()).toBeVisible();
  await open("#/notifications");
  await expect(page.getByRole("heading", { name: "Уведомления" })).toBeVisible();
  await open("#/settings/phone");
  await page.getByRole("radio", { name: "Плотные строки" }).click();
  await open("#/stock/products");
  await expect(page.locator(".m-scroll")).toHaveAttribute("data-look", "compact");
  await fits(page, "плотные строки");
});

test("карточка сотрудника: разделы — лентой, на экране один", async () => {
  await open("#/staff/employees");
  await page.locator(".m-rows .m-row").first().click();
  const bar = page.getByRole("navigation", { name: "Разделы карточки" });
  await expect(bar.getByRole("button", { name: "Основное" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".m-desk .uk-ds")).toHaveCount(0);
  await expect(page.locator(".m-desk .uk-kpis")).toBeVisible();
  for (const name of ["Вход в программу", "Смены", "История"]) {
    await bar.getByRole("button", { name, exact: true }).click();
    await expect(page.locator(".m-desk .uk-ds")).toHaveCount(1);
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(page.locator(".m-desk .uk-kpis")).toBeHidden();
  }
  await bar.getByRole("button", { name: "Основное" }).click();
  await expect(page.locator(".m-desk .uk-kpis")).toBeVisible();
});

test("длинный список рисуется порциями, «Назад» возвращает к той же строке (замечание 897)", async () => {
  // Магазин на 900 товаров: ответ сервера тот же, строки размножены.
  await page.route(/\/stock\/catalog(\?|$)/, async (route) => {
    const r = await route.fetch();
    const body = (await r.json()) as { rows: { id: string; name: string }[] };
    const many = Array.from({ length: 900 }, (_, i) => {
      const x = body.rows[i % body.rows.length];
      return x && { ...x, id: i < body.rows.length ? x.id : `${x.id}-${i}`, name: `${x.name} № ${i}` };
    });
    await route.fulfill({ response: r, json: { ...body, rows: many } });
  });
  await open("#/stock/products");
  const rows = page.locator(".m-rows .m-row");
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeLessThan(200);
  const box = page.locator(".m-scroll");
  for (let i = 0; i < 4; i++) {
    await box.evaluate((e) => (e.scrollTop = e.scrollHeight));
    await page.waitForTimeout(200);
  }
  const was = await rows.count();
  expect(was).toBeGreaterThan(200);
  await box.evaluate((e) => (e.scrollTop = 9_000));
  await page.waitForTimeout(200);
  const top = await box.evaluate((e) => e.scrollTop);
  // Первая строка целиком на экране.
  const at = await rows.evaluateAll((all) => all.findIndex((e) => e.getBoundingClientRect().top > 200));
  const name = await rows.nth(at).locator("b").first().innerText();
  await rows.nth(at).click();
  await page.getByRole("button", { name: "Назад" }).click();
  await expect(rows.nth(at)).toBeInViewport();
  expect(await rows.nth(at).locator("b").first().innerText()).toBe(name);
  expect(Math.abs((await box.evaluate((e) => e.scrollTop)) - top)).toBeLessThan(5);
  // Открыли раздел заново — список с начала.
  await open("#/home");
  await open("#/stock/products");
  await expect(rows.first()).toBeVisible();
  expect(await box.evaluate((e) => e.scrollTop)).toBe(0);
  await page.unrouteAll();
  errors.splice(0); // карточки размноженных товаров на сервере нет
});

test("клавиатура телефона сама не открывается: курсор — только по касанию поля (замечание 950)", async () => {
  const typing = () => page.evaluate(() => document.activeElement?.matches("input, textarea") ?? false);
  for (const hash of ["stock/suppliers?new=1", "stock/places?new=place", "sales/orders?new=1", "staff/employees?new=1"]) {
    await open(`#/${hash}`);
    await expect(page.locator(".m-desk input").first(), hash).toBeVisible();
    await page.waitForTimeout(300);
    expect(await typing(), hash).toBe(false);
  }
  await page.locator(".m-desk input").first().click();
  expect(await typing()).toBe(true);
  await open("#/home");
  // Поиск открывают, чтобы набирать: здесь курсор ставится сам.
  await open("#/stock/products");
  await page.getByRole("button", { name: "Поиск" }).click();
  expect(await typing()).toBe(true);
});

test("«Все действия и правка» открывает эту же запись, а не список; суммы не налезают на названия (замечание 956)", async () => {
  for (const list of ["stock/products", "stock/receipts", "stock/writeoffs", "stock/revaluations", "stock/suppliers", "sales/customers"]) {
    await open(`#/${list}`);
    await page.locator(".m-rows .m-row").last().click();
    await page.getByRole("button", { name: "Действия" }).first().click();
    await page.getByRole("button", { name: "Все действия и правка" }).click();
    await expect(page.locator(".m-desk"), list).toBeVisible();
    await page.waitForTimeout(700);
    // В списке есть «Поиск» и лента разделов, в записи их нет.
    await expect(page.locator(".m-head").getByRole("button", { name: "Поиск" }), list).toHaveCount(0);
    await fits(page, `${list}: запись`);
    const over = await page.evaluate(() =>
      [...document.querySelectorAll(".uk-prow")].filter((r) => {
        const value = r.querySelector(".uk-prow__value")?.getBoundingClientRect();
        const name = r.querySelector(".uk-prow__name");
        if (!value || !name) return false;
        const text = document.createRange();
        text.selectNodeContents(name);
        return [...text.getClientRects()].some((q) => q.right > value.left + 1 && q.bottom > value.top + 1 && q.top < value.bottom - 1);
      }).length,
    );
    expect(over, list).toBe(0);
  }
});

test("окно печати: кнопки на месте, даже когда настройки длиннее экрана (замечание 958)", async () => {
  const size = page.viewportSize() ?? { width: 393, height: 727 };
  await open("#/analytics/sellers");
  await page.setViewportSize({ width: 360, height: 420 });
  await page.getByRole("button", { name: "Действия" }).or(page.getByRole("button", { name: "Ещё", exact: true })).or(page.getByRole("button", { name: /Поделиться/ })).first().click();
  const w = page.getByRole("dialog").last();
  if (!(await w.locator(".uk-sh__foot").count())) await w.getByRole("button", { name: /Поделиться/ }).click();
  const print = page.locator(".uk-sh__foot").getByRole("button", { name: "Печать" });
  await expect(print).toBeInViewport({ ratio: 1 });
  await page.locator(".uk-sh").evaluate((e) => (e.scrollTop = e.scrollHeight));
  await expect(print).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Отмена" }).last().click();
  await page.setViewportSize(size);
});

test("окна отсчитываются от экрана и в прежних Safari: область экрана не меняет их отсчёт (замечания 960, 962)", async () => {
  await open("#/stock/suppliers?new=1");
  const kinds = await page.evaluate(() => [".m-desk", "#root", ".m-app"].map((s) => getComputedStyle(document.querySelector(s) ?? document.body).containerType));
  expect(kinds).toEqual(["normal", "normal", "inline-size"]);
});
