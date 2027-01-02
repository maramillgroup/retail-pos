import { expect, test, type Page } from "@playwright/test";
import { actionNames, actions, add, closeGoods, confirmPin, docStep, explain, fakeCamera, finish, fits, login, opener, register, swipe, watch } from "./helpers";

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

const step = (name: string) => docStep(page, name);
const rows = () => page.locator(".m-steps .m-rows .m-row");
const scan = async (code: string) => {
  await fakeCamera(page, "", true);
  await page.getByRole("button", { name: /^(Сканер|Сканировать)$/ }).click();
  await fakeCamera(page, code, true);
};
/** Новый документ сразу открывает «Добавить товар» — закрываем: проверка начинается с пустого документа. */
const create = async (list: string, name: string) => {
  await open(`#/stock/${list}`);
  await add(page, name);
  await closeGoods(page);
  await expect(step("Товары")).toHaveAttribute("aria-current", "step");
};
/** Подтверждение проведения: PIN-код (у приёмки его нет, ADR-0119), проведённый документ открывается карточкой. */
const post = async (pin = true) => {
  await step("Данные").click();
  await fits(page, "данные");
  await page.getByRole("button", { name: "Провести", exact: true }).click();
  if (pin) await confirmPin(page);
  else await page.getByRole("dialog").last().getByRole("button", { name: "Подтвердить", exact: true }).click();
  await expect(page.locator(".m-price")).toContainText(/Проведен[ао]/);
};

test("лупа нового документа: ничего не добавили — пустой черновик удалён, «Назад» ведёт в список", async () => {
  for (const [list, name] of [
    ["receipts", "Новая приёмка"],
    ["writeoffs", "Новое списание"],
    ["revaluations", "Новая переоценка"],
  ] as const) {
    await create(list, name);
    const doc = page.url();
    const lens = actions(page).getByRole("button", { name: "Найти товар" });
    await lens.click();
    if (list === "receipts") await page.getByRole("dialog").last().getByRole("button", { name: "Закрыть" }).click();
    else {
      await page.locator(".uk-gp__q").fill("туфли");
      await expect(page.locator(".uk-sp .m-row").first()).toContainText("Туфли");
    }
    await closeGoods(page);
    expect(page.url()).toBe(doc);
    await page.locator(".m-head").getByRole("button", { name: "Закрыть" }).click();
    await expect(page.locator(".m-chips [aria-current]"), list).toBeVisible();
    expect(new URL(page.url()).hash).toBe(`#/stock/${list}`);
    await expect(page.locator(".m-failed")).toHaveCount(0);
  }
});

test("приёмка: товар со сканера, повторный скан — ещё одна пара, убрать и вернуть, данные, проведение", async () => {
  await create("receipts", "Новая приёмка");
  await expect(page.getByText("Добавьте первый товар")).toBeVisible();
  expect(await actionNames(page)).toEqual(["Найти товар", "Сканер", "Добавить товар", "Поделиться"]);
  // Без товаров данные не заполняют: сначала товар.
  await step("Данные").click();
  await expect(page.getByText("Товары не добавлены")).toBeVisible();
  await step("Товары").click();

  await scan("2000000000015");
  await page.getByRole("button", { name: /^Добавить( ·|$)/ }).last().click();
  await expect(rows()).toHaveCount(1);
  await fits(page, "товары");
  await scan("2000000000015");
  await expect(page.locator(".m-cam")).toContainText("в приёмке 2");
  // Крестик в документе и на шаге «Товары» закрывает камеру (замечание 902).
  await page.locator(".m-cam").getByRole("button", { name: "Закрыть" }).click();
  await expect(rows()).toContainText("36×2");

  await swipe(page, rows().first(), -200);
  await page.locator(".m-swipe__side").getByRole("button", { name: "Удалить" }).click();
  await expect(rows()).toHaveCount(0);
  await page.getByRole("button", { name: "Отменить", exact: true }).click();
  await expect(rows()).toHaveCount(1);
  await expect(page.getByText("Сохранено")).toBeVisible();

  await step("Данные").click();
  expect(await actionNames(page)).toEqual(["Поделиться", "Удалить черновик"]);
  await expect(page.locator(".m-head").getByRole("button", { name: /Найти|Поиск/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "История" })).toBeVisible();
  await page.getByLabel("Комментарий").fill("с телефона");
  await step("Товары").click();
  await step("Данные").click();
  await expect(page.getByLabel("Комментарий")).toHaveValue("с телефона");
  await post(false);
});

test("списание: выбор нескольких — «Поделиться» только отмеченным, удалить с вопросом, вернуть; проведение", async () => {
  await create("writeoffs", "Новое списание");
  for (const code of ["2000000000015", "2000000000053"]) {
    await scan(code);
    await page.getByRole("radio", { name: "Брак" }).click();
    await page.getByRole("button", { name: /^Добавить( ·|$)/ }).last().click();
  }
  await expect(rows()).toHaveCount(2);
  // Пока строка сохраняется, вместо названия — «…».
  for (const n of [0, 1]) await expect(rows().nth(n)).toContainText("₸");
  const name = (await rows().first().locator("b").first().innerText()).trim();
  const other = (await rows().nth(1).locator("b").first().innerText()).trim();
  await expect(page.getByText("Сохранено")).toBeVisible();
  await swipe(page, rows().first(), 200);
  await page.locator(".m-swipe__side").getByRole("button", { name: "Выбрать" }).click();
  await expect(page.getByRole("heading", { name: "Выбрано: 1" })).toBeVisible();
  expect(await actionNames(page)).toEqual(["Причина", "Поделиться", "Убрать выбранные: 1"]);
  await fits(page, "выбор товаров");
  await actions(page).getByRole("button", { name: "Поделиться" }).click();
  const share = page.getByRole("dialog", { name: "Поделиться" });
  await expect(share.locator("table").first()).toContainText(name);
  await expect(share.locator("table").first()).not.toContainText(other);
  await share.getByRole("button", { name: "Закрыть" }).click();
  await actions(page).getByRole("button", { name: /^Убрать/ }).click();
  await page.getByRole("dialog").last().getByRole("button", { name: "Удалить" }).click();
  await expect(rows()).toHaveCount(1);
  await page.getByRole("button", { name: "Отменить", exact: true }).click();
  await expect(rows()).toHaveCount(2);
  await expect(page.getByText("Сохранено")).toBeVisible();
  await post();
});

test("переоценка: новая цена, действия внизу, проведение", async () => {
  await create("revaluations", "Новая переоценка");
  await scan("2000000000015");
  await page.getByLabel("Новая цена").fill("31990");
  await page.getByRole("radio", { name: "Конец сезона" }).click();
  await page.getByRole("button", { name: /^Добавить( ·|$)/ }).last().click();
  await expect(rows()).toHaveCount(1);
  await expect(rows()).toContainText("31 990");
  await post();
  // Переоценка закупку не меняет: такой строки у неё нет (замечание 832).
  await expect(page.getByText("Сумма закупа")).toHaveCount(0);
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
  await page.getByRole("button", { name: /^Частичная/ }).click();
  // Начало счёта — сразу, без PIN-кода и второго окна (ADR-0119, замечание 1352).
  const place = page.getByRole("button", { name: "Выбрать место из списка" });
  await expect(place.or(page.getByRole("button", { name: /^Ввести PIN.код$/ })).first()).toBeVisible();
  if (!(await place.count())) {
    await page.getByRole("button", { name: /^Ввести PIN.код$/ }).click();
    await sign();
  }
  await place.click();
  await page.getByRole("dialog").locator(".uk-ptiles-pick").getByRole("button").first().click();
  await expect(page.getByRole("heading", { name: /^Место / }).first()).toBeVisible();
  await fits(page, "счёт на месте");
  await scan("2000000000015");
  await expect(page.locator(".m-cam")).toContainText("+1");
  await page.getByRole("button", { name: "Готово", exact: true }).click();
  await expect(page.locator(".uk-sp .m-row")).toHaveCount(1);
  // Галочка заканчивает место и возвращает к списку мест (ADR-0149).
  await finish(page).click();
  await actions(page).getByRole("button", { name: "Отменить счёт" }).click();
  await sign();
});

test("пустая приёмка: «Загрузить из Excel» видно сразу, пока товаров нет", async () => {
  await create("receipts", "Новая приёмка");
  await expect(page.getByRole("button", { name: "Загрузить из Excel" })).toBeVisible();
  await step("Данные").click();
  await expect(page.getByRole("button", { name: "Загрузить из Excel" })).toBeVisible();
});

test("«Переоценить» в карточке открывает цену этого товара, а не выбор", async () => {
  await open("#/stock/products");
  const row = page.locator(".m-rows .m-row").filter({ hasText: /\d пар/ }).first();
  await row.click();
  await expect(page.locator(".m-price")).toBeVisible();
  await actions(page).getByRole("button", { name: "Переоценить" }).click();
  await expect(page.locator(".uk-sp").getByLabel("Новая цена", { exact: true })).toBeVisible();
  await expect(page.locator(".uk-gp")).toHaveCount(0);
});

test("заказ: «Отменить» у удалённого возвращает его и не трогает добавленное после", async () => {
  await open("#/sales/orders");
  await add(page, "Новый заказ");
  const form = page.locator(".uk-sp");
  const take = async (i: number) => {
    await form.locator(".uk-gp .m-row").nth(i).click();
    await form.getByRole("button", { name: /^Больше/ }).first().click();
    await finish(page).click();
  };
  await take(0);
  const lines = form.locator(".m-rows .m-row");
  await expect(lines).toHaveCount(1);
  const first = await lines.first().innerText();
  await swipe(page, lines.first(), -260);
  const gone = form.getByRole("button", { name: "Удалить", exact: true });
  if (await gone.count()) await gone.first().click();
  await expect(form.getByText("Удалено")).toBeVisible();
  await form.getByRole("button", { name: "Добавить товар" }).last().click();
  await take(1);
  await form.locator(".uk-undo").getByRole("button", { name: "Отменить" }).click();
  await expect(lines).toHaveCount(2);
  await expect(lines.first()).toContainText(first.split("\n")[0] ?? "");
});
