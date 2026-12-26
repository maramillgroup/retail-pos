import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiAs, closeShift, openLabels, openSetting, pick, printHtml, printShot, resetViews, typePin, typeSetting } from "./helpers";
import { readSeed } from "./seed";

/** Замечания к b1.18 (проверка на Mac 25.12.2026): 551–559. Проверки действиями (ADR-0030); товар — свой. */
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
  return apiAs(page, seed.users["Дарья"].badge);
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

const NAME = "Дерби проверочные";
const MORE = "Броги проверочные";
const scan = (page: Page) => page.getByLabel("Сканер или поиск товара");

async function add(page: Page, name: string) {
  await scan(page).fill(name);
  await page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
}

test("551, 552, 559: отказ расчёта не открывает оплату сам; скидка в оплаченном заказе недоступна; адрес на чеке", async ({ page }) => {
  const call = await enter(page);
  const sku = await receive(call, NAME, "ZM-119");
  await receive(call, MORE, "ZM-120");
  const { order } = await call<{ order: { id: string } }>("POST", "/sales/orders", {
    id: crypto.randomUUID(),
    channel: "phone",
    contact_name: "Айжан",
    contact_phone: "+77015551119",
    delivery: "pickup",
    address: null,
    comment: null,
    paid: true,
    lines: [{ sku_id: sku, qty: 1 }],
    version: null,
  });
  await go(page, "#/settings/company");
  await typeSetting(page, "Адрес", "ул. Проверочная, 18", "Магазин");
  await call("POST", "/pos/shifts/open", { cash_start: 0 });
  await go(page, `#/pos?order=${order.id}`);
  const plate = page.getByRole("group", { name: "Заказ" });
  const check = page.getByRole("table", { name: "Чек" });
  const pay = page.locator(".uk-rmk__pay");
  await expect(pay).toHaveText(/^Выдать оплаченный заказ/);

  // 552: скидку на товар заказа не дать, и сказано почему; на товар сверх заказа — можно.
  await expect(plate).toContainText("Скидки на товары заказа не действуют");
  await expect(check.getByRole("button", { name: "Скидка" }).first()).toBeDisabled();
  await expect(page.getByRole("button", { name: "Применить акцию" })).toBeDisabled();
  await add(page, MORE);
  const row = (name: string) => check.locator("tbody tr", { hasText: name });
  await expect(row(MORE).getByRole("button", { name: "Скидка" }).first()).toBeEnabled();
  await expect(row(NAME).getByRole("button", { name: "Скидка" }).first()).toBeDisabled();
  await page.getByRole("button", { name: "Применить акцию" }).click();
  const promos = page.getByRole("dialog", { name: "Акции к чеку" });
  await expect(promos).toContainText(MORE);
  await expect(promos).not.toContainText(NAME);
  await page.keyboard.press("Escape");
  await row(MORE).getByRole("button", { name: /^Убрать/ }).click();
  await expect(pay).toHaveText(/^Выдать оплаченный заказ/);

  // 551, 812: лишняя пара — отказ, в чеке снова одна; оплата сама не открывается, но открывается по нажатию.
  await row(NAME).getByRole("button", { name: /^Больше:/ }).click();
  const refused = page.getByText(/в заказе только 1, лишнее не добавлено/);
  await expect(refused).toBeVisible();
  await expect(row(NAME).locator(".uk-rmk__qty")).toHaveText(/^\D*1\D*$/);
  await expect(pay).toHaveText(/^Выдать оплаченный заказ/);
  await page.waitForTimeout(600);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  if (await page.getByRole("button", { name: "Продавец", exact: true }).filter({ hasText: "не выбран" }).count()) await pick(page, "Продавец", /^Дарья/);
  await pay.click();
  await page.getByRole("dialog", { name: /^Выдача заказа № / }).getByRole("button", { name: "Выдать заказ" }).click();

  // 559: адрес и организация — на чеке, который уходит на печать.
  const tape = page.locator(".uk-rcpt").first();
  await expect(tape).toContainText("ул. Проверочная, 18");
  await expect(tape).toContainText("ИИН/БИН");
  await page.getByRole("button", { name: "Готово" }).click();
  await closeShift(page);
});

test("553, 554, 556: поля приёмки в ряд, шапка правки закрывает поля, «Назад» — в карточку поставщика", async ({ page }) => {
  const call = await enter(page);
  // 553: поставщик, № и дата накладной — на одной высоте.
  const doc = await call<{ id: string }>("POST", "/stock/receipts", { doc_date: new Date().toLocaleDateString("sv-SE"), supplier_id: null, lines: [] });
  await go(page, `#/stock/receipts/${doc.id}`);
  const top = async (l: Locator) => Math.round((await box(l)).y);
  const supplier = page.getByRole("button", { name: "Поставщик", exact: true });
  await expect(supplier).toBeVisible();
  const line = await top(supplier);
  expect(Math.abs((await top(page.getByLabel("№ накладной"))) - line)).toBeLessThanOrEqual(1);
  expect(Math.abs((await top(page.getByLabel("Дата накладной").first())) - line)).toBeLessThanOrEqual(1);
  await expect(page.getByRole("button", { name: "+ Новый поставщик" })).toBeInViewport({ ratio: 1 });

  // 554: прокрутили — над шапкой и у её углов нет полей формы.
  await receive(call, "Монки проверочные", "ZM-121");
  const [p] = await call<{ product_id: string }[]>("GET", `/stock/products?q=${encodeURIComponent("Монки проверочные")}`);
  await page.setViewportSize({ width: 1280, height: 600 });
  await go(page, `#/stock/products/${p.product_id}`);
  await page.getByRole("button", { name: "Изменить", exact: true }).click();
  const form = page.getByRole("region", { name: /^Изменить товар/ });
  await expect(form).toBeVisible();
  const main = page.locator(".uk-frame__main");
  await main.evaluate((e) => (e.scrollTop = 300));
  const head = await box(form.locator("header"));
  const frame = await box(main);
  const over = await page.evaluate(
    ([x, y1, y2]) => [document.elementFromPoint(x, y1), document.elementFromPoint(x, y2)].map((e) => Boolean(e?.closest(".uk-sp__body"))),
    [head.x + 60, frame.y + 2, head.y + head.height - 6] as const,
  );
  expect(over).toEqual([false, false]);
  await form.getByRole("button", { name: "Отмена" }).click();

  // 556.
  await page.setViewportSize({ width: 1440, height: 900 });
  await go(page, "#/stock/suppliers");
  const table = page.getByRole("table", { name: "Поставщики" });
  const name = (await table.locator("tbody tr").first().locator("td").nth(1).innerText()).trim();
  await table.locator("tbody tr").first().locator("td").nth(1).click();
  await expect(page.getByRole("region", { name })).toBeVisible();
  await go(page, "#/sales");
  await expect(page.getByRole("region", { name })).toHaveCount(0);
  await page.getByRole("button", { name: "Назад" }).click();
  await expect(page.getByRole("region", { name })).toBeVisible();
  await page.getByRole("button", { name: "Назад" }).click();
  await expect(page.getByRole("region", { name })).toHaveCount(0);
  await expect(table).toBeVisible();
});

test("557, 558: «Смена не открыта» — у источника оплаты; раскрытая настройка — курсор в поле", async ({ page }) => {
  await enter(page);
  await go(page, "#/money/expenses");
  await page.getByRole("button", { name: /Новый расход|Добавить расход/ }).first().click();
  const form = page.getByRole("region", { name: "Новый расход" });
  await pick(form, "Статья", "Аренда");
  await form.getByLabel(/^Сумма/).fill("500");
  await form.getByRole("radio", { name: "Из кассы", exact: true }).click();
  await form.getByRole("button", { name: "Сохранить" }).click();
  const source = form.locator(".uk-sp__field", { hasText: "Источник оплаты" });
  await expect(source.getByRole("alert")).toContainText("Смена не открыта");
  await form.getByRole("radio", { name: "Банковский счёт" }).click();
  await expect(form.getByText("Смена не открыта")).toHaveCount(0);
  await form.getByRole("button", { name: "Отмена" }).click();
  await page.getByRole("dialog", { name: "Изменения не сохранены" }).getByRole("button", { name: "Не сохранять" }).click();

  await go(page, "#/settings/company");
  const row = await openSetting(page, "Адрес", "Магазин");
  await expect(row.getByRole("textbox")).toBeFocused();
});

test("604, 690: сдвиг этикетки двигает содержимое, не меняя ширины; старая цена читается под чертой", async ({ page }, info) => {
  const call = await enter(page);
  await receive(call, "Слипоны проверочные", "ZM-122");
  const [p] = await call<{ product_id: string }[]>("GET", `/stock/products?q=${encodeURIComponent("Слипоны проверочные")}`);
  /** Поля содержимого этикетки на печати, мм: слева и справа от строки «размер — цена». */
  const margins = async () => {
    await go(page, `#/stock/products/${p.product_id}`);
    const dialog = await openLabels(page);
    await dialog.getByRole("radio", { name: /^Акция/ }).click();
    const html = (await printHtml(page)).replace('<span class="uk-lbl__prices">', '<span class="uk-lbl__prices"><s class="uk-lbl__old">25 000 ₸</s>');
    expect(html).toContain("uk-lbl__old");
    await page.emulateMedia({ media: "print" });
    const m = await page.evaluate((h) => {
      const host = document.createElement("div");
      host.innerHTML = h;
      document.body.append(host);
      const mm = 96 / 25.4;
      const box = (sel: string) => (host.querySelector(sel) as HTMLElement).getBoundingClientRect();
      const [l, mid, old] = [box(".uk-lbl"), box(".uk-lbl__mid"), getComputedStyle(host.querySelector(".uk-lbl__old") as HTMLElement)];
      const res = { left: (mid.left - l.left) / mm, right: (l.right - mid.right) / mm, page: l.width / mm, size: parseFloat(old.fontSize) / mm, line: parseFloat(old.textDecorationThickness) / mm, color: old.textDecorationColor };
      host.remove();
      return res;
    }, html);
    await page.emulateMedia({ media: "screen" });
    return { ...m, html };
  };
  const plain = await margins();
  expect(plain.left).toBeCloseTo(2.4, 1);
  expect(plain.right).toBeCloseTo(2.4, 1);
  expect(plain.size).toBeGreaterThanOrEqual(3.5);
  expect(plain.line).toBeLessThanOrEqual(0.3);
  expect(plain.color).toBe("rgb(0, 0, 0)");
  await printShot(page, plain.html, ".uk-lbl", info.outputPath("label.png"), 8);

  await go(page, "#/settings/print");
  const row = await openSetting(page, "Сдвиг этикетки", "Принтер этикеток");
  await expect(row).toContainText("Без сдвига");
  await pick(row, "Сдвиг этикетки", "Вправо на 1,5 мм");
  await expect(row).toContainText("Вправо на 1,5 мм");
  const moved = await margins();
  expect(moved.left).toBeCloseTo(3.9, 1);
  expect(moved.right).toBeCloseTo(0.9, 1);
  expect(moved.page).toBeCloseTo(58, 1);
});
