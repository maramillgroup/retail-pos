import { expect, test, type Locator, type Page } from "@playwright/test";
import { closeStep, apiAs, closeShift, menuCloseShift, pick, resetViews, scanCode, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания к b1.16: 485, 486, 488, 490, 492, 493, 496–500, 504 (484 и 487 — в zz-orders). Проверки действиями (ADR-0030). */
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
type Refs = { categories: { id: string; name: string }[]; size_scales: { name: string; values: { id: string; label: string }[] }[]; reasons: { id: string; operation: string; name: string }[] };
type Found = { skus: { sku_id: string; qty: number; reserved: number }[] };

/** Свой товар: размер 37, три пары. */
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
    sizes: [{ size_value_id: size, qty: 3, factory_barcode: null, ntin: null, gtin: null }],
  });
  await call("POST", `/stock/receipts/${id}/post`, { confirmation: { by: "pin", pin: "4821", user_id: null } });
  const [p] = await call<Found[]>("GET", `/stock/products?q=${encodeURIComponent(name)}`);
  return p.skus[0].sku_id;
}

test("486, 488, 500: отложенное для заказов видно в кассе; продавца выбирают в каждом чеке; двойное нажатие не удаляет отложенные чеки", async ({ page }) => {
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const NAME = "Лоферы отложенные";
  const sku = await receive(call, NAME, "ZK-86");
  const order = await call<{ order: { id: string } }>("POST", "/sales/orders", {
    id: crypto.randomUUID(),
    channel: "phone",
    contact_name: "Айжан",
    contact_phone: "+77015551086",
    delivery: "pickup",
    address: null,
    comment: null,
    paid: false,
    lines: [{ sku_id: sku, qty: 1 }],
    version: null,
  });

  await go(page, "#/pos");
  const dlg = page.getByRole("dialog", { name: "Открытие смены" });
  await expect(dlg.getByRole("button", { name: "‹ На главную" })).toBeFocused();
  await scanCode(page, seed.users["Татьяна"].badge);
  await expect(dlg.getByText(/^✓ Татьяна/)).toBeVisible();
  await dlg.getByLabel("Наличные в кассе на начало (размен)").fill("0");
  await dlg.getByRole("button", { name: "Открыть смену" }).click();

  // 486: три пары на складе, одна отложена — продать можно две, и видно почему.
  const scan = page.getByLabel("Сканер или поиск товара");
  const seller = page.getByRole("button", { name: "Продавец", exact: true });
  const add = async () => {
    await scan.fill(NAME);
    const found = page.getByRole("listbox", { name: "Найденные товары" });
    await expect(found).toContainText("отложено для заказов онлайн: 37 — 1");
    await found.getByRole("button", { name: new RegExp(`^${NAME}`) }).click();
  };
  await scan.fill(NAME);
  await expect(page.getByRole("button", { name: new RegExp(`^${NAME}`) })).toHaveText("37 · 2");
  await add();
  const more = page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Больше: / });
  await more.click();
  await more.click();
  await expect(page.getByRole("table", { name: "Чек" })).toContainText("В чеке 3, в наличии 2 · отложено для заказов онлайн: 1");
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Меньше: / }).click();
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Меньше: / }).click();

  // 488: на смене двое — после оплаты продавца выбирают заново.
  await pick(page, "Продавец", /^Татьяна/);
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  await page.getByRole("dialog", { name: /^Оплата картой · / }).getByRole("button", { name: "Провести оплату" }).click();
  await page.getByRole("button", { name: "Готово" }).click();
  await expect(seller).toContainText("не выбран");
  await add();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  await expect(seller).toHaveAttribute("aria-invalid", "true");
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Убрать/ }).click();

  // 500: двойное нажатие «Далее» не закрывает смену и не удаляет отложенные чеки.
  await add();
  await pick(page, "Продавец", /^Татьяна/);
  await page.getByRole("button", { name: /^Отложенные · \d+ F4$/ }).click();
  await page.getByRole("dialog", { name: "Отложенные чеки" }).getByRole("button", { name: /^Отложить текущий чек/ }).click();
  await expect(page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Убрать/ })).toHaveCount(0);
  await expect(seller).toContainText("не выбран");
  await menuCloseShift(page);
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  await close.getByLabel("Посчитайте наличные в кассе").fill("0");
  await expect(close).toContainText("сходится");
  await closeStep(close, "Размен на завтра");
  await closeStep(close, "Z-отчёт");
  await close.getByRole("button", { name: "Далее" }).dblclick();
  const drop = close.getByRole("checkbox", { name: "Удалить отложенные чеки" });
  await expect(close).toContainText("Отложенных чеков: 1");
  await expect(drop).not.toBeChecked();
  await close.getByRole("button", { name: "Закрыть смену" }).click();
  await expect(close.getByRole("alert")).toContainText("Подтвердите удаление отложенных чеков");
  await expect(page.getByRole("dialog", { name: /^Смена № \d+ закрыта$/ })).toHaveCount(0);
  // «Назад» возвращает к шагам, введённое остаётся.
  for (let i = 0; i < 3; i++) await close.getByRole("button", { name: "Назад" }).click();
  await expect(close.getByLabel("Посчитайте наличные в кассе")).toHaveValue("0");
  await close.getByRole("button", { name: "Отмена" }).click();
  await closeShift(page);

  const refs = await call<Refs>("GET", "/catalog/references");
  const reason = refs.reasons.find((r) => r.operation === "order_cancel" && r.name !== "другое")?.id;
  await call("POST", `/sales/orders/${order.order.id}/cancel`, { reason_id: reason, text: null });
});

test("485, 490: в «Новом расходе» один переключатель своего размера, настройка статей — у списка; в «Новом заказе» подписи слева", async ({ page }) => {
  await page.setViewportSize({ width: 1368, height: 860 });
  await enter(page);
  await go(page, "#/money");
  await page.getByRole("link", { name: "Расходы", exact: true }).click();
  await page.getByRole("button", { name: "Новый расход" }).click();
  const expense = page.getByRole("dialog", { name: "Новый расход" });
  const repeat = await box(expense.getByRole("checkbox", { name: "Повторять каждый месяц" }));
  // Галочки форм — переключатели одного размера (ADR-0078).
  expect([Math.round(repeat.width), Math.round(repeat.height)]).toEqual([46, 28]);
  const gear = await box(expense.getByRole("button", { name: "Настроить статьи" }));
  const list = await box(expense.getByRole("button", { name: "Статья", exact: true }));
  expect(Math.abs(gear.y + gear.height / 2 - list.y - list.height / 2)).toBeLessThan(3);
  await page.keyboard.press("Escape");

  await go(page, "#/sales/orders");
  await page.getByRole("button", { name: /Новый заказ/ }).first().click();
  const order = page.getByRole("dialog", { name: "Новый заказ" });
  const left = (await box(order.getByLabel(/^Имя/))).x;
  expect(Math.round((await box(order.getByRole("button", { name: "Канал", exact: true }))).x), "Канал").toBe(Math.round(left));
  expect(Math.round((await box(order.getByRole("radiogroup", { name: "Доставка" }))).x), "Доставка").toBe(Math.round(left));
});

test("492: первый выбранный товар акции не сдвигает список", async ({ page }) => {
  await enter(page);
  await go(page, "#/sales/promos");
  await page.getByRole("button", { name: /Новая акция/ }).first().click();
  const panel = page.getByRole("dialog", { name: "Новая акция" });
  const first = panel.getByRole("list", { name: "Товары в акции" }).getByRole("checkbox").first();
  await first.scrollIntoViewIfNeeded();
  const before = await box(first);
  await first.click();
  await expect(panel.getByText("Выбрано: 1")).toBeVisible();
  expect((await box(first)).y).toBe(before.y);
  await panel.getByRole("button", { name: "Снять выбор" }).click();
  await expect(panel.getByText("Выбрано: 0")).toBeVisible();
});

test("493: сняли фильтр — до ответа сервера «Заказов пока нет» не показывается", async ({ page }) => {
  await enter(page);
  await go(page, "#/sales/orders");
  await expect(page.getByText("Заказов в работе нет")).toBeVisible();
  let answer = () => {};
  const wait = new Promise<void>((done) => (answer = done));
  await page.route(/\/sales\/orders\?/, async (route) => {
    await wait;
    await route.continue();
  });
  const saved = page.waitForResponse((r) => r.url().endsWith("/core/prefs") && r.request().method() === "POST");
  await page.getByRole("button", { name: /Статус: активные/ }).click();
  await expect(page.getByLabel("Загружаем заказы")).toBeVisible();
  await expect(page.getByText("Заказов пока нет")).toHaveCount(0);
  await expect(page.getByText("0 заказов")).toHaveCount(0);
  answer();
  await expect(page.getByLabel("Загружаем заказы")).toHaveCount(0);
  // Вид списка запоминается для сотрудника — следующим тестам вернуть исходный.
  await saved;
  await resetViews(page, seed.users["Дарья"].badge);
});

test("512: связь вернулась — страница остаётся на месте, несохранённое не теряется", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await enter(page);
  await go(page, "#/settings/customers");
  const marketing = page.getByRole("checkbox", { name: "Согласие на сообщения об акциях" });
  await expect(marketing).toBeVisible();
  const main = page.locator(".uk-frame__main");
  await main.evaluate((m) => (m.scrollTop = 500));
  const top = () => main.evaluate((m) => Math.round(m.scrollTop));
  const back = page.waitForResponse((r) => r.url().endsWith("/sales/customers/settings") && r.request().method() === "GET");
  await page.evaluate(() => window.dispatchEvent(new Event("retail:online")));
  await back;
  await expect(marketing).toBeVisible();
  await expect.poll(top).toBe(500);
  // Есть несохранённое — экран не перезагружается.
  const text = page.locator("#cust-message");
  const typed = `${await text.inputValue()} — проверка`;
  await text.fill(typed);
  await page.evaluate(() => window.dispatchEvent(new Event("retail:online")));
  await page.waitForTimeout(500);
  await expect(text).toHaveValue(typed);
  await page.getByRole("button", { name: "Отменить изменения" }).click();
});

test("496–498: табель помещается в окно 1368, забытая смена просит проверить часы", async ({ page }) => {
  await page.setViewportSize({ width: 1368, height: 860 });
  await page.route(/\/staff\/timesheet\?|\/staff\/timesheet$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    // Декабрь — 31 день; у первого сотрудника смену забыли закрыть.
    body.month = "2026-12";
    body.today = "2026-12-24";
    for (const r of body.rows) r.days = [];
    // Длинное имя переносится и не выталкивает последние дни месяца.
    body.rows[1].name = "Александра Константинопольская";
    body.rows[0].days = [{ date: "2026-12-20", kind: "work", minutes: 4230, open: false, corrected: false, check: true }];
    await route.fulfill({ response, json: body });
  });
  await enter(page);
  await go(page, "#/staff/timesheet");
  const grid = page.getByRole("table", { name: "Табель", exact: true });
  await expect(grid.getByRole("columnheader", { name: "31", exact: true })).toBeVisible();
  const room = await grid.evaluate((t) => {
    const w = t.parentElement as HTMLElement;
    return w.scrollWidth - w.clientWidth;
  });
  expect(room).toBeLessThanOrEqual(1);
  await expect(page.getByText(/Проверьте табель до начисления.* — 20\.12\.2026, 70,5 ч/)).toBeVisible();
  await expect(grid.getByRole("button", { name: /20\.12\.2026: 70,5 ч, проверьте часы/ })).toHaveText("70,5");
  const section = page.getByRole("region", { name: "Начисления" });
  const note = section.getByText(/^Начислено /);
  expect((await note.evaluate((n) => parseFloat(getComputedStyle(n).paddingLeft)))).toBeGreaterThan(8);
  // Окно меньше — справа тень: табель прокручивается.
  await page.setViewportSize({ width: 900, height: 860 });
  await expect(page.locator(".uk-table-shell[data-more-right]").filter({ has: grid })).toHaveCount(1);
});

test("499, 504: слова в таблице Помощника не рвутся; ссылка в настройках — по столбцу значений", async ({ page }) => {
  await page.setViewportSize({ width: 1368, height: 860 });
  await enter(page);
  for (const [hash, label] of [["#/settings/sync", "Предупредить, если связи нет"], ["#/settings/security", ""]]) {
    await go(page, hash);
    const link = page.getByRole("link", { name: "Настроить в «Уведомлениях»" });
    await expect(link).toBeVisible();
    // Списки появляются, когда загружены настройки, — позже ссылки.
    await expect(page.locator(".uk-set-row").filter({ has: link }).locator("..").locator(".uk-set-row > .uk-pick").first()).toBeVisible();
    // Значения других строк той же карточки начинаются там же.
    const lefts = await link.evaluate((a) => {
      const card = a.closest(".uk-set-row")?.parentElement as HTMLElement;
      const text = document.createRange();
      text.selectNodeContents(a);
      return { link: Math.round(text.getBoundingClientRect().left), other: [...card.querySelectorAll(".uk-set-row > .uk-pick")].map((x) => Math.round(x.getBoundingClientRect().left)) };
    });
    expect(lefts.other.length, `${hash} ${label}`).toBeGreaterThan(0);
    for (const x of lefts.other) expect(Math.abs(x - lefts.link), hash).toBeLessThanOrEqual(1);
  }
  const lines = await page.evaluate(() => {
    const box = document.createElement("div");
    box.className = "uk-rich";
    box.style.width = "420px";
    const head = ["Товар", "Артикул", "Последняя пара в размерах", "Всего пар", "Продано за 30 дней"].map((h) => `<th>${h}</th>`).join("");
    box.innerHTML = `<div class="uk-rich__table"><table><tr>${head}</tr><tr><td>Ботильоны замша, чёрные</td><td>D-101</td><td>38, 39</td><td>2</td><td>3</td></tr></table></div>`;
    document.body.append(box);
    const text = document.createRange();
    text.selectNodeContents(box.querySelectorAll("th")[1]);
    const n = text.getClientRects().length;
    box.remove();
    return n;
  });
  expect(lines).toBe(1);
});

test("общие продажи: касса не спрашивает продавца, в чеке — между кем поделено (ADR-0080)", async ({ page }) => {
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  await receive(call, "Лоферы общие", "ZK-80");
  await go(page, "#/settings/company");
  const save = page.locator(".uk-set-card").filter({ has: page.getByRole("heading", { name: "Продажи", exact: true }) }).getByRole("button", { name: "Сохранить" });
  await pick(page, "Продажи сотрудников", "Общие, поровну за день");
  await expect(page.getByText("Продажи дня делятся поровну между работавшими в этот день")).toBeVisible();
  await save.click();
  await expect(save).toBeDisabled();
  try {
    await go(page, "#/pos");
    const dlg = page.getByRole("dialog", { name: "Открытие смены" });
    await expect(dlg.getByRole("button", { name: "‹ На главную" })).toBeFocused();
    await scanCode(page, seed.users["Татьяна"].badge);
    await expect(dlg.getByText(/^✓ Татьяна/)).toBeVisible();
    await dlg.getByLabel("Наличные в кассе на начало (размен)").fill("0");
    await dlg.getByRole("button", { name: "Открыть смену" }).click();
    await page.getByLabel("Сканер или поиск товара").fill("Лоферы общие");
    await page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: /^Лоферы общие/ }).click();
    await expect(page.getByText("Общие продажи", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Продавец", exact: true })).toHaveCount(0);
    await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
    await page.getByRole("button", { name: /^Оплатить / }).click();
    await page.getByRole("dialog", { name: /^Оплата картой · / }).getByRole("button", { name: "Провести оплату" }).click();
    await page.getByRole("button", { name: "Готово" }).click();
    const list = await call<{ rows: { id: string; seller: string }[] }>("GET", "/pos/receipts?days=1&q=ZK-80");
    expect(list.rows[0].seller).toBe("Общая продажа");
    // Владелец на смене, но в делении не участвует.
    await go(page, `#/sales/checks/${list.rows[0].id}`);
    await expect(page.getByText(/^Общая продажа: Татьяна/)).toBeVisible();
    await go(page, "#/pos");
    await closeShift(page);
  } finally {
    await call("POST", "/core/settings/sales", { share_by: null });
  }
});
