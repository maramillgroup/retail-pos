import { expect, test, type Page } from "@playwright/test";
import { apiAs, closeShift, openLabels, openSetting, pick, receiveShoe, resetViews, scale, scanCode, typePin, wholly } from "./helpers";
import { readSeed } from "./seed";

/** Замечания к b1.19 (проверка на Windows 26.12.2026): 814–822. Проверки действиями (ADR-0030); товар — свой. */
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

test("814, 820: медленный компьютер — холст остаётся точка в точку экрана", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  const kinds = ["stroke", "firework", "lace", "ribbon", "flight", "flower", "neon", "curtain", "box", "pulse", "medal"];
  for (const kind of kinds) {
    const got = await page.evaluate((k) => {
      interface Scene {
        draw: (time: number, gap?: number) => void;
      }
      const scenes = (window as unknown as { retailScenes: { make: (cv: HTMLCanvasElement, kind: string, o: object, length: number) => Scene } }).retailScenes;
      const box = document.createElement("div");
      box.className = "boot";
      const cv = document.createElement("canvas");
      cv.className = "boot__scene";
      box.append(cv);
      document.body.append(box);
      const scene = scenes.make(cv, k, { name: "Магазин", logo: null, font: { family: "Inter", weight: 800 } }, 3);
      const before = cv.width;
      // Кадры по 100 мс: компьютер не успевает.
      for (let i = 0; i <= 33; i++) scene.draw(i / 10, 100);
      const after = cv.width;
      box.remove();
      return { before, after };
    }, kind);
    expect(got, kind).toEqual({ before: 1366, after: 1366 });
  }
});

test("815: узкое окно — меню закрывается сразу после выбора раздела, мышь на месте", async ({ page }) => {
  await enter(page);
  await page.setViewportSize({ width: 656, height: 700 });
  await scale(page, true);
  const menu = page.getByRole("navigation", { name: "Главное меню" });
  const right = () => menu.evaluate((el) => Math.round(el.getBoundingClientRect().right));
  const choose = async (name: string) => {
    await page.locator("[data-menu-toggle]").click();
    await expect.poll(right).toBeGreaterThan(200);
    await menu.getByRole("link", { name, exact: true }).click();
    await expect.poll(right).toBeLessThanOrEqual(0);
    // И не выезжает снова.
    await page.waitForTimeout(700);
    expect(await right()).toBeLessThanOrEqual(0);
  };
  await choose("Склад");
  // Раздел уже открыт: адрес не меняется, меню закрывается так же.
  await choose("Склад");
});

test("816: узкое окно — в табеле сегодняшнее число не закрыто стрелкой", async ({ page }) => {
  await enter(page);
  await page.setViewportSize({ width: 656, height: 700 });
  await scale(page, true);
  await go(page, "#/staff/timesheet");
  const day = String(Number(new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Almaty" }).slice(8)));
  await wholly(page.getByRole("table", { name: "Табель", exact: true }).getByRole("columnheader", { name: day, exact: true }));
});

test("818: переоценка — позиции без полосы прокрутки, если не хватает нескольких точек", async ({ page }) => {
  const call = await enter(page);
  const article = `ZP-${Date.now() % 1_000_000}`;
  await receiveShoe(call, `Балетки ${article}`, "38", article);
  const [found] = await call<{ skus: { sku_id: string }[] }[]>("GET", `/stock/products?q=${encodeURIComponent(article)}`);
  const doc = await call<{ id: string }>("POST", "/stock/revaluations", { doc_date: new Date().toLocaleDateString("sv-SE"), lines: [{ sku_id: found.skus[0].sku_id, qty: 3, new_price: 666_700 }] });
  await go(page, `#/stock/revaluations/${doc.id}`);
  const wrap = page.locator(".uk-table-wrap", { has: page.getByRole("table", { name: "Позиции документа", exact: true }) });
  await expect(wrap).toBeVisible();
  for (const width of [1366, 1440, 1280, 1200, 1100]) {
    await page.setViewportSize({ width, height: 768 });
    await expect.poll(() => wrap.evaluate((el) => el.scrollWidth - el.clientWidth), `ширина ${width}`).toBe(0);
  }
  await call("POST", `/stock/revaluations/${doc.id}/delete`);
});

test("819: открытие смены в невысоком окне — видны сумма размена, «Начать работу» и «Открыть смену»", async ({ page }) => {
  const call = await enter(page);
  // После закрытой смены под суммой есть ещё строка «размен прошлой смены».
  await call("POST", "/pos/shifts/open", { cash_start: 500_000 });
  await go(page, "#/pos");
  await closeShift(page);
  await go(page, "#/pos");
  const open = page.getByRole("dialog", { name: "Открытие смены" });
  await expect(open).toBeVisible();
  for (const [width, height] of [[1107, 618], [1093, 582], [1366, 768]]) {
    await page.setViewportSize({ width, height });
    await wholly(open.getByLabel("Наличные в кассе на начало"));
    await wholly(open.getByRole("button", { name: "Начать работу" }));
    await wholly(open.getByRole("button", { name: "Открыть смену" }));
  }
});

test("821, 1024: код или метка места — товары с этого места в списке товаров и новом заказе, на кассе — «это метка места»", async ({ page }) => {
  const call = await enter(page);
  const mark = String(Date.now() % 1_000_000);
  type Zone = { id: string; locations?: { rack: number }[] };
  const zone = (await call<Zone[]>("GET", "/catalog/locations"))[0] ?? (await call<Zone>("POST", "/catalog/locations/zones", { letter: "A", name: "Торговый зал" }));
  const rack = Math.max(0, ...(zone.locations ?? []).map((l) => l.rack)) + 1;
  const place = await call<{ id: string; code: string }>("POST", "/catalog/locations", { zone_id: zone.id, rack, shelf: null, description: null });
  const mine = `Мюли ${mark}`;
  await receiveShoe(call, mine, "38", `ZM-${mark}`, place.id);
  await receiveShoe(call, `Слипоны ${mark}`, "38", `ZS-${mark}`);

  // Набрано с меткой, затем скан вне поля.
  await go(page, "#/stock/products");
  const table = page.getByRole("table", { name: "Товары", exact: true });
  const search = page.getByRole("main").getByPlaceholder(/^Поиск/);
  const only = async () => {
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(table.locator("tbody tr")).toContainText(mine);
  };
  await search.fill(`L${place.code}`);
  await only();
  await search.fill("");
  await expect(table.locator("tbody tr")).not.toHaveCount(1);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await scanCode(page, `L${place.code}`);
  await expect(search).toHaveValue(place.code);
  await only();
  await search.fill("");

  await go(page, "#/sales/orders");
  await page.getByRole("button", { name: "Новый заказ" }).first().click();
  await page.getByRole("combobox", { name: "Найдите товар" }).fill(`L${place.code}`);
  const found = page.getByRole("listbox", { name: "Найденные товары" });
  await expect(found.getByRole("option")).toHaveCount(1);
  await expect(found).toContainText(mine);
  await page.keyboard.press("Escape");

  await call("POST", "/pos/shifts/open", { cash_start: 0 });
  await go(page, "#/home");
  await go(page, "#/pos");
  await expect(page.getByLabel("Сканер или поиск товара")).toBeFocused();
  // Касса: место хранения — не товар, ни сканом, ни набором.
  const till = page.getByLabel("Сканер или поиск товара");
  const says = page.getByText(`L${place.code} — это метка места хранения, а не штрихкод товара`);
  const goods = page.getByRole("button", { name: new RegExp(`^${mine}`) });
  await scanCode(page, `L${place.code}`);
  await expect(says).toBeVisible();
  await expect(goods).toHaveCount(0);
  await till.fill(`L${place.code}`);
  await expect(says).toBeVisible();
  await till.fill(place.code);
  await expect(page.getByRole("status", { name: "Ничего не найдено" })).toBeVisible();
  await expect(goods).toHaveCount(0);
  await till.fill(mine);
  await expect(goods).toHaveCount(1);
  await page.keyboard.press("Escape");
  await closeShift(page);
});

test("822: «Сдвиг этикетки» действует в окне приложения — и на товаре, и на метке места", async ({ page }) => {
  // Окно приложения строже браузера: Tauri дописывает в CSP ключ для <style> из index.html, и `'unsafe-inline'`
  // перестаёт действовать — теги <style>, созданные программой, не работают.
  const call = await enter(page);
  await page.evaluate(() => {
    const m = document.createElement("meta");
    m.httpEquiv = "Content-Security-Policy";
    m.content = "style-src 'self' 'unsafe-inline' 'nonce-tauri'";
    document.head.append(m);
  });
  expect(
    await page.evaluate(() => {
      const s = document.createElement("style");
      s.textContent = "body { --probe: 1; }";
      document.head.append(s);
      return getComputedStyle(document.body).getPropertyValue("--probe");
    }),
    "политика — как в приложении",
  ).toBe("");
  const article = `ZL-${Date.now() % 1_000_000}`;
  await receiveShoe(call, `Лоферы ${article}`, "38", article);
  const [{ product_id }] = await call<{ product_id: string }[]>("GET", `/stock/products?q=${article}`);

  /** Поля слева и справа внутри этикетки в минуту печати, мм. */
  const printed = async (label: string) => {
    await page.evaluate((sel) => {
      const w = window as unknown as { __pads: number[] | null };
      w.__pads = null;
      window.print = () => {
        const s = getComputedStyle(document.querySelector(`.uk-print-area ${sel}`) as HTMLElement);
        w.__pads = [s.paddingLeft, s.paddingRight].map((v) => (parseFloat(v) * 25.4) / 96);
      };
    }, label);
    await page.getByRole("dialog").getByRole("button", { name: "Печать", exact: true }).click();
    const pads = () => page.evaluate(() => (window as unknown as { __pads: number[] | null }).__pads);
    await expect.poll(pads).not.toBeNull();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    return (await pads()) as number[];
  };
  const goods = async () => {
    await go(page, `#/stock/products/${product_id}`);
    await openLabels(page);
    return printed(".uk-lbl");
  };
  const shift = async (to: string) => {
    await go(page, "#/settings/print");
    const row = await openSetting(page, "Сдвиг этикетки", "Принтер этикеток");
    await pick(row, "Сдвиг этикетки", to);
    await expect(row).toContainText(to);
  };
  const [left, right] = await goods();
  await shift("Вправо на 2 мм");
  const moved = await goods();
  expect(moved[0] - left).toBeCloseTo(2, 1);
  expect(right - moved[1]).toBeCloseTo(2, 1);
  await go(page, "#/stock/places");
  await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
  await page.getByRole("dialog").getByRole("radio", { name: "Метки мест хранения" }).check();
  const place = await printed(".uk-place-lbl");
  expect(place[0] - place[1]).toBeCloseTo(4, 1);
  await shift("Влево на 1 мм");
  const back = await goods();
  expect(left - back[0]).toBeCloseTo(1, 1);
});
