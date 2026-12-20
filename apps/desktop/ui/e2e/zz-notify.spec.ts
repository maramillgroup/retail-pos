import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Уведомления, задача 1 (ADR-0046): смена закрыта с расхождением → счётчик на колокольчике → центр уведомлений →
 * нажатие открывает смену и отмечает прочитанным; строка нового уведомления (задача 2). В кассе колокольчика нет.
 */
const seed = readSeed();


/** «Закрыть смену» — из меню кассы ☰ (ТЗ §9.1, замечание 326). */
async function menuCloseShift(page: Page) {
  await page.getByRole("button", { name: "Меню кассы" }).click();
  await page.getByRole("menu", { name: "Меню кассы" }).getByRole("menuitem", { name: "Закрыть смену" }).click();
}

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
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  await expect(openDlg.or(sale)).toBeVisible();
  if (await openDlg.isVisible()) {
    await openDlg.getByLabel("Наличные в кассе на начало (размен)").fill("0");
    await openDlg.getByRole("button", { name: "Открыть смену" }).click();
  }
  await expect(sale).toBeVisible();
  await expect(page.getByRole("button", { name: /^Уведомления/ })).toHaveCount(0);
  await menuCloseShift(page);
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
  // Счётчик вырос (могут прийти и другие уведомления — например, «Смена не закрыта к 23:00» вечером).
  const unread = async () => Number(((await page.getByRole("button", { name: /^Уведомления: непрочитанных/ }).getAttribute("aria-label")) ?? "").replace(/\D/g, ""));
  await expect.poll(unread, { timeout: 30_000 }).toBeGreaterThan(before);
  const grown = await unread();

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
  await expect.poll(unread, { timeout: 30_000 }).toBeLessThan(grown);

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

test("«Настройки › Уведомления»: роль, порог для всех ролей, закреплённое не снимается, «Мои каналы»", async ({ page }) => {
  await enter(page);
  // ⚙ в центре уведомлений → «Настройки › Уведомления».
  await page.getByRole("button", { name: /^Уведомления: непрочитанных/ }).click();
  await page.getByRole("dialog", { name: "Центр уведомлений" }).getByRole("link", { name: /Настройки уведомлений/ }).click();
  await expect(page).toHaveURL(/#\/settings\/notify$/);
  await expect(page.getByRole("tab", { name: "Уведомления" }).or(page.getByRole("link", { name: "Уведомления" })).first()).toBeVisible();

  // Владелец выбирает роль; раздел «Касса» раскрыт, «Система» — свёрнут.
  await expect(page.getByRole("button", { name: /^Роль/ })).toBeEnabled();
  const cash = page.getByRole("table", { name: "Касса" });
  await expect(cash.getByRole("columnheader")).toHaveText(["Событие", "Порог", "Уровень", "Получает", "В программе", "На компьютере", "В Telegram"]);
  await expect(page.getByRole("table", { name: "Система" })).toHaveCount(0);
  await page.getByRole("button", { name: /^Система/ }).click();
  await expect(page.getByRole("checkbox", { name: "Нет связи дольше: получает роль" })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "Нет связи дольше: в Telegram" })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "Нет связи дольше: в Telegram" })).toBeChecked();

  // Порог «Возврат дороже»: ошибка у поля, затем 30 000 ₸ — сохранено, после перехода — то же.
  const threshold = cash.getByRole("textbox", { name: "Возврат дороже: порог" });
  await expect(threshold).toHaveValue("20 000");
  await threshold.fill("тридцать");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(cash.getByText("Введите целое число")).toBeVisible();
  await threshold.fill("30 000");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Настройки уведомлений сохранены")).toBeVisible();
  // Уйти с экрана и вернуться — значение с сервера.
  await page.evaluate(() => {
    window.location.hash = "#/home";
  });
  await expect(page.getByRole("region", { name: "Уведомления" })).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/settings/notify";
  });
  await expect(page.getByRole("table", { name: "Касса" }).getByRole("textbox", { name: "Возврат дороже: порог" })).toHaveValue("30 000");

  // «Мои каналы»: тихие часы 22:00–08:00 по умолчанию; неверное время — ошибка у поля.
  await expect(page.getByRole("textbox", { name: "Тихие часы: с" })).toHaveValue("22:00");
  await expect(page.getByRole("textbox", { name: "Тихие часы: до" })).toHaveValue("08:00");
  await page.getByRole("textbox", { name: "Тихие часы: с" }).fill("25:00");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Время — от 00:00 до 23:59")).toBeVisible();
  await page.getByRole("button", { name: "Отменить" }).click();
  await expect(page.getByRole("textbox", { name: "Тихие часы: с" })).toHaveValue("22:00");

  // Вернуть порог 20 000 ₸ — другие сценарии рассчитывают на значение по умолчанию.
  await page.getByRole("table", { name: "Касса" }).getByRole("textbox", { name: "Возврат дороже: порог" }).fill("20 000");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Настройки уведомлений сохранены")).toBeVisible();
});
