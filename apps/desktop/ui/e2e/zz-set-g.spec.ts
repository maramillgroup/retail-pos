import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания заказчика к сборке b1.1, набор Г: тесты действий. Товар «A-124» — на складе (stock.spec.ts). */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await page.getByLabel("Сотрудник").selectOption({ label: "Дарья С. — Владелец" });
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

/** Новый приход без поставщика с одной парой A-124. */
async function receiptWithA124(page: Page) {
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Приход", exact: true }).click();
  await page.getByRole("button", { name: "Новый приход", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новый приход", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Найти в базе").fill("A-124");
  // Точный артикул — Enter выбирает сразу (единый поиск).
  await panel.getByLabel("Найти в базе").press("Enter");
  await panel.getByRole("group", { name: /^Количество, размер / }).first().getByRole("button", { name: "Больше" }).click();
  await panel.getByRole("button", { name: "Добавить в приход · 1" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("18: строка убрана крестиком — «Удалено · Отменить» возвращает её", async ({ page }) => {
  await enter(page);
  await receiptWithA124(page);
  const rows = page.getByRole("table", { name: "Позиции документа" }).locator("tbody tr");
  await expect(rows).toHaveCount(1);
  await rows.first().getByRole("button", { name: /^Убрать из документа/ }).click();
  await expect(page.getByText("Позиций пока нет", { exact: false })).toBeVisible();
  const undo = page.getByRole("status").filter({ hasText: "Удалено:" });
  await undo.getByRole("button", { name: "Отменить" }).click();
  await expect(rows).toHaveCount(1);
});

test("16: приход без поставщика — «Приход без поставщика» и «Провести всё равно»", async ({ page }) => {
  await enter(page);
  await receiptWithA124(page);
  await page.getByRole("button", { name: "Провести" }).click();
  const warn = page.getByRole("dialog", { name: "Приход без поставщика" });
  await expect(warn).toBeVisible();
  await warn.getByRole("button", { name: "Провести всё равно" }).click();
  const post = page.getByRole("dialog", { name: "Провести приход" });
  await post.getByLabel("PIN-код").fill("4821");
  await post.getByRole("button", { name: "Подтвердить" }).click();
  await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Проведён");
});

test("19: «до» начинается с выбранного «от»", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Приход", exact: true }).click();
  await page.getByRole("button", { name: "Новый приход", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новый приход", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Сохранить" }).click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await pick(panel, "Размеры от", "37");
  await panel.getByRole("button", { name: "Размеры до", exact: true }).click();
  const to = await panel.getByRole("listbox", { name: "Размеры до" }).getByRole("option").allTextContents();
  expect(to[0]).toBe("37");
  // Esc закрывает только список, панель остаётся (замечание 18 к b1.2).
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("listbox")).toHaveCount(0);
  await expect(panel).toBeVisible();
});
