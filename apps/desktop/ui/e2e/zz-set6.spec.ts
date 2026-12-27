import { expect, test, type Page } from "@playwright/test";
import { openSetting, pick, saving, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания 1–359, набор 6 «Уведомления» (ADR-0047; макеты NotifyLog и TopBar, ТЗ ревизии 254): тесты действий. */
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

async function notifySettings(page: Page) {
  await page.evaluate(() => {
    window.location.hash = "#/settings/notify";
  });
  await page.getByRole("button", { name: /^Крупный возврат/ }).click();
  await expect(limit(page)).toBeVisible();
}

/** Порог события «Крупный возврат» — в раскрытой настройке (ADR-0084). */
const limit = (page: Page) => page.getByRole("textbox", { name: "Крупный возврат: сумма" });

test("332: единица порога справа от поля, ошибка её не сдвигает", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await enter(page);
  await notifySettings(page);
  const field = limit(page);
  const unit = field.locator("xpath=following-sibling::span[contains(@class,'uk-nset-th__unit')][1]");
  await field.scrollIntoViewIfNeeded();
  const f = await field.boundingBox();
  const u = await unit.boundingBox();
  expect(Math.abs((u?.y ?? 0) + (u?.height ?? 0) / 2 - ((f?.y ?? 0) + (f?.height ?? 0) / 2))).toBeLessThan(4);
  expect(u?.x ?? 0).toBeGreaterThan((f?.x ?? 0) + (f?.width ?? 0));
  // Ошибка не сдвигает единицу; место — от поля: ввод может прокрутить страницу.
  await field.fill("-5");
  await expect(page.getByText("Не меньше 0")).toBeVisible();
  const f2 = await field.boundingBox();
  const u2 = await unit.boundingBox();
  expect(Math.abs((u2?.x ?? 0) - (u?.x ?? 0))).toBeLessThan(1);
  expect(Math.abs((u2?.y ?? 0) - (f2?.y ?? 0) - ((u?.y ?? 0) - (f?.y ?? 0)))).toBeLessThan(1);
  await field.press("Escape");
});

test("333, 334: «−5» — «Не меньше 0» у поля сразу и не сохраняется; «20000» → «20 000» при наборе", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await enter(page);
  await notifySettings(page);
  const field = limit(page);
  await field.fill("20000");
  await expect(field).toHaveValue("20 000");
  await field.fill("-5");
  await expect(page.getByText("Не меньше 0")).toBeVisible();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.press("Enter");
  await expect(page.getByRole("button", { name: /^Крупный возврат/ })).toContainText("От 20 000 ₸");
  await field.press("Escape");
  await expect(field).toHaveValue("20 000");
});

test("335, 336: роли по порядку; порог сохраняется сразу и един для всех ролей, выключатель — у роли", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await enter(page);
  await notifySettings(page);
  await page.getByRole("button", { name: "Роль", exact: true }).click();
  const options = await page.getByRole("listbox", { name: "Роль" }).getByRole("option").allInnerTexts();
  expect(options.slice(0, 3)).toEqual(["Владелец", "Управляющий", "Продавец"]);
  await page.keyboard.press("Escape");
  const field = limit(page);
  await field.fill("25 000");
  await saving(page, () => field.press("Enter"));
  await pick(page, "Роль", "Продавец");
  await expect(page.getByRole("button", { name: "Роль", exact: true })).toContainText("Продавец");
  // У продавца это событие выключено, у владельца — новый порог.
  await expect(page.getByRole("button", { name: /^Крупный возврат/ })).toContainText("Выключено");
  await pick(page, "Роль", "Владелец");
  await expect(page.getByRole("button", { name: /^Крупный возврат/ })).toContainText("От 25 000 ₸");
  if (!(await field.isVisible())) await page.getByRole("button", { name: /^Крупный возврат/ }).click();
  await field.fill("20 000");
  await saving(page, () => field.press("Enter"));
});

test("337: тихие часы «25:99» — поле красное, ошибка у полей сразу", async ({ page }) => {
  await enter(page);
  await notifySettings(page);
  await openSetting(page, "Тихие часы Telegram");
  const from = page.getByRole("textbox", { name: "Тихие часы: с" });
  await from.fill("25:99");
  await expect(from).toHaveAttribute("aria-invalid", "true");
  const err = page.getByText("Время — от 00:00 до 23:59");
  await expect(err).toBeVisible();
  const [c, d] = await err.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--danger)";
    document.body.append(probe);
    const danger = getComputedStyle(probe).color;
    probe.remove();
    return [getComputedStyle(el).color, danger];
  });
  expect(c).toBe(d);
  await from.press("Escape");
  await expect(from).toHaveValue("22:00");
});

async function journal(page: Page) {
  await page.evaluate(() => {
    window.location.hash = "#/notifications";
  });
  await expect(page.getByRole("table", { name: "Все уведомления" })).toBeVisible();
}

test("339, 340, 341, 343, 357: журнал — без строки-пояснения, путь «Все уведомления», «Вчера» и свой период, ⚙ и сортировка", async ({ page }) => {
  await enter(page);
  await journal(page);
  await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Все уведомления");
  await expect(page.getByText(/^Уведомления за 90 дней/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" })).toBeVisible();
  // Сортировка по дате — щелчком по заголовку.
  await page.getByRole("table", { name: "Все уведомления" }).getByRole("button", { name: /^Дата и время/ }).click();
  await expect(page.getByRole("table", { name: "Все уведомления" }).getByRole("columnheader", { name: /Дата и время/ })).toHaveAttribute("aria-sort", /ascending|descending/);
  // Период: готовые сроки списком, свои даты — календарём (ADR-0102).
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  const panel = page.locator("#filters");
  await panel.getByRole("button", { name: "Период", exact: true }).click();
  const opts = await page.getByRole("listbox", { name: "Период" }).getByRole("option").allInnerTexts();
  expect(opts).toEqual(["Всё время", "Сегодня", "Вчера", "7 дней", "30 дней", "90 дней", "Этот месяц", "Прошлый месяц"]);
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("button", { name: "Выбрать даты" })).toBeVisible();
  await panel.getByRole("button", { name: /^Показать/ }).click();
  // 341: пусто по поиску — «Ничего не найдено»; одно состояние на любой период.
  await page.getByPlaceholder("Поиск по тексту уведомления").fill("нет такого уведомления");
  await expect(page.getByText("Ничего не найдено. Измените поиск или фильтры")).toBeVisible();
  // Поиск запоминается, как в других списках, — следующему тесту вернуть полный список.
  const saved = page.waitForResponse((r) => r.url().endsWith("/core/prefs") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Очистить поиск" }).click();
  await saved;
});

test("журнал по макету NotifyLog: галочки в строках, «Выбрано: N», «Отметить прочитанными» и «✕»; ✓✓ в журнале нет; дата прочитанных не жирная", async ({ page }) => {
  await enter(page);
  await journal(page);
  const table = page.getByRole("table", { name: "Все уведомления" });
  await expect(page.getByRole("button", { name: /Прочитать все|Отметить все прочитанными/ })).toHaveCount(0);
  await table.locator("tbody tr").first().getByRole("checkbox").check();
  await expect(page.getByText(/^Выбрано: 1/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Отметить прочитанными" })).toBeVisible();
  await page.getByRole("button", { name: "Снять выбор" }).click();
  await expect(page.getByText(/^Выбрано:/)).toHaveCount(0);
  const read = table.locator("tbody tr").filter({ hasText: "Прочитано" }).first();
  if (await read.count()) {
    const w = await read.locator("td").nth(1).evaluate((td) => getComputedStyle(td.querySelector("a, button, b") ?? td).fontWeight);
    expect(Number(w)).toBeLessThan(600);
  }
});

test("346, 347, 353, 358: панель колокольчика — ✓✓ «Отметить все прочитанными», затемнение закрывает только панель, «Закрыта: Дарья С.»", async ({ page }) => {
  await enter(page);
  const before = await page.evaluate(() => window.location.hash);
  await page.getByRole("button", { name: /^Уведомления: непрочитанных/ }).click();
  const center = page.getByRole("dialog", { name: "Центр уведомлений" });
  await expect(center.getByRole("button", { name: "Отметить все прочитанными" })).toHaveAttribute("data-tip", "Отметить все прочитанными");
  await center.getByRole("tab", { name: "Все" }).click();
  const shift = center.getByRole("button", { name: /Смена № \d+ закрыта с/ }).first();
  if (await shift.count()) await expect(shift).toContainText("Закрыта: Дарья С.");
  // Раздел без уведомлений — так и сказано.
  for (const s of ["Персонал и финансы", "Склад", "Система"]) {
    await center.getByRole("button", { name: s, exact: true }).click();
    const empty = center.locator(".uk-nt__empty b");
    if (await empty.count()) await expect(empty).toHaveText(new RegExp(`^В разделе «${s}» уведомлений нет$`));
    await center.getByRole("button", { name: s, exact: true }).click();
  }
  await expect(page.locator(".uk-nt-dim")).toBeVisible();
  // Панель — во всю ширину и до 70 % высоты: при длинном списке середина окна — это уже уведомление, а не затемнение.
  await page.mouse.click(700, 860);
  await expect(center).toHaveCount(0);
  expect(await page.evaluate(() => window.location.hash)).toBe(before);
});

test("344: «Роли и права» на 1280 px — права в два столбца", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/settings/roles";
  });
  const parts = page.locator(".uk-nset-cols").first();
  await expect(parts).toBeVisible();
  const cols = await parts.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
  expect(cols).toBe(2);
});
