import { expect, test, type Page } from "@playwright/test";
import { apiAs, closeShift, pick, receiveShoe, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Оплата при пропавшей связи, проверка b1.21 (1101, 1115): код кассы у компьютера и телефона один. Действиями (ADR-0030). */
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

test("1101: ответ на оплату потерялся, чек изменили — второй раз за то же не платят, добавленное остаётся в новом чеке", async ({ page }) => {
  await enter(page);
  const tag = `ОБР-${Date.now() % 1e6}`;
  await receiveShoe(await apiAs(page, seed.users["Дарья"].badge), `Лоферы ${tag}`, "37", tag);
  await page.evaluate(() => (window.location.hash = "#/pos"));
  const start = page.getByRole("dialog", { name: "Открытие смены" });
  await start.getByLabel("Наличные в кассе на начало (размен)").fill("0");
  await start.getByRole("button", { name: "Открыть смену" }).click();
  await expect(page.getByRole("heading", { name: "Касса", exact: true })).toBeVisible();
  const lines = page.getByRole("table", { name: "Чек" }).locator("tbody tr");
  const total = page.getByRole("status", { name: /^Итого: / });
  await page.getByLabel("Сканер или поиск товара").fill(tag);
  await page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: /, размер / }).filter({ hasText: "·" }).first().click();
  await expect(total).not.toHaveAttribute("aria-label", /^Итого: 0\s₸$/);
  const one = await total.getAttribute("aria-label");

  // Сервер чек принял, ответ не дошёл, связи нет.
  let lost = false;
  await page.route("**/api/v1/pos/**", async (r) => {
    if (lost) return r.abort();
    if (!r.request().url().endsWith("/pos/checks") || r.request().method() !== "POST") return r.continue();
    lost = true;
    await r.fetch();
    return r.abort();
  });
  await page.keyboard.press("F2");
  const pay = page.getByRole("dialog", { name: /^Оплата наличными · / });
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  await expect(pay.getByRole("alert")).toContainText("Неизвестно, прошла ли оплата");
  await pay.getByRole("button", { name: "Отмена" }).click();
  await lines.first().getByRole("button", { name: /^Больше: / }).click();

  await page.unroute("**/api/v1/pos/**");
  const done = page.getByRole("dialog", { name: /^Чек № .+ проведён$/ });
  await expect(done).toContainText("остались в новом чеке");
  await done.getByRole("button", { name: "Готово" }).click();
  await expect(lines).toHaveCount(1);
  await expect(total).toHaveAttribute("aria-label", one ?? "");
  // Проведён один чек на одну пару; оставшуюся убирают.
  await page.getByRole("button", { name: /^История/ }).first().click();
  const history = page.getByRole("dialog", { name: /^История/ });
  await expect(history.getByText(/№ \d/)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Отложенные · \d+/ }).click();
  await page.getByRole("dialog", { name: "Отложенные чеки" }).getByRole("button", { name: /^Отложить текущий чек/ }).click();
  await expect(lines).toHaveCount(0);
  await closeShift(page);
});
