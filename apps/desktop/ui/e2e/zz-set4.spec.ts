import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания 1–359, набор 4 «Каркас, ширины, окна» (ADR-0047): тесты действий. */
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

test("37, 315: узкое окно — после нажатия на значок меню наведение снова открывает меню, и оно на экране", async ({ page }) => {
  await enter(page);
  const toggle = page.getByRole("button", { name: "Меню: полное, иконки или скрытое" });
  const nav = page.getByRole("navigation", { name: "Главное меню" });
  await page.setViewportSize({ width: 700, height: 800 });
  // Нажали — открыто; нажали ещё — закрыто; увели мышь и вернули — открывается наведением.
  await toggle.click();
  await expect(page.locator(".uk-sb")).toHaveAttribute("data-drawer", "open");
  await toggle.click();
  await expect(page.locator(".uk-sb")).toHaveAttribute("data-drawer", "closed");
  await page.mouse.move(500, 500, { steps: 5 });
  await page.mouse.move(600, 600, { steps: 5 });
  await toggle.hover();
  await expect(page.locator(".uk-sb")).toHaveAttribute("data-drawer", "open");
  await expect(nav.getByRole("link", { name: "Склад" })).toBeInViewport();
  await page.mouse.move(650, 700, { steps: 5 });
  await expect(page.locator(".uk-sb")).toHaveAttribute("data-drawer", "closed");

  // Широкое окно, скрытое меню: то же — наведение на значок показывает меню на экране.
  await page.setViewportSize({ width: 1440, height: 900 });
  const shell = page.locator(".uk-shell");
  while ((await shell.getAttribute("data-menu")) !== "hidden") await toggle.click();
  await page.mouse.move(900, 400, { steps: 5 });
  await page.mouse.move(800, 500, { steps: 5 });
  await toggle.hover();
  await expect(nav.getByRole("link", { name: "Склад" })).toBeInViewport();
  while ((await shell.getAttribute("data-menu")) !== "full") await toggle.click();
});
