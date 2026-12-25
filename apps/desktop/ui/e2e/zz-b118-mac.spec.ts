import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiAs, pick, printHtml, resetViews, scanCode, typePin, finishShift, leaveShift, menuCloseShift } from "./helpers";
import { readSeed } from "./seed";

/** Замечания 534–547 к b1.17 (склад, печатные формы, отчёты). Товары и места — свои. */
const seed = readSeed();
type Ref = { id: string; name: string };
const PIN = { by: "pin", pin: "4821", user_id: null };
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Almaty" });
const dark = (page: Page) => page.evaluate(() => (document.documentElement.dataset.theme = "dusk"));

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

async function go(page: Page, hash: string) {
  await page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
}

/** Проведённая приёмка с накладной на своём месте: 37 × 2, 38 × 3. */
async function goods(call: Api) {
  const mark = Date.now() % 1_000_000;
  type Zone = { id: string; locations?: { rack: number }[] };
  const zone = (await call<Zone[]>("GET", "/catalog/locations"))[0] ?? (await call<Zone>("POST", "/catalog/locations/zones", { letter: "A", name: "Торговый зал" }));
  const rack = Math.max(0, ...(zone.locations ?? []).map((l) => l.rack)) + 1;
  const place = await call<{ id: string; code: string; label_code: string }>("POST", "/catalog/locations", { zone_id: zone.id, rack, shelf: null, description: null });
  const refs = await call<{ categories: Ref[]; reasons: (Ref & { operation: string })[]; size_scales: (Ref & { values: { id: string; label: string }[] })[] }>("GET", "/catalog/references");
  const size = (label: string) => refs.size_scales.find((s) => s.name === "Обувь RU")?.values.find((v) => v.label === label)?.id;
  const doc = await call<{ id: string; version: number }>("POST", "/stock/receipts", { doc_date: today(), supplier_doc_no: `Н-${mark}`, supplier_doc_date: today(), lines: [] });
  const d = await call<{ lines: { sku_id: string }[] }>("POST", `/stock/receipts/${doc.id}/products`, {
    version: doc.version,
    name: `Лоферы ${mark}`,
    article: `LF-${mark}`,
    category_id: refs.categories.find((c) => c.name === "Обувь")?.id,
    type_name: "Лоферы",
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
  return { name: `Лоферы ${mark}`, invoice: `Н-${mark}`, receipt: doc.id, place, skus: d.lines.map((l) => l.sku_id), reason: refs.reasons.find((r) => r.operation === "writeoff" && r.name !== "другое")?.id };
}

const share = (page: Page) => page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
const color = (l: Locator) => l.evaluate((el) => getComputedStyle(el).color);

test("534, 537, 538: накладная в шапке; З-1 без цены продажи; акт списания; на бумаге цвета бумаги и в тёмной теме", async ({ page }) => {
  const call = await enter(page);
  const g = await goods(call);
  await go(page, `#/stock/receipts/${g.receipt}`);
  await expect(page.locator(".uk-dh")).toContainText(`накладная № ${g.invoice} от `);

  await dark(page);
  await share(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /Приходный ордер/ }).click();
  const sheet = dialog.locator(".uk-a4").first();
  await expect(sheet).toContainText("Закупочная цена");
  await expect(sheet).not.toContainText("Цена продажи");
  await expect(sheet).not.toContainText("Наценка");
  // Строка даты и накладной — серым бумаги, а не бледным цветом темы.
  const sub = sheet.locator(".uk-a4__sub").first();
  const paper = await sheet.evaluate((el) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = getComputedStyle(el).getPropertyValue("--paper-muted");
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
  expect(await color(sub)).toBe(paper);
  // Этикетки: штрихкод и мелкие строки — чёрным.
  await dialog.getByRole("radio", { name: "Этикетки товаров" }).click();
  const code = dialog.locator(".uk-lbl svg").first();
  await expect(code).toBeVisible();
  // Термопринтер серого не умеет: каждый текст, рамка и штрихи — чистый чёрный.
  const inks = await dialog.locator(".uk-lbl").first().evaluate((el) =>
    [el, ...el.querySelectorAll("*")].flatMap((x) => {
      const c = getComputedStyle(x);
      return [c.color, ...(parseFloat(c.borderBottomWidth) > 0 ? [c.borderBottomColor] : [])];
    }),
  );
  expect([...new Set(inks)]).toEqual(["rgb(0, 0, 0)"]);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  const off = await call<{ id: string }>("POST", "/stock/writeoffs", { doc_date: today(), lines: [{ sku_id: g.skus[0], qty: 1, reason_id: g.reason }] });
  await go(page, `#/stock/writeoffs/${off.id}`);
  await expect(page.getByRole("heading", { name: /списание/i }).first()).toBeVisible();
  await share(page);
  expect(await printHtml(page)).toContain("Акт списания · ");
});

test("536: скидка 150 % — причина у поля", async ({ page }) => {
  await enter(page);
  await go(page, "#/sales/promos");
  await page.getByRole("button", { name: /Новая акция/ }).first().click();
  const panel = page.getByRole("region", { name: "Новая акция" });
  await panel.getByLabel("Название").fill("Проверка предела");
  await panel.getByLabel("Скидка, %").fill("150");
  await panel.getByRole("button", { name: "Запустить акцию" }).click();
  await expect(panel).toContainText("Не больше 100");
});

test("539–543, 547: «На проверке» — отказ до PIN-кода, «Отклонить»; отчёт и место в двух счётах", async ({ page }) => {
  const call = await enter(page);
  const g = await goods(call);
  const step = (id: string, what: string, body: unknown = {}) => call<{ id: string; number: number }>("POST", `/stock/inventories/${id}/${what}`, body);
  const start = () => call<{ id: string; number: number }>("POST", "/stock/inventories", { kind: "partial", confirmation: PIN });
  const count = async (id: string, qty: [number, number]) => {
    await step(id, "place", { location_id: g.place.id });
    for (const i of [0, 1]) await step(id, "add", { sku_id: g.skus[i], qty: qty[i] });
    await step(id, "done");
  };
  const a = await start();
  await count(a.id, [1, 4]);
  await step(a.id, "finish");
  // Сверка: «Пересортица» и подсказка под ней видны целиком.
  await go(page, `#/stock/inventory/${a.id}`);
  const pill = page.getByRole("table", { name: "Расхождения" }).locator(".uk-pill", { hasText: "Пересортица" }).first();
  await expect(pill).toBeVisible();
  expect(await pill.evaluate((el) => {
    const cell = el.closest("td") as HTMLElement;
    return el.getBoundingClientRect().right <= cell.getBoundingClientRect().right - parseFloat(getComputedStyle(cell).paddingRight) + 0.5;
  })).toBe(true);
  await step(a.id, "post", { confirmation: PIN });
  await go(page, "#/stock");
  await go(page, `#/stock/inventory/${a.id}`);
  await expect(page.getByText("Остатки и места не менялись.")).toBeVisible();
  await expect(page.locator(".uk-dh .uk-pill")).toHaveText("На проверке · 1");

  // Счёт идёт: причина и ссылка вместо окна PIN-кода.
  const b = await start();
  await count(b.id, [2, 3]);
  await go(page, `#/stock/inventory/${a.id}`);
  const row = page.getByRole("table", { name: "На проверке" }).locator("tbody tr", { hasText: g.name });
  await expect(row).toHaveCount(1);
  const ok = page.getByRole("button", { name: "Подтвердить выбранные" });
  const no = page.getByRole("button", { name: "Отклонить", exact: true });
  await expect(ok).toBeDisabled();
  await expect(no).toBeDisabled();
  await row.getByRole("checkbox").check();
  await ok.click();
  const wait = page.getByRole("dialog", { name: "Подтвердить сейчас нельзя" });
  await expect(wait.getByRole("button", { name: `Открыть инвентаризацию № ${b.number}` })).toBeVisible();
  await wait.getByRole("button", { name: "Закрыть" }).last().click();

  // Отклонить можно и сейчас: остаток прежний, строки больше нет, в истории — кто и сколько.
  await no.click();
  const ask = page.getByRole("dialog", { name: "Отклонить выбранные?" });
  await ask.getByLabel("PIN-код").fill("4821");
  await ask.getByRole("button", { name: "Отклонить", exact: true }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByText("Строки отклонены, остатки не изменились")).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Расхождения" }).locator("tbody .uk-pill")).toHaveText(["Отклонена", "Отклонена"]);
  const history = await call<{ comment: string | null }[]>("GET", `/stock/documents/${a.id}/history`);
  expect(history[0].comment).toBe("Отклонены строки «На проверке»: 1, остаток не изменён");

  // Место уже посчитано в другой незаконченной инвентаризации — предупреждение при счёте.
  const c = await start();
  await go(page, `#/stock/inventory/${c.id}`);
  const place = page.getByRole("region", { name: "Текущее место" });
  await expect(place.getByText("Отсканируйте метку места")).toBeVisible();
  await scanCode(page, g.place.label_code);
  await expect(place.getByRole("status").filter({ hasText: `Место ${g.place.code} уже посчитано в инвентаризации № ${b.number}` })).toBeVisible();
  for (const id of [c.id, b.id]) await step(id, "cancel", { confirmation: PIN });
});

test("итог закрытой смены ждёт «Готово»: опрос кассы его не убирает, после него — блокировка", async ({ page }) => {
  await enter(page);
  await go(page, "#/pos");
  await page.getByLabel("Наличные в кассе на начало").fill("0");
  await page.getByRole("button", { name: "Открыть смену" }).click();
  await expect(page.getByRole("heading", { name: "Касса", exact: true })).toBeVisible();
  await menuCloseShift(page);
  await page.getByRole("dialog", { name: "Закрытие смены" }).getByLabel("Посчитайте наличные в кассе").fill("0");
  const done = await finishShift(page);
  // Касса перечитывает смену каждые 15 секунд.
  const poll = await page.waitForResponse((r) => r.url().endsWith("/pos/state") && r.request().method() === "GET", { timeout: 20_000 });
  expect(((await poll.json()) as { shift: unknown }).shift).toBeNull();
  await page.waitForTimeout(500);
  await expect(done).toBeVisible();
  await leaveShift(page);
});
