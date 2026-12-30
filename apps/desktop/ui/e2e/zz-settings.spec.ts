import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { apiAs, confirmWith, openSetting, pick, pickSetting, saving, typePin, typeSetting } from "./helpers";
import { readSeed } from "./seed";

/** Остальные вкладки «Настроек», резервные копии и печать (веха В8, ADR-0068). */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

async function confirmPin(page: Page) {
  const dialog = page.getByRole("dialog").last();
  await dialog.locator("input").first().click();
  await page.keyboard.type("4821");
}

test("«Конфиденциальность и безопасность»: выключили подтверждение — окно без PIN-кода сразу, без повторного входа", async ({ page }) => {
  await enter(page);
  const api = await apiAs(page, seed.users["Дарья"].badge);
  const before = await api<Record<string, unknown>>("GET", "/auth/security");
  // Прежний адрес «Подтверждений» открывает «Роли и права» (ADR-0119): PIN-код — у каждого права роли.
  await go(page, "#/settings/security/confirm");
  await expect(page).toHaveURL(/#\/settings\/roles$/);
  const cash = page.getByRole("checkbox", { name: "PIN-код: Внесение наличных" });
  const saveRole = async (on: boolean) => {
    await cash.setChecked(on);
    await page.getByRole("button", { name: "Сохранить роль" }).click();
    const ask = page.getByRole("dialog", { name: /^Сохранить роль/ });
    await expect(ask).toContainText(on ? "С PIN-кодом" : "Без PIN-кода");
    await confirmWith(ask, "4821", "Сохранить роль");
    await expect(ask).toHaveCount(0);
  };
  await expect(cash).toBeChecked();
  await saveRole(false);
  await go(page, "#/settings/security/login");
  await pickSetting(page, "Блокировать при бездействии", "Через 15 минут");
  await expect(page.getByText("Сохранено")).toBeVisible();
  // «Обзор» показывает то же, что задано в соседних частях.
  await go(page, "#/settings/security");
  await expect(page.locator(".uk-set-card", { hasText: "Защита магазина" })).toContainText("Через 15 мин");
  await expect(page.locator(".uk-set-card", { hasText: "Защита магазина" })).toContainText("Без PIN-кода действия с деньгами и отмена документов у ролей: Владелец");
  await go(page, "#/settings/roles");
  await expect(cash).not.toBeChecked();
  await saveRole(true);
  await go(page, "#/settings/security/login");
  await expect(await openSetting(page, "Блокировать при бездействии")).toContainText("Через 15 минут");
  await api("POST", "/auth/security", { autolock_min: before.autolock_min });
});

test("«Устройства» внутри раздела: чужое отвязывается с PIN-кодом, своё — нет; пароль владельца", async ({ page }) => {
  await enter(page);
  // Прежний адрес вкладки открывает ту же часть.
  await go(page, "#/settings/devices");
  await expect(page).toHaveURL(/#\/settings\/security\/devices$/);
  const parts = page.getByRole("navigation", { name: "Части раздела «Конфиденциальность и безопасность»" });
  await expect(parts.locator('[aria-current="page"]')).toHaveText("Устройства");
  // Телефон подключают по ссылке этого магазина: с ней у него значок с логотипом (замечание 1143).
  await expect(page.getByRole("img", { name: "QR-код страницы программы для телефона" })).toBeVisible();
  await expect(page.getByLabel("Ссылка на программу для телефона")).toHaveValue(/^http:\/\/127\.0\.0\.1:8080\/phone\/\?s=[0-9a-f]{12}$/);
  const other = await page.request.post("http://127.0.0.1:8080/api/v1/auth/devices/register", {
    data: { email: seed.email, password: seed.password, device_name: "Потерянный телефон", platform: "ios", app_version: "1" },
  });
  expect(other.ok()).toBe(true);
  await go(page, "#/settings/company");
  await go(page, "#/settings/security/devices");
  const row = await openSetting(page, "Потерянный телефон", "Устройства магазина");
  await row.getByRole("button", { name: "Отвязать устройство" }).click();
  await confirmPin(page);
  // Только строка списка: «Подключено устройство: …» в уведомлении показывается ещё несколько секунд.
  await expect(row).toHaveCount(0);
  // И в «Кассе на устройствах» его больше нет (ADR-0141).
  await expect(page.getByRole("region", { name: "Касса на устройствах" }).getByText("Потерянный телефон", { exact: true })).toHaveCount(0);

  await go(page, "#/settings/security/login");
  await openSetting(page, "Пароль владельца");
  const password = page.getByRole("dialog", { name: "Пароль владельца" });
  await password.getByLabel("Старый пароль").fill("wrong-password-1");
  await password.getByLabel("Новый пароль, от 10 символов").fill("another-password-1");
  await password.getByLabel("Повторите новый пароль").fill("another-password-2");
  await password.getByRole("button", { name: "Сохранить" }).click();
  await expect(password).toContainText("Пароли не совпадают");
  await password.getByLabel("Повторите новый пароль").fill("another-password-1");
  await password.getByRole("button", { name: "Сохранить" }).click();
  await expect(password).toContainText("Старый пароль неверен");
});

test("второй ряд вкладок: в «Безопасности» выделен так же спокойно, как в «Уведомлениях», и мельче главного", async ({ page }) => {
  await enter(page);
  const look = async (nav: string) => {
    const tab = page.getByRole("navigation", { name: nav, exact: true }).locator('[aria-current="page"]');
    await expect(tab).toBeVisible();
    return tab.evaluate((el) => {
      const { backgroundColor, color, fontSize, minHeight, padding } = getComputedStyle(el);
      return { backgroundColor, color, fontSize, minHeight, padding };
    });
  };
  await go(page, "#/settings/security");
  const main = await look("Разделы настроек");
  const security = await look("Части раздела «Конфиденциальность и безопасность»");
  await go(page, "#/settings/notify");
  const label = (await page.locator(".uk-stabs[data-sub]").getAttribute("aria-label")) ?? "";
  expect(security).toEqual(await look(label));
  expect(security.backgroundColor).not.toBe(main.backgroundColor);
});

test("«Компания»: контакты, часы работы, НДС и счёт сохраняются сразу; ошибка счёта — у поля", async ({ page }) => {
  await enter(page);
  await go(page, "#/settings/company");
  await typeSetting(page, "Город", "Степногорск");
  await typeSetting(page, "Телефон", "8 701 000 00 00");
  // Включили — подробности открываются сами.
  const hours = page.getByRole("checkbox", { name: "Часы работы" });
  if (!(await hours.isChecked())) await saving(page, () => hours.click());
  const shop = await openSetting(page, "Часы работы");
  const opens = shop.getByRole("textbox", { name: "Открывается в" });
  if ((await opens.inputValue()) !== "09:30") {
    await opens.fill("09:30");
    await saving(page, () => opens.press("Enter"));
  }
  const sunday = shop.getByRole("button", { name: "Вс" });
  if ((await sunday.getAttribute("aria-pressed")) !== "true") await saving(page, () => sunday.click());
  // НДС: включили — сразу сохраняется основная ставка (589), выше неё не принимается (591).
  const vat = page.getByRole("region", { name: "Организация" }).getByRole("checkbox", { name: "Плательщик НДС" });
  if (await vat.isChecked()) await saving(page, () => vat.click());
  await saving(page, () => vat.click());
  const rate = await openSetting(page, "Плательщик НДС");
  await expect(rate.getByRole("textbox")).toHaveValue("16");
  await rate.getByRole("textbox").fill("100");
  await expect(rate.getByRole("alert")).toHaveText("Ставка НДС — от 0 до 16 %");
  await rate.getByRole("textbox").press("Escape");
  // Форма не та, что в наименовании и номере, — подсказка у строк; пустое наименование не сохраняется (590).
  const name = await openSetting(page, "Наименование");
  await typeSetting(page, "Наименование", "ИП «Демо»");
  await pickSetting(page, "Форма", "ТОО");
  await expect(name).toContainText("выбрана форма ТОО, проверьте наименование");
  await pickSetting(page, "Форма", "ИП");
  await expect(name).not.toContainText("проверьте наименование");
  await name.getByRole("textbox").fill("");
  await expect(name.getByRole("alert")).toHaveText("Укажите наименование организации");
  await name.getByRole("textbox").press("Escape");
  const iban = await openSetting(page, "Номер счёта (IBAN)");
  await iban.getByRole("textbox").fill("KZ86125KZT5004100101");
  await iban.getByRole("textbox").press("Enter");
  await expect(iban.getByRole("alert")).toContainText("Номер счёта с ошибкой");
  await typeSetting(page, "Номер счёта (IBAN)", "KZ86125KZT5004100100");
  await expect(iban.getByRole("alert")).toHaveCount(0);
  await go(page, "#/home");
  await go(page, "#/settings/company");
  await expect(await openSetting(page, "Часы работы")).toContainText("09:30–");
  await expect(await openSetting(page, "Плательщик НДС")).toContainText("16");
  await expect((await openSetting(page, "Телефон")).getByRole("textbox")).toHaveValue("+7 701 000 00 00");
  // Один часовой пояс — выбирать нечего (592).
  await go(page, "#/settings/general");
  await expect(await openSetting(page, "Часовой пояс")).toContainText("UTC+5");
});

test("«Связь и копии»: копия создаётся, скачивается с PIN-кодом и загружается обратно; выгрузка — архив Excel", async ({ page }) => {
  await enter(page);
  await go(page, "#/settings/sync");
  await openSetting(page, "Новая копия");
  await page.getByRole("button", { name: "Скачать копию сейчас" }).click();
  await expect(page.getByRole("dialog", { name: "Скачать копию" })).toBeVisible({ timeout: 30_000 });
  const [copy] = await Promise.all([page.waitForEvent("download"), confirmPin(page)]);
  expect(copy.suggestedFilename()).toMatch(/^Копия магазина \d{4}-\d\d-\d\d\.retailcopy$/);
  const file = readFileSync(await copy.path());
  // Содержимое зашифровано: ни архива, ни названий таблиц в файле не видно.
  expect(file.subarray(0, 2).toString()).not.toBe("PK");
  expect(file.includes("products")).toBe(false);
  await expect(page.getByRole("region", { name: "Резервные копии" }).locator(".uk-nset-ev").nth(2)).toContainText("вручную");

  await openSetting(page, "Восстановление из копии");
  await page.getByRole("button", { name: "Восстановить из копии" }).click();
  const panel = page.getByRole("dialog", { name: "Восстановить из копии" });
  await panel.locator("input[type=file]").setInputFiles({ name: "копия.retailcopy", mimeType: "application/octet-stream", buffer: file });
  await expect(panel.getByRole("button", { name: "Копия" })).toContainText("из файла");
  await panel.locator("input[type=file]").setInputFiles({ name: "чужое.txt", mimeType: "text/plain", buffer: Buffer.from("не копия") });
  await expect(panel.getByRole("alert").first()).toContainText("не резервная копия");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await openSetting(page, "Все данные магазина");
  await page.getByRole("button", { name: "Выгрузить все данные" }).click();
  const [zip] = await Promise.all([page.waitForEvent("download"), confirmPin(page)]);
  expect(zip.suggestedFilename()).toMatch(/\.zip$/);
  expect(readFileSync(await zip.path()).subarray(0, 2).toString()).toBe("PK");
});

test("«Печать»: форма приёмки по умолчанию — сразу в окне печати; копия чека при возврате включена", async ({ page }) => {
  await enter(page);
  const api = await apiAs(page, seed.users["Дарья"].badge);
  const before = await api<Record<string, unknown>>("GET", "/core/settings/print");
  await go(page, "#/settings/print");
  await expect(page.getByRole("checkbox", { name: "Копия чека для магазина при возврате" })).toBeChecked();
  // «Чеки», «Этикетки», «Документы» — второй ряд вкладок (ADR-0112 п. 10).
  const parts = page.getByRole("navigation", { name: "Части раздела «Печать»" });
  await expect(page.getByRole("region", { name: "Принтер этикеток" })).toHaveCount(0);
  await parts.getByRole("link", { name: "Этикетки" }).click();
  await expect(page.getByRole("region", { name: "Принтер этикеток" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Чековый принтер" })).toHaveCount(0);
  await parts.getByRole("link", { name: "Документы" }).click();
  await pickSetting(page, "Приёмка", "Приходный ордер (З-1)");
  const list = await api<{ rows: { id: string; status: string }[] }>("GET", "/stock/receipts");
  const posted = list.rows.find((r) => r.status === "posted");
  if (!posted) throw new Error("нет проведённой приёмки: её создаёт stock.spec.ts");
  await go(page, `#/stock/receipts/${posted.id}`);
  await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
  await expect(page.getByRole("dialog").getByRole("radio", { name: /Приходный ордер/ })).toBeChecked();
  await api("POST", "/core/settings/print", before);
});
