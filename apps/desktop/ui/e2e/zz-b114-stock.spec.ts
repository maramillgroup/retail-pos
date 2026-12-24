import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiAs, pick, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания 403–411, 436, 437, 441 к b1.13 (склад и документы, ADR-0057): тесты действий. Товары — свои. */
const seed = readSeed();
type Ref = { id: string; name: string };
const PIN = { by: "pin", pin: "4821", user_id: null };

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
const today = () => new Date().toISOString().slice(0, 10);
let made = 0;

/** Проведённая приёмка нового товара: 37 × 2, 38 × 3, закупка 10 000 ₸, продажа 24 000 ₸. */
async function goods(call: Api) {
  made += 1;
  const article = `S114-${Date.now() % 1_000_000}-${made}`;
  const name = `Туфли ${article}`;
  const refs = await call<{ categories: Ref[]; size_scales: (Ref & { values: { id: string; label: string }[] })[] }>("GET", "/catalog/references");
  const values = refs.size_scales.find((s) => s.name === "Обувь RU")?.values ?? [];
  const size = (label: string) => values.find((v) => v.label === label)?.id;
  const doc = await call<{ id: string; version: number }>("POST", "/stock/receipts", { doc_date: today(), lines: [] });
  const d = await call<{ lines: { product_id: string }[] }>("POST", `/stock/receipts/${doc.id}/products`, {
    version: doc.version,
    name,
    article,
    category_id: refs.categories.find((c) => c.name === "Обувь")?.id,
    type_name: "Туфли",
    gender: "female",
    season: "demi",
    unit_cost: 1_000_000,
    sale_price: 2_400_000,
    sizes: [
      { size_value_id: size("37"), qty: 2 },
      { size_value_id: size("38"), qty: 3 },
    ],
  });
  await call("POST", `/stock/receipts/${doc.id}/post`, { confirmation: PIN });
  return { name, article, doc: doc.id, product: d.lines[0].product_id };
}

async function go(page: Page, hash: string) {
  await page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
}

/** Новый пустой черновик открыт на экране. */
async function draft(page: Page, call: Api, kind: "receipts" | "writeoffs" | "revaluations") {
  const d = await call<{ id: string }>("POST", `/stock/${kind}`, { doc_date: today(), lines: [] });
  await go(page, `#/stock/${kind}/${d.id}`);
  if (kind === "receipts") {
    // Новая приёмка сам открывает панель шапки.
    await page.getByRole("dialog").getByRole("button", { name: "Сохранить" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Добавить товар" }).click();
  return page.getByRole("dialog", { name: "Добавить товар" });
}

const box = async (l: Locator) => {
  const b = await l.boundingBox();
  if (!b) throw new Error("элемента нет на экране");
  return b;
};
/** Положение внутри панели — не зависит от прокрутки. */
const offset = (l: Locator) => l.evaluate((el) => el.getBoundingClientRect().top + (el.closest(".uk-sp__body")?.scrollTop ?? 0));

test("437, 404, 405: приёмка проведена, отменена и проведена снова — в истории товара три строки с документом и причиной, новые сверху", async ({ page }) => {
  const call = await enter(page);
  const g = await goods(call);
  await call("POST", `/stock/documents/${g.doc}/unpost`, { confirmation: PIN, reason: "ошибка в количестве" });
  await call("POST", `/stock/receipts/${g.doc}/post`, { confirmation: PIN });
  // Больше пяти событий — появляется «Показать всю историю».
  await call("POST", `/stock/documents/${g.doc}/unpost`, { confirmation: PIN, reason: "не та дата" });
  await call("POST", `/stock/receipts/${g.doc}/post`, { confirmation: PIN });

  await go(page, `#/stock/products/${g.product}`);
  await page.getByRole("button", { name: /^Показать всю историю/ }).click();
  const all = page.getByRole("dialog", { name: "История товара" }).getByRole("table", { name: "Все события товара" });
  const rows = all.locator("tbody tr");
  await expect(rows).toHaveCount(6);
  await expect(all.getByRole("columnheader", { name: "Документ" })).toBeVisible();
  await expect(all.getByRole("columnheader", { name: "Комментарий" })).toBeAttached();
  await expect(rows.nth(0)).toContainText("+5");
  await expect(rows.nth(1)).toContainText("Отмена проведения");
  await expect(rows.nth(1)).toContainText("−5");
  await expect(rows.nth(1)).toContainText("не та дата");
  await expect(rows.nth(3)).toContainText("ошибка в количестве");
  await expect(rows.nth(5)).toContainText("Создание товара");
  // Строка открывает документ; в его истории новые записи тоже сверху.
  await rows.nth(1).locator("a").first().click();
  await expect(page).toHaveURL(new RegExp(`#/stock/receipts/${g.doc}$`));
  const history = page.getByRole("table", { name: "История документа" }).locator("tbody tr");
  await expect(history.first()).toContainText("Проведение");
  await expect(history.last()).toContainText("Создание");
});

test("436: остаток −1 — красным в карточке, списке и панели товара", async ({ page }) => {
  const call = await enter(page);
  const g = await goods(call);
  // Продажа без остатка меняет общую смену кассы, поэтому минус подставлен в ответ сервера; расчёт — в тесте сервера.
  const minus = (sizes: { qty: number }[]) => {
    sizes[0].qty = -1;
  };
  await page.route(`**/stock/products/${g.product}/card`, async (r) => {
    const res = await r.fetch();
    const b = await res.json();
    minus(b.sizes);
    await r.fulfill({ response: res, json: { ...b, qty: 2 } });
  });
  await page.route(/\/stock\/catalog(\?|$)/, async (r) => {
    const res = await r.fetch();
    const b = await res.json();
    for (const row of b.rows ?? []) if (row.product_id === g.product) { minus(row.sizes); row.qty = 2; }
    await r.fulfill({ response: res, json: b });
  });
  await go(page, `#/stock/products/${g.product}`);
  await expect(page.getByRole("table", { name: "Размеры" }).locator(".uk-prod-minus")).toHaveText("−1");
  await go(page, "#/stock/products");
  await page.getByPlaceholder(/штрихкод/).first().fill(g.article);
  const row = page.getByRole("table", { name: "Товары" }).locator("tbody tr").filter({ hasText: g.name });
  await expect(row.locator(".uk-szp__p--minus")).toHaveText("37 ×−1");
});

test("407: «Добавить» с ошибками — курсор в первом поле с ошибкой, в том числе в размерах", async ({ page }) => {
  const call = await enter(page);
  const panel = await draft(page, call, "receipts");
  const add = panel.getByRole("button", { name: "Добавить в приёмку", exact: true });
  await add.click();
  await expect(panel.getByLabel(/^Название\*?$/)).toBeFocused();
  await panel.getByLabel(/^Название\*?$/).fill("Туфли курсора");
  await panel.getByLabel(/^Артикул\*?$/).fill(`F-${Date.now() % 1_000_000}`);
  // Размеры стоят выше цены: сначала они, хотя и цена не введена.
  await add.click();
  await expect(panel.getByRole("button", { name: "Размеры от" })).toBeFocused();
  await pick(panel, "Размеры от", "37");
  await add.click();
  await expect(panel.locator(".uk-stepper__input").first()).toBeFocused();
  await panel.locator(".uk-stepper__input").first().fill("1");
  await panel.getByRole("button", { name: "Добавить в приёмку · 1" }).click();
  await expect(panel.getByLabel("Цена продажи")).toBeFocused();
});

test("406, 408: приёмка — ошибки и наценка не сдвигают поля, цены стоят ровно, список мест не закрывает поле", async ({ page }) => {
  const call = await enter(page);
  const g = await goods(call);
  const panel = await draft(page, call, "receipts");
  const cost = panel.getByLabel("Закупочная цена, за ед.");
  const price = panel.getByLabel("Цена продажи");
  const place = panel.getByLabel("Место");
  expect(Math.abs((await box(cost)).x - (await box(price)).x)).toBeLessThan(1);
  const at = await offset(place);
  const foot = (await box(panel.getByRole("button", { name: "Отмена" }))).y;
  await cost.fill("20000,555");
  await expect(panel.getByRole("alert").filter({ hasText: "после запятой" })).toBeVisible();
  expect(Math.abs((await offset(place)) - at)).toBeLessThan(1);
  await cost.fill("20000");
  await price.fill("15000");
  await expect(panel.getByText("Ниже закупочной на 5 000 ₸")).toBeVisible();
  expect(Math.abs((await offset(place)) - at)).toBeLessThan(1);
  expect(Math.abs((await box(panel.getByRole("button", { name: "Отмена" }))).y - foot)).toBeLessThan(1);

  // На всех размерах текста список стоит у своего поля и не закрывает его.
  for (const scale of ["90", "100", "115"]) {
    await page.evaluate((s) => {
      document.documentElement.dataset.scale = s;
    }, scale);
    await place.blur();
    await place.focus();
    const list = page.locator(".uk-suggest");
    await expect(list).toBeVisible();
    await expect
      .poll(async () => {
        const f = await box(place);
        const l = await box(list);
        const gap = l.y >= f.y ? l.y - (f.y + f.height) : f.y - (l.y + l.height);
        return gap >= 0 && gap < 12 && Math.abs(l.x - f.x) < 3;
      }, { message: `${scale} %: список у поля` })
      .toBe(true);
  }
  await page.evaluate(() => {
    document.documentElement.dataset.scale = "100";
  });

  // Товар из базы: «Артикул» — значением, без звёздочки.
  await panel.getByLabel("Найти в базе").fill(g.article);
  await panel.getByRole("option").first().click();
  await expect(panel.getByText("Товар из базы: укажите размеры и количество")).toBeVisible();
  const row = panel.locator(".uk-sp__row").filter({ hasText: /^Артикул/ });
  await expect(row).toHaveText(`Артикул${g.article}`);
});

test("409, 406: списание — «Укажите количество» под размерами исчезает после ввода, причины не сдвигаются", async ({ page }) => {
  const call = await enter(page);
  const g = await goods(call);
  const panel = await draft(page, call, "writeoffs");
  await panel.getByLabel("Найдите товар").fill(g.article);
  await panel.getByRole("option").first().click();
  const reasons = panel.getByRole("radiogroup", { name: "Причина" });
  await expect(panel.getByText("Характеристики и описание")).toBeVisible();
  const at = await offset(reasons);
  await panel.getByRole("button", { name: "Добавить в списание", exact: true }).click();
  const err = panel.getByRole("alert").filter({ hasText: "Укажите количество хотя бы у одного размера" });
  await expect(err).toBeVisible();
  await expect(panel.locator(".uk-stepper__input").first()).toBeFocused();
  expect(Math.abs((await offset(reasons)) - at)).toBeLessThan(1);
  await panel.locator(".uk-stepper__input").first().fill("1");
  await expect(err).toHaveCount(0);
  expect(Math.abs((await offset(reasons)) - at)).toBeLessThan(1);
});

test("410, 406: переоценка — цена 0: только ошибка, без «Ниже закупочной»; причины не сдвигаются", async ({ page }) => {
  const call = await enter(page);
  const g = await goods(call);
  const panel = await draft(page, call, "revaluations");
  await panel.getByLabel("Найдите товар").fill(g.article);
  await panel.getByRole("option").first().click();
  await expect(panel.getByText("Характеристики и описание")).toBeVisible();
  const price = panel.getByRole("textbox", { name: "Новая цена", exact: true });
  const reasons = panel.getByRole("radiogroup", { name: "Причина" });
  const below = panel.getByRole("status").filter({ hasText: "Ниже закупочной" });
  const at = await offset(reasons);
  await price.fill("5000");
  await expect(below).toBeVisible();
  expect(Math.abs((await offset(reasons)) - at)).toBeLessThan(1);
  await price.fill("0");
  await expect(panel.getByRole("alert").filter({ hasText: "Новая цена должна быть больше нуля" })).toBeVisible();
  await expect(below).toHaveCount(0);
  expect(Math.abs((await offset(reasons)) - at)).toBeLessThan(1);
});

for (const [kind, title] of [
  ["writeoffs", "списание"],
  ["revaluations", "переоценка"],
] as const) {
  test(`411: ${title} — «Изменить шапку»: дата и комментарий сохраняются`, async ({ page }) => {
    const call = await enter(page);
    const d = await call<{ id: string }>("POST", `/stock/${kind}`, { doc_date: today(), lines: [] });
    await go(page, `#/stock/${kind}/${d.id}`);
    await page.getByRole("button", { name: "Изменить шапку" }).click();
    const head = page.getByRole("dialog");
    await head.getByLabel("Дата документа").fill("01.12.2099");
    await head.getByRole("button", { name: "Сохранить" }).click();
    await expect(head.getByRole("alert")).toHaveText("Дата документа не может быть позже сегодняшней");
    await head.getByLabel("Дата документа").fill("01.12.2026");
    await head.getByLabel("Комментарий").fill("пересчёт полки");
    await head.getByRole("button", { name: "Сохранить" }).click();
    await expect(head).toHaveCount(0);
    await expect(page.locator(".uk-dh")).toContainText("01.12.2026");
    await expect
      .poll(async () => {
        const v = await call<{ doc_date: string; comment: string | null }>("GET", `/stock/documents/${d.id}`);
        return [v.doc_date, v.comment];
      })
      .toEqual(["2026-12-01", "пересчёт полки"]);
  });
}

test("441: приёмка из Excel — у дубля с другой ценой видно, какая останется; «−15000» — «больше нуля»", async ({ page }) => {
  const call = await enter(page);
  const d = await call<{ id: string }>("POST", "/stock/receipts", { doc_date: today(), lines: [] });
  await go(page, `#/stock/receipts/${d.id}/excel`);
  const mark = Date.now() % 1_000_000;
  const csv = ["Артикул;Название;Категория;Размеры;Цена продажи", `D-${mark};Туфли;Обувь;37;16000`, `D-${mark};Туфли;Обувь;38;17000`, `M-${mark};Туфли;Обувь;37;−15000`].join("\n");
  await page.getByLabel("Файл приёмки").setInputFiles({ name: "prihod.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  const table = page.getByRole("table", { name: "Строки файла" });
  await expect(table).toContainText("Цена продажи должна быть больше нуля");
  await expect(table).not.toContainText("не число");
  await expect(table).toContainText("Цены продажи разные: 16 000 ₸ и 17 000 ₸. Останется 16 000 ₸ — из строки 2.");
  await table.getByRole("button", { name: "Дубль строки 2 — объединить?" }).click();
  await page.getByRole("radio", { name: /^Все · 2/ }).click();
  const first = table.locator("tbody tr").first();
  await expect(first).toContainText("37 · 38");
  await expect(first).toContainText("16 000");
});
