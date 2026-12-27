import { expect, test, type Page } from "@playwright/test";
import { closePanel, openSetting, pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания заказчика к сборке b1.4: тесты действий. */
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

async function newReceiptPanel(page: Page) {
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  return page.getByRole("dialog", { name: "Добавить товар" });
}

test("1: количество 2,5 и 1000 не исправляется молча — ошибка у поля и после выхода, «Добавить» не срабатывает", async ({ page }) => {
  await enter(page);
  const panel = await newReceiptPanel(page);
  await panel.getByLabel(/^Название\*?$/).fill("Проверка количества");
  await panel.getByLabel(/^Артикул\*?$/).fill("Q-B15-1");
  await panel.getByLabel(/^Тип\*?$/).fill("Ботильоны");
  // «до» начинается с выбранного «от» (замечание 19 к b1.1) — один размер.
  await pick(panel, "Размеры от", "37");
  const qty = panel.getByLabel("Количество, размер 37: количество");
  for (const [typed, error] of <[string, string][]>[
    ["2,5", "Только целое число"],
    ["1000", "Не больше 999"],
  ]) {
    await qty.fill("");
    await qty.pressSequentially(typed);
    await qty.press("Tab");
    await expect(qty).toHaveValue(typed === "1000" ? /^1\s000$/ : typed);
    await expect(panel.getByRole("alert").filter({ hasText: error })).toBeVisible();
  }
  await panel.getByLabel("Цена продажи").fill("24000");
  const add = panel.getByRole("button", { name: /^Добавить в приёмку/ });
  if (await add.isEnabled()) await add.click();
  await expect(panel).toBeVisible();
  await expect(qty).toHaveAttribute("aria-invalid", "true");
  await closePanel(panel);
});

test("8: неверная контрольная цифра штрихкода — ошибка у поля сразу при выходе", async ({ page }) => {
  await enter(page);
  const panel = await newReceiptPanel(page);
  await pick(panel, "Размеры от", "38");
  await panel.getByLabel("Заводской штрихкод, размер 38").fill("2000000000017");
  await panel.getByLabel("Заводской штрихкод, размер 38").press("Tab");
  await expect(panel.getByRole("alert").filter({ hasText: "не сходится контрольная цифра" })).toBeVisible();
  await closePanel(panel);
});

test("6: «Компания» — уход на «Роли» с неверным значением в поле спрашивает", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: "Профиль компании" }).click();
  const row = await openSetting(page, "Название магазина");
  await row.getByRole("textbox").fill("");
  await expect(row.getByRole("alert")).toBeVisible();
  await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: "Роли и права" }).click();
  const ask = page.getByRole("dialog", { name: "Изменения не сохранены" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Продолжить правку" }).click();
  await expect(page.getByRole("heading", { name: "Числа и округление" })).toBeVisible();
  // В другой раздел меню — тоже вопрос; «Уйти без сохранения» уходит, настройка не сохранилась.
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("dialog", { name: "Изменения не сохранены" }).getByRole("button", { name: "Уйти без сохранения" }).click();
  await expect(page.getByRole("navigation", { name: "Разделы склада" })).toBeVisible();
});

test("15: виды и фильтры списков — только на сервере, период — видом «Месяц» без дат", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Переоценка");
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  await pick(page, "Период", "Этот месяц");
  const saved = page.waitForResponse((r) => r.url().endsWith("/core/prefs") && r.request().method() === "POST");
  await page.getByRole("button", { name: /^Показать/ }).click();
  await saved;
  await stockTab(page, "Приёмка");
  expect(await page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("retail.u.") || k.startsWith("retail.list.")))).toEqual([]);
  const api = `${(process.env.VITE_API_BASE ?? "http://127.0.0.1:8080").replace(/\/$/, "")}/api/v1`;
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  const login = await page.request.post(`${api}/auth/login/badge`, { headers: { "x-device-token": device ?? "" }, data: { code: seed.users["Дарья"].badge } });
  const session = ((await login.json()) as { session_token: string }).session_token;
  const prefs = (await (await page.request.get(`${api}/core/prefs`, { headers: { authorization: `Bearer ${session}` } })).json()) as { key: string; value: { filters?: Record<string, unknown> } }[];
  // Сохраняется сам срок, а не его даты: в январе «Этот месяц» — уже январь.
  expect(prefs.filter((p) => p.key.startsWith("state.")).map((p) => p.value.filters?.period)).toContain("month");
});
