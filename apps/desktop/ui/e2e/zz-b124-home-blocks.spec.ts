import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Блоки «Главной» каждый выбирает себе во «Внешнем виде» (ТЗ 2.13, ADR-0132). */
const seed = readSeed();
const card = (page: Page) => page.getByRole("region", { name: "Блоки на Главной" });
const names = (page: Page) => card(page).getByRole("listitem").locator("b");
const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

async function enter(page: Page, who: string, pin: string) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await login(page, who, pin);
}

async function login(page: Page, who: string, pin: string) {
  await pick(page, "Сотрудник", who);
  await typePin(page, pin);
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

test("блоки «Главной»: скрыть, переставить, вернуть исходный вид — действует сразу и после нового входа", async ({ page }) => {
  await enter(page, "Дарья С. — Владелец", "4821");
  await go(page, "#/settings/look");
  await expect(names(page)).toHaveText(["Показатели магазина", "Прибыль и маржа", "График выручки", "Сейчас в магазине", "Уведомления", "Лидеры продаж", "Последние события"]);
  await expect(card(page).getByRole("button", { name: "Выше: Показатели магазина" })).toBeDisabled();
  await expect(card(page).getByRole("button", { name: "Вернуть исходный вид" })).toHaveCount(0);

  await card(page).getByRole("checkbox", { name: "Прибыль и маржа" }).click();
  await card(page).getByRole("button", { name: "Выше: Последние события" }).click();
  await card(page).getByRole("button", { name: "Выше: Последние события" }).click();
  await expect(names(page).nth(4)).toHaveText("Последние события");
  for (let i = 0; i < 6; i++) await card(page).getByRole("button", { name: "Ниже: Показатели магазина" }).click();
  // «Главная» открыта сразу после нажатия — уже в новом виде.
  await go(page, "#/home");
  const events = page.getByRole("heading", { name: "Последние события" });
  const top = page.getByRole("heading", { name: /^Лидеры продаж/ });
  const figures = page.getByRole("group", { name: "Показатели" });
  await expect(figures).toBeVisible();
  await expect(figures.getByText("Валовая прибыль")).toHaveCount(0);
  const y = async (l: typeof events) => (await l.boundingBox())?.y ?? 0;
  expect(await y(events)).toBeLessThan(await y(top));
  expect(await y(top)).toBeLessThan(await y(figures));

  await page.reload();
  await login(page, "Дарья С. — Владелец", "4821");
  await go(page, "#/settings/look");
  await expect(names(page).last()).toHaveText("Показатели магазина");
  await expect(card(page).getByRole("checkbox", { name: "Прибыль и маржа" })).not.toBeChecked();
  await card(page).getByRole("button", { name: "Вернуть исходный вид" }).click();
  await expect(names(page).first()).toHaveText("Показатели магазина");
  await expect(card(page).getByRole("checkbox", { name: "Прибыль и маржа" })).toBeChecked();
  await go(page, "#/home");
  await expect(figures.getByText("Валовая прибыль")).toBeVisible();
  expect(await y(figures)).toBeLessThan(await y(events));
});

test("продавец: только блоки его роли; скрыл все — «Главная» говорит, где их включить", async ({ page }) => {
  await enter(page, "Татьяна — Продавец", "5937");
  await go(page, "#/settings/look");
  await expect(names(page)).toHaveText(["Мои продажи и план", "Сейчас в магазине", "Уведомления"]);
  for (const b of await card(page).getByRole("checkbox").all()) await b.click();
  await go(page, "#/home");
  await expect(page.getByText("Все блоки «Главной» скрыты. Включить их можно в «Настройки › Внешний вид»")).toBeVisible();
  await go(page, "#/settings/look");
  await card(page).getByRole("button", { name: "Вернуть исходный вид" }).click();
  await go(page, "#/home");
  await expect(page.getByRole("group", { name: "Мои продажи" })).toBeVisible();
});
