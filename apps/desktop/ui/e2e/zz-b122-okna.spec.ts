import { expect, test, type Page } from "@playwright/test";
import { apiAs, docMenu, pick, receiveShoe, resetViews, scale, typePin, wholly } from "./helpers";
import { readSeed } from "./seed";

/** Замечания к b1.21 (проверка на Mac и Windows 28.12.2026): 1026, 1027, 1051. Проверки действиями (ADR-0030). */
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

/** Окна, в которых список причин не помещается ни вниз, ни вверх целиком; последнее — самое маленькое окно программы. */
const LOW = [
  [1366, 768, false],
  [1366, 697, false],
  [1366, 697, true],
  [1107, 618, false],
  [640, 560, false],
] as const;

test("1026: список причин в невысоком окне виден целиком, причина выбирается мышью", async ({ page }) => {
  const call = await enter(page);
  const article = `OK-${Date.now() % 1_000_000}`;
  await receiveShoe(call, "Слипоны проверочные", "37", article);
  const [product] = await call<{ skus: { sku_id: string }[] }[]>("GET", `/stock/products?q=${article}`);
  const { order } = await call<{ order: { id: string } }>("POST", "/sales/orders", {
    id: crypto.randomUUID(),
    channel: "phone",
    contact_name: "Айжан",
    contact_phone: "+77015551826",
    delivery: "pickup",
    address: null,
    comment: null,
    paid: false,
    lines: [{ sku_id: product.skus[0].sku_id, qty: 1 }],
    version: null,
  });
  await go(page, `#/sales/orders/${order.id}`);
  await docMenu(page, "Отменить заказ");
  const ask = page.getByRole("dialog", { name: /^Отменить заказ / });
  const reason = ask.getByRole("button", { name: "Причина" });
  const list = ask.getByRole("listbox", { name: "Причина" });
  for (const [width, height, big] of LOW) {
    await page.setViewportSize({ width, height });
    await scale(page, big);
    await reason.click();
    // Рамка списка — внутри окна, и ничто её не закрывает.
    await wholly(list);
    const frame = await list.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [r.top >= 0, r.bottom <= window.innerHeight, r.height > 100];
    });
    expect(frame, `${width}×${height}`).toEqual([true, true, true]);
    for (const o of await list.getByRole("option").all()) {
      await o.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
      await wholly(o);
    }
    await reason.click();
    await expect(list).toHaveCount(0);
  }
  await scale(page, false);
  await page.setViewportSize({ width: 1366, height: 768 });
  await reason.click();
  await list.getByRole("option", { name: "Не забрал вовремя" }).click();
  await expect(reason).toHaveText("Не забрал вовремя");
  await ask.getByRole("button", { name: "Отменить заказ" }).click();
  await expect(page.getByText(/Причина: не забрал вовремя/i)).toBeVisible();
});

test("1051: открытие смены — сотрудника не закрывают наличные и кнопка", async ({ page }) => {
  // Смены, открытые на других компьютерах, занимают строки над сотрудником.
  let others = 0;
  await page.route("**/api/v1/pos/state", async (route) => {
    const answer = await route.fetch();
    const state = (await answer.json()) as Record<string, unknown>;
    state.elsewhere = Array.from({ length: others }, (_, i) => ({
      shift: { id: crypto.randomUUID(), number: 5_000_001 + i, opened_at: "2026-12-28T04:00:00Z", opened_by: "Дарья С.", status: "open", cash_start: 0, cash_now: 100_000, sales_count: 1, sales_total: 0, returns_total: 0 },
      device_id: crypto.randomUUID(),
      computer: "iPhone",
      staff: ["Дарья С."],
      seen_at: null,
      online: true,
    }));
    state.cash_suggested = 5_000_000;
    await route.fulfill({ response: answer, json: state });
  });
  await enter(page);
  const open = page.getByRole("dialog", { name: "Открытие смены" });
  for (const [width, height, big, n] of [
    [1389, 868, false, 2],
    [1389, 780, false, 1],
    [1389, 868, true, 2],
    [1366, 768, false, 2],
    [1366, 697, false, 1],
  ] as const) {
    others = n;
    await page.setViewportSize({ width, height });
    await go(page, "#/home");
    await expect(open).toHaveCount(0);
    await scale(page, big);
    await go(page, "#/pos");
    await expect(open.getByRole("button", { name: "Продолжить здесь" })).toHaveCount(n);
    await wholly(open.locator(".uk-rmk__staff", { hasText: "откроет смену" }));
    await wholly(open.getByLabel("Наличные в кассе на начало"));
    await wholly(open.getByRole("button", { name: "Открыть смену" }));
  }
});

test("1027: «Расходы» — наличные смены, открытой на другом компьютере, с её номером", async ({ page }) => {
  await page.route("**/api/v1/money/expenses*", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...((await answer.json()) as object), cash_now: 4_500_000, cash_shift: 5_000_001 } });
  });
  await enter(page);
  await go(page, "#/money/expenses");
  await expect(page.getByText("Смена № 5‑1")).toBeVisible();
  await expect(page.getByText(/^45\s000/)).toBeVisible();
  await expect(page.getByText("Смена закрыта")).toHaveCount(0);
});
