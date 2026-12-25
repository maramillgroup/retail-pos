import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiAs, closePanel, editPage, pick, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Строка таблицы нажимается целиком (замечание 548): нажатие — не по названию, а по другой ячейке. Товары и места — свои. */
const seed = readSeed();
type Ref = { id: string; name: string };
const PIN = { by: "pin", pin: "4821", user_id: null };
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Almaty" });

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
type Api = Awaited<ReturnType<typeof apiAs>>;

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

/** Проведённая приёмка на своём месте: 37 × 2, 38 × 3. */
async function goods(call: Api) {
  const mark = Date.now() % 1_000_000;
  type Zone = { id: string; locations?: { rack: number }[] };
  const zone = (await call<Zone[]>("GET", "/catalog/locations"))[0] ?? (await call<Zone>("POST", "/catalog/locations/zones", { letter: "A", name: "Торговый зал" }));
  const rack = Math.max(0, ...(zone.locations ?? []).map((l) => l.rack)) + 1;
  const place = await call<{ id: string; code: string }>("POST", "/catalog/locations", { zone_id: zone.id, rack, shelf: null, description: null });
  const refs = await call<{ categories: Ref[]; size_scales: (Ref & { values: { id: string; label: string }[] })[] }>("GET", "/catalog/references");
  const size = (label: string) => refs.size_scales.find((s) => s.name === "Обувь RU")?.values.find((v) => v.label === label)?.id;
  const doc = await call<{ id: string; version: number }>("POST", "/stock/receipts", { doc_date: today(), lines: [] });
  const name = `Мюли ${mark}`;
  const d = await call<{ lines: { sku_id: string; product_id: string }[] }>("POST", `/stock/receipts/${doc.id}/products`, {
    version: doc.version,
    name,
    article: `ML-${mark}`,
    category_id: refs.categories.find((c) => c.name === "Обувь")?.id,
    type_name: "Мюли",
    gender: "",
    season: "",
    unit_cost: 1_000_000,
    sale_price: 2_400_000,
    location_id: place.id,
    sizes: [
      { size_value_id: size("37"), qty: 2 },
      { size_value_id: size("38"), qty: 3 },
    ],
  });
  await call("POST", `/stock/receipts/${doc.id}/post`, { confirmation: PIN });
  return { name, place, product: d.lines[0].product_id, skus: d.lines.map((l) => l.sku_id) };
}

/** Нажать на последнюю ячейку строки с «›» — она дальше всего от названия. */
async function openRow(page: Page, row: Locator, hash: string) {
  await expect(row).toBeVisible();
  await row.locator("td.uk-table__chev").click();
  await expect(page).toHaveURL(new RegExp(`${hash.replace(/[/#]/g, "\\$&")}$`));
}

test("548: инвентаризация — счёт, сверка и отчёт: строка открывает карточку товара", async ({ page }) => {
  const call = await enter(page);
  const g = await goods(call);
  const inv = await call<{ id: string }>("POST", "/stock/inventories", { kind: "partial", confirmation: PIN });
  const step = (what: string, body: unknown = {}) => call("POST", `/stock/inventories/${inv.id}/${what}`, body);
  const card = `#/stock/products/${g.product}`;
  const doc = `#/stock/inventory/${inv.id}`;

  await step("place", { location_id: g.place.id });
  await step("add", { sku_id: g.skus[0], qty: 1 });
  await go(page, doc);
  const counted = page.getByRole("region", { name: "Текущее место" }).getByRole("table").locator("tbody tr");
  await openRow(page, counted, card);
  // «×» в строке убирает её, а не открывает товар.
  await go(page, doc);
  await counted.getByRole("button", { name: /^Удалить строку/ }).click();
  await expect(counted).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${inv.id}$`));

  await step("add", { sku_id: g.skus[0], qty: 1 });
  await step("add", { sku_id: g.skus[1], qty: 4 });
  await step("done");
  await step("finish");
  await go(page, "#/stock");
  await go(page, doc);
  const diffs = page.getByRole("table", { name: "Расхождения" }).locator("tbody tr");
  await expect(diffs).toHaveCount(2);
  // Флажок и «Снять зачёт» в строке действуют сами по себе.
  await diffs.first().getByRole("checkbox").check();
  await page.getByRole("button", { name: "Снять зачёт" }).click();
  await expect(page.getByRole("button", { name: "Недостача · 1" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${inv.id}$`));
  await openRow(page, diffs.first(), card);

  await step("post", { confirmation: PIN });
  await go(page, doc);
  await openRow(page, diffs.first(), card);
});

test("548: место хранения, чек, смена, сотрудник: строка открывает товар, чек и смену", async ({ page }) => {
  const call = await enter(page);
  const g = await goods(call);
  const card = `#/stock/products/${g.product}`;

  // Место: правка не сохранена — сначала вопрос, потом переход.
  await go(page, "#/stock/places");
  await page.getByRole("table", { name: "Места хранения" }).getByRole("button", { name: `Место ${g.place.code}`, exact: true }).click();
  const panel = page.getByRole("region", { name: `Место ${g.place.code}` });
  const here = panel.getByRole("table", { name: "Товары на месте" }).locator("tbody tr");
  await editPage(panel);
  await panel.getByLabel("Описание").fill("у окна");
  await here.locator("td.uk-table__chev").click();
  const ask = page.getByRole("dialog", { name: /не сохранены/ });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Продолжить правку" }).click();
  await closePanel(panel);
  await openRow(page, here, card);

  await call("POST", "/pos/shifts/open", { cash_start: 0 });
  const check = crypto.randomUUID();
  await call("POST", "/pos/checks", { id: check, lines: [{ sku_id: g.skus[0], qty: 1, discount: 0 }], payments: [{ method: "card", amount: 2_400_000, cash_given: null }] });
  try {
    await go(page, `#/sales/checks/${check}`);
    await openRow(page, page.getByRole("table", { name: "Товары" }).locator("tbody tr"), card);
    await go(page, `#/sales/checks/${check}`);
    await page.getByRole("link", { name: /^Смена №/ }).click();
    await openRow(page, page.getByRole("table", { name: "Чеки смены" }).locator("tbody tr"), `#/sales/checks/${check}`);
    const me = (await call<{ user_id: string }>("GET", "/auth/me")).user_id;
    await go(page, `#/staff/employees/${me}`);
    await page.getByRole("table", { name: "Смены" }).locator("tbody tr").first().locator("td.uk-table__chev").click();
    await expect(page).toHaveURL(/#\/money\/shifts\/[0-9a-f-]{36}$/);
  } finally {
    const report = await call<{ cash_expected: number }>("GET", "/pos/shifts/current/report");
    await call("POST", "/pos/shifts/current/close", { cash_counted: report.cash_expected, cash_next: 0 });
  }
});
