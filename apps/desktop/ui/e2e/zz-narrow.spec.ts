import { expect, test, type Page } from "@playwright/test";
import { typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечание 12 к сборке b1.1 (ADR-0031 п. 5): узкое окно — меню, «…», «Ещё ▾», поиск и «Вперёд» на месте. */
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

test("890 px: меню — значки, фильтр, ⚙ и «Поделиться» — в «…»; 640 px — «Ещё ▾» и «Вперёд»", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Приход", exact: true }).click();
  await page.setViewportSize({ width: 890, height: 800 });
  await expect(page.locator(".shell")).toHaveAttribute("data-menu", "icons");
  await expect(page.getByRole("button", { name: "Фильтры", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Ещё: фильтры, столбцы, поделиться" }).click();
  await page.getByRole("menuitem", { name: /^Столбцы/ }).click();
  await expect(page.locator(".uk-pop").getByText("Дата", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Ещё: фильтры, столбцы, поделиться" }).click();
  await page.getByRole("menuitem", { name: /^Фильтры/ }).click();
  await expect(page.getByRole("button", { name: /^Показать/ })).toBeVisible();

  await page.setViewportSize({ width: 640, height: 800 });
  await expect(page.locator(".shell")).toHaveAttribute("data-menu", "hidden");
  await expect(page.getByRole("button", { name: "Вперёд" })).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Разделы склада" });
  await tabs.getByRole("button", { name: /▾$/ }).click();
  await tabs.getByRole("link", { name: "Поставщики" }).click();
  await expect(page.getByRole("navigation", { name: "Где вы" })).toContainText("Поставщики");
});
