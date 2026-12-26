import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiAs, pick, receiveShoe, resetViews, scale, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания 824 и 825 к b1.19 (проверка на Mac 26.12.2026). Проверки действиями (ADR-0030). */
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

/** Chromium прижимает закреплённое к самой полосе, macOS — на несколько точек ниже: ставим ниже и смотрим, что в просвете. */
async function covered(page: Page, stuck: Locator) {
  for (const [width, height, large] of [[1440, 700, false], [1366, 600, false], [656, 700, true]] as const) {
    await page.setViewportSize({ width, height });
    await scale(page, large);
    const got = await stuck.evaluate((el) => {
      const box = el.closest(".uk-frame__main") as HTMLElement;
      (el as HTMLElement).style.top = "0px";
      box.scrollTop = 200;
      const [b, t] = [box.getBoundingClientRect(), el.getBoundingClientRect()];
      const shown: string[] = [];
      for (let x = t.left + 2; x < t.right - 2; x += 10) for (let y = b.top + 1; y < t.top; y += 2) {
        const at = document.elementFromPoint(x, y);
        if (!at || !el.contains(at)) shown.push(at?.className.toString() ?? "");
      }
      return { gap: t.top - b.top, moved: box.scrollTop, shown };
    });
    expect(got.moved, `ширина ${width}`).toBeGreaterThan(60);
    expect(got.gap, `ширина ${width}`).toBeGreaterThan(4);
    expect(got.shown, `ширина ${width}`).toEqual([]);
  }
}

test("824: при прокрутке в просвете над вкладками «Настроек» и шапкой формы не видно содержимого", async ({ page }) => {
  const call = await enter(page);
  await go(page, "#/settings/print");
  const tabs = page.locator(".uk-scr-page--set > .uk-stabs").first();
  await expect(tabs).toBeVisible();
  await covered(page, tabs);

  const article = `ZV-${Date.now() % 1_000_000}`;
  await receiveShoe(call, `Сабо ${article}`, "38", article);
  const [{ product_id }] = await call<{ product_id: string }[]>("GET", `/stock/products?q=${article}`);
  await go(page, `#/stock/products/${product_id}`);
  await page.getByRole("button", { name: "Изменить", exact: true }).click();
  const form = page.getByRole("region", { name: /^Изменить товар/ });
  await expect(form).toBeVisible();
  await covered(page, form.locator("header"));
});

test("825: поиск товара — размеры видны и на подсвеченной строке", async ({ page }) => {
  const call = await enter(page);
  const article = `ZR-${Date.now() % 1_000_000}`;
  await receiveShoe(call, `Эспадрильи ${article}`, "38", article);
  await go(page, "#/sales/orders");
  await page.getByRole("button", { name: "Новый заказ" }).first().click();
  await page.getByRole("combobox", { name: "Найдите товар" }).fill(article);
  const row = page.getByRole("listbox", { name: "Найденные товары" }).getByRole("option");
  await expect(row).toHaveCount(1);
  const back = (l: Locator) => l.evaluate((e) => getComputedStyle(e).backgroundColor);
  await row.hover();
  await expect(row).toHaveCSS("cursor", "pointer");
  const size = row.getByRole("button", { name: /размер 38$/ });
  await expect.poll(() => back(size)).not.toBe(await back(row));
  await size.hover();
  await expect.poll(() => back(size)).not.toBe(await back(row));
});
