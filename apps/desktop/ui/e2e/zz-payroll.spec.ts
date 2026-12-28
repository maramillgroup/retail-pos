import { expect, test, type Page } from "@playwright/test";
import { apiAs, closeShift, pick, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/** «Табель и зарплата» (ADR-0070): схема, исправление дня, премия, выплата и отмена, аванс из кассы. Действия, без снимков. */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await resetViews(page, seed.users["Дарья"].badge);
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

/** Подтвердить окно PIN-кодом владельца. */
async function confirm(page: Page, name: string | RegExp, ok: string) {
  const ask = page.getByRole("dialog", { name });
  await ask.getByLabel("PIN-код").fill("4821");
  await ask.getByRole("button", { name: ok, exact: true }).click();
  await expect(ask).toHaveCount(0);
}

test("схема, день табеля, премия, выплата расходом и отмена", async ({ page }) => {
  await enter(page);
  await go(page, "#/staff");
  await page.getByRole("table", { name: "Сотрудники" }).getByRole("link", { name: /^Татьяна/ }).click();

  // Схема: план и сопутствующие товары выключены и не мешают; пустая схема не сохраняется.
  const section = page.getByRole("region", { name: "Схема оплаты" });
  await section.getByRole("button", { name: /Задать схему|Изменить/ }).click();
  const scheme = page.getByRole("dialog", { name: "Схема оплаты" });
  await expect(scheme.getByLabel(/^План продаж$/)).toHaveCount(0);
  for (const field of [/^За смену/, /^Процент с продаж/]) await scheme.getByLabel(field).fill("");
  await scheme.getByRole("button", { name: "Сохранить" }).click();
  await expect(scheme.getByRole("alert")).toContainText("Заполните хотя бы одну оплату");
  await scheme.getByLabel(/^За смену/).fill("5000");
  await scheme.getByLabel(/^Процент с продаж/).fill("3");
  await scheme.getByRole("button", { name: "Сохранить" }).click();
  await expect(scheme).toHaveCount(0);
  await expect(section).toContainText("5 000 ₸");
  await expect(section).toContainText("3 % с личных продаж");

  // Табель: первое число — отгул, без причины не сохраняется; затем рабочий день с 10:00 до 19:30.
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Персонал" }).click();
  await page.getByRole("link", { name: "Табель и зарплата" }).click();
  const sheet = page.getByRole("table", { name: "Табель", exact: true });
  const first = sheet.getByRole("button", { name: /^Татьяна.*, 01\.\d\d\.\d{4}:/ });
  await first.click();
  const day = page.getByRole("dialog", { name: /^01\./ });
  await day.getByRole("radio", { name: "работал", exact: true }).click();
  await day.getByLabel(/^Начало/).fill("1000");
  await day.getByLabel(/^Окончание/).fill("0930");
  await day.getByRole("button", { name: "Сохранить" }).click();
  await expect(day.getByText("Окончание должно быть позже начала")).toBeVisible();
  await expect(day.getByText("Укажите причину")).toBeVisible();
  await day.getByLabel(/^Окончание/).fill("1930");
  await day.getByLabel(/^Причина/).fill("забыли отметиться");
  await day.getByRole("button", { name: "Сохранить" }).click();
  await confirm(page, "Исправить табель?", "Сохранить");
  await expect(first).toHaveText("9,5");

  // Расчёт: нажали на сотрудника — справа его строки; премия с причиной.
  await page.getByRole("table", { name: "Начисления" }).getByRole("row").filter({ hasText: "Татьяна" }).click();
  const slip = page.getByRole("complementary", { name: /^Расчёт за / });
  await expect(slip).toContainText("Татьяна");
  await expect(slip).toContainText(/За смены: \d+ смен[аы]? ×\s5\s000\s₸/);
  await slip.getByRole("button", { name: "Выплатить" }).click();
  const pay = page.getByRole("dialog", { name: /^(Выплата|Премия)$/ });
  await pay.getByRole("radio", { name: "Премия" }).click();
  await pay.getByLabel(/^Сумма/).fill("2000");
  await pay.getByRole("button", { name: "Сохранить" }).click();
  await expect(pay.getByText("Укажите причину")).toBeVisible();
  await pay.getByLabel(/^Причина/).fill("за витрину");
  await pay.getByRole("button", { name: "Сохранить" }).click();
  await confirm(page, /^Премия: 2\s000\s₸\?$/, "Сохранить");
  await expect(slip).toContainText("Премия · за витрину");

  // Выплата: сумма уже подставлена; расход «Зарплата» появляется в «Деньгах», отмена его убирает.
  await slip.getByRole("button", { name: "Выплатить" }).click();
  await expect(pay.getByLabel(/^Сумма/)).not.toHaveValue("");
  await pay.getByLabel(/^Сумма/).fill("3210");
  await pay.getByRole("button", { name: "Выплатить" }).click();
  await expect(pay.getByText("Выберите источник оплаты")).toBeVisible();
  await pay.getByRole("radiogroup", { name: "Источник оплаты" }).getByRole("radio", { name: "Банковский счёт", exact: true }).click();
  await pay.getByRole("button", { name: "Выплатить" }).click();
  // Замечание 505: видно, кому платят и чей PIN-код вводить.
  await expect(page.getByRole("dialog", { name: /^Выплата: 3\s210\s₸\?$/ })).toContainText(/Получатель: Татьяна.* · Подтверждает: Дарья/);
  await confirm(page, /^Выплата: 3\s210\s₸\?$/, "Выплатить");
  await expect(slip).toContainText("−3 210 ₸");
  await go(page, "#/money/expenses");
  const expense = page.getByRole("table", { name: "Расходы" }).getByRole("row").filter({ hasText: "−3 210 ₸" });
  await expect(expense).toContainText("Зарплата");
  await go(page, "#/staff/timesheet");
  await page.getByRole("table", { name: "Начисления" }).getByRole("row").filter({ hasText: "Татьяна" }).click();
  await slip.getByRole("button", { name: /^Отменить: Аванс за / }).click();
  await confirm(page, /^Отменить: Аванс за .*3\s210\s₸\?$/, "Отменить запись");
  await expect(slip).not.toContainText("−3 210 ₸");
  await go(page, "#/money/expenses");
  await expect(page.getByRole("group", { name: "Финансы" })).toBeVisible();
  await expect(expense).toHaveCount(0);
});

test("аванс из кассы: без сотрудника не проводится, в расчёте вычитается и там не отменяется", async ({ page }) => {
  const sum = 1100 + (Date.now() % 900);
  // Список сотрудников отвечает позже, чем кассир нажал «Провести»: сотрудника всё равно спрашивают.
  await page.route("**/pos/cash-ops/payees", async (r) => {
    await new Promise((done) => setTimeout(done, 1500));
    await r.continue();
  });
  await enter(page);
  await go(page, "#/pos");
  const open = page.getByRole("dialog", { name: "Открытие смены" });
  // Размен на первую смену внесён заранее: изъять больше, чем в кассе, нельзя.
  await expect(open).toBeVisible();
  await (await apiAs(page, seed.users["Дарья"].badge))("POST", "/pos/shifts/open", { cash_start: 500_000 });
  await expect(open).toHaveCount(0);
  await page.getByRole("button", { name: /^Внесение \/ изъятие F8$/ }).click();
  const cash = page.getByRole("dialog", { name: "Внесение / изъятие" });
  await cash.getByRole("radio", { name: "Изъятие" }).click();
  await cash.getByLabel("Сумма").fill(String(sum));
  await expect(cash.getByText("Получатель")).toHaveCount(0);
  await pick(cash, "Причина", /аванс/i);
  await cash.getByRole("button", { name: "Провести" }).click();
  await expect(cash.getByRole("alert").filter({ hasText: "Выберите сотрудника" })).toBeVisible();
  await pick(cash, "Получатель", /^Татьяна/);
  await cash.getByRole("button", { name: "Провести" }).click();
  await confirm(page, /^Изъять|^Изъятие/, "Провести");
  await closeShift(page);
  await go(page, "#/staff/timesheet");
  await page.getByRole("table", { name: "Начисления" }).getByRole("row").filter({ hasText: "Татьяна" }).click();
  const line = page.getByRole("complementary", { name: /^Расчёт за / }).getByRole("listitem").filter({ hasText: new RegExp(`−1\\s${sum - 1000}\\s₸`) });
  await expect(line).toContainText("изъятие из кассы");
  await expect(line.getByRole("button")).toHaveCount(0);
});
