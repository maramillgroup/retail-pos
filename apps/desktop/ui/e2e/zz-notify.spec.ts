import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Уведомления, задача 1 (ADR-0046): смена закрыта с расхождением → счётчик на колокольчике → центр уведомлений →
 * нажатие открывает смену и отмечает прочитанным; строка нового уведомления (задача 2). В кассе колокольчика нет.
 */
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

test("уведомление «Смена закрыта с расхождением»: счётчик, центр уведомлений, переход к смене", async ({ page }) => {
  await enter(page);
  const bell = page.getByRole("button", { name: /^Уведомления: непрочитанных \d+$/ });
  await expect(bell).toBeVisible();
  const before = Number(((await bell.getAttribute("aria-label")) ?? "").replace(/\D/g, ""));

  // Касса: открыть смену (если закрыта), закрыть с излишком 1 ₸. В кассе колокольчика нет.
  await page.evaluate(() => {
    window.location.hash = "#/pos";
  });
  const openDlg = page.getByRole("dialog", { name: "Открытие смены" });
  const sale = page.getByRole("heading", { name: "Касса · Продажа" });
  await expect(openDlg.or(sale)).toBeVisible();
  if (await openDlg.isVisible()) {
    await openDlg.getByLabel("Наличные в кассе на начало (размен)").fill("0");
    await openDlg.getByRole("button", { name: "Открыть смену" }).click();
  }
  await expect(sale).toBeVisible();
  await expect(page.getByRole("button", { name: /^Уведомления/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Закрыть смену" }).click();
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  const expected = close.locator(".uk-rmk__row", { hasText: "Должно быть в кассе" }).locator("span").nth(1);
  await expect(expected).toBeVisible();
  const tenge = Number((await expected.innerText()).replace(/[^\d,]/g, "").replace(",", ".")) + 1;
  await close.getByLabel("Посчитайте наличные в кассе").fill(String(tenge));
  await expect(close.getByText(/излишек/)).toBeVisible();
  await pick(close, "Причина расхождения", "Ошибка сдачи");
  await close.getByRole("button", { name: "Закрыть смену" }).click();
  await close.getByRole("alertdialog").getByRole("button", { name: "Закрыть без Z-отчёта" }).click();
  const held = close.getByRole("alertdialog").filter({ hasText: /^Отложенных чеков: / });
  if (await held.isVisible().catch(() => false)) await held.getByRole("button", { name: "Удалить и закрыть" }).click();
  const done = page.getByRole("dialog", { name: /^Смена № \d+ закрыта$/ });
  const no = ((await done.getByRole("heading").innerText()).match(/№ (\d+)/) ?? [])[1];
  await done.getByRole("button", { name: "Готово" }).click();

  // Главная: счётчик вырос (уведомление создаёт сервер по событию закрытия смены).
  await page.evaluate(() => {
    window.location.hash = "#/home";
  });
  // Задача 2: строка нового уведомления под верхней полосой; при наведении не гаснет; × закрывает.
  const banner = page.getByRole("status").filter({ hasText: new RegExp(`Смена № ${no} закрыта с излишком`) });
  await expect(banner).toBeVisible({ timeout: 30_000 });
  await banner.hover();
  await page.waitForTimeout(8000);
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "Закрыть уведомление" }).click();
  await expect(banner).toHaveCount(0);
  // Счётчик обновляется при переходе и раз в 20 с.
  await expect(page.getByRole("button", { name: `Уведомления: непрочитанных ${before + 1}` })).toBeVisible({ timeout: 30_000 });

  // Центр уведомлений: строка нажимается целиком, справа «›»; Esc закрывает.
  const counter = page.getByRole("button", { name: /^Уведомления: непрочитанных/ });
  await counter.click();
  const center = page.getByRole("dialog", { name: "Центр уведомлений" });
  await expect(center.getByRole("tab", { name: /^Непрочитанные · \d+$/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(center).toHaveCount(0);
  await counter.click();
  const row = center.getByRole("button", { name: new RegExp(`Смена № ${no} закрыта с излишком 1\\s₸`) });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Ошибка");
  await expect(row).toContainText("›");
  await row.click();
  await expect(center).toHaveCount(0);
  await expect(page).toHaveURL(/#\/money\/shifts\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: new RegExp(`^Смена № ${no} · `) })).toBeVisible();
  // Прочитано: счётчик уменьшился.
  await expect(page.getByRole("button", { name: `Уведомления: непрочитанных ${before}` })).toBeVisible({ timeout: 30_000 });

  // Задача 4: журнал «Все уведомления» — из подвала центра; в боковом меню его нет; поиск, фильтры и таблетки.
  await expect(page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: /Уведомления/ })).toHaveCount(0);
  await page.getByRole("button", { name: /^Уведомления: непрочитанных/ }).click();
  await page.getByRole("dialog", { name: "Центр уведомлений" }).getByRole("link", { name: "Все уведомления ›" }).click();
  await expect(page).toHaveURL(/#\/notifications$/);
  const table = page.getByRole("table", { name: "Все уведомления" });
  await expect(table.getByRole("row", { name: new RegExp(`Смена № ${no} закрыта с излишком`) })).toBeVisible();
  await expect(page.getByText("За 30 дней")).toBeVisible();
  await page.getByPlaceholder("Поиск по тексту уведомления").fill("нет такого уведомления");
  await expect(page.getByText("Ничего не найдено. Измените поиск или фильтры")).toBeVisible();
  await page.getByPlaceholder("Поиск по тексту уведомления").fill(`Смена № ${no}`);
  await expect(table.getByRole("row", { name: new RegExp(`Смена № ${no}`) })).toBeVisible();
  await table.getByRole("row", { name: new RegExp(`Смена № ${no}`) }).click();
  await expect(page).toHaveURL(/#\/money\/shifts\/[0-9a-f-]{36}$/);

  // Задача 5: Главная — блок «Уведомления» вместо «Требует внимания»; «Все уведомления ›» открывает журнал.
  await page.evaluate(() => {
    window.location.hash = "#/home";
  });
  const block = page.getByRole("region", { name: "Уведомления" });
  await expect(block.getByRole("heading", { name: "Уведомления" })).toBeVisible();
  await expect(page.getByText(/требу(ет|ют) внимания/i)).toHaveCount(0);
  await block.getByRole("link", { name: "Все уведомления ›" }).click();
  await expect(page).toHaveURL(/#\/notifications$/);
});
