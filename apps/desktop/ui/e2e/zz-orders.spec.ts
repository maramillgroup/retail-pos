import { expect, test, type Page } from "@playwright/test";
import { apiAs, closeShift, docMenu, pick, typePin } from "./helpers";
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

type Found = { skus: { qty: number; reserved: number }[] };
type Refs = { categories: { id: string; name: string }[]; size_scales: { name: string; values: { id: string; label: string }[] }[] };
const NAME = "Лоферы для заказа";
const SIZE = "37";

/** Свой товар на складе: сценарий не зависит от остатков, которые оставили другие. */
async function receive(call: Awaited<ReturnType<typeof apiAs>>) {
  const refs = await call<Refs>("GET", "/catalog/references");
  const size = refs.size_scales.find((s) => s.name === "Обувь RU")?.values.find((v) => v.label === SIZE)?.id;
  const { id, version } = await call<{ id: string; version: number }>("POST", "/stock/receipts", { doc_date: new Date().toLocaleDateString("sv-SE"), supplier_id: null, lines: [] });
  await call("POST", `/stock/receipts/${id}/products`, {
    version,
    name: NAME,
    article: "ZK-72",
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
    sizes: [{ size_value_id: size, qty: 3, factory_barcode: null, ntin: null, gtin: null }],
  });
  await call("POST", `/stock/receipts/${id}/post`, { confirmation: { by: "pin", pin: "4821", user_id: null } });
}

test("заказ онлайн: оформить, собрать, выдать чеком; второй — изменить и отменить", async ({ page }) => {
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  await receive(call);
  const free = async () => {
    const [p] = await call<Found[]>("GET", `/stock/products?q=${encodeURIComponent(NAME)}`);
    return p.skus[0].qty - p.skus[0].reserved;
  };
  expect(await free()).toBe(3);

  const addGoods = async (panel: ReturnType<Page["getByRole"]>) => {
    await panel.getByLabel("Найдите товар").fill(NAME);
    await page.getByRole("button", { name: `${NAME}, размер ${SIZE}`, exact: true }).first().click();
    await expect(panel.getByRole("list", { name: "Товар в заказе" }).getByRole("listitem")).toHaveCount(1);
  };

  await go(page, "#/sales");
  await page.getByRole("link", { name: "Заказы онлайн" }).first().click();
  await expect(page.getByText("Заказов в работе нет")).toBeVisible();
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
  expect(await free()).toBe(2);

  // Сборка: галочка в строке, затем «Готов к выдаче» и касса.
  await page.getByRole("button", { name: "Начать сборку" }).click();
  await expect(head).toContainText("Собирается");
  await expect(page.getByRole("button", { name: "Готов к выдаче", exact: true })).toBeDisabled();
  await page.getByRole("checkbox", { name: /^Собрано: / }).click();
  await page.getByRole("button", { name: "Готов к выдаче", exact: true }).click();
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
  await expect(page.getByRole("group", { name: "Заказ" })).toBeVisible();
  const total = page.getByRole("status", { name: /^Итого: / });
  await expect.poll(async () => money(((await total.getAttribute("aria-label")) ?? "").replace("Итого:", ""))).toBeGreaterThan(0);
  // 506: на экране ноутбука и в невысоком окне способы оплаты видны целиком — их ничто не закрывает.
  const methods = page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio");
  for (const size of [{ width: 1366, height: 768 }, { width: 1280, height: 640 }, { width: 1000, height: 640 }]) {
    await page.setViewportSize(size);
    for (const name of ["Смешанная", "Наличные"]) {
      await methods.filter({ hasText: name }).click();
      const open = await methods.evaluateAll((all) =>
        all.map((b) => {
          const r = b.getBoundingClientRect();
          return [r.top + 3, r.bottom - 3].every((y) => b.contains(document.elementFromPoint(r.left + r.width / 2, y)));
        }),
      );
      expect(open, `${size.width}×${size.height}, ${name}`).toEqual([true, true, true]);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await methods.filter({ hasText: "Карта" }).click();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  // Отложенный для этого заказа товар продаётся без вопроса «Нет на складе».
  await page.getByRole("dialog", { name: /^Оплата картой · / }).getByRole("button", { name: "Провести оплату" }).click();
  await page.getByRole("button", { name: "Готово" }).click();
  // Следующий чек — уже без заказа.
  await expect(page.getByRole("group", { name: "Заказ" })).toHaveCount(0);

  await go(page, `#${card}`);
  await expect(head).toContainText("Выдан");
  // Замечание 484: чек пробит — заказ оплачен.
  await expect(head).toContainText("Оплачен");
  await expect(head).not.toContainText("Не оплачен");
  // Замечание 487: четыре шага — в один ряд.
  const tops = await page.getByRole("region", { name: "Шаги заказа" }).getByRole("button").evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top)));
  expect(tops).toHaveLength(4);
  expect(new Set(tops).size).toBe(1);
  // Запись в истории делает обработчик события чека — через несколько секунд.
  await expect(async () => {
    await go(page, "#/sales/orders");
    await go(page, `#${card}`);
    await expect(page.getByRole("table", { name: "История заказа" })).toContainText("Заказ выдан", { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  expect(await free()).toBe(2);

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
  await docMenu(page, "Отменить заказ");
  const ask = page.getByRole("dialog", { name: /^Отменить заказ / });
  await pick(ask, "Причина", "Покупатель передумал");
  await ask.getByRole("button", { name: "Отменить заказ" }).click();
  await expect(head).toContainText("Отменён");
  await expect(page.getByText(/Причина: покупатель передумал/i)).toBeVisible();
  expect(await free()).toBe(2);

  await page.setViewportSize({ width: 640, height: 900 });
  await go(page, "#/sales/orders");
  await expect(page.getByRole("button", { name: /Новый заказ/ }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await page.setViewportSize({ width: 1440, height: 900 });
  await go(page, "#/pos");
  await closeShift(page);
});
