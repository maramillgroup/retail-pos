import { expect, test, type Page } from "@playwright/test";
import { call, type Json } from "./demo-writeoffs";
import { pick, printHtml, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Большой документ печатается целиком: просмотр — всеми страницами A4, на бумаге столько же (замечания 02.01.2027, ADR-0148). */
const seed = readSeed();
const PRODUCTS = 120;
const SIZES = ["35", "36", "37", "38", "39", "40"];
const LINES = PRODUCTS * SIZES.length;

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

/** Приёмка на 720 строк — выдуманные товары; остаётся черновиком и в конце удаляется. */
async function bigReceipt(page: Page, session: string): Promise<{ id: string; number: number }> {
  const req = page.request;
  const refs = await call(req, "GET", "/catalog/references", { session });
  const shoes = (refs.categories as Json[]).find((c) => c.name === "Обувь")?.id as string;
  const scale = (refs.size_scales as Json[]).find((s) => s.name === "Обувь RU") as Json;
  const size = (label: string) => (scale.values as Json[]).find((v) => v.label === label)?.id as string;
  let doc = await call(req, "POST", "/stock/receipts", { session }, { doc_date: new Date().toISOString().slice(0, 10), supplier_id: null, lines: [] });
  const id = doc.id as string;
  for (let i = 0; i < PRODUCTS; i++) {
    doc = await call(req, "POST", `/stock/receipts/${id}/products`, { session }, {
      version: doc.version,
      name: i % 7 === 0 ? `Ботильоны замшевые на устойчивом каблуке, тёмно-коричневые ${i}` : `Ботинки кожа, чёрные ${i}`,
      article: `P-${Date.now() % 1_000_000}-${String(i).padStart(3, "0")}`,
      category_id: shoes,
      type_name: "Ботинки",
      gender: "female",
      season: "winter",
      color: null,
      material: null,
      brand: null,
      country: null,
      description: null,
      attributes: [],
      photo_file_ids: [],
      unit_cost: 1_400_000,
      sale_price: 2_950_000,
      location_id: null,
      sizes: SIZES.map((l) => ({ size_value_id: size(l), qty: 1, factory_barcode: null, ntin: null, gtin: null })),
    });
  }
  return { id, number: doc.number as number };
}

/** Что ушло на печать — настоящим PDF: сколько в нём страниц. */
async function pdfPages(page: Page, html: string, landscape = false): Promise<number> {
  const tmp = await page.context().newPage();
  const css = await page.evaluate(() => [...document.styleSheets].flatMap((s) => [...s.cssRules].map((r) => r.cssText)).join("\n"));
  const url = `${new URL(page.url()).origin}/__print-pdf`;
  await tmp.route(url, (r) => r.fulfill({ contentType: "text/html; charset=utf-8", body: `<html><head><style>${css}</style></head><body>${html}</body></html>` }));
  await tmp.goto(url);
  await tmp.evaluate(() => document.fonts.ready);
  const pdf = await tmp.pdf({ format: "A4", landscape, printBackground: true, margin: { top: "20mm", right: "20mm", bottom: "20mm", left: "20mm" }, path: process.env.PRINT_PDF });
  await tmp.close();
  return (pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;
}

const rowsIn = (page: Page, html: string) => page.evaluate((h) => new DOMParser().parseFromString(h, "text/html").querySelectorAll(".uk-a4 tbody tr:not(.uk-a4__total)").length, html);

test("большая приёмка: все страницы в просмотре и на печати, приходный ордер, список — короткой строкой", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  const device = (await page.evaluate(() => window.localStorage.getItem("retail.device_token"))) as string;
  const session = (await call(page.request, "POST", "/auth/login/badge", { device }, { code: seed.users["Дарья"].badge })).session_token as string;
  const doc = await bigReceipt(page, session);
  const dialog = page.getByRole("dialog");
  const sheets = dialog.locator(".uk-a4-view");
  const rows = dialog.locator(".uk-a4 tbody tr:not(.uk-a4__total)");
  try {
    for (const form of [/^Приёмка$/, "Приходный ордер (З-1)"]) {
      await go(page, `#/stock/receipts/${doc.id}`);
      await page.getByRole("button", { name: /^Поделиться/ }).first().click();
      await dialog.getByRole("radio", { name: form }).check();
      await expect(rows).toHaveCount(LINES);
      const count = await sheets.count();
      expect(count).toBeGreaterThan(10);
      await expect(dialog).toContainText(`Предварительный просмотр · страниц: ${count}`);
      // Каждая страница — со своей шапкой таблицы и номером; строки не выходят за низ листа.
      await expect(dialog.locator(".uk-a4 thead")).toHaveCount(count);
      await expect(sheets.last()).toContainText(`Страница ${count} из ${count}`);
      const cut = await sheets.evaluateAll((els) => els.filter((e) => {
            const low = e.getBoundingClientRect().bottom;
            return [...e.querySelectorAll("tr, .uk-a4__foot")].some((x) => x.getBoundingClientRect().bottom > low);
          }).length);
      expect(cut, "обрезанные страницы").toBe(0);
      if (process.env.PRINT_SHOT) await page.screenshot({ path: `${process.env.PRINT_SHOT}-${form === "Приходный ордер (З-1)" ? "z1" : "form"}.png` });
      // «История изменений» — ещё листами, с общей нумерацией.
      await dialog.getByRole("checkbox", { name: "История изменений" }).check();
      await expect.poll(() => sheets.count()).toBeGreaterThan(count);
      await dialog.getByRole("checkbox", { name: "История изменений" }).uncheck();
      await expect(sheets).toHaveCount(count);
      const html = await printHtml(page);
      expect(await rowsIn(page, html)).toBe(LINES);
      expect(await pdfPages(page, html, (await page.evaluate((h) => h.includes("uk-a4--land"), html)) as boolean)).toBe(count);
    }

    // Список: у приёмки на 120 товаров — одна короткая строка, лист один.
    await go(page, "#/stock/receipts");
    await expect(page.getByRole("table").locator("tbody tr").first()).toBeVisible();
    await page.getByRole("button", { name: /^Поделиться/ }).first().click();
    const line = rows.filter({ hasText: `и ещё ${PRODUCTS - 1}` });
    expect((await line.first().boundingBox())?.height ?? 999).toBeLessThan(60);
    await dialog.getByRole("radio", { name: "Сохранить" }).click();
    await dialog.getByRole("radio", { name: "Excel" }).click();
    await expect(dialog.locator(".uk-xl")).toContainText(`и ещё ${PRODUCTS - 1}`);
    await page.keyboard.press("Escape");
  } finally {
    await call(page.request, "POST", `/stock/receipts/${doc.id}/delete`, { session }, {});
  }
});

test("этикетки: в просмотре — все, а не первые двенадцать", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  await go(page, "#/stock/receipts");
  await page.getByRole("row").filter({ hasText: "Проведена" }).first().locator("a.uk-rowlink").click();
  await page.getByRole("button", { name: /^Поделиться/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "Этикетки товаров" }).check();
  const qty = dialog.getByRole("group", { name: "Количество по размерам" }).getByRole("textbox").first();
  await qty.fill("70");
  await qty.press("Tab");
  const total = Number(/К печати: (\d+)/.exec((await dialog.innerText()).replace(/\s/g, " "))?.[1]);
  expect(total).toBeGreaterThanOrEqual(70);
  const labels = dialog.locator(".uk-sh__prev .uk-lbl");
  await expect
    .poll(async () => {
      await dialog.locator(".uk-sh__prev").evaluate((e) => e.scrollTo(0, e.scrollHeight));
      return labels.count();
    })
    .toBe(total);
  await page.keyboard.press("Escape");
});
