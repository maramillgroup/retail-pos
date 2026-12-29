import { expect, test } from "@playwright/test";
import { fits, login, opener, register, watch } from "./helpers";

// Блоки «Главной» — во «Внешнем виде», свои у сотрудника (ТЗ 2.13, ADR-0132).
test("блоки «Главной»: скрыть, переставить, вернуть исходный вид", async ({ page }) => {
  const errors = watch(page);
  const open = opener(page);
  await register(page, "Блоки «Главной»");
  await login(page);
  const look = async () => {
    await open("#/settings/look");
    await page.locator(".uk-set-entry", { hasText: "Блоки на Главной" }).click();
  };
  const names = page.locator(".uk-set-order b");
  const events = page.getByRole("heading", { name: "Последние события" });
  const top = page.getByRole("heading", { name: /^Лидеры продаж/ });
  const hero = page.locator(".m-hero");
  const y = async (l: typeof events) => (await l.boundingBox())?.y ?? 0;

  await look();
  // Уведомления на телефоне — внизу экрана: блока в списке нет.
  await expect(names).toHaveText(["Показатели магазина", "Прибыль и маржа", "График выручки", "Сейчас в магазине", "Лидеры продаж", "Последние события"]);
  await fits(page, "Блоки на Главной");
  await page.getByRole("button", { name: "Выше: Последние события" }).click();
  await page.getByRole("checkbox", { name: "Сейчас в магазине" }).click();
  for (let i = 0; i < 5; i++) await page.getByRole("button", { name: "Ниже: Показатели магазина" }).click();
  await expect(names).toHaveText(["Прибыль и маржа", "График выручки", "Сейчас в магазине", "Последние события", "Лидеры продаж", "Показатели магазина"]);
  await open("#/home");
  await expect(events).toBeVisible();
  await expect(page.getByRole("heading", { name: "Сейчас", exact: true })).toHaveCount(0);
  await expect(hero).toHaveCount(2);
  expect(await y(hero.first())).toBeLessThan(await y(events));
  expect(await y(events)).toBeLessThan(await y(top));
  expect(await y(top)).toBeLessThan(await y(hero.last()));
  await fits(page, "«Главная» в своём порядке");

  await look();
  await page.getByRole("button", { name: "Вернуть исходный вид" }).click();
  await expect(names.first()).toHaveText("Показатели магазина");
  await open("#/home");
  await expect(hero).toHaveCount(1);
  expect(await y(top)).toBeLessThan(await y(events));
  expect(errors).toEqual([]);
});
