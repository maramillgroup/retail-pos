import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiAs, closeShift, finishShift, leaveShift, menuCloseShift, pick, resetViews, scanCode, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания к b1.17: 519, 520, 521, 523–527, 529–533, 602, 605–607, 609–611, 614. Проверки действиями (ADR-0030). */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await resetViews(page, seed.users["Дарья"].badge);
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

const box = async (l: Locator) => {
  const b = await l.boundingBox();
  if (!b) throw new Error("элемент не виден");
  return b;
};

type Call = Awaited<ReturnType<typeof apiAs>>;
type Refs = { categories: { id: string; name: string }[]; size_scales: { name: string; values: { id: string; label: string }[] }[] };
type Found = { skus: { sku_id: string }[] };

/** Свой товар: размер 37, пять пар по 20 000 ₸. */
async function receive(call: Call, name: string, article: string): Promise<string> {
  const refs = await call<Refs>("GET", "/catalog/references");
  const size = refs.size_scales.find((s) => s.name === "Обувь RU")?.values.find((v) => v.label === "37")?.id;
  const { id, version } = await call<{ id: string; version: number }>("POST", "/stock/receipts", { doc_date: new Date().toLocaleDateString("sv-SE"), supplier_id: null, lines: [] });
  await call("POST", `/stock/receipts/${id}/products`, {
    version,
    name,
    article,
    category_id: refs.categories.find((c) => c.name === "Обувь")?.id,
    type_name: "Лоферы",
    gender: "female",
    season: "demi",
    color: "чёрный",
    material: null,
    brand: null,
    country: null,
    description: null,
    attributes: [],
    photo_file_ids: [],
    unit_cost: 1_000_000,
    sale_price: 2_000_000,
    location_id: null,
    sizes: [{ size_value_id: size, qty: 5, factory_barcode: null, ntin: null, gtin: null }],
  });
  await call("POST", `/stock/receipts/${id}/post`, { confirmation: { by: "pin", pin: "4821", user_id: null } });
  const [p] = await call<Found[]>("GET", `/stock/products?q=${encodeURIComponent(name)}`);
  return p.skus[0].sku_id;
}

const NAME = "Мокасины проверочные";
const MORE = "Балетки проверочные";
const scan = (page: Page) => page.getByLabel("Сканер или поиск товара");
const methods = (page: Page) => page.getByRole("radiogroup", { name: "Способ оплаты" });

async function add(page: Page, name = NAME) {
  await scan(page).fill(name);
  await page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
}

test("касса: оплаченный заказ не берут второй раз, набор не уходит под окно, кнопки не прыгают, шаги закрытия", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 700 });
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const sku = await receive(call, NAME, "ZK-118");
  await receive(call, MORE, "ZK-119");
  const { order } = await call<{ order: { id: string } }>("POST", "/sales/orders", {
    id: crypto.randomUUID(),
    channel: "phone",
    contact_name: "Айжан",
    contact_phone: "+77015551118",
    delivery: "pickup",
    address: null,
    comment: null,
    paid: true,
    lines: [{ sku_id: sku, qty: 1 }],
    version: null,
  });

  // 602: двое на смене на экране ноутбука — «Открыть смену» видна целиком без прокрутки.
  await go(page, "#/pos");
  const opening = page.getByRole("dialog", { name: "Открытие смены" });
  await expect(opening).toBeFocused();
  await scanCode(page, seed.users["Татьяна"].badge);
  await expect(opening.getByText(/^✓ Татьяна/)).toBeVisible();
  const openBtn = opening.getByRole("button", { name: "Открыть смену" });
  await expect(openBtn).toBeInViewport({ ratio: 1 });
  await opening.getByLabel("Наличные в кассе на начало (размен)").fill("50000");
  await openBtn.click();
  await expect(scan(page)).toBeVisible();

  // 533: чек, скидка, выбор способа и ошибка не двигают кнопки оплаты.
  await page.setViewportSize({ width: 1366, height: 768 });
  const pay = page.locator(".uk-rmk__pay");
  const at = async () => [Math.round((await box(pay)).y), Math.round((await box(methods(page))).y)];
  const before = await at();
  await add(page);
  await expect(pay).toHaveText(/^Оплатить 20\s000/);
  expect(await at()).toEqual(before);
  await methods(page).getByRole("radio", { name: "Смешанная" }).click();
  await pay.click();
  expect(await at()).toEqual(before);
  await expect(page.getByRole("button", { name: "Применить акцию" })).toBeInViewport({ ratio: 1 });
  await methods(page).getByRole("radio", { name: "Наличные" }).click();
  await pay.click();
  expect(await at()).toEqual(before);

  // 519, 529: список открыт мышью — никто не подсвечен как выбранный, стрелки и Enter работают.
  const seller = page.getByRole("button", { name: "Продавец", exact: true });
  await seller.click();
  await expect(page.locator(".uk-pick__opt--active")).toHaveText("не выбран");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(seller).not.toContainText("не выбран");

  // 523: продажа и возврат с PIN-кодом с клавиатуры: цифры — в кружках, а не в поиске.
  await pay.click();
  const cash = page.getByRole("dialog", { name: /^Оплата наличными · / });
  await cash.getByRole("button", { name: "Провести оплату" }).click();
  const sold = page.getByRole("dialog", { name: /^Чек № .+ проведён$/ });
  const no = /№ (\S+)/.exec((await sold.getByRole("heading").textContent()) ?? "")?.[1] ?? "";
  await sold.getByRole("button", { name: "Готово" }).click();
  await page.keyboard.press("F7");
  await page.getByRole("link", { name: `Чек № ${no}`, exact: true }).or(page.getByRole("button", { name: `Чек № ${no}`, exact: true })).first().click();
  await page.getByRole("dialog", { name: `Чек № ${no}` }).getByRole("button", { name: "Оформить возврат" }).click();
  const ret = page.getByRole("dialog", { name: `Возврат по чеку № ${no}` });
  await pick(ret, "Причина возврата", "Не подошёл размер");
  await ret.getByRole("button", { name: /^Вернуть / }).click();
  const confirm = page.getByRole("dialog", { name: /^Вернуть / });
  await expect(confirm.getByLabel("PIN-код")).toBeFocused();
  await page.keyboard.type("48");
  await expect(confirm.locator(".uk-pin-dot[data-on=true]")).toHaveCount(2);
  // Кружки закрывают набранное: само поле прозрачное.
  expect(await confirm.getByLabel("PIN-код").evaluate((e) => [getComputedStyle(e).opacity, getComputedStyle(e).color])).toContain("0");
  await expect(scan(page)).toHaveValue("");
  // Касса под окном не принимает курсор ни щелчком, ни клавишей Tab, ни программно.
  await scan(page).evaluate((e: HTMLElement) => e.focus());
  await expect(scan(page)).not.toBeFocused();
  await confirm.getByLabel("PIN-код").focus();
  await page.keyboard.type("21");
  await page.keyboard.press("Enter");
  await page.getByRole("dialog", { name: /^Возврат № .+ проведён$/ }).getByRole("button", { name: "Готово" }).click();
  await expect(scan(page)).toHaveValue("");
  await expect(scan(page)).toBeFocused();

  // 526: заказ оплачен безналично — касса его выдаёт и на терминал не отправляет.
  await go(page, "#/home");
  await go(page, `#/pos?order=${order.id}`);
  await expect(page.getByRole("group", { name: "Заказ" })).toBeVisible();
  await expect(methods(page).getByRole("radio", { name: "Наличные" })).toBeDisabled();
  await expect(methods(page).getByRole("radio", { name: "Смешанная" })).toBeDisabled();
  await page.keyboard.press("F9");
  await expect(methods(page).getByRole("radio", { name: "Карта" })).toBeChecked();
  // Товар сверх заказа — на терминал только он.
  await add(page, MORE);
  await expect(pay).toHaveText(/^Оплатить 20\s000/);
  await pick(page, "Продавец", /^Татьяна/);
  await pay.click();
  const extra = page.getByRole("dialog", { name: /^Оплата картой · 20\s000/ });
  await expect(extra).toContainText(/на терминале банка на 20\s000/);
  await expect(extra).toContainText(/уже оплачен безналично: 20\s000/);
  await extra.getByRole("button", { name: "Отмена" }).click();
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: new RegExp(`^Убрать.*${MORE}`) }).click();
  await expect(pay).toHaveText(/^Выдать оплаченный заказ/);
  await pay.click();
  const issue = page.getByRole("dialog", { name: /^Выдача заказа № / });
  await expect(issue).toContainText("терминал не используйте");
  await expect(issue).not.toContainText("Проведите оплату");
  await issue.getByRole("button", { name: "Выдать заказ" }).click();
  await page.getByRole("button", { name: "Готово" }).click();
  await expect(methods(page).getByRole("radio", { name: "Наличные" })).toBeChecked();

  // 524: у открытой смены нет полей закрытия.
  type State = { shift: { id: string } };
  const shift = (await call<State>("GET", "/pos/state")).shift.id;
  await go(page, `#/money/shifts/${shift}`);
  await expect(page.getByText("В кассе на начало")).toBeVisible();
  await expect(page.getByText("Не указано")).toHaveCount(0);
  await expect(page.getByText("Z-отчёт", { exact: true })).toHaveCount(0);

  // 520, 521, 532: двойное «Далее» — один шаг, курсор в поле, у переключателя есть подпись, ошибка уходит.
  await go(page, "#/pos");
  await add(page);
  await page.keyboard.press("F4");
  await page.getByRole("dialog", { name: "Отложенные чеки" }).getByRole("button", { name: /^Отложить текущий чек/ }).click();
  await menuCloseShift(page);
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  await expect(close.getByLabel("Посчитайте наличные в кассе")).toBeFocused();
  await page.keyboard.type("50000");
  await expect(close).toContainText("сходится");
  await close.getByRole("button", { name: "Далее" }).dblclick();
  await expect(close.locator("[aria-current=step]")).toContainText("Размен на завтра");
  await expect(close.locator("input").first()).toBeFocused();
  await page.keyboard.type("50000");
  await expect(close.locator("input").first()).toHaveValue(/^50\s000$/);
  await close.getByRole("button", { name: "Далее" }).click();
  await expect(close.locator("input").first()).toBeFocused();
  await close.getByRole("button", { name: "Далее" }).click();
  await expect(close.locator(".uk-rmk__row", { hasText: "возвраты" })).toContainText(/−20\s000/);
  await expect(close.getByText("Удалить отложенные чеки", { exact: true })).toBeVisible();
  await close.getByRole("button", { name: "Закрыть смену" }).click();
  await expect(close.getByRole("alert")).toContainText("Подтвердите удаление");
  await close.getByRole("checkbox", { name: "Удалить отложенные чеки" }).check();
  await expect(close.getByRole("alert")).toHaveCount(0);
  await finishShift(page);
  await leaveShift(page);

  // 524: закрыта и сходится — причину расхождения не требует.
  await go(page, `#/money/shifts/${shift}`);
  await expect(page.locator("dt", { hasText: "Посчитано при закрытии" })).toBeVisible();
  await expect(page.getByText("Не указано")).toHaveCount(0);
});

test("525, 530: кнопки «Настроек» у края окна, меню «+» под своей кнопкой при любом размере текста", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await enter(page);
  // «Отменить · Сохранить роль» — после правки права (ADR-0086).
  await go(page, "#/settings/roles");
  await pick(page, "Роль", /^Продавец/);
  await page.getByRole("checkbox", { name: "Продавать", exact: true }).click();
  const dock = page.locator(".uk-set-dock");
  await expect(dock).toBeVisible();
  const edge = async () => {
    const b = await box(dock);
    return Math.round(b.y + b.height);
  };
  expect(await edge()).toBe(768);
  await dock.getByRole("button", { name: "Отменить" }).click();
  await expect(dock).toHaveCount(0);

  await go(page, "#/stock/receipts");
  for (const scale of ["90", "", "115"]) {
    await page.evaluate((s) => (s ? document.documentElement.setAttribute("data-scale", s) : document.documentElement.removeAttribute("data-scale")), scale);
    const plus = page.getByRole("button", { name: "Новая приёмка", exact: true });
    await plus.click();
    const [b, m] = [await box(plus), await box(page.getByRole("menu"))];
    expect(Math.abs(b.x + b.width - m.x - m.width), `размер ${scale || "100"}`).toBeLessThan(3);
    expect(m.y - b.y - b.height, `размер ${scale || "100"}`).toBeLessThan(12);
    await page.keyboard.press("Escape");
  }
});

test("527: «Главная» продавца — без пустой половины", async ({ page }) => {
  await enter(page);
  // По роли продавца «Главная» — без графика, списка товаров и событий.
  await page.route(/\/api\/v1\/home\?/, async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, json: { ...((await res.json()) as object), chart: null, top: null, events: null } });
  });
  await go(page, "#/stock/products");
  await go(page, "#/home");
  const grid = page.locator(".uk-home2");
  await expect(grid).toHaveAttribute("data-even", "");
  const [g, first] = [await box(grid), await box(grid.locator("> *").first())];
  expect(Math.round(first.x)).toBe(Math.round(g.x));
  await expect(grid.locator("> *")).toHaveCount(2);
});

/** Элемент виден целиком и ничем не перекрыт. */
async function expectOpen(l: Locator, what: string) {
  await expect(l, what).toBeInViewport({ ratio: 1 });
  expect(
    await l.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top !== null && (el.contains(top) || top.contains(el));
    }),
    what,
  ).toBe(true);
}

test("605, 606, 610, 611: касса при масштабе 125 % и крупном тексте; Enter при оплате картой; скан при открытом окне", async ({ page }) => {
  const name = "Сандалии проверочные";
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  await receive(call, name, "ZK-605");
  const [goods] = await call<{ skus: { barcode: string }[] }[]>("GET", `/stock/products?q=${encodeURIComponent(name)}`);
  const code = goods.skus[0].barcode;
  await go(page, "#/pos");
  const opening = page.getByRole("dialog", { name: "Открытие смены" });
  await expect(opening).toBeFocused();
  await scanCode(page, seed.users["Татьяна"].badge);
  await expect(opening.getByText(/^✓ Татьяна/)).toBeVisible();
  await opening.getByLabel("Наличные в кассе на начало (размен)").fill("50000");
  await opening.getByRole("button", { name: "Открыть смену" }).click();
  await add(page, name);
  const cart = page.getByRole("table", { name: "Чек" });
  const side = page.getByRole("complementary", { name: "Итог и оплата" });
  await expect(page.locator(".uk-rmk__pay")).toBeEnabled();

  // 605: окно 1366 × 700 при масштабе 125 %, смешанная оплата и ошибка у продавца.
  await page.setViewportSize({ width: 1093, height: 560 });
  await methods(page).getByRole("radio", { name: "Смешанная" }).click();
  await side.getByLabel("Наличными").fill("5000");
  await page.locator(".uk-rmk__pay").click();
  await expect(side.getByText("Выберите продавца")).toBeVisible();
  await expectOpen(side.locator(".uk-rmk__total"), "Итого");
  await expectOpen(side.getByRole("button", { name: "Применить акцию" }), "Применить акцию");
  await expectOpen(page.locator(".uk-rmk__pay"), "Оплатить");

  // 606: размер текста 115 % на 1366 × 768 — крестик без прокрутки вбок, название не сжато.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-scale", "115");
    window.dispatchEvent(new Event("resize"));
  });
  const lines = page.locator(".uk-rmk__lines");
  expect(await lines.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expectOpen(cart.getByRole("button", { name: new RegExp(`^Убрать.*${name}`) }), "крестик");
  expect((await box(cart.locator("tbody td").nth(1))).width).toBeGreaterThan(280);
  await page.evaluate(() => {
    document.documentElement.removeAttribute("data-scale");
    window.dispatchEvent(new Event("resize"));
  });

  // 611: в открытом окне скан в чек не попадает и кнопок не нажимает.
  const qty = cart.locator(".uk-rmk__qty b");
  await page.keyboard.press("F4");
  const held = page.getByRole("dialog", { name: "Отложенные чеки" });
  await expect(held.getByRole("button", { name: /^Отложить текущий чек/ })).toBeFocused();
  await scanCode(page, code);
  await expect(held).toBeVisible();
  await expect(held).toContainText("Отложенных чеков нет");
  await page.keyboard.press("Escape");
  await expect(held).toHaveCount(0);
  await expect(qty).toHaveText("1");
  await expect(scan(page)).toBeFocused();

  // 610: Enter в окне «Оплата картой» проводит оплату, скан — нет.
  await pick(page, "Продавец", "Дарья С.");
  await page.keyboard.press("F10");
  await page.keyboard.press("F2");
  const card = page.getByRole("dialog", { name: /^Оплата картой/ });
  await expect(card.getByRole("button", { name: "Провести оплату" })).toBeFocused();
  await scanCode(page, code);
  await expect(card).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: /^Чек № .* проведён/ })).toBeVisible();
  await page.getByRole("button", { name: "Готово" }).click();

  // 611: чек пуст, нажимать нечего — курсор на самом окне.
  await page.keyboard.press("F4");
  await expect(held).toBeFocused();
  await scanCode(page, code);
  await page.keyboard.press("Escape");
  await expect(cart).toHaveCount(0);
  await closeShift(page);
});

test("607: итоги табеля видны без прокрутки при масштабе 125 %", async ({ page }) => {
  await page.setViewportSize({ width: 1093, height: 560 });
  await enter(page);
  await go(page, "#/staff/timesheet");
  const grid = page.getByRole("table", { name: "Табель", exact: true });
  await expect(grid).toBeVisible();
  const wrap = await box(grid.locator("xpath=.."));
  for (const title of ["Смен", "Часов"]) {
    const h = await box(grid.getByRole("columnheader", { name: title }));
    expect(h.x + h.width, title).toBeLessThanOrEqual(wrap.x + wrap.width + 1);
  }
});

test("609, 614: CSV в Windows-1251 узнаётся, на 1366 × 768 видны все столбцы", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const { id } = await call<{ id: string }>("POST", "/stock/receipts", { doc_date: new Date().toLocaleDateString("sv-SE"), supplier_id: null, lines: [] });
  await go(page, `#/stock/receipts/${id}/excel`);
  const text = "Заводской артикул;Название;Категория;Тип;Пол;Сезон;Цвет;Бренд;Материал;Страна;Размеры;Закупочная цена;Цена продажи;Штрихкод\nCP-1251;Туфли на устойчивом каблуке;Обувь;Туфли;женский;демисезон;чёрный;;кожа;Турция;36-39;12500;24900;\nCP-1252;Ботинки зимние;Обувь;Ботинки;женский;зима;бордовый;;кожа;Турция;36, 37, 38, 39, 40;18500;-5;\n";
  // Windows-1251: русские буквы — подряд с 0xC0, «ё» — 0xB8.
  const bytes = [...text].map((c) => (c === "ё" ? 0xb8 : c >= "А" && c <= "я" ? c.charCodeAt(0) - 0x410 + 0xc0 : c.charCodeAt(0)));
  await page.getByLabel("Файл приёмки").setInputFiles({ name: "из-excel.csv", mimeType: "text/csv", buffer: Buffer.from(bytes) });
  // Все заголовки узнаны — сопоставлять нечего.
  const table = page.getByRole("table", { name: "Строки файла" });
  await expect(table).toBeVisible();
  await page.getByRole("radio", { name: /^Все · 2/ }).click();
  await expect(table).toContainText("Туфли на устойчивом каблуке");
  const wrap = table.locator("xpath=..");
  expect(await wrap.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(table.getByRole("columnheader", { name: "Цена продажи" })).toBeInViewport({ ratio: 1 });
});

test("601: общие продажи — отметка с прошлого дня: касса предупреждает, продаёт и предлагает отметиться заново", async ({ page }) => {
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  await receive(call, "Лоферы вчерашние", "ZK-601");
  await call("POST", "/core/settings/sales", { share_by: "day" });
  // Вчерашнюю отметку показывает сервер; здесь она подставлена, пока Татьяна не отметится. Новую отметку сервер
  // проверяет в своём тесте (mark_of_yesterday_is_renewed).
  let old = true;
  let marked = "";
  type State = { staff: { name: string; stale: boolean }[] };
  const withOld = (b: State) => ({ ...b, staff: b.staff.map((s) => ({ ...s, stale: old && s.name.startsWith("Татьяна") })) });
  try {
    await go(page, "#/pos");
    const dlg = page.getByRole("dialog", { name: "Открытие смены" });
    await expect(dlg).toBeFocused();
    await scanCode(page, seed.users["Татьяна"].badge);
    await expect(dlg.getByText(/^✓ Татьяна/)).toBeVisible();
    await dlg.getByLabel("Наличные в кассе на начало (размен)").fill("0");
    await dlg.getByRole("button", { name: "Открыть смену" }).click();
    await expect(page.getByText("Общие продажи", { exact: true })).toBeVisible();
    const warn = page.getByText(/^Отметка на смене с прошлого дня: Татьяна/);
    await expect(warn).toHaveCount(0);

    await page.route("**/pos/state", async (r) => {
      const res = await r.fetch();
      await r.fulfill({ response: res, json: withOld(await res.json()) });
    });
    await page.route("**/pos/staff", async (r) => {
      marked = r.request().postDataJSON().confirmation.by;
      old = false;
      await r.fulfill({ json: await call("GET", "/pos/state") });
    });
    // Касса узнаёт сама, без перезахода.
    await expect(warn).toBeVisible({ timeout: 20_000 });

    await page.getByLabel("Сканер или поиск товара").fill("Лоферы вчерашние");
    await page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: /^Лоферы вчерашние/ }).click();
    await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
    await page.getByRole("button", { name: /^Оплатить / }).click();
    await page.getByRole("dialog", { name: /^Оплата картой · / }).getByRole("button", { name: "Провести оплату" }).click();
    await page.getByRole("button", { name: "Готово" }).click();

    await page.getByRole("button", { name: "Отметиться заново" }).click();
    const crew = page.getByRole("dialog", { name: "Состав смены" });
    await expect(crew.getByText(/^отметка с прошлого дня, /)).toBeVisible();
    await scanCode(page, seed.users["Татьяна"].badge);
    await expect(crew.getByText(/^отметка с прошлого дня, /)).toHaveCount(0);
    expect(marked).toBe("badge");
    await page.keyboard.press("Escape");
    await expect(warn).toHaveCount(0);
    await page.unrouteAll({ behavior: "wait" });
    await closeShift(page);
  } finally {
    await call("POST", "/core/settings/sales", { share_by: null });
  }
});
