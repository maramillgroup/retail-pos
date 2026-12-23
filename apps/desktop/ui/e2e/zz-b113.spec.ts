import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания владельца к набору 1 на b1.12 (360–376, ADR-0047): касса. Проверки действиями, без снимков (ADR-0030). */
const seed = readSeed();


/** «Закрыть смену» — значок на полосе кассы (ТЗ ревизии 255, замечание 326). */
async function menuCloseShift(page: Page) {
  await page.locator(".uk-rmk__bar").getByRole("button", { name: "Закрыть смену" }).click();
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

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

async function openShift(page: Page) {
  await go(page, "#/pos");
  const open = page.getByRole("button", { name: "Открыть смену" });
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  await expect(open.or(sale)).toBeVisible();
  if (await open.isVisible()) {
    await page.getByLabel("Наличные в кассе на начало").fill("0");
    await open.click();
  }
  await expect(sale).toBeVisible();
}

/** Размер товара из списка под полем скана. */
async function addFound(page: Page, text = "Сапоги") {
  await page.getByLabel("Сканер или поиск товара").fill(text);
  const sizes = page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: /, размер / });
  await expect(sizes.first()).toBeVisible();
  const inStock = sizes.filter({ hasText: "·" });
  await ((await inStock.count()) ? inStock.first() : sizes.first()).click();
}

async function payCash(page: Page) {
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Наличные" }).click();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  const pay = page.getByRole("dialog", { name: /^Оплата наличными · / });
  await expect(noStock.or(pay)).toBeVisible();
  if (await noStock.isVisible()) {
    await noStock.getByLabel("PIN-код").fill("4821");
    await noStock.getByRole("button", { name: "Продать", exact: true }).click();
  }
  return pay;
}

async function closeShift(page: Page) {
  await menuCloseShift(page);
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  const expected = close.locator(".uk-rmk__row", { hasText: "Должно быть в кассе" }).locator("span").nth(1);
  await expect(expected).toBeVisible();
  await close.getByLabel("Посчитайте наличные в кассе").fill((await expected.innerText()).replace(/[^\d,]/g, ""));
  await close.getByRole("button", { name: "Закрыть смену" }).click();
  await close.getByRole("alertdialog").getByRole("button", { name: "Закрыть без Z-отчёта" }).click();
  const held = close.getByRole("alertdialog").filter({ hasText: /^Отложенных чеков: / });
  if (await held.isVisible().catch(() => false)) await held.getByRole("button", { name: "Удалить и закрыть" }).click();
  await page.getByRole("dialog", { name: /^Смена № \d+ закрыта$/ }).getByRole("button", { name: "Готово" }).click();
}

test("362, 363: отложенные — опустевший продолженный чек не возвращается; «Удалить» с подтверждением; «Добавлено» не остаётся", async ({ page }) => {
  await enter(page);
  await openShift(page);
  const table = page.getByRole("table", { name: "Чек" });
  const heldKey = page.getByRole("button", { name: /^Отложенные · \d+ F4$/ });
  const count = async () => Number(((await heldKey.textContent()) ?? "").match(/·\s*(\d+)/)?.[1] ?? "0");
  const added = page.locator(".uk-rmk__notice").filter({ hasText: /^Добавлено:/ });

  // 363: отложили — строки «Добавлено: …» нет.
  await addFound(page);
  await expect(added).toBeVisible();
  await heldKey.click();
  const heldDlg = page.getByRole("dialog", { name: "Отложенные чеки" });
  await heldDlg.getByRole("button", { name: /^Отложить текущий чек/ }).click();
  await expect(table.locator("tbody tr")).toHaveCount(0);
  await expect(added).toHaveCount(0);
  await expect(heldKey).toHaveText(/Отложенные · [1-9]\d*/);
  const before = await count();

  // 362: продолжили и убрали все строки — в «Отложенных» его больше нет.
  await heldKey.click();
  await heldDlg.getByRole("button", { name: "Продолжить" }).first().click();
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await table.locator("tbody tr").first().getByRole("button", { name: /^Убрать из чека/ }).click();
  await expect(table.locator("tbody tr")).toHaveCount(0);
  await expect(added).toHaveCount(0);
  await expect.poll(count).toBe(before - 1);

  // «Удалить» отложенный — после подтверждения.
  await addFound(page);
  await heldKey.click();
  await heldDlg.getByRole("button", { name: /^Отложить текущий чек/ }).click();
  await expect.poll(count).toBe(before);
  await heldKey.click();
  await heldDlg.getByRole("button", { name: "Удалить" }).first().click();
  const ask = page.getByRole("alertdialog").filter({ hasText: /^Удалить отложенный чек/ });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Удалить" }).click();
  await expect.poll(count).toBe(before - 1);
  await page.keyboard.press("Escape");
  await closeShift(page);
});

test("366, 367: «Получено меньше» не сдвигает кнопки; «Чек проведён» — кнопки в одну строку, «Печать» остаётся «Печать»", async ({ page }) => {
  await enter(page);
  await openShift(page);
  await addFound(page);
  const pay = await payCash(page);
  const go = pay.getByRole("button", { name: "Провести оплату" });
  const y0 = (await go.boundingBox())?.y ?? 0;
  await pay.getByLabel("Получено от покупателя").fill("1");
  await go.click();
  await expect(pay.getByRole("alert")).toContainText("Получено меньше");
  expect(Math.abs(((await go.boundingBox())?.y ?? 0) - y0)).toBeLessThan(1);
  await pay.getByLabel("Получено от покупателя").fill("10000000");
  await go.click();
  const done = page.getByRole("dialog", { name: /^Чек № \d+ проведён$/ });
  await expect(done).toBeVisible();
  const wa = done.getByRole("button", { name: "Отправить в WhatsApp" });
  // Одна строка: высота кнопки — как у соседней «Готово».
  const h = async (name: string) => (await done.getByRole("button", { name }).boundingBox())?.height ?? 0;
  expect(Math.abs((await h("Отправить в WhatsApp")) - (await h("Готово")))).toBeLessThan(8);
  expect(await wa.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("nowrap");
  await expect(done.getByRole("button", { name: "Повторить" })).toHaveCount(0);
  await expect(done.getByRole("button", { name: "Печать" })).toBeVisible();
  await done.getByRole("button", { name: "Готово" }).click();
  await closeShift(page);
});

test("368: карточка возврата — «По чеку №» и «Смена №» ссылками, причина с заглавной, оплата с минусом", async ({ page }) => {
  await enter(page);
  await go(page, "#/sales");
  const table = page.getByRole("table", { name: "Чеки" });
  const ret = table.locator("tbody tr").filter({ hasText: "Возврат" }).first();
  test.skip((await ret.count()) === 0, "возвратов в базе нет");
  await ret.locator("a.uk-rowlink, button.uk-rowlink").first().click();
  const fields = page.locator(".uk-card-scr__fields");
  await expect(fields.getByRole("link", { name: /^По чеку № \d+$/ })).toBeVisible();
  await expect(fields.getByRole("link", { name: /^Смена № \d+$/ })).toBeVisible();
  const reason = fields.locator(".uk-card-scr__field").filter({ hasText: "Причина возврата" }).locator("dd");
  const text = (await reason.innerText()).trim();
  if (text !== "—") expect(text[0]).toBe(text[0].toUpperCase());
  const totals = page.getByRole("region", { name: "Итоги" });
  await expect(totals).toContainText(/Итого: −/);
  await expect(totals).toContainText(/(Наличные|Карта): −/);
  await fields.getByRole("link", { name: /^По чеку № \d+$/ }).click();
  await expect(page.getByRole("navigation", { name: "Где вы" })).toContainText(/Чек №/);
});

test("369, 370: «Деньги › Касса» — «№ смены», пустое «—»; «Продажи › Чеки» и смены — ⚙ столбцов и выбор строк", async ({ page }) => {
  await enter(page);
  await go(page, "#/money");
  const shifts = page.getByRole("table", { name: "Смены" });
  await expect(shifts.locator("tbody tr").first()).toBeVisible();
  await expect(shifts.getByRole("columnheader", { name: /№ смены/ })).toBeVisible();
  await expect(shifts.locator("tbody")).not.toContainText(/^нет$/);
  expect(await shifts.locator("tbody td").evaluateAll((tds) => tds.filter((td) => td.textContent?.trim() === "нет").length)).toBe(0);
  await expect(page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" })).toBeVisible();
  await shifts.locator("tbody tr").first().getByRole("checkbox").check();
  await expect(page.getByText(/^Выбрано: 1/)).toBeVisible();

  await go(page, "#/sales");
  const checks = page.getByRole("table", { name: "Чеки" });
  await expect(checks.locator("tbody tr").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" })).toBeVisible();
  await checks.locator("tbody tr").first().getByRole("checkbox").check();
  await expect(page.getByText(/^Выбрано: 1/)).toBeVisible();
  await page.getByRole("button", { name: "Снять выбор" }).click();
  await expect(page.getByText(/^Выбрано:/)).toHaveCount(0);
});

test("371, 372: «Внешний вид» — сначала светлые темы, потом тёмные, карточки на всю ширину; выбранный вариант виден в тёмной теме", async ({ page }) => {
  await enter(page);
  await go(page, "#/settings/look");
  const tiles = page.getByRole("radiogroup", { name: "Тема" }).getByRole("radio");
  await expect(tiles).toHaveText(["Классика", "Морская", "Карамель", "Сирень", "Лес", "Роза", "Графит", "Сумерки", "Полночь"]);
  const card = page.locator(".uk-set-card").first();
  const main = page.locator(".uk-frame__main");
  const [cw, mw] = [(await card.boundingBox())?.width ?? 0, (await main.boundingBox())?.width ?? 1];
  expect(cw / mw).toBeGreaterThan(0.85);
  // Тёмная тема только в этом окне, без сохранения.
  await page.evaluate(() => (document.documentElement.dataset.theme = "graphite"));
  const seg = page.getByRole("radiogroup", { name: "Масштаб" });
  const on = seg.locator('[aria-checked="true"]');
  const off = seg.locator('[aria-checked="false"]').first();
  const bg = (l: typeof on) => l.evaluate((el) => `${getComputedStyle(el).backgroundColor}|${getComputedStyle(el).boxShadow}`);
  expect(await bg(on)).not.toBe(await bg(off));
});

test("376: «Настройки › Печать › Чек» — текст внизу, размер текста, логотип; образец меняется сразу", async ({ page }) => {
  await enter(page);
  await go(page, "#/settings/print");
  const sample = page.getByLabel("Образец чека");
  await expect(sample).toBeVisible();
  const footer = page.getByLabel("Текст внизу чека");
  await footer.fill("Обмен и возврат — 14 дней");
  await expect(sample.locator(".uk-rcpt__foot")).toHaveText("Обмен и возврат — 14 дней");
  await page.getByRole("radiogroup", { name: "Размер текста чека" }).getByRole("radio", { name: "Крупный" }).click();
  await expect(sample.locator(".uk-rcpt")).toHaveAttribute("data-size", "l");
  // PNG 1 × 1.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  await page.locator('input[type="file"][accept="image/png,image/jpeg"]').setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
  await expect(sample.locator("img.uk-rcpt__logo")).toBeVisible();
  await page.getByRole("button", { name: "Сохранить" }).first().click();
  await expect(page.getByText("Сохранено", { exact: true })).toBeVisible();
  // Вернуть как было у демо-магазина.
  await page.getByRole("button", { name: "Убрать" }).click();
  await footer.fill("Спасибо за покупку!");
  await page.getByRole("radiogroup", { name: "Размер текста чека" }).getByRole("radio", { name: "Обычный" }).click();
  await page.getByRole("button", { name: "Сохранить" }).first().click();
  await expect(page.getByText("Сохранено", { exact: true })).toBeVisible();
});
