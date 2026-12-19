import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания заказчика к сборке b1.7 (п. 154–222): тесты действий; ошибки вида — на 1440 / 960 / 640. */
const seed = readSeed();
const WIDTHS = [1440, 960, 640] as const;

async function enter(page: Page, who = "Дарья С. — Владелец", pin = "4821") {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", who);
  await typePin(page, pin);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

async function stockTab(page: Page, tab: string) {
  await page.evaluate(() => {
    window.location.hash = "#/stock";
  });
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: tab, exact: true }).click();
}

test("176: «Поиска по всему приложению» нет до В6 — ни на одной ширине", async ({ page }) => {
  await enter(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByLabel("Поиск по всему приложению")).toHaveCount(0);
  }
});

test("209: «Сбросить» в фильтрах — только когда есть что сбрасывать", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Поставщики");
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  const panel = page.locator("#filters");
  // Фильтры сотрудника хранятся на сервере и могли остаться от прошлых тестов.
  if (await panel.getByRole("button", { name: "Сбросить" }).count()) await panel.getByRole("button", { name: "Сбросить" }).click();
  await expect(panel.getByRole("button", { name: "Сбросить" })).toHaveCount(0);
  await pick(page, "Приходы", "Были за год");
  await expect(panel.getByRole("button", { name: "Сбросить" })).toBeVisible();
  await panel.getByRole("button", { name: "Сбросить" }).click();
  await expect(panel.getByRole("button", { name: "Сбросить" })).toHaveCount(0);
});

test("182: места хранения — количество с единицей («0 пар»)", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Места хранения");
  const table = page.getByRole("table", { name: "Места хранения" });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  const col = await table.locator("thead th").allInnerTexts();
  const i = col.findIndex((t) => t.trim() === "Количество");
  expect(i).toBeGreaterThan(-1);
  for (const t of await table.locator(`tbody tr td:nth-child(${i + 1})`).allInnerTexts()) expect(t.trim()).toMatch(/^\d+ (пара|пары|пар)$/);
});

test("167: в фильтре периода будущая дата — ошибка, в календаре дни после сегодня серые", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приход");
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  const to = page.getByLabel("Период по");
  await to.fill("25.12.2099");
  await expect(page.getByRole("alert").filter({ hasText: "Дата позже сегодняшней" })).toBeVisible();
  await expect(to).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("button", { name: /^Показать/ })).toBeDisabled();
  await page.getByRole("button", { name: "Неделя" }).click();
  await page.getByRole("button", { name: "Календарь: по" }).click();
  const days = page.locator(".uk-cal__day");
  const today = await page.locator('.uk-cal__day[aria-current="date"]').count();
  expect(today).toBe(1);
  // Все дни после сегодняшнего в календаре неактивны.
  const late = await days.evaluateAll((els) => {
    const i = els.findIndex((e) => e.getAttribute("aria-current") === "date");
    return els.slice(i + 1).filter((e) => !(e as HTMLButtonElement).disabled).length;
  });
  expect(late).toBe(0);
});

/** Подсказка `data-tip` у элемента видна (псевдоэлемент ::after нарисован). */
const tipShown = (el: import("@playwright/test").Locator) => el.evaluate((n) => getComputedStyle(n, "::after").display !== "none" && getComputedStyle(n, "::after").content !== "none");

test("178: после нажатия подсказка гаснет («Назад», ⚙), пока мышь не уйдёт", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Поставщики");
  const gear = page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" });
  await gear.hover();
  expect(await tipShown(gear)).toBe(true);
  await gear.click();
  await page.keyboard.press("Escape");
  expect(await tipShown(gear)).toBe(false);
  const back = page.getByRole("button", { name: "Назад" });
  await back.hover();
  await back.click();
  expect(await tipShown(back)).toBe(false);
  await page.mouse.move(700, 600);
  await back.hover();
  expect(await tipShown(back)).toBe(true);
});

test("177, 163: меню «Значки» — подсказка общего вида справа от значка; у значка меню подсказка не под выехавшим меню", async ({ page }) => {
  await enter(page);
  const toggle = page.getByRole("button", { name: "Меню: полное, иконки или скрытое" });
  const nav = page.getByRole("navigation", { name: "Главное меню" });
  await toggle.click();
  await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "icons");
  await page.mouse.move(700, 600);
  const item = nav.getByRole("link", { name: "Склад" });
  await expect(item).not.toHaveAttribute("title", /.*/);
  await item.hover();
  expect(await tipShown(item)).toBe(true);
  const side = await item.evaluate((n) => {
    const r = n.getBoundingClientRect();
    return { left: parseFloat(getComputedStyle(n, "::after").left), width: r.width };
  });
  // Справа от значка, не поверх соседнего снизу.
  expect(side.left).toBeGreaterThanOrEqual(side.width);
  // Скрытое меню: наведение на значок меню выдвигает его — подсказки значка нет.
  await toggle.click();
  await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "hidden");
  await page.mouse.move(700, 600);
  await toggle.hover();
  await expect(page.locator('.uk-sb[data-peek="true"]')).toHaveCount(1);
  expect(await tipShown(toggle)).toBe(false);
  // Вернуть полное меню для следующих тестов.
  await toggle.click();
});
