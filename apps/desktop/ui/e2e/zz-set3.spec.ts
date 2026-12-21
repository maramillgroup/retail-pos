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
