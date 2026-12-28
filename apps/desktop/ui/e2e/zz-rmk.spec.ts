import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiAs, closeShift, closeStep, finishShift, leaveShift, menuCloseShift, openSetting, pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Касса (В2, ADR-0038, ADR-0041): открытие смены → продажа (поиск, размер, оплата картой) → «Чек проведён» → история → возврат
 * по чеку с PIN → внесение с PIN → закрытие смены (должно быть в кассе = посчитано). Суммы считает сервер.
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

async function confirmPin(page: Page, title: string | RegExp, ok: string) {
  const d = page.getByRole("dialog", { name: title });
  await d.getByLabel("PIN-код").fill("4821");
  await d.getByRole("button", { name: ok, exact: true }).click();
}

test("Касса: смена → продажа → чек → возврат → внесение → закрытие смены", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/pos";
  });
  // Смена могла остаться открытой от прошлого прогона — тогда сразу продажа.
  const open = page.getByRole("button", { name: "Открыть смену" });
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  await expect(open.or(sale)).toBeVisible();
  if (await open.isVisible()) {
    await open.click();
  }
  await expect(sale).toBeVisible();

  // Поиск → размер в чек; итог — от сервера.
  await page.getByLabel("Сканер или поиск товара").fill("Сапоги");
  await page.getByRole("button", { name: /, размер / }).first().click();
  const table = page.getByRole("table", { name: "Чек" });
  await expect(table.locator("tbody tr")).toHaveCount(1);
  const total = page.getByRole("status", { name: /^Итого: / });
  await expect(total).not.toHaveAttribute("aria-label", "Итого: 0 ₸");
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  // Товар мог закончиться в прошлых сценариях — тогда продажа без остатка с PIN.
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  const payDlg = page.getByRole("dialog", { name: /^Оплата картой · / });
  await expect(noStock.or(payDlg)).toBeVisible();
  if (await noStock.isVisible()) await confirmPin(page, "Нет на складе", "Продать");
  await page.getByRole("dialog", { name: /^Оплата картой · / }).getByRole("button", { name: "Провести оплату" }).click();
  const done = page.getByRole("dialog", { name: /^Чек № \d+ проведён$/ });
  await expect(done).toBeVisible();
  const no = ((await done.getByRole("heading").innerText()).match(/№ (\d+)/) ?? [])[1];
  // 289: № фискального чека — только цифры, ошибка у поля.
  await done.getByLabel("№ фискального чека (внешняя касса), необязательно").fill("102 418");
  await expect(done.getByRole("alert")).toContainText("только цифры");
  await expect(done.getByLabel("№ фискального чека (внешняя касса), необязательно")).toHaveValue("102418");
  await done.getByRole("button", { name: "Готово" }).click();
  await expect(table).toHaveCount(0);

  // История → чек → возврат по чеку с PIN.
  await page.getByRole("button", { name: /^История F7$/ }).click();
  await page.getByRole("dialog", { name: "История чеков смены" }).getByRole("link", { name: `Чек № ${no}`, exact: true }).or(page.getByRole("button", { name: `Чек № ${no}`, exact: true })).first().click();
  const check = page.getByRole("dialog", { name: `Чек № ${no}` });
  await expect(check).toContainText("Фискальный чек: 102418");
  await check.getByRole("button", { name: "Оформить возврат" }).click();
  const ret = page.getByRole("dialog", { name: `Возврат по чеку № ${no}` });
  await pick(ret, "Причина возврата", "Не подошёл размер");
  await ret.getByRole("button", { name: /^Вернуть / }).click();
  await confirmPin(page, /^Вернуть /, "Вернуть");
  // Возврат — своя серия номеров «№ N‑В» (замечание 276).
  await expect(page.getByRole("dialog", { name: /^Возврат № \d+‑В проведён$/ })).toBeVisible();
  await page.getByRole("button", { name: "Готово" }).click();

  // Внесение с PIN.
  await page.getByRole("button", { name: /^Внесение \/ изъятие F8$/ }).click();
  const cash = page.getByRole("dialog", { name: "Внесение / изъятие" });
  await cash.getByLabel("Сумма").fill("5000");
  await pick(cash, "Причина", "Размен");
  await cash.getByRole("button", { name: "Провести" }).click();
  await confirmPin(page, /^Внесение /, "Провести");
  await expect(page.getByText(/^Внесено 5\s000\s₸$/)).toBeVisible();

  // 1147: посчитали на 200 ₸ больше — «Исправить остаток»: излишек с причиной, дальше касса считает от этой суммы.
  await page.getByRole("button", { name: /^Внесение \/ изъятие F8$/ }).click();
  await cash.getByRole("radio", { name: "Исправить остаток" }).click();
  const was = Number((await cash.locator(".uk-rmk__row", { hasText: "Должно быть в кассе" }).locator("span").nth(1).innerText()).replace(/\D/g, ""));
  const counted = cash.getByLabel("Посчитайте наличные в кассе");
  await counted.fill(String(was));
  await cash.getByRole("button", { name: "Провести" }).click();
  await expect(cash.getByRole("alert").first()).toContainText("Сходится с программой");
  await counted.fill(String(was + 200));
  await expect(cash.locator(".uk-rmk__row", { hasText: "Расхождение" })).toContainText(/\+200\s₸ излишек/);
  await pick(cash, "Причина", /^Ошибка сдачи/);
  await cash.getByRole("button", { name: "Провести" }).click();
  await confirmPin(page, /излишек$/, "Провести");
  await expect(page.getByText(/^Остаток в кассе исправлен: /)).toBeVisible();

  // Закрытие смены: посчитано = должно быть, расхождения нет.
  await menuCloseShift(page);
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  const expected = close.locator(".uk-rmk__row", { hasText: "Должно быть в кассе" }).locator("span").nth(1);
  await expect(expected).toBeVisible();
  const sum = (await expected.innerText()).replace(/[^\d,]/g, "");
  expect(Number(sum)).toBe(was + 200);
  await close.getByLabel("Посчитайте наличные в кассе").fill(sum);
  await closeStep(close, "Размен на завтра");
  await close.getByLabel("Оставить на размен на завтра").fill("5000");
  // Z-отчёт не введён — об этом сказано на последнем шаге (ADR-0040 п. 1, ADR-0078).
  await finishShift(page);
  await leaveShift(page);
  // Остаток прошлой смены — на начало следующей.
  await expect(page.getByRole("status", { name: /^В кассе с прошлой смены: 5\s000\s₸$/ })).toBeVisible();
});

async function box(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error("нет на экране");
  return b;
}

async function css(l: Locator, prop: string) {
  return l.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
}

/** Размер товара в наличии из списка под полем скана; не нашлось — любой. */
async function addFound(page: Page, text = "Сапоги") {
  await page.getByLabel("Сканер или поиск товара").fill(text);
  const sizes = page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: /, размер / });
  await expect(sizes.first()).toBeVisible();
  const inStock = sizes.filter({ hasText: "·" });
  await ((await inStock.count()) ? inStock.first() : sizes.first()).click();
}

test("касса по макету RMK, кассовый размер (ADR-0041) и замечания 267, 268, 278–287, 291, 292", async ({ page }) => {
  await enter(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => {
    window.location.hash = "#/pos";
  });
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  const openDlg = page.getByRole("dialog", { name: "Открытие смены" });
  await expect(openDlg.or(sale)).toBeVisible();
  if (await openDlg.isVisible()) {
    // 282, 1144: дата, «‹ На главную», вошедший — «✓ Имя», остаток прошлой смены; «Открыть смену» 60 px (ADR-0078, ADR-0113).
    await expect(openDlg.getByText(/^[А-ЯЁ][а-яё]+, \d{1,2} [а-яё]+$/)).toBeVisible();
    await expect(openDlg.getByRole("button", { name: "‹ На главную" })).toBeVisible();
    await expect(openDlg.getByText("✓ Дарья С.")).toBeVisible();
    await expect(openDlg.getByRole("status", { name: /^В кассе/ })).toBeVisible();
    const openBtn = openDlg.getByRole("button", { name: "Открыть смену" });
    expect((await box(openBtn)).height).toBeGreaterThanOrEqual(60);
    await openBtn.click();
  }
  await expect(sale).toBeVisible();

  // 326 (ТЗ ревизии 255): слева «←» и «Касса», справа точка связи и значки с подсказками; первый — колокольчик кассы (ADR-0084).
  const bar = page.locator(".uk-rmk__bar");
  expect((await box(page.getByRole("button", { name: "На главную" }))).height).toBe(40);
  // Стрелка — тот же значок, что «Назад» во всей программе, а не знак из шрифта системы.
  await expect(bar.getByRole("button", { name: "На главную" }).locator("svg")).toBeVisible();
  await expect(bar.getByRole("button", { name: "На главную" })).toHaveText("");
  await expect(page.getByRole("heading", { name: "Касса", exact: true })).toBeVisible();
  await expect(bar.getByRole("img", { name: "На связи" })).toBeVisible();
  for (const name of ["Состав смены", "Отчёт о смене", "Заблокировать кассу", "Закрыть смену"]) {
    await expect(bar.getByRole("button", { name })).toHaveAttribute("data-tip", name);
  }
  await expect(bar.getByRole("button", { name: /^Уведомления: непрочитанных/ })).toBeVisible();
  // «Отчёт о смене» — продажи, возвраты, выручка, наличными, картой, в кассе; «Печать»; не фискальный X-отчёт.
  await bar.getByRole("button", { name: "Отчёт о смене" }).click();
  const report = page.getByRole("dialog", { name: "Отчёт о смене" });
  for (const row of ["Продажи", "Возвраты", "Выручка", "Наличными", "Картой", "В кассе по программе"]) await expect(report.getByText(row, { exact: true })).toBeVisible();
  await expect(report.getByRole("button", { name: "Печать" })).toBeVisible();
  await expect(report).toContainText("не фискальный X-отчёт");
  await report.getByRole("button", { name: "Закрыть" }).first().click();
  // «Состав смены» — окно с началом и окончанием работы.
  await bar.getByRole("button", { name: "Состав смены" }).click();
  await expect(page.getByRole("dialog", { name: "Состав смены" })).toBeVisible();
  await page.keyboard.press("Escape");
  // Узкое окно: точка связи и ☰ с теми же пунктами, «Закрыть смену» — последним.
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(bar.getByRole("button", { name: "Отчёт о смене" })).toBeHidden();
  await bar.getByRole("button", { name: "Меню кассы" }).click();
  const menu = page.getByRole("menu", { name: "Меню кассы" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Состав смены", "Отчёт о смене", "Заблокировать кассу", "Закрыть смену"]);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 900 });
  // Один на смене — он и продавец (ADR-0041); подпись «Продавец» (283).
  await expect(page.getByText("Продавец", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Продавец", exact: true })).toContainText("Дарья С.");
  // Поле скана 56 px, текст 17 px.
  const scan = page.getByLabel("Сканер или поиск товара");
  expect((await box(scan)).height).toBeGreaterThanOrEqual(56);
  expect(await css(scan, "font-size")).toBe("17px");

  // Поиск: подсказка про остаток (283); размер в чек — фокус снова в поле скана (281).
  await scan.fill("Сапоги");
  await expect(page.getByText("Цифра после точки — остаток в магазине.", { exact: false })).toBeVisible();
  await addFound(page);
  await expect(page.getByRole("status").filter({ hasText: /^Добавлено: / })).toBeVisible();
  await expect(scan).toBeFocused();
  // 280: «Позиций» — строки чека, а не штуки.
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Больше: / }).click();
  await expect(page.locator(".uk-rmk__row", { hasText: "Позиций" })).toContainText("1");

  // «Оплатить» — 76 px, 22 px, на красном; подписи клавиш на плитках.
  const payBtn = page.getByRole("button", { name: /^Оплатить .* F2$/ });
  expect((await box(payBtn)).height).toBeGreaterThanOrEqual(76);
  expect(await css(payBtn, "font-size")).toBe("22px");
  for (const k of [/^Возврат F3$/, /^Отложенные · \d+ F4$/, /^История F7$/, /^Внесение \/ изъятие F8$/]) await expect(page.getByRole("button", { name: k })).toBeVisible();
  // Клавиши F9 / F10 / F11 — способ оплаты.
  const methods = page.getByRole("radiogroup", { name: "Способ оплаты" });
  await page.keyboard.press("F10");
  await expect(methods.getByRole("radio", { name: /^Карта/ })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("F9");
  await expect(methods.getByRole("radio", { name: /^Наличные/ })).toHaveAttribute("aria-checked", "true");
  // F4 — отложенные, Esc — закрыть, фокус — в поле скана (281).
  await page.keyboard.press("F4");
  await expect(page.getByRole("dialog", { name: "Отложенные чеки" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Отложенные чеки" })).toHaveCount(0);
  await expect(scan).toBeFocused();

  // 278: ручная скидка процентом — сумму считает сервер; PIN — окно кассы.
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: "Скидка" }).click();
  const disc = page.getByRole("dialog", { name: /^Скидка · / });
  await disc.getByRole("radio", { name: "Процентом, %" }).click();
  await disc.getByLabel("Скидка на строку, %").fill("10");
  await expect(disc.locator(".uk-rmk__row", { hasText: "Скидка на строку" })).toContainText("₸");
  await disc.getByRole("button", { name: "Дальше — PIN-код" }).click();
  await confirmPin(page, "Ручная скидка", "Применить");
  await expect(page.getByRole("table", { name: "Чек" }).locator('td[data-c="ds"]', { hasText: /^−/ }).first()).toBeVisible();

  // 279: нет на складе — «на складе N, в чеке M», текст не повторяет заголовок; 388: в строке — «В чеке 3, в наличии 2».
  const more = page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Больше: / });
  for (let i = 0; i < 30 && !(await page.getByRole("table", { name: "Чек" }).getByText(/в наличии \d+$/).first().isVisible()); i++) await more.click();
  await page.keyboard.press("F2");
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  await expect(noStock).toContainText(/на складе \d+, в чеке \d+/);
  expect(await noStock.locator(".uk-cf__text").innerText()).not.toMatch(/^Нет на складе/);
  await noStock.getByRole("button", { name: "Отмена" }).click();
  // Чек обратно к одной штуке.
  const less = page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Меньше: / });
  for (let i = 0; i < 32; i++) await less.click();

  // Смешанная: «Наличными / Картой» в правой колонке (макет RMK); окно оплаты — быстрые суммы и «Отмена» (268).
  await page.keyboard.press("F11");
  const side = page.getByRole("complementary", { name: "Итог и оплата" });
  await side.getByLabel("Наличными").fill("1000");
  await expect(side.getByLabel("Картой")).not.toHaveValue("остальное");
  await page.keyboard.press("F2");
  const ns = page.getByRole("dialog", { name: "Нет на складе" });
  const pay = page.getByRole("dialog", { name: /^Смешанная оплата · / });
  await expect(ns.or(pay)).toBeVisible();
  if (await ns.isVisible()) await confirmPin(page, "Нет на складе", "Продать");
  await expect(pay.getByRole("button", { name: "Отмена" })).toBeVisible();
  await pay.getByRole("button", { name: "Без сдачи" }).click();
  // Сумма — с пробелами разрядов (замечание 318).
  await expect(pay.getByLabel("Получено от покупателя")).toHaveValue("1 000");
  await pay.getByLabel("Получено от покупателя").fill("2000");
  await expect(pay.getByRole("status", { name: /^Сдача: 1/ })).toBeVisible();
  await page.keyboard.press("Enter");
  const done = page.getByRole("dialog", { name: /^Чек № \d+ проведён$/ });
  await expect(done).toBeVisible();
  await expect(done.locator(".uk-rmk__row", { hasText: "Получено" })).toBeVisible();
  const no = ((await done.getByRole("heading").innerText()).match(/№ (\d+)/) ?? [])[1];
  await page.keyboard.press("Enter");
  await expect(done).toHaveCount(0);

  // 291: уведомление не перекрывает плитки.
  await addFound(page);
  await page.keyboard.press("F4");
  await page.getByRole("button", { name: /^Отложить текущий чек/ }).click();
  const toast = page.locator(".uk-rmk__toast");
  await expect(toast).toBeVisible();
  const keysTop = (await box(page.getByRole("navigation", { name: "Операции" }))).y;
  const t = await box(toast);
  expect(t.y + t.height).toBeLessThanOrEqual(keysTop);

  // 284: история — итоги, поиск, «Оплата»; 287: чек — дата без секунд, «‹ История», получено и сдача.
  await page.keyboard.press("F7");
  const hist = page.getByRole("dialog", { name: "История чеков смены" });
  await expect(hist.getByText(/^Продажи · \d+ (чек|чека|чеков)$/)).toBeVisible();
  await expect(hist.getByRole("columnheader", { name: "Оплата" })).toBeVisible();
  await expect(hist.getByRole("cell", { name: "Смешанная" }).first()).toBeVisible();
  await hist.getByPlaceholder("Номер чека или скан штрихкода чека").fill(String(no));
  await hist.getByRole("link", { name: `Чек № ${no}`, exact: true }).or(hist.getByRole("button", { name: `Чек № ${no}`, exact: true })).first().click();
  const check = page.getByRole("dialog", { name: `Чек № ${no}` });
  await expect(check.getByRole("button", { name: "‹ История" })).toBeVisible();
  await expect(check.locator(".uk-rmk__meta")).toContainText(/\d\d\.\d\d\.\d{4}, \d\d:\d\d/);
  await expect(check.locator(".uk-rmk__meta")).not.toContainText(/\d\d:\d\d:\d\d/);
  await expect(check.getByText(/^Наличными \(получено 2\s000\s₸, сдача 1\s000\s₸\)$/)).toBeVisible();
  // 286: возврат с причиной «Другое» — своими словами; 287: возврат виден в чеке продажи.
  await check.getByRole("button", { name: "Оформить возврат" }).click();
  const ret = page.getByRole("dialog", { name: `Возврат по чеку № ${no}` });
  await pick(ret, "Причина возврата", "Другое");
  await ret.getByRole("button", { name: /^Вернуть / }).click();
  await expect(ret.getByRole("alert")).toContainText("своими словами");
  await ret.getByLabel("Причина своими словами").fill("не подошёл подъём");
  await ret.getByRole("button", { name: /^Вернуть / }).click();
  await confirmPin(page, /^Вернуть /, "Вернуть");
  await page.getByRole("dialog", { name: /^Возврат № \d+‑В проведён$/ }).getByRole("button", { name: "Готово" }).click();
  await page.keyboard.press("F7");
  await page.getByRole("dialog", { name: "История чеков смены" }).getByRole("link", { name: `Чек № ${no}`, exact: true }).or(page.getByRole("button", { name: `Чек № ${no}`, exact: true })).first().click();
  await expect(page.getByRole("dialog", { name: `Чек № ${no}` }).getByText(/^Возврат № \d+‑В · /)).toBeVisible();
  await page.keyboard.press("Escape");

  // 285: внесение / изъятие — выбор рядом, подпись «Причина», «Другое» — в примечании.
  await page.keyboard.press("F8");
  const cash = page.getByRole("dialog", { name: "Внесение / изъятие" });
  const [a, b] = [await box(cash.getByRole("radio", { name: /^Внесение/ })), await box(cash.getByRole("radio", { name: /^Изъятие/ }))];
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  await expect(cash.getByText("Причина", { exact: true })).toBeVisible();
  await cash.getByLabel("Сумма").fill("100");
  await pick(cash, "Причина", "Другое");
  await cash.getByRole("button", { name: "Провести" }).click();
  await expect(cash.getByRole("alert")).toContainText("в примечании");
  await page.keyboard.press("Escape");

  // 267: ~930 px — полоса в одну строку; уже 1050 px — одна колонка.
  await page.setViewportSize({ width: 930, height: 800 });
  expect((await box(bar)).height).toBeLessThan(64);
  const sideBox = await box(side.locator(".uk-rmk__card").first());
  const checkBox = await box(page.getByRole("region", { name: "Чек" }).or(page.locator("section.uk-rmk__check")).first());
  expect(sideBox.y).toBeGreaterThanOrEqual(checkBox.y + checkBox.height - 1);
  await page.setViewportSize({ width: 1440, height: 900 });

  // 292: после выхода из кассы подсказка значка меню не всплывает под неподвижным курсором.
  const back = page.getByRole("button", { name: "На главную" });
  await back.click();
  await expect(page.getByRole("heading", { name: "Касса", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.dataset.nohover)).toBe("true");
  const tip = await page.locator("[data-menu-toggle]").evaluate((el) => getComputedStyle(el, "::after").content);
  expect(tip === "none" || tip === "normal").toBe(true);
  await page.evaluate(() => {
    window.location.hash = "#/pos";
  });
  await closeShift(page);
});

test("«Настройки › Печать»: после оплаты — «Печатать» / «Не печатать» / «Спрашивать», для этого компьютера", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/settings/print";
  });
  const after = (await openSetting(page, "После оплаты")).getByRole("radiogroup");
  await expect(after.getByRole("radio", { name: "Спрашивать" })).toHaveAttribute("aria-checked", "true");
  await after.getByRole("radio", { name: "Печатать", exact: true }).click();
  expect(await page.evaluate(() => window.localStorage.getItem("retail.after_pay"))).toBe("print");
  await after.getByRole("radio", { name: "Спрашивать" }).click();
  expect(await page.evaluate(() => window.localStorage.getItem("retail.after_pay"))).toBeNull();
});

test("касса b1.9: возврат по поиску чека (275), ошибки до PIN и у поля (277, 269), закрытие — поля, затем вопросы (270, 271), таблица в ширину (266)", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/pos";
  });
  const open = page.getByRole("button", { name: "Открыть смену" });
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  await expect(open.or(sale)).toBeVisible();
  if (await open.isVisible()) {
    await open.click();
  }
  // Продажа картой — чек для возврата.
  await page.getByLabel("Сканер или поиск товара").fill("Сапоги");
  await page.getByRole("button", { name: /, размер / }).first().click();
  // 266: «Сумма» и × видны без прокрутки на 1330 / 930 / 640.
  for (const width of [1330, 930, 640]) {
    await page.setViewportSize({ width, height: 900 });
    const wrap = page.getByRole("table", { name: "Чек" }).locator("xpath=ancestor::*[contains(@class,'uk-rmk__lines')][1]");
    await expect.poll(() => wrap.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(page.getByRole("table", { name: "Чек" }).getByRole("columnheader", { name: "Сумма" })).toBeVisible();
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  // Раскладку меняет обработчик `resize` (`useRoom`): до него видна «Скидка» узкого окна, она тут же скроется.
  await expect(page.getByRole("table", { name: "Чек" }).getByRole("columnheader", { name: "Скидка" })).toBeVisible();
  // 277: скидка больше суммы строки — ошибка у поля до PIN.
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: "Скидка" }).click();
  const disc = page.getByRole("dialog", { name: /^Скидка · / });
  await disc.getByLabel("Скидка на строку").fill("999999");
  await disc.getByRole("button", { name: "Дальше — PIN-код" }).click();
  await expect(disc.getByRole("alert")).toContainText("Скидка");
  await expect(page.getByLabel("PIN-код")).toHaveCount(0);
  // 269: ошибка уходит, как только поле исправляют.
  await disc.getByLabel("Скидка на строку").fill("1");
  await expect(disc.getByRole("alert")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  const payDlg = page.getByRole("dialog", { name: /^Оплата картой · / });
  await expect(noStock.or(payDlg)).toBeVisible();
  if (await noStock.isVisible()) await confirmPin(page, "Нет на складе", "Продать");
  await payDlg.getByRole("button", { name: "Провести оплату" }).click();
  const done = page.getByRole("dialog", { name: /^Чек № \d+ проведён$/ });
  const no = ((await done.getByRole("heading").innerText()).match(/№ (\d+)/) ?? [])[1];
  await done.getByRole("button", { name: "Готово" }).click();
  // 275, 327: «Возврат» — одно поле «Номер чека или скан», подходящие чеки при наборе, выбор сразу открывает возврат.
  await page.getByRole("button", { name: /^Возврат F3$/ }).click();
  const find = page.getByRole("dialog", { name: "Возврат: найти чек" });
  await find.getByLabel("Номер чека или скан").fill(String(no));
  const found = find.getByRole("listbox", { name: "Подходящие чеки" });
  await expect(found.getByText(new RegExp(`^Чек № ${no} · `))).toBeVisible();
  // 364: строка нажимается целиком, справа «›», кнопки «Вернуть» нет.
  await expect(found.getByRole("button", { name: "Вернуть" })).toHaveCount(0);
  const row = found.getByRole("option").filter({ hasText: new RegExp(`^Чек № ${no} · `) }).first();
  await expect(row.locator(".uk-rmk__item-go")).toHaveText("›");
  // 365: дата — маска, ошибка у поля и календарь.
  const date = find.getByRole("textbox", { name: "Дата покупки, необязательно" });
  await date.pressSequentially("32132026");
  await expect(date).toHaveValue("32.13.2026");
  await expect(find.getByRole("alert")).toBeVisible();
  await expect(find.getByRole("button", { name: "Календарь: Дата покупки, необязательно" })).toBeVisible();
  await date.fill("");
  await row.click();
  await expect(page.getByRole("dialog", { name: `Возврат по чеку № ${no}` })).toBeVisible();
  await page.keyboard.press("Escape");
  // 277: изъятие больше наличных — ошибка до PIN.
  await page.getByRole("button", { name: /^Внесение \/ изъятие F8$/ }).click();
  const cash = page.getByRole("dialog", { name: "Внесение / изъятие" });
  // 375: «Внесение» / «Изъятие» — одной строкой; причина на всю ширину, «Выберите причину»; без «Финансы › Расходы».
  await expect(cash.getByRole("radio")).toHaveText(["Внесение", "Изъятие", "Исправить остаток"]);
  const radios = await cash.getByRole("radio").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(radios).size).toBe(1);
  await expect(cash.getByRole("button", { name: "Причина", exact: true })).toContainText("Выберите причину");
  const [pickW, amountW] = [
    (await cash.getByRole("button", { name: "Причина", exact: true }).boundingBox())?.width ?? 0,
    (await cash.getByLabel("Сумма").boundingBox())?.width ?? 1,
  ];
  expect(pickW).toBeGreaterThanOrEqual(amountW - 2);
  await expect(cash.getByText(/Финансы › Расходы/)).toHaveCount(0);
  await cash.getByRole("radio", { name: "Изъятие" }).click();
  await cash.getByLabel("Сумма").fill("9999999");
  await pick(cash, "Причина", /^Инкассация/);
  await cash.getByRole("button", { name: "Провести" }).click();
  await expect(cash.getByRole("alert")).toContainText("Изъять можно не больше");
  await page.keyboard.press("Escape");
  // ADR-0052: началась полная инвентаризация — касса сама это видит, «Оплатить» неактивна; отменили счёт — продаёт снова.
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const confirmation = { by: "pin", pin: "4821", user_id: null };
  const inv = await call<{ id: string; number: number }>("POST", "/stock/inventories", { kind: "full", confirmation });
  await page.getByLabel("Сканер или поиск товара").fill("Сапоги");
  await page.getByRole("button", { name: /, размер / }).first().click();
  await expect(page.getByRole("alert").filter({ hasText: `Идёт инвентаризация № ${inv.number}` })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /^Оплатить / })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Возврат F3$/ })).toHaveCount(0);
  await call("POST", `/stock/inventories/${inv.id}/cancel`, { confirmation });
  await call("POST", `/stock/inventories/${inv.id}/delete`, {});
  await expect(page.getByRole("button", { name: /^Оплатить / })).toBeEnabled({ timeout: 20_000 });
  await expect(page.getByText(/Идёт инвентаризация/)).toHaveCount(0);
  await page.getByRole("table", { name: "Чек" }).locator("tbody tr").getByRole("button", { name: /^(Убрать|Удалить)/ }).first().click();
  // 270, 271: отложенный чек и расхождение без причины — сначала ошибка у поля; расхождение — сразу при вводе.
  await page.getByLabel("Сканер или поиск товара").fill("Сапоги");
  await page.getByRole("button", { name: /, размер / }).first().click();
  await page.getByRole("button", { name: /^Отложенные/ }).click();
  await page.getByRole("button", { name: /^Отложить текущий чек/ }).click();
  await menuCloseShift(page);
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  await close.getByLabel("Посчитайте наличные в кассе").fill("1");
  await expect(close.getByText(/излишек|недостача/)).toBeVisible();
  await close.getByRole("button", { name: "Далее" }).click();
  await expect(close.getByRole("alert")).toContainText("выберите причину");
  await expect(close.getByLabel("Посчитайте наличные в кассе")).toBeVisible();
  await page.keyboard.press("Escape");
  await closeShift(page);
});

/** Текст экрана, подсказки и подписи для чтения с экрана — без «РМК» (решение владельца 20.12.2026: везде «Касса»). */
async function noRmk(page: Page, where: string) {
  const found = await page.evaluate(() => {
    const attrs = Array.from(document.querySelectorAll("[aria-label], [title], [data-tip], [placeholder]")).flatMap((el) =>
      ["aria-label", "title", "data-tip", "placeholder"].map((a) => el.getAttribute(a) ?? ""),
    );
    return [document.body.innerText, document.title, ...attrs].filter((s) => s.includes("РМК"));
  });
  expect(found, where).toEqual([]);
}

test("в интерфейсе нет слова «РМК» — везде «Касса», кнопка меню «КАССА»", async ({ page }) => {
  await enter(page);
  const menu = page.getByRole("navigation", { name: "Главное меню" });
  await expect(menu.getByRole("link", { name: "Касса" })).toHaveText("КАССА");
  await noRmk(page, "Главная");
  for (const [hash, where] of [
    ["#/pos", "касса"],
    ["#/settings", "настройки, роли и права"],
    ["#/stock", "склад"],
  ]) {
    await page.evaluate((h) => {
      window.location.hash = h;
    }, hash);
    await page.waitForTimeout(500);
    await noRmk(page, where);
  }
  // Витрина ui-kit, вкладка «Касса».
  await page.evaluate(() => {
    window.location.hash = "#/kit";
  });
  await page.getByRole("navigation", { name: "Раздел витрины" }).getByRole("button", { name: "Касса", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Касса", exact: true })).toBeVisible();
  await noRmk(page, "витрина «Касса»");
});
