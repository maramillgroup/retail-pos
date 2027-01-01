import { expect, test, type Locator, type Page } from "@playwright/test";
import { actions, add, bottom, catchShare, confirmPin, docStep, fits, login, opener, register, sharedFile, swipe, watch } from "./helpers";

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
  for (const list of ["stock/products", "stock/receipts", "stock/writeoffs", "stock/revaluations", "partners/suppliers", "partners/customers", "staff/employees"]) {
    await open(`#/${list}`);
    const row = page.locator(".m-rows .m-row").first();
    await expect(row, list).toBeVisible();
    await row.click();
    // «Назад» и лента есть и у самого списка: ждём, пока карточка его сменит.
    await expect(page.locator(".m-rows:not([data-wrap])"), list).toHaveCount(0);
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

test("«История» раздела: строка открывает карточку, операции в фильтре — группами", async () => {
  for (const part of ["sales", "stock", "money", "staff", "settings"]) {
    await open(`#/${part}/history`);
    await expect(page.locator(".m-loading"), part).toHaveCount(0);
    await expect.soft(page.locator(".m-failed"), part).toHaveCount(0);
    await fits(page, `${part}: история`);
  }
  await open("#/stock/history");
  await page.locator(".m-rows .m-row").first().click();
  await expect(page.locator(".uk-page, .m-facts").first()).toBeVisible();
  await expect(page.getByText("Кто выполнил")).toBeVisible();
  await fits(page, "карточка операции");
  await page.getByRole("button", { name: "Назад" }).first().click();
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  const w = page.getByRole("dialog", { name: "Фильтры" });
  await w.locator(".m-select", { hasText: "Тип операции" }).click();
  const group = w.getByRole("checkbox", { name: /^Проведение/ }).first();
  await group.click();
  await expect(group).toHaveAttribute("aria-checked", "true");
  await fits(page, "фильтр операций");
  await w.locator(".m-select", { hasText: "Тип операции" }).click();
  await w.getByRole("button", { name: /^Показать/ }).last().click();
  await expect(page.locator(".m-rows .m-row").first()).toContainText(/Провед/);
  // Выбор хранится за сотрудником: следующему телефону — чистый список.
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  await w.getByRole("button", { name: "Сбросить" }).click();
  await w.getByRole("button", { name: /^Показать/ }).last().click();
});

test("«+»: форма новой записи открывается и закрывается", async () => {
  for (const [at, title] of [
    ["partners/suppliers?new=1", "Новый поставщик"],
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
  // Расход от списания открывает само списание — нужен записанный вручную.
  const row = page.locator(".m-rows .m-row", { hasNotText: "Списания" }).first();
  await page.waitForTimeout(500);
  if (!(await row.count())) {
    await open("#/money/expenses?new=1");
    await page.getByLabel(/^Статья/).first().click();
    await page.getByRole("option").first().click();
    await page.getByRole("radio", { name: "Банковский счёт" }).click();
    await page.getByLabel(/^Сумма/).first().fill("5000");
    await page.getByRole("button", { name: "Сохранить" }).click();
    await expect(page.locator(".uk-page")).toHaveCount(0);
    await open("#/money/expenses");
  }
  await row.click();
  await expect(page.locator(".m-facts", { hasText: "Месяц" })).toContainText(/[А-Я][а-я]+ 20\d\d/);
});

const side = (at: "left" | "right") => page.locator(`.m-swipe__side[data-at=${at}]:not([hidden])`);
const preview = () => page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Продолжить" }) });
const shut = () => preview().getByRole("button", { name: "Закрыть" }).click();

test("сдвиг вправо — «Поделиться»: окно с видом, список на месте", async () => {
  for (const [list, title] of [["stock/products", ""], ["stock/receipts", "Приёмка №"], ["stock/writeoffs", "Списание №"]] as const) {
    await open(`#/${list}`);
    // Черновиком не делятся: у него этого действия нет.
    const row = (list === "stock/products" ? page.locator(".m-rows .m-row") : page.locator(".m-rows .m-row", { hasText: /Проведен[ао]/ })).first();
    await swipe(page, row, 90);
    await side("left").getByRole("button", { name: "Поделиться" }).click();
    await expect(preview(), list).toContainText(title);
    await fits(page, `${list}: поделиться`);
    await shut();
    await expect(preview()).toHaveCount(0);
    await expect(page.locator(".m-act"), list).toHaveCount(0);
    await expect(row, list).toBeVisible();
  }
});

test("1418: документ, этикетки и Excel уходят файлом в меню телефона", async () => {
  const share = async (list: string, form: RegExp | null, excel = false) => {
    await catchShare(page);
    await open(`#/${list}`);
    const rows = page.locator(".m-rows .m-row");
    await swipe(page, (list === "stock/products" ? rows : rows.filter({ hasText: /Проведен[ао]/ })).first(), 90);
    await side("left").getByRole("button", { name: "Поделиться" }).click();
    if (form) await preview().getByRole("radio", { name: form }).check();
    if (excel) await preview().getByRole("radio", { name: "Excel" }).click();
    await preview().getByRole("button", { name: "Продолжить" }).click();
    const file = await sharedFile(page);
    await expect(preview()).toHaveCount(0);
    return file;
  };
  const doc = await share("stock/receipts", null);
  expect(doc).toMatchObject({ head: "%PDF" });
  expect(Math.round(Math.min(...doc.size))).toBe(595);
  expect(doc.ink).toBeGreaterThan(0.003);
  const labels = await share("stock/products", /^Этикетки/);
  expect(labels).toMatchObject({ head: "%PDF" });
  expect(labels.ink).toBeGreaterThan(0.01);
  const book = await share("stock/receipts", null, true);
  expect(book.name).toMatch(/\.xlsx$/);
  expect(book.head.slice(0, 2)).toBe("PK");
});

test("ADR-0143: прежние адреса покупателей и поставщиков открывают «Контрагентов»", async () => {
  await open("#/stock/suppliers");
  await expect(page).toHaveURL(/#\/partners\/suppliers$/);
  await expect(page.locator(".m-rows .m-row").first()).toBeVisible();
  await open("#/sales/customers");
  await expect(page).toHaveURL(/#\/partners\/customers$/);
  await expect(page.getByRole("navigation", { name: "Контрагенты", exact: true }).getByRole("button")).toHaveText(["Покупатели", "Поставщики", "История"]);
});

test("люди: вправо — «Позвонить», влево — WhatsApp", async () => {
  await open("#/partners/suppliers");
  await swipe(page, page.locator(".m-rows .m-row").first(), 90);
  await expect(side("left").getByRole("button")).toHaveText(["Позвонить"]);
  await open("#/home");
  await open("#/partners/customers");
  await swipe(page, page.locator(".m-rows .m-row").first(), -90);
  await expect(side("right").getByRole("button")).toHaveText(["WhatsApp"]);
});

test("сдвиг влево у проведённого — «Отменить»: причина и PIN-код, передумали — список на месте", async () => {
  // Последнее — демо-списание: первое могли начать на другом телефоне прежние проверки.
  await open("#/stock/writeoffs");
  await swipe(page, page.locator(".m-rows .m-row", { hasText: /Проведен[ао]/ }).last(), -90);
  await side("right").getByRole("button", { name: "Отменить" }).click();
  const ask = page.getByRole("dialog").last();
  await expect(ask.getByLabel(/^Причина/).first()).toBeVisible();
  await expect(ask.locator(".uk-pinpad")).toBeVisible();
  await ask.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(page.locator(".m-act")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Склад" })).toBeVisible();
});

test("«Отменить», а компьютер с последними правками пропал: один вопрос, «Продолжить» повторяет действие (ADR-0137)", async () => {
  await open("#/stock/writeoffs");
  const sent: string[] = [];
  // Настоящего документа не трогаем: сервер сначала спрашивает, потом отвечает, что документ занят.
  await page.route(/\/unpost(\?.*)?$/, async (route) => {
    const anyway = route.request().url().endsWith("?anyway=true");
    sent.push(anyway ? "anyway" : "ask");
    const body = anyway ? { code: "conflict", message: "Документ сейчас проводят на устройстве «Склад»" } : { code: "unsent", message: "«Склад» не на связи с 14:20. Продолжить без них?" };
    await route.fulfill({ status: 409, json: { ...body, retry_after: null } });
  });
  await swipe(page, page.locator(".m-rows .m-row", { hasText: /Проведен[ао]/ }).first(), -90);
  await side("right").getByRole("button", { name: "Отменить" }).click();
  const act = page.getByRole("dialog").last();
  await act.getByLabel(/^Причина/).first().click();
  await page.getByRole("option").first().click();
  const ask = page.getByRole("dialog", { name: "Последние правки не получены" });
  await confirmPin(page);
  await expect(ask).toContainText("«Склад» не на связи с 14:20");
  await ask.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(page.getByText("Действие отменено")).toBeVisible();
  await confirmPin(page);
  await ask.getByRole("button", { name: "Продолжить" }).click();
  await expect(page.getByText("Документ сейчас проводят на устройстве «Склад»")).toBeVisible();
  expect(sent).toEqual(["ask", "ask", "anyway"]);
  await page.getByRole("dialog").last().getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(page.locator(".m-act")).toHaveCount(0);
  await page.unrouteAll();
});

test("удержание — выбрать несколько: «Поделиться» и «Выбрать все», проведённые не удаляют", async () => {
  await open("#/stock/receipts");
  const rows = page.locator(".m-rows .m-row");
  const done = page.locator(".m-rows .m-row", { hasText: /Проведен[ао]/ });
  const box = await done.first().boundingBox();
  if (!box) throw new Error("нет строки");
  await page.mouse.move(box.x + 100, box.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
  await expect(done.first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Выбрано: 1" })).toBeVisible();
  await expect(bottom(page)).toBeHidden();
  await fits(page, "выделение");
  await expect(actions(page).getByRole("button", { name: "Удалить" })).toHaveAttribute("aria-disabled", "true");
  await actions(page).getByRole("button", { name: "Удалить" }).click({ force: true });
  await expect(page.locator(".m-toast")).toContainText(/чернов/);
  await actions(page).getByRole("button", { name: "Выбрать все" }).click();
  await expect(page.locator('.m-row[aria-pressed="true"]')).toHaveCount(await rows.count());
  await actions(page).getByRole("button", { name: "Поделиться" }).click();
  await expect(preview()).toBeVisible();
  await shut();
  await page.getByRole("button", { name: "Снять выбор" }).click();
  await expect(bottom(page)).toBeVisible();
});

test("несколько черновиков удаляются с вопросом", async () => {
  await open("#/stock/revaluations");
  await add(page, "Новая переоценка");
  await docStep(page, "Товары").click();
  await actions(page).getByRole("button", { name: "Добавить товар" }).click();
  await page.getByRole("combobox").first().fill("туфли");
  await page.getByRole("option").first().click();
  await page.getByLabel("Новая цена").fill("19990");
  await page.locator(".uk-wo-reasons").getByRole("radio").first().click();
  await page.getByRole("button", { name: /^Добавить( ·|$)/ }).click();
  await expect(page.getByText("Сохранено")).toBeVisible();
  await open("#/stock/revaluations");
  const drafts = page.locator(".m-rows .m-row", { hasText: "Черновик" });
  const n = await drafts.count();
  expect(n).toBeGreaterThan(0);
  const box = await drafts.first().boundingBox();
  if (!box) throw new Error("нет строки");
  await page.mouse.move(box.x + 100, box.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
  await actions(page).getByRole("button", { name: "Удалить" }).click();
  const ask = page.getByRole("dialog", { name: /Удалить/ });
  await fits(page, "удалить черновик");
  await ask.getByRole("button", { name: "Удалить" }).click();
  await expect(drafts).toHaveCount(n - 1);
  await expect(bottom(page)).toBeVisible();
});

test("сдвинута только одна строка: другая, прокрутка и нажатие мимо её закрывают", async () => {
  await open("#/");
  await open("#/stock/products");
  const rows = page.locator(".m-rows .m-row");
  const opened = side("left");
  await swipe(page, rows.nth(0), 200);
  await expect(opened).toHaveCount(1);
  await swipe(page, rows.nth(2), 200);
  await expect(opened).toHaveCount(1);
  await expect(page.locator(".m-swipe").nth(2).locator(".m-swipe__side[data-at=left]")).toBeVisible();
  // Нажатие на соседнюю строку закрывает сдвинутую и ничего не открывает.
  await rows.nth(0).click();
  await expect(opened).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Склад" })).toBeVisible();
  await swipe(page, rows.nth(1), 200);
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
  await w.getByRole("radiogroup", { name: "Период" }).getByRole("radio", { name: "30 дней" }).click();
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
    const list = w.getByRole("group", { name: "Категория" });
    await list.getByRole("checkbox").nth(n).click();
    await expect(list.getByRole("checkbox").nth(n)).toHaveAttribute("aria-checked", "true");
    await category.click();
    await expect(list).toHaveCount(0);
  };
  await pick(3);
  await expect.poll(() => foundOf(w)).toBeLessThan(all);
  const one = await foundOf(w);
  await pick(9);
  await expect.poll(() => foundOf(w)).toBeGreaterThan(one);
  // Раскрыт один список: другое поле закрывает прежний. В длинном — поиск.
  await category.click();
  await w.getByRole("searchbox", { name: "Категория: поиск" }).fill("такой нет");
  await expect(w.getByText("Ничего не найдено")).toBeVisible();
  await w.getByRole("button", { name: /^Поставщик/ }).click();
  await expect(w.getByRole("group", { name: "Категория" })).toHaveCount(0);
  await expect(w.getByRole("group", { name: "Поставщик" })).toBeVisible();
  await fits(page, "список под полем");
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

test("вид списков: поля и фото строки выбирают у каждого списка отдельно", async () => {
  const photos = page.locator(".m-row .m-photo");
  const pick = async (list: string, field: string) => {
    await open("#/home");
    await open("#/settings/phone");
    await page.getByRole("button", { name: /Что показывать в строке/ }).click();
    await page.getByRole("dialog").last().getByRole("button", { name: list, exact: true }).click();
    await page.getByRole("dialog").last().getByRole("switch", { name: field, exact: true }).click();
    await fits(page, `поля: ${list}`);
  };
  await open("#/stock/products");
  await expect(photos.first()).toBeVisible();
  const first = page.locator(".m-rows .m-row").first();
  await expect(first).toContainText(/D-\d/);
  await pick("Товары", "Фото товара");
  await pick("Товары", "Артикул");
  await open("#/stock/products");
  await expect(first).toBeVisible();
  await expect(photos).toHaveCount(0);
  await expect(first).not.toContainText(/D-\d/);
  // В приёмке фото и артикул остались.
  await open("#/stock/receipts");
  await page.locator(".m-row", { hasText: /Проведен[ао]/ }).first().click();
  await expect(photos.first()).toBeVisible();
  await pick("Товары", "Фото товара");
  await pick("Товары", "Артикул");
  await open("#/stock/products");
  await expect(photos.first()).toBeVisible();
  await expect(first).toContainText(/D-\d/);
});

test("«Изменить» в карточке: сразу поля, «Назад» и «Сохранить» возвращают к карточке", async () => {
  for (const list of ["staff/employees", "partners/suppliers", "partners/customers"]) {
    await open(`#/${list}`);
    await page.locator(".m-rows .m-row").last().click();
    const edit = actions(page).getByRole("button", { name: "Изменить" });
    const save = page.locator(".uk-page").getByRole("button", { name: "Сохранить" });
    await edit.click();
    await expect(save, list).toBeVisible();
    await page.locator(".m-head").getByRole("button", { name: "Назад" }).click();
    await expect(edit, list).toBeVisible();
    await expect(page.locator(".uk-page")).toHaveCount(0);
    await edit.click();
    await save.click();
    await expect(edit, list).toBeVisible();
  }
});

test("поиск, уведомления и «Этот телефон»", async () => {
  await open("#/search");
  await page.getByRole("searchbox").fill("туфли");
  await expect(page.locator(".m-row").first()).toBeVisible();
  await open("#/notifications");
  await expect(page.getByRole("heading", { name: "Уведомления" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Отметить все прочитанными" })).toBeVisible();
  // Замечание 1421: настройки уведомлений — в «Настройках», а не в списке.
  await expect(page.getByRole("button", { name: "Настройки уведомлений" })).toHaveCount(0);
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
  for (const hash of ["partners/suppliers?new=1", "stock/places?new=place", "sales/orders?new=1", "staff/employees?new=1"]) {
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

test("карточка и документ: все действия внизу сразу, красное — последним", async () => {
  for (const [list, names] of [
    ["stock/products", ["Переоценить", "Поделиться"]],
    ["stock/receipts", ["Поделиться", "Отменить"]],
    ["stock/writeoffs", ["Поделиться", "Отменить"]],
    ["stock/revaluations", ["Поделиться", "Отменить"]],
    ["partners/suppliers", ["Позвонить", "WhatsApp", "Изменить", "Удалить"]],
    ["partners/customers", ["Позвонить", "WhatsApp", "Поделиться", "Изменить", "Удалить"]],
  ] as const) {
    await open(`#/${list}`);
    const rows = page.locator(".m-rows .m-row");
    await (list.startsWith("stock/") && !/products|suppliers/.test(list) ? rows.filter({ hasText: /Проведен[ао]/ }) : rows).last().click();
    await expect(actions(page).getByRole("button"), list).toHaveText([...names]);
    await expect(bottom(page)).toBeHidden();
    await fits(page, `${list}: действия`);
  }
});

test("«Поделиться»: кнопки на месте, даже когда настройки длиннее экрана (замечание 958)", async () => {
  const size = page.viewportSize() ?? { width: 393, height: 727 };
  await open("#/analytics/sellers");
  await page.setViewportSize({ width: 360, height: 420 });
  await page.getByRole("button", { name: /Поделиться/ }).first().click();
  const print = page.locator(".uk-sh__foot").getByRole("button", { name: "Продолжить" });
  await expect(print).toBeInViewport({ ratio: 1 });
  await page.locator(".uk-sh").evaluate((e) => (e.scrollTop = e.scrollHeight));
  await expect(print).toBeInViewport({ ratio: 1 });
  await page.locator(".uk-sh").getByRole("button", { name: "Закрыть" }).click();
  await page.setViewportSize(size);
});

test("окна отсчитываются от экрана и в прежних Safari: область экрана не меняет их отсчёт (замечания 960, 962)", async () => {
  await open("#/partners/suppliers?new=1");
  const kinds = await page.evaluate(() => [".m-desk", "#root", ".m-app"].map((s) => getComputedStyle(document.querySelector(s) ?? document.body).containerType));
  expect(kinds).toEqual(["normal", "normal", "inline-size"]);
});

test("«Переоценить»: ушли, пока черновик создавался, — программа не уводит с открытого экрана, черновика нет", async () => {
  let made = "";
  let go = () => {};
  const wait = new Promise<void>((done) => (go = done));
  const late = "**/api/v1/stock/revaluations";
  await page.route(late, async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    await wait;
    const res = await r.fetch();
    made = (await res.json()).id;
    await r.fulfill({ response: res });
  });
  await open("#/stock/products");
  await page.locator(".m-rows .m-row").first().click();
  await expect(page).toHaveURL(/#\/stock\/products\/.+/);
  const asked = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/stock/revaluations"));
  await actions(page).getByRole("button", { name: "Переоценить", exact: true }).click();
  await asked;
  await open("#/home");
  const dropped = page.waitForResponse((r) => made !== "" && r.url().endsWith(`/${made}/delete`));
  go();
  expect((await dropped).ok()).toBe(true);
  await expect(page).toHaveURL(/#\/home$/);
  await page.unroute(late);
});
