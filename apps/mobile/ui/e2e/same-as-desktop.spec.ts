import { expect, test, type Page, type Route } from "@playwright/test";
import { actions, add, docStep, fits, login, opener, register, watch } from "./helpers";

/** Телефон показывает то же, что компьютер: сверка от 30.12.2026, пункты 1–20. */
test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];
let open: (hash: string) => Promise<void>;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Телефон для сверки");
  await login(page);
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

const rows = () => page.locator(".m-rows .m-row");
const chip = (name: string) => page.locator(".m-app > .m-chips").getByRole("button", { name, exact: true });
const fact = (name: string) => page.locator(".m-facts > div").filter({ has: page.locator("dt", { hasText: new RegExp(`^${name}$`) }) });
const hashOf = () => new URL(page.url()).hash;

/** Ответ сервера с поправкой: такого в демо-магазине нет. */
async function patched<T>(url: string | RegExp, change: (json: T) => void, run: () => Promise<void>) {
  const on = async (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const r = await route.fetch();
    const json = (await r.json()) as T;
    change(json);
    await route.fulfill({ response: r, json });
  };
  await page.route(url, on);
  await run();
  await page.unroute(url, on);
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
async function withPhotos(run: () => Promise<void>) {
  const at = "**/api/v1/core/files/**";
  await page.route(at, (r) => r.fulfill({ contentType: "image/png", body: PNG }));
  await run();
  await page.unroute(at);
}

test("1, 14: «Расходы» — показатели и напоминание о ежемесячном расходе, «Внести» заполняет форму", async () => {
  type List = { due: object[]; categories: { id: string; name: string }[]; month: string };
  let skipped: unknown = null;
  await page.route("**/money/expense-plans/skip", (r) => {
    skipped = r.request().postDataJSON();
    return r.fulfill({ status: 204 });
  });
  await patched<List>(
    "**/api/v1/money/expenses*",
    (d) => {
      const c = d.categories[0];
      if (!skipped) d.due = [{ plan_id: "0192f7a0-0000-7000-8000-000000000001", month: d.month, date: `${d.month}-05`, category_id: c?.id, category: c?.name, amount: 15000000, method: "bank", comment: "Офис" }];
    },
    async () => {
      await open("#/money/expenses");
      const kpis = page.getByRole("group", { name: "Финансы" });
      await expect(kpis).toContainText("В кассе наличными");
      await expect(kpis).toContainText("Расходы за месяц");
      const due = page.getByRole("region", { name: /^Ежемесячный расход/ });
      await expect(due).toContainText("150 000 ₸");
      await fits(page, "напоминание о расходе");
      await due.getByRole("button", { name: "Внести" }).click();
      await expect(page.getByLabel("Сумма", { exact: false }).first()).toHaveValue(/150\s000/);
      await fits(page, "расход из напоминания");
      await page.getByRole("button", { name: "Назад" }).click();
      await due.getByRole("button", { name: "Пропустить" }).click();
      await expect(due).toHaveCount(0);
      expect(skipped).toMatchObject({ plan_id: "0192f7a0-0000-7000-8000-000000000001" });
    },
  );
  await page.unroute("**/money/expense-plans/skip");
  await open("#/money/cash");
  await expect(page.getByRole("group", { name: "Касса сейчас" })).toContainText("Смен всего");
  await fits(page, "касса: показатели");
});

test("2, 7: товар — размер со штрихкодом, акция, проверка, вся история; продажа и возврат ведут в чек", async () => {
  type Screen = { card: { photo_ids: string[] }; history: Record<string, unknown>[]; history_count: number; cost_unknown: boolean; reviews: object[] };
  await open("#/stock/products?q=D-101");
  await rows().first().click();
  await expect(page.locator(".m-price")).toBeVisible();
  const card = hashOf().split("?")[0] ?? "";
  await open("#/stock/products");
  await page.route("**/sales/promo-prices", (r) => r.fulfill({ json: [{ product_id: "x", promo_id: "x", promo_name: "Зимняя", price: 3000000 }] }));
  await withPhotos(() =>
    patched<Screen>(
      "**/api/v1/stock/products/*/card",
      (d) => {
        const [h] = d.history;
        d.card.photo_ids = ["0192f7a0-0000-7000-8000-0000000000a1", "0192f7a0-0000-7000-8000-0000000000a2"];
        d.cost_unknown = true;
        d.history_count = d.history.length + 5;
        d.history = [
          { ...h, title: "Продажа", document: "Чек № 7", doc_type: "pos_sale", doc_id: "0192f7a0-0000-7000-8000-0000000000b1", qty: -1, old_price: null, new_price: null },
          { ...h, title: "Переоценка", document: null, doc_type: null, doc_id: null, qty: null, old_price: 2400000, new_price: 2200000 },
          ...d.history,
        ];
        d.reviews = [{ id: "1", kind: "shortage", size_label: "38", pair_size: null, place_code: "A1-1", inventory_id: "0192f7a0-0000-7000-8000-0000000000c1", inventory_number: 4 }];
      },
      async () => {
        await open(card);
        await expect(page.locator(".uk-banner")).toContainText("На проверке. Недостача 38, место A1-1");
        await expect(fact("Акция")).toContainText("Зимняя · 30 000 ₸");
        await expect(page.locator(".m-line", { hasText: "Штрихкод: 2000000000015" })).toContainText("Продано за 30 дней");
        await fits(page, "товар: размеры");
        await page.getByRole("button", { name: /фото 2 из 2$/ }).click();
        await expect(page.locator(".uk-viewer, [role=dialog]").last()).toContainText("2 из 2");
        await page.getByRole("button", { name: "Закрыть" }).last().click();
        await chip("Остаток и цены").click();
        await expect(fact("Последняя закупочная цена")).toContainText("не указана");
        await chip("История").click();
        await fits(page, "товар: история");
        await expect(rows().nth(1)).toContainText("24 000 → 22 000 ₸");
        await page.getByRole("button", { name: /^Показать всю историю/ }).click();
        await expect(page.getByRole("button", { name: /^Показать всю историю/ })).toHaveCount(0);
      },
    ),
  );
  await page.unroute("**/sales/promo-prices");
  // Отсканированный размер выделен.
  await open("#/scan");
  await page.getByLabel("Штрихкод", { exact: true }).fill("2000000000015");
  await page.keyboard.press("Enter");
  await expect(page.locator(".m-sizes [data-on]")).toContainText("36");
});

test("2: событие «Продажа» открывает чек", async () => {
  type Screen = { history: Record<string, unknown>[] };
  await patched<Screen>(
    "**/api/v1/stock/products/*/card",
    (d) => {
      d.history = [{ ...d.history[0], title: "Продажа", document: "Чек № 7", doc_type: "pos_sale", doc_id: "0192f7a0-0000-7000-8000-0000000000b1", qty: -1 }];
    },
    async () => {
      await open("#/stock/products?q=D-101");
      await rows().first().click();
      await chip("История").click();
      await page.route("**/api/v1/pos/receipts/*", (r) => r.fulfill({ status: 200, json: null }));
      await rows().first().click();
      expect(hashOf()).toBe("#/sales/checks/0192f7a0-0000-7000-8000-0000000000b1");
      await page.unroute("**/api/v1/pos/receipts/*");
    },
  );
  await open("#/home");
});

test("3: «+ Новая приёмка» — всегда новый документ, начатый черновик остаётся", async () => {
  await open("#/stock/receipts");
  await add(page, "Новая приёмка");
  await page.getByLabel("Комментарий").fill("первая");
  await docStep(page, "Товары").click();
  await actions(page).getByRole("button", { name: "Сканер" }).click();
  await page.getByLabel("Штрихкод", { exact: true }).fill("2000000000015");
  await page.keyboard.press("Enter");
  // Черновик сохраняется сам через секунду.
  const saved = page.waitForResponse((r) => r.ok() && (r.request().postData() ?? "").includes('"lines":[{'));
  await page.getByRole("button", { name: /^Добавить( ·| в|$)/ }).last().click();
  await expect(page.locator(".m-steps .m-row")).toHaveCount(1);
  await saved;
  const cam = page.locator(".m-cam").getByRole("button", { name: "Закрыть" });
  if (await cam.count()) await cam.click();
  const first = hashOf();
  await open("#/stock/receipts");
  await add(page, "Новая приёмка");
  await expect(page.locator('.m-steps [aria-current="step"]')).toContainText("Накладная");
  expect(hashOf()).not.toBe(first);
  await expect(page.getByLabel("Комментарий")).toHaveValue("");
  // Ушли, не добавив товар, — пустой черновик удалился, первый на месте.
  await open("#/stock/receipts");
  await open(first);
  await expect(page.locator(".m-steps .m-row")).toHaveCount(1);
  await actions(page).getByRole("button", { name: "Удалить" }).click();
  await page.getByRole("dialog").last().getByRole("button", { name: "Удалить" }).click();
  await expect.poll(hashOf).toBe("#/stock/receipts");
});

test("4, 8: проведённые — фото и поставщик списания, место; переоценка — процент, сумма, этикетки", async () => {
  type Doc = { doc_type: string; lines: { photo_file_ids: string[]; supplier_name: string | null; location_code: string | null }[]; labels_printed_at: string | null; labels_printed_count: number };
  await withPhotos(() =>
    patched<Doc>(
      /\/api\/v1\/stock\/documents\/[^/]+$/,
      (d) => {
        for (const l of d.lines) l.location_code = "B3";
        const [l] = d.lines;
        if (d.doc_type === "writeoff" && l) Object.assign(l, { photo_file_ids: ["0192f7a0-0000-7000-8000-0000000000a1"], supplier_name: "Восток Обувь" });
        if (d.doc_type === "revalue") Object.assign(d, { labels_printed_at: null, labels_printed_count: 0 });
      },
      async () => {
        const posted = async (list: string, name: RegExp) => {
          await open(`#/stock/${list}`);
          await page.getByRole("button", { name }).first().click();
          await expect(page.locator(".m-price")).toBeVisible();
        };
        await posted("writeoffs", /^№.*Проведено$/);
        await expect(rows().first()).toContainText("Восток Обувь");
        await expect(rows().first()).toContainText("Место B3");
        await fits(page, "списание");
        await page.locator(".m-shot").first().click();
        await expect(page.getByRole("dialog").last().locator("img")).toBeVisible();
        await page.getByRole("button", { name: "Закрыть" }).last().click();
        await posted("revaluations", /^№.*Проведена$/);
        await expect(rows().first()).toContainText(/(^|\s)([+−]\d+(,\d+)?|0)\s%/);
        await fits(page, "переоценка");
        await chip("Основное").click();
        await expect(fact("Этикетки")).toContainText("Не напечатаны");
        await posted("receipts", /^№\s2,.*Проведена$/);
        await expect(rows().first()).toContainText(/закупка .* на [\d\s]+₸/);
        await fits(page, "приёмка");
      },
    ),
  );
});

test("5: сканер — метка места, неизвестный штрихкод, ошибка в цифре, артикул", async () => {
  const cam = page.locator(".m-cam");
  const type = async (code: string) => {
    await open("#/home");
    await open("#/scan");
    await cam.getByLabel("Штрихкод", { exact: true }).fill(code);
    await page.keyboard.press("Enter");
  };
  await type("LS1");
  await expect.poll(hashOf).toBe("#/stock/places?q=S1");
  await type("4870000000008");
  await expect(page.locator(".m-toast[role=status]")).toBeVisible();
  await expect(cam).toBeVisible();
  await type("2999999999991");
  await expect(page.locator(".m-toast[role=status]")).toContainText("2999999999991 не найден");
  await type("D-101");
  await expect.poll(hashOf).toBe("#/search?q=D-101");
  await type("4870000000005");
  const ask = page.getByRole("dialog", { name: "Штрихкод не найден" });
  await expect(ask).toContainText("4870000000005");
  await fits(page, "штрихкод не найден");
  await ask.getByRole("button", { name: "Отмена" }).click();
  await expect(ask).toHaveCount(0);
  // Камера ждала ответа и работает дальше.
  await cam.getByLabel("Штрихкод", { exact: true }).fill("4870000000005");
  await page.keyboard.press("Enter");
  await ask.getByRole("button", { name: "Создать товар с этим кодом" }).click();
  await expect.poll(hashOf).toMatch(/^#\/stock\/receipts\/[^?]+/);
  await expect(page.getByLabel("Название", { exact: false }).first()).toBeVisible();
  // Код — у первого выбранного размера.
  const w = page.getByRole("dialog", { name: "Добавить товар" });
  await w.getByRole("button", { name: "Размеры от" }).click();
  await page.getByRole("option", { name: "38", exact: true }).click();
  await expect(w.getByText("4870000000005").or(w.locator('input[value="4870000000005"]')).first()).toBeAttached();
  await fits(page, "новый товар с кодом");
});

test("6: заказ — «Не хватает» в списке", async () => {
  await page.route("**/api/v1/sales/orders*", (r) => r.fulfill({ json: [{ id: "o1", number: 5, at: "2026-12-30T10:00:00Z", status: "assembling", payment: "unpaid", channel: "phone", delivery: "pickup", contact: null, customer: null, goods: [], qty: 1, total: 3000000, short: true, comment: null }] }));
  await open("#/sales/orders");
  await expect(rows().first().locator(".m-tag")).toContainText("Не хватает");
  await fits(page, "заказы");
  await page.unroute("**/api/v1/sales/orders*");
});

test("11, 12: поставщик — приёмки; покупатель — согласие и скидка", async () => {
  await open("#/partners/suppliers");
  await rows().first().click();
  await chip("Закупки").click();
  await expect(fact("Последняя приёмка")).toContainText(/\d\d\.\d\d\.\d{4}/);
  await chip("Приёмки").click();
  await expect(rows().first()).toContainText("№");
  await fits(page, "приёмки поставщика");
  await rows().first().click();
  await expect.poll(hashOf).toMatch(/^#\/stock\/receipts\//);
  await open("#/partners/customers");
  await rows().first().click();
  await expect(fact("Скидка ко дню рождения")).toBeVisible();
  await chip("Регистрация и согласие").click();
  await expect(page.locator(".m-block")).toContainText("согласие на обработку персональных данных");
  await fits(page, "согласие");
  await chip("История").click();
  await fits(page, "история покупателя");
});

test("9, 10, 13: чек — цена и подтверждение; смена — остаток и число чеков; расход — фото", async () => {
  const id = "0192f7a0-0000-7000-8000-0000000000d1";
  const line = { id: "l1", sku_id: id, product_id: id, name: "Ботильоны", size_label: "38", barcode: null, qty: 2, price: 3300000, discount: 600000, discount_kind: null, promo_name: null, amount: 6000000, returned_qty: 0 };
  const check = { id, kind: "sale", number: 7, at: "2026-12-29T18:30:00Z", total: 6000000, subtotal: 6600000, discount_total: 600000, seller: "Марина", cashier: "Марина", shared_with: [], customer: null, order: null, shift_id: id, shift_number: 3, fiscal_number: null, original_number: null, original_check_id: null, return_reason: null, returns: [], payments: [{ method: "card", amount: 6000000 }], lines: [line], history: [{ at: "2026-12-29T18:30:00Z", action: "sale", employee: "Марина", confirmed_by: "pin", comment: null }] };
  await page.route(`**/api/v1/pos/receipts/${id}`, (r) => r.fulfill({ json: check }));
  await open(`#/sales/checks/${id}`);
  await expect(rows().first()).toContainText(/2 пары × 33\s000\s₸/);
  await fits(page, "чек");
  await chip("История").click();
  await expect(rows().first()).toContainText("PIN");

  const shift = { id, number: 3, opened_at: "2026-12-29T04:00:00Z", opened_by: "Марина", status: "closed", overdue: false, cash_start: 0, cash_now: 0, sales_count: 5, sales_total: 6000000, returns_total: 0 };
  const report = { shift, sales_cash: 0, sales_card: 6000000, returns_cash: 0, returns_card: 0, cash_in: 0, cash_out: 0, cash_adjusted: 0, cash_expected: 0, cash_counted: 0, cash_diff: 0, revenue: 6000000, z_sum: 1, z_diff: 0, held: 0, late_cash: 0, waiting: null };
  await page.route(`**/api/v1/pos/shifts/${id}`, (r) => r.fulfill({ json: { report, closed_at: "2026-12-29T21:30:00Z", closed_by: "Дарья", diff_reason: null, cash_next: 500000, cash_taken: 1200000, z_number: "4", cash: [], checks: [{ id, kind: "sale", number: 7, at: "2026-12-29T21:10:00Z", status: "paid", items: 2, total: 6000000, cashier: "Марина", seller: "Марина", pay: "card" }] } }));
  await open(`#/money/shifts/${id}`);
  await expect(fact("Продажи")).toContainText("5 чеков");
  await expect(fact("Оставлено на размен")).toContainText(/5\s000/);
  await expect(fact("Изъято при закрытии")).toContainText(/12\s000.*Дарья/);
  // Закрыта после полуночи — с датой. Час не сверяется: у WebKit в CI прежний пояс Алматы (+6, до 03.2024).
  await expect(fact("Закрыла")).toContainText(/30\.12 0[23]:30/);
  await fits(page, "смена");
  await chip("Чеки").click();
  await expect(rows().first()).toContainText("Карта");

  await withPhotos(async () => {
    const row = { id, version: 1, date: "2026-12-29", month: "2026-12", category_id: id, category: "Аренда", amount: 15000000, method: "bank", comment: null, receipt: null, source: "manual", source_number: null, source_id: null, author: "Дарья", photo_id: id };
    await page.route(`**/api/v1/money/expenses/${id}`, (r) => r.fulfill({ json: { row, locked: null, after_shift: false, history: [] } }));
    await open(`#/money/expenses/${id}`);
    await page.getByRole("button", { name: "Фото чека" }).click();
    await expect(page.getByRole("dialog").last().locator("img")).toBeVisible();
    await page.getByRole("button", { name: "Закрыть" }).last().click();
    await fits(page, "расход с фото");
  });
  await page.unrouteAll();
  await open("#/home");
});

test("15, 16, 18: выбранные строки — сумма, порядок по столбцу, «Итого» в печати", async () => {
  await open("#/stock/receipts");
  await rows().filter({ hasText: "Проведена" }).first().click({ delay: 700 });
  await expect(page.locator(".m-head h1 small")).toContainText(/пар.*сумма закупа/);
  await fits(page, "выбрано");
  await actions(page).getByRole("button", { name: "Поделиться" }).click();
  const share = page.getByRole("dialog", { name: "Поделиться" });
  await expect(share).toBeVisible();
  await expect(share.locator("table")).toContainText("Итого");
  await share.getByRole("button", { name: "Закрыть" }).click();
  await page.locator(".m-head .m-ib").first().click();

  // Поиск прежнего теста список помнит: «Назад» из карточки возвращает к нему.
  await open("#/stock/products");
  const clear = page.getByRole("button", { name: "Очистить поиск" });
  if (await clear.isVisible()) await clear.click();
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  const w = page.getByRole("dialog", { name: "Фильтры" });
  await w.locator(".m-select", { hasText: "Порядок" }).click();
  await w.getByRole("radio", { name: "Артикул", exact: true }).click();
  await w.locator(".m-select", { hasText: "Направление" }).click();
  await w.getByRole("radio", { name: "По убыванию" }).click();
  await fits(page, "порядок");
  await w.getByRole("button", { name: /^Показать/ }).last().click();
  const articles = (await rows().allInnerTexts()).map((t) => /D-\d+/.exec(t)?.[0] ?? "");
  expect(articles).toEqual([...articles].sort().reverse());
  expect(new Set(articles).size).toBeGreaterThan(3);
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  await w.getByRole("button", { name: "Сбросить" }).click();
  await w.getByRole("button", { name: /^Показать/ }).last().click();
});

test("19: «Табель» — отбор по роли", async () => {
  await open("#/staff/timesheet");
  const all = await rows().count();
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  const w = page.getByRole("dialog", { name: "Фильтры" });
  await w.locator(".m-select", { hasText: "Роль" }).click();
  await w.getByRole("checkbox", { name: "Продавец" }).click();
  await w.getByRole("button", { name: /^Показать/ }).last().click();
  await expect.poll(() => rows().count()).toBeLessThan(all);
  expect(await rows().count()).toBeGreaterThan(0);
  await page.locator(".m-active button").first().click();
  await expect(rows()).toHaveCount(all);
});

test("20: «Этот телефон» — журнал уходит в поддержку", async () => {
  await open("#/settings/phone");
  await page.getByRole("button", { name: "Отправить журнал в поддержку" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Отправить", exact: true }).click();
  await expect(page.locator(".m-toast[role=status]")).toContainText("Журнал отправлен в поддержку");
  await fits(page, "этот телефон");
});
