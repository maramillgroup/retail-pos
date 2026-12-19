import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * РМК (В2, ADR-0038): открытие смены → продажа (поиск, размер, оплата картой) → «Чек проведён» → история → возврат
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

test("РМК: смена → продажа → чек → возврат → внесение → закрытие смены", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/pos";
  });
  // Смена могла остаться открытой от прошлого прогона — тогда сразу продажа.
  const open = page.getByRole("button", { name: "Открыть смену" });
  const sale = page.getByRole("heading", { name: "РМК · Продажа" });
  await expect(open.or(sale)).toBeVisible();
  if (await open.isVisible()) {
    await page.getByLabel("Наличные в кассе на начало").fill("10000");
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
  const payDlg = page.getByRole("dialog", { name: /^Оплата · / });
  await expect(noStock.or(payDlg)).toBeVisible();
  if (await noStock.isVisible()) await confirmPin(page, "Нет на складе", "Продать");
  await page.getByRole("dialog", { name: /^Оплата · / }).getByRole("button", { name: "Провести оплату" }).click();
  const done = page.getByRole("dialog", { name: /^Чек № \d+ проведён$/ });
  await expect(done).toBeVisible();
  const no = ((await done.getByRole("heading").innerText()).match(/№ (\d+)/) ?? [])[1];
  await done.getByLabel("№ фискального чека (внешняя касса), необязательно").fill("102 418");
  await done.getByRole("button", { name: "Готово" }).click();
  await expect(table).toHaveCount(0);

  // История → чек → возврат по чеку с PIN.
  await page.getByRole("button", { name: "История", exact: true }).click();
  await page.getByRole("dialog", { name: "История чеков смены" }).getByRole("link", { name: `Чек № ${no}` }).or(page.getByRole("button", { name: `Чек № ${no}` })).first().click();
  const check = page.getByRole("dialog", { name: `Чек № ${no}` });
  await expect(check).toContainText("Фискальный чек: 102 418");
  await check.getByRole("button", { name: "Оформить возврат" }).click();
  const ret = page.getByRole("dialog", { name: `Возврат по чеку № ${no}` });
  await pick(ret, "Причина возврата", "Не подошёл размер");
  await ret.getByRole("button", { name: "Вернуть" }).click();
  await confirmPin(page, `Возврат по чеку № ${no}`, "Вернуть");
  await expect(page.getByRole("dialog", { name: /^Возврат № \d+ проведён$/ })).toBeVisible();
  await page.getByRole("button", { name: "Готово" }).click();

  // Внесение с PIN.
  await page.getByRole("button", { name: "Внесение / изъятие" }).click();
  const cash = page.getByRole("dialog", { name: "Внесение / изъятие" });
  await cash.getByLabel("Сумма").fill("5000");
  await pick(cash, "Причина", "Размен");
  await cash.getByRole("button", { name: "Провести" }).click();
  await confirmPin(page, /^Внесение /, "Провести");
  await expect(page.getByText(/^Внесено 5\s000\s₸$/)).toBeVisible();

  // Закрытие смены: посчитано = должно быть, расхождения нет.
  await page.getByRole("button", { name: "Закрыть смену" }).click();
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  const expected = close.getByRole("status", { name: /^Должно быть в кассе: / });
  await expect(expected).toBeVisible();
  const sum = ((await expected.getAttribute("aria-label")) ?? "").replace(/^Должно быть в кассе: /, "").replace(/[^\d,]/g, "");
  await close.getByLabel("Посчитано наличных").fill(sum);
  await close.getByLabel("Размен на завтра").fill("5000");
  await close.getByRole("button", { name: "Закрыть смену" }).click();
  const held = page.getByRole("dialog", { name: /^Отложенных чеков: / });
  if (await held.isVisible().catch(() => false)) await held.getByRole("button", { name: "Удалить и закрыть" }).click();
  await expect(page.getByRole("dialog", { name: /^Смена № \d+ закрыта$/ })).toBeVisible();
  await page.getByRole("button", { name: "Готово" }).click();
  await expect(page.getByRole("button", { name: "Открыть смену" })).toBeVisible();
  // Размен прошлой смены подставлен.
  await expect(page.getByLabel("Наличные в кассе на начало")).toHaveValue(/^5\s?000$/);
});

test("«Настройки › Печать»: после оплаты — «Печатать» / «Не печатать» / «Спрашивать», для этого компьютера", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    window.location.hash = "#/settings/print";
  });
  const after = page.getByRole("radiogroup", { name: "После оплаты" });
  await expect(after.getByRole("radio", { name: "Спрашивать" })).toHaveAttribute("aria-checked", "true");
  await after.getByRole("radio", { name: "Печатать", exact: true }).click();
  expect(await page.evaluate(() => window.localStorage.getItem("retail.after_pay"))).toBe("print");
  await after.getByRole("radio", { name: "Спрашивать" }).click();
  expect(await page.evaluate(() => window.localStorage.getItem("retail.after_pay"))).toBeNull();
});
