import { expect, test, type Locator, type Page } from "@playwright/test";
import { editPage, pick, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/** «Финансы»: расходы и «Прибыль» (ADR-0067). Проверки действиями, без снимков (ADR-0030). */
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
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

async function openExpenses(page: Page) {
  await go(page, "#/money");
  await page.getByRole("link", { name: "Расходы", exact: true }).click();
  await expect(page.getByRole("group", { name: "Финансы" })).toBeVisible();
}

test("расход: ошибки у полей, запись, исправление с историей, удаление; «Прибыль» ведёт в расходы статьи", async ({ page }) => {
  await enter(page);
  await openExpenses(page);
  const note = `проверка ${Date.now() % 1_000_000}`;
  await page.getByRole("button", { name: "Новый расход" }).click();
  const panel = page.getByRole("region", { name: "Новый расход" });
  await panel.getByRole("button", { name: "Сохранить" }).click();
  for (const text of ["Выберите статью", "Введите сумму", "Выберите источник оплаты"]) await expect(panel.getByText(text)).toBeVisible();
  await pick(panel, "Статья", "Реклама");
  await panel.getByLabel(/^Сумма/).fill("15000");
  await panel.getByRole("radiogroup", { name: "Источник оплаты" }).getByRole("radio", { name: "Банковский счёт", exact: true }).click();
  await panel.getByLabel(/^Комментарий/).fill(note);
  await panel.getByRole("button", { name: "Сохранить" }).click();
  await expect(panel).toHaveCount(0);

  const table = page.getByRole("table", { name: "Расходы" });
  const row = table.getByRole("row").filter({ hasText: note });
  await expect(row).toContainText("−15 000 ₸");
  await page.getByPlaceholder("Поиск расхода: статья, комментарий").fill(note);
  await expect(table.getByRole("row")).toHaveCount(2);

  await row.getByText(note).click();
  const edit = page.getByRole("region", { name: /^Расход( |$)/ });
  await expect(edit).toContainText("15 000 ₸");
  await editPage(edit);
  await expect(edit.getByLabel(/^Сумма/)).toHaveValue("15 000");
  await edit.getByLabel(/^Сумма/).fill("18000");
  await edit.getByRole("button", { name: "Сохранить" }).click();
  // Остаёмся на странице расхода, в просмотре.
  await expect(edit).toContainText("18 000 ₸");
  await expect(edit.getByRole("table", { name: "История изменений" })).toContainText("Сумма: 15 000 ₸ → 18 000 ₸");
  await page.keyboard.press("Escape");
  await expect(edit).toHaveCount(0);
  await expect(row).toContainText("−18 000 ₸");

  // «Прибыль»: строка статьи открывает её расходы за этот месяц.
  await page.getByPlaceholder("Поиск расхода: статья, комментарий").fill("");
  await page.getByRole("link", { name: "Прибыль", exact: true }).click();
  const profit = page.getByRole("table", { name: "Прибыль и убытки" });
  for (const line of ["Чистая прибыль от выручки", "Чеков", "Средний чек", "Скидки в чеках"]) await expect(profit.getByRole("row", { name: line })).toBeVisible();
  await profit.getByRole("link", { name: "Реклама" }).click();
  await expect(row).toBeVisible();

  await row.getByText(note).click();
  await editPage(edit);
  await edit.getByRole("button", { name: "Удалить" }).click();
  await page.getByRole("dialog", { name: "Удалить расход?" }).getByRole("button", { name: "Удалить" }).click();
  await expect(edit).toHaveCount(0);
  await expect(row).toHaveCount(0);
});

test("своя статья, доставка с выбором приёмки, повтор каждый месяц, период «Этот год» и сравнение", async ({ page }) => {
  await enter(page);
  await openExpenses(page);
  const name = `Статья ${Date.now() % 1_000_000}`;
  await page.getByRole("button", { name: "Новый расход" }).click();
  const panel = page.getByRole("region", { name: "Новый расход" });
  await pick(panel, "Статья", "Доставка");
  await expect(panel.getByText(/относится на себестоимость этой партии/)).toBeVisible();
  await expect(panel.getByRole("button", { name: "К приёмке" })).toContainText("Не привязывать");
  await panel.getByRole("button", { name: "Настроить статьи" }).click();
  await panel.getByLabel("Новая статья").fill(name);
  await panel.getByRole("button", { name: "Добавить статью" }).click();
  await expect(panel.getByRole("button", { name: "Статья", exact: true })).toContainText(name);
  await expect(panel.getByRole("button", { name: "К приёмке" })).toHaveCount(0);
  await panel.getByLabel(/^Сумма/).fill("1000");
  await panel.getByRole("radiogroup", { name: "Источник оплаты" }).getByRole("radio", { name: "Наличные не из кассы", exact: true }).click();
  await panel.getByRole("checkbox", { name: "Повторять каждый месяц" }).check();
  await panel.getByRole("button", { name: "Сохранить" }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Расходы" }).getByRole("row").filter({ hasText: name })).toContainText("−1 000 ₸");

  await page.getByRole("link", { name: "Прибыль", exact: true }).click();
  const profit = page.getByRole("table", { name: "Прибыль и убытки" });
  await expect(profit.getByRole("columnheader")).toHaveCount(5);
  await page.getByRole("button", { name: /^Фильтры/ }).click();
  await pick(page, "Сравнить с", "Не сравнивать");
  await page.getByRole("button", { name: "Показать", exact: true }).click();
  await expect(profit.getByRole("columnheader")).toHaveCount(3);

  // Свои даты (1419): до валовой прибыли, без расходов; весь месяц — снова с ними.
  const dates = async (choose: (calendar: Locator) => Promise<void>) => {
    await page.getByRole("button", { name: /^Фильтры/ }).click();
    await page.getByRole("button", { name: "Выбрать даты" }).click();
    await choose(page.getByRole("dialog", { name: "Выбрать даты" }));
    await page.getByRole("button", { name: "Показать", exact: true }).click();
  };
  await dates(async (c) => {
    await c.locator("[aria-current=date]").click();
    await c.locator("[aria-current=date]").click();
  });
  await expect(page.getByText("Расходы и чистая прибыль считаются за целые месяцы.")).toBeVisible();
  await expect(profit.getByRole("row", { name: "Валовая прибыль" })).toBeVisible();
  await expect(profit.getByRole("row", { name: "Чистая прибыль" })).toHaveCount(0);
  await dates((c) => c.getByRole("button", { name: "Весь месяц" }).click());
  await expect(profit.getByRole("row", { name: "Чистая прибыль от выручки" })).toBeVisible();
});
