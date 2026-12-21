import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания 1–359, набор 3 «Документы склада» (ADR-0047): тесты действий. */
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

async function stockTab(page: Page, tab: string) {
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: tab, exact: true }).click();
}

async function newReceipt(page: Page) {
  await stockTab(page, "Приход");
  await page.getByRole("button", { name: "Новый приход", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новый приход", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("76, 212, 252: список «Место» открывается вниз и не закрывает «Цену продажи»", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  const place = panel.getByLabel("Место");
  await place.scrollIntoViewIfNeeded();
  await place.click();
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  const [p, l, price] = await Promise.all([place.boundingBox(), list.boundingBox(), panel.getByLabel("Цена продажи").boundingBox()]);
  expect(l && p && l.y).toBeGreaterThanOrEqual((p?.y ?? 0) + (p?.height ?? 0));
  expect((l?.y ?? 0) >= (price?.y ?? 0) + (price?.height ?? 0)).toBe(true);
  await page.keyboard.press("Escape");
});

test("239: «Добавить в …» без количества — одинаково в приходе и списании: активна, без «· 0», нажатие говорит, чего не хватает", async ({ page }) => {
  await enter(page);
  await newReceipt(page);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const receipt = page.getByRole("dialog", { name: "Добавить товар" });
  const addR = receipt.getByRole("button", { name: /^Добавить в приход/ });
  await expect(addR).toHaveText("Добавить в приход");
  await expect(addR).toBeEnabled();
  const look = (b: typeof addR) => b.evaluate((el) => `${el.className}|${getComputedStyle(el).opacity}|${getComputedStyle(el).backgroundColor}`);
  const lookR = await look(addR);
  await receipt.getByRole("button", { name: "Отмена" }).click();

  await stockTab(page, "Списание");
  await page.getByRole("button", { name: "Новое списание", exact: true }).click();
  const menuItem = page.getByRole("menuitem", { name: "Новое списание", exact: true });
  if (await menuItem.count()) await menuItem.click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const writeoff = page.getByRole("dialog", { name: "Добавить товар" });
  const addW = writeoff.getByRole("button", { name: /^Добавить в списание/ });
  await expect(addW).toHaveText("Добавить в списание");
  await expect(addW).toBeEnabled();
  await addW.click();
  await expect(writeoff.getByRole("alert").filter({ hasText: "Найдите товар" })).toBeVisible();
  // Вид одинаковый: тот же класс, цвет и прозрачность кнопки.
  expect(await look(addW)).toBe(lookR);
});
