import { expect, test, type Page } from "@playwright/test";
import { closePanel, pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания заказчика к сборке b1.8 (п. 223–265, открытый список приёмки В1): тесты действий. */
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

async function newReceiptHead(page: Page) {
  await page.evaluate(() => {
    window.location.hash = "#/stock/receipts";
  });
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка", exact: true }).click();
  return page.getByRole("dialog", { name: "Новая приёмка", exact: true });
}

test("235: дата накладной в будущем — ошибка у поля, шапка не сохраняется", async ({ page }) => {
  await enter(page);
  const head = await newReceiptHead(page);
  const d = new Date(Date.now() + 10 * 24 * 3600 * 1000);
  const future = `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
  await head.getByLabel("Дата накладной").fill(future);
  await head.getByRole("button", { name: "Сохранить" }).click();
  await expect(head.getByRole("alert").filter({ hasText: "Дата накладной не может быть позже сегодняшней" })).toBeVisible();
  await expect(head).toBeVisible();
  await closePanel(head);
});

test("237: история черновика — сразу после правки, что добавлено", async ({ page }) => {
  await enter(page);
  const head = await newReceiptHead(page);
  await head.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel(/^Название\*?$/).fill("История черновика");
  await panel.getByLabel(/^Артикул\*?$/).fill("H-237");
  await panel.getByLabel(/^Тип\*?$/).fill("Ботильоны");
  await pick(panel, "Размеры от", "37");
  await panel.getByLabel("Количество, размер 37: количество").fill("2");
  await panel.getByLabel("Цена продажи").fill("24000");
  await panel.getByRole("button", { name: /^Добавить в приёмку/ }).click();
  await expect(panel).toHaveCount(0);
  // Без перехода и обновления экрана: строка истории — с тем, что добавлено.
  await expect(page.getByRole("table", { name: "История документа" })).toContainText("добавлено: История черновика (новый товар)");
});

test("250: переоценка — подсказка про размеры без остатка только когда они есть", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/stock/products";
  });
  const table = page.getByRole("table", { name: "Товары" });
  await expect(table.locator("tbody a.uk-rowlink").first()).toBeVisible();
  const hrefs = await table.locator("tbody a.uk-rowlink").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  for (const href of hrefs.slice(0, 6)) {
    await page.evaluate((h) => {
      window.location.hash = h;
    }, href);
    const sizes = page.getByRole("table", { name: "Размеры" });
    await expect(sizes.locator("tbody tr").first()).toBeVisible();
    // Столбец «Остаток» — третий: «нет» — размер без остатка.
    const left = await sizes.locator("tbody tr").evaluateAll((rows) => rows.map((r) => (r.querySelectorAll("td")[2]?.textContent ?? "").trim()));
    const revalue = page.getByRole("button", { name: "Переоценить", exact: true });
    if (await revalue.isDisabled()) continue;
    await revalue.click();
    const panel = page.getByRole("dialog", { name: "Добавить товар" });
    await expect(panel).toBeVisible();
    const note = panel.getByRole("note").filter({ hasText: "Цена — на весь товар, в том числе размеры без остатка:" });
    await expect(note).toHaveCount(left.some((t) => t === "нет" || t === "0") ? 1 : 0);
    await closePanel(panel);
  }
});

test("переоценка из карточки: панель закрыли и ушли на другой экран — обратно в карточку не возвращает", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/stock/products";
  });
  const links = page.getByRole("table", { name: "Товары" }).locator("tbody a.uk-rowlink");
  const revalue = page.getByRole("button", { name: "Переоценить", exact: true });
  await expect(links.first()).toBeVisible();
  // Первый товар с остатком: у товара без остатка кнопка неактивна.
  for (let i = 0; i < (await links.count()); i++) {
    await links.nth(i).click();
    await expect(revalue).toBeVisible();
    if (await revalue.isEnabled()) break;
    await page.evaluate(() => {
      window.location.hash = "#/stock/products";
    });
    await expect(links.first()).toBeVisible();
  }
  await revalue.click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await expect(panel).toBeVisible();
  // Медленная связь: черновик удаляется дольше, чем человек переходит на другой экран.
  await page.route("**/api/v1/stock/revaluations/*/delete", async (route) => {
    if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  const dropped = page.waitForResponse((r) => r.request().method() === "POST" && /\/stock\/revaluations\/[^/]+\/delete$/.test(r.url()));
  await closePanel(panel);
  await page.evaluate(() => {
    window.location.hash = "#/stock/receipts";
  });
  await dropped;
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.location.hash)).toBe("#/stock/receipts");
});
