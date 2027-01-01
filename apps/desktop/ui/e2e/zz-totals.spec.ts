import { expect, test, type Page } from "@playwright/test";
import { apiAs, pick, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * «Главная» и «Аналитика» (ADR-0071): продажа видна сразу и одинаково на «Главной», в «Аналитике» и в «Прибыли»;
 * фильтры, вкладки, печать; продавцу — свои продажи и без «Аналитики». Проверки действиями, без снимков (ADR-0030).
 */
const seed = readSeed();

async function register(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
}

async function enter(page: Page, who: string, pin: string) {
  await pick(page, "Сотрудник", who);
  await typePin(page, pin);
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

/** «184 500 ₸» → тиын. */
const tiyn = (text: string) => Math.round(Number(text.replace(/[^\d,−]/g, "").replace("−", "-").replace(",", ".")) * 100);
/** Плашка показателя по её подписи. */
const card = (page: Page, group: string, label: string) => page.getByRole("group", { name: group }).locator(".uk-kpi").filter({ has: page.getByText(label, { exact: true }) }).locator("b");

/** Свой товар теста: приёмка двух пар по 12 000 ₸, цена 24 000 ₸. */
async function newProduct(api: Awaited<ReturnType<typeof apiAs>>) {
  const name = `Ботинки итоги ${Date.now() % 1_000_000}`;
  const price = 2_400_000;
  const refs = await api<{ categories: { id: string; name: string }[]; size_scales: { name: string; values: { id: string; label: string }[] }[] }>("GET", "/catalog/references");
  const size = refs.size_scales.find((s) => s.name === "Обувь RU")?.values.find((v) => v.label === "38");
  const doc = await api<{ id: string; version: number }>("POST", "/stock/receipts", { doc_date: await api<{ span: { to: string } }>("GET", "/home").then((h) => h.span.to), lines: [] });
  const d = await api<{ lines: { sku_id: string }[] }>("POST", `/stock/receipts/${doc.id}/products`, {
    version: doc.version,
    name,
    article: `ИТ-${Date.now() % 1_000_000}`,
    category_id: refs.categories.find((c) => c.name === "Обувь")?.id,
    type_name: "Ботинки",
    gender: "female",
    season: "all",
    unit_cost: 1_200_000,
    sale_price: price,
    sizes: [{ size_value_id: size?.id, qty: 2 }],
  });
  await api("POST", `/stock/receipts/${doc.id}/post`, { confirmation: { by: "pin", pin: "4821" } });
  return { name, price, sku: d.lines[0].sku_id };
}

test("продажа — на «Главной», в «Аналитике» и в «Прибыли» одной суммой; вкладки, фильтры, печать", async ({ page }) => {
  await register(page);
  await resetViews(page, seed.users["Дарья"].badge);
  const api = await apiAs(page, seed.users["Дарья"].badge);
  await api("POST", "/pos/shifts/open", { cash_start: 1_000_000 });
  try {
    const item = await newProduct(api);
    await api("POST", "/pos/checks", {
      id: crypto.randomUUID(),
      lines: [{ sku_id: item.sku, qty: 1, discount: 0 }],
      payments: [{ method: "cash", amount: item.price, cash_given: item.price }],
    });

    await enter(page, "Дарья С. — Владелец", "4821");
    // Главная: блоки владельца; событие ведёт в чек.
    await expect(page.getByRole("list", { name: "Последние события" }).getByRole("link", { name: /Продажа · чек №/ }).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Сейчас в магазине" })).toContainText("открыта с");
    await expect(page.getByRole("table", { name: "Лидеры продаж за сегодня" })).toContainText(item.name);
    await expect(page.getByRole("list", { name: "Выручка по часам" })).toBeVisible();
    await page.getByRole("radio", { name: "Месяц" }).click();
    // 1-го числа в месяце один день — график остаётся по часам.
    await expect(page.getByRole("radio", { name: "Месяц" })).toBeChecked();
    await expect(page.getByRole("list", { name: new Date().getDate() === 1 ? "Выручка по часам" : "Выручка по дням" })).toBeVisible();
    const revenue = tiyn(await card(page, "Показатели", "Выручка").innerText());
    const gross = tiyn(await card(page, "Показатели", "Валовая прибыль").innerText());
    expect(revenue).toBeGreaterThanOrEqual(item.price);

    // Те же суммы — в «Прибыли» и в «Аналитике».
    const month = (await api<{ total: { revenue: number; gross: number } }>("GET", "/money/profit?compare=none")).total;
    expect([revenue, gross]).toEqual([month.revenue, month.gross]);
    await page.getByRole("link", { name: "Аналитика ›" }).click();
    await expect(card(page, "Показатели", "Выручка")).toBeVisible();
    expect(tiyn(await card(page, "Показатели", "Выручка").innerText())).toBe(revenue);
    expect(tiyn(await card(page, "Показатели", "Валовая прибыль").innerText())).toBe(gross);

    const tabs = page.getByRole("navigation", { name: "Отчёты" });
    await tabs.getByRole("link", { name: "Товары" }).click();
    const abc = page.getByRole("table", { name: "Товары: вклад в прибыль (ABC)" });
    await expect(abc).toContainText(item.name);
    await tabs.getByRole("link", { name: "Склад" }).click();
    await expect(card(page, "Показатели", "В закупочных ценах")).toBeVisible();
    await expect(page.getByRole("list", { name: "Стоимость товара по сроку хранения" })).toContainText("больше 90 дней");
    await tabs.getByRole("link", { name: "Размеры" }).click();
    await expect(page.getByRole("region", { name: "Размеры заканчиваются" })).toBeVisible();
    await tabs.getByRole("link", { name: "Продавцы" }).click();
    await expect(page.getByRole("table", { name: "Продавцы" })).toContainText("Дарья");

    // Фильтры — одни на все вкладки и остаются при переходе.
    await page.getByRole("button", { name: "Фильтры" }).click();
    await pick(page, "Период", "Свой период");
    await expect(page.getByLabel("Период с")).not.toHaveValue("");
    await pick(page, "Канал", "Сайт");
    await pick(page, "Сравнить с", "Без сравнения");
    await page.getByRole("button", { name: "Показать", exact: true }).click();
    await tabs.getByRole("link", { name: "Обзор" }).click();
    await expect(page.getByRole("button", { name: "Убрать фильтр «Канал: Сайт»" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Убрать фильтр «Без сравнения»" })).toBeVisible();
    await expect(card(page, "Показатели", "Продано")).toHaveText("0");

    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    const print = page.getByRole("dialog");
    await expect(print.getByRole("radio", { name: "По категориям" })).toHaveCount(0);
    await expect(print.getByRole("radio", { name: /^Показатели/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(print).toHaveCount(0);
  } finally {
    const report = await api<{ cash_expected: number }>("GET", "/pos/shifts/current/report");
    await api("POST", "/pos/shifts/current/close", { cash_counted: report.cash_expected, cash_next: 0 });
    await resetViews(page, seed.users["Дарья"].badge);
  }
});

test("продавец: свои продажи, без прибыли, наличных и «Аналитики»", async ({ page }) => {
  await register(page);
  await enter(page, "Татьяна — Продавец", "5937");
  await go(page, "#/home");
  await expect(page.getByRole("group", { name: "Мои продажи" })).toContainText("Моя выручка");
  await expect(page.getByRole("region", { name: "Сейчас в магазине" })).toBeVisible();
  for (const text of ["Валовая прибыль", "Наличные в кассе", "Лидеры продаж за сегодня", "Последние события"]) await expect(page.getByText(text)).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Аналитика" })).toHaveCount(0);
});
