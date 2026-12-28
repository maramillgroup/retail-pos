import { expect, test, type Page } from "@playwright/test";
import { apiAs, docMenu, pick, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/** «Заводской артикул» (ADR-0083): форма приёмки, загрузка из Excel, карточка и список. Товары — свои. */
const seed = readSeed();
type Ref = { id: string; name: string };
const PIN = { by: "pin", pin: "4821", user_id: null };
const today = () => new Date().toISOString().slice(0, 10);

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

/** Проведённая приёмка: туфли чёрные, 37 × 2, свой номер — от программы. */
async function goods(call: Api, factory: string) {
  const refs = await call<{ categories: Ref[]; size_scales: (Ref & { values: { id: string; label: string }[] })[] }>("GET", "/catalog/references");
  const size = refs.size_scales.find((s) => s.name === "Обувь RU")?.values.find((v) => v.label === "37")?.id;
  const doc = await call<{ id: string; version: number }>("POST", "/stock/receipts", { doc_date: today(), lines: [] });
  const d = await call<{ lines: { product_id: string; article: string }[] }>("POST", `/stock/receipts/${doc.id}/products`, {
    version: doc.version,
    name: `Туфли ${factory}`,
    factory_article: factory,
    category_id: refs.categories.find((c) => c.name === "Обувь")?.id,
    type_name: "Туфли",
    gender: "",
    season: "",
    color: "чёрный",
    unit_cost: 1_000_000,
    sale_price: 2_400_000,
    sizes: [{ size_value_id: size, qty: 2 }],
  });
  await call("POST", `/stock/receipts/${doc.id}/post`, { confirmation: PIN });
  return { product: d.lines[0].product_id, article: d.lines[0].article };
}

async function go(page: Page, hash: string) {
  await page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
}

test("форма приёмки: такой заводской артикул уже есть — добавить к карточке с набранным количеством или новая карточка", async ({ page }) => {
  const call = await enter(page);
  // Не «FA»: с цифрами номера это читается как код места зоны A («A8»), и поиск по месту в тесте 821 находил два товара.
  const factory = `FB ${Date.now() % 1_000_000} (B-7)`;
  const g = await goods(call, factory);
  expect(g.article).toMatch(/^\d+$/);
  const d = await call<{ id: string }>("POST", "/stock/receipts", { doc_date: today(), lines: [] });
  await go(page, `#/stock/receipts/${d.id}`);
  const open = async () => {
    await page.getByRole("button", { name: "Добавить товар" }).click();
    return page.getByRole("dialog", { name: "Добавить товар" });
  };

  let panel = await open();
  await pick(panel, "Размеры от", "37");
  await panel.locator(".uk-stepper__input").first().fill("3");
  await panel.getByLabel("Заводской артикул").fill(factory);
  await panel.getByLabel("Заводской артикул").press("Tab");
  await expect(panel.getByRole("alert").filter({ hasText: `Заводской артикул «${factory}» уже есть` })).toBeVisible();
  await expect(panel.getByText(`арт. ${g.article} · зав. арт. ${factory}`)).toBeVisible();
  await panel.getByRole("button", { name: "Добавить к этой" }).click();
  await expect(panel.getByRole("button", { name: "Добавить в приёмку · 3" })).toBeVisible();
  await panel.getByRole("button", { name: "Добавить в приёмку · 3" }).click();
  await expect(page.getByRole("table", { name: "Позиции" })).toContainText(`арт. ${g.article}`);

  // Решили завести новую: программа назначает следующий номер, заводской артикул — тот же.
  panel = await open();
  await panel.getByLabel(/^Название\*?$/).fill("Туфли белые");
  await panel.getByLabel("Заводской артикул").fill(factory);
  await pick(panel, "Размеры от", "37");
  await panel.locator(".uk-stepper__input").first().fill("1");
  await panel.getByLabel("Цена продажи").fill("25000");
  await panel.getByRole("button", { name: "Добавить в приёмку · 1" }).click();
  await panel.getByRole("button", { name: "Создать новую карточку" }).click();
  await panel.getByRole("button", { name: "Добавить в приёмку · 1" }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Позиции" })).toContainText("Туфли белые");
  const doc = await call<{ lines: { name: string; article: string; qty: number }[] }>("GET", `/stock/documents/${d.id}`);
  expect(doc.lines.find((l) => l.article === g.article)?.qty).toBe(3);
  expect(Number(doc.lines.find((l) => l.name === "Туфли белые")?.article)).toBeGreaterThan(Number(g.article));
});

test("1149: из пустой приёмки — «Загрузить из Excel»: черновик не удаляется, строки добавляются один раз", async ({ page }) => {
  const call = await enter(page);
  const d = await call<{ id: string }>("POST", "/stock/receipts", { doc_date: today(), lines: [] });
  await go(page, `#/stock/receipts/${d.id}`);
  await docMenu(page, "Загрузить из Excel");
  const name = `Туфли ${Date.now() % 1_000_000}`;
  const csv = ["Название;Категория;Размеры;Цена продажи", `${name};Обувь;37×2;20000`].join("\n");
  await page.getByLabel("Файл приёмки").setInputFiles({ name: "приёмка.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  const add = page.getByRole("button", { name: "Добавить 1 строку в приёмку" });
  // Не дошло — ошибка рядом с кнопкой, строки на месте.
  await page.route("**/import", (r) => r.abort());
  await add.click();
  await expect(page.getByRole("alert").filter({ hasText: "ничего не добавлено" })).toBeVisible();
  await page.unroute("**/import");
  await page.route("**/import", async (r) => {
    await new Promise((ok) => setTimeout(ok, 1000));
    await r.continue();
  });
  await add.dblclick();
  await expect(page.getByRole("button", { name: "Идёт загрузка. Подождите" })).toBeDisabled();
  await expect(page.getByRole("table", { name: "Позиции" })).toContainText(name);
  await page.unroute("**/import");
  const doc = await call<{ total_qty: number }>("GET", `/stock/documents/${d.id}`);
  expect(doc.total_qty).toBe(2);
});

test("Excel: похожий товар ждёт выбора; карточка и список показывают заводской артикул", async ({ page }) => {
  const call = await enter(page);
  const factory = `FX ${Date.now() % 1_000_000}/1`;
  const g = await goods(call, factory);
  const d = await call<{ id: string }>("POST", "/stock/receipts", { doc_date: today(), lines: [] });
  await go(page, `#/stock/receipts/${d.id}/excel`);
  const csv = ["Заводской артикул;Название;Категория;Цвет;Размеры;Цена продажи", `${factory};Туфли;Обувь;красный;37;20000`, `${factory};Туфли;Обувь;белый;37;20000`].join("\n");
  await page.getByLabel("Файл приёмки").setInputFiles({ name: "приёмка.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await expect(page.getByRole("radio", { name: "Нужен выбор · 2" })).toHaveAttribute("aria-checked", "true");
  const table = page.getByRole("table", { name: "Строки файла" });
  const row = (n: number) => table.locator("tbody tr").filter({ has: page.locator("td:first-child", { hasText: new RegExp(`^${n}$`) }) });
  await expect(row(2)).toContainText("Цвет: в карточке «чёрный», в приёмке «красный»");
  await row(2).getByRole("button", { name: "Создать новую карточку" }).click();
  await expect(page.getByRole("radio", { name: "Нужен выбор · 1" })).toBeVisible();
  await row(3).getByRole("button", { name: "Добавить к этой" }).click();
  await expect(row(3)).toContainText(`добавится к арт. ${g.article}`);
  await expect(row(2)).toContainText("Новая карточка");
  await expect(row(2).getByRole("button", { name: "Изменить выбор" })).toBeVisible();
  await page.getByRole("button", { name: "Добавить 2 строки в приёмку" }).click();
  await expect(page.getByRole("table", { name: "Позиции" })).toContainText(`арт. ${g.article}`);

  await go(page, `#/stock/products/${g.product}`);
  await expect(page.getByRole("region", { name: "Фото и данные" })).toContainText(`Заводской артикул${factory}`);
  await go(page, "#/stock/products");
  // Без разделителей и в русской раскладке — те же правила, что у своего артикула.
  await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill(factory.replace(/[ /]/g, "").replace("FX", "АЧ"));
  await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toContainText(/: 1 товар/);
  // Поиск списка запоминается за сотрудником — вернуть, чтобы следующие тесты видели весь список.
  const saved = page.waitForResponse((r) => r.url().includes("/core/prefs") && (r.request().postData() ?? "").includes('"search":""'));
  await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("");
  await saved;
});

test("правка страницей: при прокрутке поля уходят под шапку «Отмена · Сохранить» и над ней не видны", async ({ page }) => {
  const call = await enter(page);
  await call("POST", "/catalog/suppliers", { name: `Шапка ${Date.now()}` });
  await go(page, "#/stock/suppliers");
  await page.getByRole("table", { name: "Поставщики" }).locator("tbody tr.uk-row").first().click();
  await page.getByRole("button", { name: "Изменить", exact: true }).click();
  const head = page.locator(".uk-page .uk-sp__head").first();
  await expect(head).toBeVisible();
  for (const width of [1440, 640]) {
    await page.setViewportSize({ width, height: 420 });
    // От верхней полосы до первых полей под шапкой — только сама шапка.
    const above = await page.locator(".uk-frame__main").evaluate((main) => {
      main.scrollTo(0, 260);
      const box = main.querySelector(".uk-page .uk-sp__head")?.getBoundingClientRect() ?? new DOMRect();
      const seen: number[] = [];
      for (let y = main.getBoundingClientRect().top + 1; y < box.bottom; y += 2)
        if (!document.elementFromPoint(box.left + 60, y)?.closest(".uk-sp__head")) seen.push(y);
      return { scrolled: main.scrollTop, height: box.height, seen };
    });
    expect(above.scrolled).toBeGreaterThan(100);
    expect(above.height).toBeGreaterThan(40);
    expect(above.seen, `${width}: над шапкой видны поля`).toEqual([]);
  }
  await expect(page.getByRole("button", { name: "Сохранить", exact: true })).toBeInViewport();
});
