import { expect, test, type Page } from "@playwright/test";
import { confirmPin, explain, fakeCamera, fits, login, opener, register, swipe, watch } from "./helpers";

test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];
let open: (hash: string) => Promise<void>;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Телефон для документов");
  await login(page);
});
test.afterEach(async () => {
  await explain(page, test.info().status);
  expect(errors.splice(0)).toEqual([]);
});

const step = (name: string) => page.getByRole("navigation", { name: "Шаги документа" }).getByRole("button", { name, exact: true });
const rows = () => page.locator(".m-steps .m-rows .m-row");
const scan = async (code: string) => {
  await fakeCamera(page, "", true);
  await page.getByRole("button", { name: "Сканировать", exact: true }).click();
  await fakeCamera(page, code, true);
};
/** Новый документ. «+» открывает свой пустой или начатый черновик: начатый — из демо-данных — удаляется. */
const create = async (list: string, name: string) => {
  await open(`#/stock/${list}`);
  await page.getByRole("button", { name }).click();
  await expect(step("Товары")).toBeVisible();
  if ((await step("Товары").getAttribute("aria-current")) === "page") {
    await page.locator(".m-head").getByRole("button", { name: "Действия" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /Удалить/ }).click();
    await page.getByRole("dialog").last().getByRole("button", { name: /Удалить/ }).click();
    await expect(page.locator(".m-steps")).toHaveCount(0);
    await page.getByRole("button", { name }).click();
  }
};
/** Подтверждение проведения: PIN-код (у приёмки его нет, ADR-0119), проведённый документ открывается карточкой. */
const post = async (pin = true) => {
  await step("Проверка").click();
  await fits(page, "проверка");
  await page.getByRole("button", { name: "Провести", exact: true }).click();
  const anyway = page.getByRole("button", { name: "Провести всё равно" });
  if (await anyway.count()) await anyway.click();
  if (pin) await confirmPin(page);
  else await page.getByRole("dialog").last().getByRole("button", { name: "Подтвердить", exact: true }).click();
  await expect(page.locator(".m-price")).toContainText("Проведён");
};

test("приёмка по шагам: накладная, товар со сканера, повторный скан — ещё одна пара, убрать и вернуть, проведение", async () => {
  await create("receipts", "Новая приёмка");
  await expect(step("Накладная")).toHaveAttribute("aria-current", "page");
  await fits(page, "накладная");
  // Товар добавляют только на шаге «Товары» (замечание 843).
  const adds = page.locator(".m-head").getByRole("button", { name: /^(Добавить товар|Сканировать)$/ });
  await expect(adds).toHaveCount(0);
  await page.getByLabel("Комментарий").fill("с телефона");
  await page.getByRole("button", { name: "Далее: Товары" }).click();
  await expect(adds).toHaveCount(2);
  await expect(page.getByText("Товаров пока нет")).toBeVisible();

  await scan("2000000000015");
  await page.getByRole("button", { name: /^Добавить( ·|$)/ }).click();
  await expect(rows()).toHaveCount(1);
  await fits(page, "товары");
  await scan("2000000000015");
  await expect(page.locator(".m-cam")).toContainText("в приёмке 2");
  // Крестик в документе и на шаге «Товары» закрывает камеру (замечание 902).
  await page.locator(".m-cam").getByRole("button", { name: "Закрыть" }).click();
  await expect(rows()).toContainText("× 2");

  await swipe(page, rows().first(), -200);
  await page.locator(".m-swipe__side").getByRole("button", { name: "Убрать" }).click();
  await expect(rows()).toHaveCount(0);
  await page.getByRole("button", { name: "Отменить", exact: true }).click();
  await expect(rows()).toHaveCount(1);
  await expect(page.getByText("Сохранено")).toBeVisible();

  await step("Проверка").click();
  await expect(adds).toHaveCount(0);
  await step("Накладная").click();
  await expect(page.getByLabel("Комментарий")).toHaveValue("с телефона");
  await step("История").click();
  await expect(page.locator(".m-steps .m-row").first()).toBeVisible();
  await post(false);
});

test("списание по шагам: товар со сканера, причина, проведение", async () => {
  await create("writeoffs", "Новое списание");
  await step("Товары").click();
  await scan("2000000000015");
  await page.locator(".uk-wo-reasons").getByRole("radio").first().click();
  await page.getByRole("button", { name: /^Добавить( ·|$)/ }).click();
  await expect(rows()).toHaveCount(1);
  await post();
});

test("переоценка по шагам: новая цена, действия в шапке, проведение", async () => {
  await create("revaluations", "Новая переоценка");
  await step("Товары").click();
  await scan("2000000000015");
  await page.getByLabel("Новая цена").fill("31990");
  await page.locator(".uk-wo-reasons").getByRole("radio").first().click();
  await page.getByRole("button", { name: /^Добавить( ·|$)/ }).click();
  await expect(rows()).toHaveCount(1);
  await expect(rows()).toContainText("31 990");
  await page.locator(".m-head").getByRole("button", { name: "Действия" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: /Удалить/ })).toBeVisible();
  await page.goBack();
  await post();
  // Переоценка закупку не меняет: такой строки у неё нет (замечание 832).
  await expect(page.getByText("Сумма закупки")).toHaveCount(0);
});

test("инвентаризация: камера вместо сканера считает товар на месте, ответ виден под камерой", async () => {
  const sign = async () => {
    const ask = page.getByRole("dialog").last();
    await confirmPin(page);
    await expect(ask).toBeHidden();
  };
  // Место хранения: в демо-данных их нет.
  await open("#/stock/places?new=rack");
  await expect(page.getByRole("textbox", { name: "Стеллаж" })).toBeVisible();
  if (await page.getByRole("textbox", { name: "Буква зоны" }).count()) {
    await page.getByRole("textbox", { name: "Буква зоны" }).fill("A");
    await page.getByRole("textbox", { name: "Название зоны" }).fill("Зал");
  }
  await page.getByRole("textbox", { name: "Стеллаж" }).fill(test.info().project.name === "android" ? "1" : "2");
  await page.getByRole("textbox", { name: "Полок" }).fill("0");
  await page.getByRole("checkbox", { name: "Сразу напечатать метки" }).uncheck();
  await page.getByRole("button", { name: /^Создать места/ }).click();
  await expect(page.getByRole("button", { name: /^Создать места/ })).toHaveCount(0);
  await open("#/stock/inventory?new=1");
  await page.getByRole("radio", { name: /Частичная/ }).click();
  await page.getByRole("button", { name: "Начать счёт", exact: true }).click();
  // Начало счёта — без PIN-кода (ADR-0119).
  const begin = page.getByRole("dialog", { name: "Начать частичную инвентаризацию?" });
  await expect(begin).toBeVisible();
  await expect(begin.locator("input")).toHaveCount(0);
  await begin.getByRole("button").last().click();
  await expect(begin).toBeHidden();
  const place = page.getByRole("button", { name: "Выбрать место из списка" });
  await expect(place.or(page.getByRole("button", { name: /^Ввести PIN.код$/ })).first()).toBeVisible();
  if (!(await place.count())) {
    await page.getByRole("button", { name: /^Ввести PIN.код$/ }).click();
    await sign();
  }
  await place.click();
  await page.getByRole("dialog").locator(".uk-ptiles-pick").getByRole("button").first().click();
  await fits(page, "счёт на месте");
  await scan("2000000000015");
  await expect(page.locator(".m-cam")).toContainText("+1");
  await page.getByRole("button", { name: "Готово", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Место готово · 1/ })).toBeVisible();
  await page.locator(".m-head").getByRole("button", { name: "Действия", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Отменить счёт" }).click();
  await sign();
});
