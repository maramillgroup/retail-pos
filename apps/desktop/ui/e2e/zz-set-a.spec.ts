import { expect, test, type Page } from "@playwright/test";
import { typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Замечания заказчика к сборке b1.1 (набор А и общие): каждое — тестом действия, чтобы не вернулось. Товар «A-124»
 * заведён и проведён в stock.spec.ts и остаётся на складе (по нему есть закупка).
 */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await signIn(page);
}

async function signIn(page: Page) {
  await page.getByLabel("Сотрудник").selectOption({ label: "Дарья С. — Владелец" });
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

async function stockTab(page: Page, tab: string) {
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: tab, exact: true }).click();
}

async function newReceipt(page: Page) {
  await stockTab(page, "Приход");
  // Список приходов не пуст: «+» — меню «Новый приход» / «Из Excel».
  await page.getByRole("button", { name: "Новый приход", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новый приход", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** «Добавить товар» → найти A-124 в базе → выбрать. */
async function pickA124(page: Page) {
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  // А4: поле поиска (и сканирования) — в фокусе сразу при открытии.
  await expect(panel.getByLabel("Найти в базе")).toBeFocused();
  await panel.getByLabel("Найти в базе").fill("A-124");
  // Точный артикул — Enter выбирает сразу (единый поиск, замечание 8).
  await panel.getByLabel("Найти в базе").press("Enter");
  return panel;
}

test("А1, А4, А6: повторное добавление товара в приход складывается, панель показывает уже внесённое", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  let panel = await pickA124(page);
  const qty37 = () => panel.getByRole("group", { name: /^Количество, размер / }).first();
  await expect(qty37()).toContainText("0");
  // А6: закупочная подставляется из последней закупки товара.
  await expect(panel.getByLabel("Закупочная цена, за ед.")).not.toHaveValue("");
  await qty37().getByRole("button", { name: "Больше" }).click();
  await panel.getByRole("button", { name: "Добавить в приход · 1" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  panel = await pickA124(page);
  await expect(panel.getByText("Уже в приходе: 1")).toBeVisible();
  await expect(qty37()).toContainText("1");
  await qty37().getByRole("button", { name: "Больше" }).click();
  await panel.getByRole("button", { name: "Добавить в приход · 2" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Количество: 2");

  // Строка позиций открывается щелчком и по сумме, не только по названию.
  const row = page.getByRole("table", { name: "Позиции документа" }).locator("tbody tr").first();
  await row.locator("td").filter({ hasText: "₸" }).last().click();
  await expect(page.getByRole("dialog", { name: "Изменить товар" })).toBeVisible();
});

test("А5: артикул уже есть — ошибка у поля сразу при выходе и «Взять найденный товар»; у владельца выбор единицы", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  // Владелец выбирает единицу (как в «Изменить товар»).
  await expect(panel.getByRole("combobox", { name: "Единица" })).toBeVisible();
  await panel.getByLabel("Закупочная цена, за ед.").fill("77777");
  await panel.getByLabel(/^Артикул\*?$/).fill("a-124");
  await panel.getByLabel(/^Артикул\*?$/).press("Tab");
  const hit = panel.getByRole("alert").filter({ hasText: "уже есть" });
  await expect(hit).toContainText(/Артикул A-124 уже есть: «/);
  await hit.getByRole("button", { name: "Взять найденный товар" }).click();
  // А6: данные брошенной карточки сброшены — закупочная из последней закупки товара, не введённые 77 777.
  await expect(panel.getByRole("group", { name: /^Количество, размер / }).first()).toBeVisible();
  await expect(panel.getByLabel("Закупочная цена, за ед.")).not.toHaveValue("");
  await expect(panel.getByLabel("Закупочная цена, за ед.")).not.toHaveValue(/777/);
  await expect(panel.getByRole("alert")).toHaveCount(0);
});

test("А7: фильтры, период и поиск списка запоминаются — после другой вкладки и после перезапуска", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приход");
  const search = () => page.getByPlaceholder("Поиск: номер, поставщик, товар, артикул");
  await search().fill("НК-17");
  await expect(page.getByRole("status").filter({ hasText: "Найдено:" })).toBeVisible();
  await stockTab(page, "Списание");
  await stockTab(page, "Приход");
  await expect(search()).toHaveValue("НК-17");
  // Перезапуск: окно заново, вход тем же сотрудником.
  await page.reload();
  await signIn(page);
  await stockTab(page, "Приход");
  await expect(search()).toHaveValue("НК-17");
});

test("Меню ⚙ «Товаров» поверх закреплённой шапки: «В наличии», 1 товар, окно 1280 × 800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  await stockTab(page, "Товары");
  await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("A-124");
  await expect(page.getByRole("table", { name: "Товары" }).locator("tbody tr")).toHaveCount(1);
  await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
  const season = page.locator(".uk-pop").getByText("Сезон", { exact: true });
  await expect(season).toBeVisible();
  const box = await season.boundingBox();
  if (!box) throw new Error("нет строки «Сезон» в меню");
  const onTop = await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest(".uk-pop")), [box.x + box.width / 2, box.y + box.height / 2]);
  expect(onTop, "строку «Сезон» закрывает шапка таблицы").toBe(true);
});

test("8: единый поиск товара — подсказки при вводе, ↓ и Enter выбирают", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  const search = panel.getByLabel("Найти в базе");
  await search.fill("A-1");
  const list = panel.getByRole("listbox", { name: "Найденные товары" });
  await expect(list.getByRole("option").first()).toBeVisible();
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(panel.getByRole("group", { name: /^Количество, размер / }).first()).toBeVisible();
});
  await wo.getByLabel("Найдите товар").fill("A-1");
  await expect(wo.getByRole("listbox", { name: "Найденные товары" }).getByRole("option").first()).toBeVisible();
});
