import { expect, test, type Page } from "@playwright/test";
import { apiAs, closeShift, pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * «Продажи › Заказы онлайн» (ADR-0072): оформить заказ → товар отложен → собрать → выдать чеком в кассе; второй заказ —
 * изменить и отменить с причиной. Отложенного после сценария не остаётся: другим сценариям нужен свободный товар.
 */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

const money = (text: string) => Number(text.replace(/[^\d,]/g, "").replace(",", "."));

type Found = { name: string; skus: { sku_id: string; size_label: string | null; qty: number; reserved: number }[] };

test("заказ онлайн: оформить, собрать, выдать чеком; второй — изменить и отменить", async ({ page }) => {
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const found = await call<Found[]>("GET", "/stock/products?q=" + encodeURIComponent("сапоги"));
  const product = found.find((p) => p.skus.some((s) => s.qty - s.reserved >= 2));
  if (!product) throw new Error("в демо-данных нет сапог с двумя свободными парами одного размера");
  const sku = product.skus.find((s) => s.qty - s.reserved >= 2)!;
  const free = async () => {
    const list = await call<Found[]>("GET", "/stock/products?q=" + encodeURIComponent("сапоги"));
    const s = list.flatMap((p) => p.skus).find((x) => x.sku_id === sku.sku_id);
    return (s?.qty ?? 0) - (s?.reserved ?? 0);
  };
  const before = await free();

  const addGoods = async (panel: ReturnType<Page["getByRole"]>) => {
    await panel.getByLabel("Найти товар").fill(product.name);
    await page.getByRole("button", { name: `${product.name}, размер ${sku.size_label}`, exact: true }).first().click();
    await expect(panel.getByRole("list", { name: "Товар в заказе" }).getByRole("listitem")).toHaveCount(1);
  };

  await go(page, "#/sales");
  await page.getByRole("link", { name: "Заказы онлайн" }).first().click();
  await expect(page.getByText("Заказов пока нет")).toBeVisible();
  await page.getByRole("button", { name: /Новый заказ/ }).first().click();
  const panel = page.getByRole("dialog", { name: "Новый заказ" });

  // Пустая форма — ошибки у полей, заказ не создаётся.
  await panel.getByRole("button", { name: "Оформить заказ" }).click();
  await expect(panel).toContainText("Добавьте товар");
  await expect(panel).toContainText("Введите имя покупателя");
  await addGoods(panel);
  await panel.getByLabel(/^Имя/).fill("Айжан");
  await panel.getByLabel(/^Телефон/).fill("8 701 555 10 20");
  await pick(panel, "Канал", "Instagram");
  await panel.getByRole("button", { name: "Оформить заказ" }).click();
  const head = page.locator(".uk-dh");
  await expect(head).toContainText("Новый");
  expect(await free()).toBe(before - 1);

  // Сборка: галочка в строке, затем «Готов к выдаче» и касса.
  await page.getByRole("button", { name: "Начать сборку" }).click();
  await expect(head).toContainText("Собирается");
  await expect(page.getByRole("button", { name: "Готов к выдаче" })).toBeDisabled();
  await page.getByRole("checkbox", { name: /^Собрано: / }).click();
  await page.getByRole("button", { name: "Готов к выдаче" }).click();
  const issue = page.getByRole("link", { name: "Выдать в кассе" });
  await expect(issue).toBeVisible();
  const card = page.url().split("#")[1];
  await issue.click();

  const open = page.getByRole("button", { name: "Открыть смену" });
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  await expect(open.or(sale)).toBeVisible();
  if (await open.isVisible()) {
    await page.getByLabel("Наличные в кассе на начало").fill("10000");
    await open.click();
  }
  await expect(page.getByRole("table", { name: "Чек" }).locator("tbody tr")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Убрать заказ из чека" })).toBeVisible();
  const total = page.getByRole("status", { name: /^Итого: / });
  await expect.poll(async () => money(((await total.getAttribute("aria-label")) ?? "").replace("Итого:", ""))).toBeGreaterThan(0);
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  // Отложенный для этого заказа товар продаётся без вопроса «Нет на складе».
  await page.getByRole("dialog", { name: /^Оплата картой · / }).getByRole("button", { name: "Провести оплату" }).click();
  await page.getByRole("button", { name: "Готово" }).click();
  // Следующий чек — уже без заказа.
  await expect(page.getByRole("button", { name: "Убрать заказ из чека" })).toHaveCount(0);

  await go(page, `#${card}`);
  await expect(head).toContainText("Выдан");
  await expect(page.getByRole("table", { name: "История заказа" })).toContainText("Заказ выдан");
  expect(await free()).toBe(before - 1);

  // Второй заказ: изменить имя, отменить с причиной — товар снова свободен.
  await go(page, "#/sales/orders");
  await page.getByRole("button", { name: /Новый заказ/ }).first().click();
  await addGoods(panel);
  await panel.getByLabel(/^Имя/).fill("Дана");
  await panel.getByLabel(/^Телефон/).fill("8 701 555 10 21");
  await panel.getByRole("button", { name: "Оформить заказ" }).click();
  await expect(head).toContainText("Новый");
  await page.getByRole("button", { name: "Изменить", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Изменить заказ" });
  await edit.getByLabel(/^Имя/).fill("Дана Н.");
  await edit.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Дана Н.").first()).toBeVisible();
  const cancel = page.getByRole("button", { name: "Отменить заказ" });
  if (!(await cancel.isVisible())) await page.getByRole("button", { name: /^(Ещё|Действия)/ }).first().click();
  await page.getByRole("button", { name: "Отменить заказ" }).or(page.getByRole("menuitem", { name: "Отменить заказ" })).first().click();
  const ask = page.getByRole("dialog", { name: /^Отменить заказ / });
  await pick(ask, "Причина", "покупатель передумал");
  await ask.getByRole("button", { name: "Отменить заказ" }).click();
  await expect(head).toContainText("Отменён");
  await expect(page.getByText("Причина: покупатель передумал")).toBeVisible();
  expect(await free()).toBe(before - 1);

  await page.setViewportSize({ width: 640, height: 900 });
  await go(page, "#/sales/orders");
  await expect(page.getByRole("heading", { name: "Заказы онлайн" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await page.setViewportSize({ width: 1440, height: 900 });
  await closeShift(page);
});
