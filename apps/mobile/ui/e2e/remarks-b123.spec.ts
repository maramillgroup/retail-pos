import { expect, test, type Page } from "@playwright/test";
import { actions, add, closeShift, confirmPin, docStep, fits, login, opener, pickPerson, readSeed, register, watch } from "./helpers";

// Замечания проверки b1.23 на телефонах (1402–1417).
test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];
let open: (hash: string) => Promise<void>;
const last = () => page.getByRole("dialog").last();
/** Все кнопки и поля своего PIN-кода — на экране целиком, прокручивать нечего. */
async function wholeOnScreen(where: string) {
  const out = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".uk-pin-form :is(button, .uk-pin-input)")].filter((e) => e.getBoundingClientRect().bottom > window.innerHeight || e.getBoundingClientRect().top < 0).map((e) => e.innerText || e.className));
  expect(out, where).toEqual([]);
}
const SIZES = [
  [320, 568],
  [360, 640],
  [375, 667],
  [360, 780],
  [390, 844],
] as const;
/** Небольшие и обычные экраны. Ширина у соседних разная: убавилась одна высота — программа считает, что открылась клавиатура. */
async function everySize(run: (where: string) => Promise<void>) {
  const was = page.viewportSize();
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await run(`${width}×${height}`);
  }
  if (was) await page.setViewportSize(was);
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Замечания b1.23");
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

test("1402: свой PIN-код помещается на экран любой высоты — на входе и в «Моём профиле»", async () => {
  await page.route("**/api/v1/auth/me", async (route) => route.fulfill({ json: { ...((await (await route.fetch()).json()) as object), must_change_pin: true } }));
  await pickPerson(page, /Дарья/);
  for (const d of readSeed().pin) await page.getByRole("button", { name: `Цифра ${d}`, exact: true }).click();
  await expect(page.getByRole("heading", { name: /^Задайте свой PIN.код$/ })).toBeVisible();
  await everySize(async (where) => {
    await wholeOnScreen(`вход ${where}`);
  });
  await page.unroute("**/api/v1/auth/me");
  await page.getByRole("button", { name: "Сменить сотрудника" }).click();
  await login(page);
  await page.locator(".m-me").click();
  await last().getByRole("button", { name: "Мой профиль" }).click();
  await page.getByRole("button", { name: /^Сменить PIN.код$/ }).click();
  await everySize(async (where) => {
    await wholeOnScreen(`профиль ${where}`);
  });
  await fits(page, "смена PIN-кода");
  await last().getByRole("button", { name: "Отмена" }).click();
  await open("#/home");
});

test("1409, 1408, 1403: открытие смены с крестиком, шапка кассы в одну строку, «Оплатить» заметна в тёмной теме", async () => {
  await open("#/pos");
  const win = page.getByRole("dialog", { name: "Открытие смены" });
  await expect(win).toBeVisible();
  await expect(win.getByRole("button", { name: "‹ На главную" })).toHaveCount(0);
  await win.getByRole("button", { name: "Закрыть" }).click();
  await expect(page.locator(".m-head").getByText("Главная", { exact: true })).toBeVisible();
  await open("#/pos");
  await win.getByRole("button", { name: "Открыть смену" }).click();
  await page.getByRole("searchbox").fill("кож");
  await page.locator(".m-sizes button", { has: page.locator("small", { hasText: /^([2-9]|\d\d)$/ }) }).first().click();
  const pay = page.getByRole("button", { name: /Оплатить/ });
  await expect(pay).toBeVisible();
  const was = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 780 });
  const shift = page.locator(".m-till").getByText(/^Смена № [^·]+$/);
  expect((await shift.boundingBox())?.height).toBeLessThan(24);
  for (const theme of ["graphite", "classic"]) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    // Цвет — основной кнопки, а не бледный «выключенный».
    const [bg, accent] = await pay.evaluate((e) => {
      const probe = document.createElement("i");
      probe.style.background = "var(--accent)";
      document.body.append(probe);
      const c = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [getComputedStyle(e).backgroundColor, c];
    });
    expect(bg, theme).toBe(accent);
  }
  if (was) await page.setViewportSize(was);
  await page.locator(".m-item").getByRole("button", { name: /^Убрать/ }).click();
  await expect(page.locator(".m-item")).toHaveCount(0);
});

test("1405, 1406: скан товара в приёмке — сразу размеры; строка в черновике и проведённой одинаковая", async () => {
  await open("#/stock/receipts");
  await add(page, "Новая приёмка");
  await docStep(page, "Товары").click();
  await page.getByRole("button", { name: /^(Сканер|Сканировать)$/ }).click();
  await page.getByLabel(/^Код|Введите код|штрихкод/i).last().fill("2000000000015");
  await page.keyboard.press("Enter");
  const table = page.locator(".uk-szt");
  await expect(table).toBeVisible();
  await expect(table).toBeInViewport();
  const order = await page.locator(".uk-sp__body").evaluate((e) => (e.querySelector(".uk-szt")?.compareDocumentPosition([...e.querySelectorAll("*")].find((x) => x.textContent === "Заводской артикул") ?? e) ?? 0) & 4);
  expect(order).toBe(4);
  await page.getByRole("button", { name: /^Добавить( ·| в|$)/ }).last().click();
  const row = page.locator(".m-steps .m-row").first();
  await expect(row).toBeVisible();
  const draft = (await row.innerText()).replace(/\s+/g, " ");
  await docStep(page, "Проверка").click();
  await page.getByRole("button", { name: "Провести", exact: true }).click();
  const anyway = page.getByRole("button", { name: "Провести всё равно" });
  if (await anyway.count()) await anyway.click();
  const confirm = last().getByRole("button", { name: "Подтвердить", exact: true });
  if (await confirm.count()) await confirm.click();
  else await confirmPin(page);
  await expect(page.locator(".m-price")).toContainText(/Проведен[ао]|Проведён/);
  const posted = (await page.locator(".m-rows .m-row").first().innerText()).replace(/\s+/g, " ");
  const [price] = /[\d ]+ ₸(?!.*₸)/.exec(draft) ?? [""];
  expect(price).not.toBe("");
  expect(posted).toContain(price.trim());
  expect(posted).toContain("закупка");
});

test("1407, 1417: «Поделиться» — лист снизу с крестиком и одной кнопкой", async () => {
  await actions(page).getByRole("button", { name: "Поделиться" }).click();
  const w = page.getByRole("dialog", { name: "Поделиться" });
  await expect(w).toContainText("Приёмка №");
  await expect(w.getByRole("button", { name: "Отмена" })).toHaveCount(0);
  const [box, high] = [await w.boundingBox(), page.viewportSize()?.height ?? 0];
  expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(high);
  await fits(page, "поделиться");
  await w.getByRole("button", { name: "Закрыть" }).click();
  await expect(w).toHaveCount(0);
});

test("1412: «Из Excel» — один заголовок", async () => {
  await open("#/stock/receipts");
  await add(page, "Новая приёмка из Excel");
  await expect(page.getByText("Скачайте шаблон")).toBeVisible();
  await expect(page.locator(".uk-imp-head")).toHaveCount(0);
  await page.locator(".m-head").getByRole("button").first().click();
  await expect(page.getByText("Скачайте шаблон")).toHaveCount(0);
});

test("1411: «Прибыль» — нулевые суммы «0 ₸», «Поделиться» без «⋯», сумма вровень с названием", async () => {
  await open("#/money/profit");
  await expect(page.locator(".uk-prow", { hasText: "Возвраты" }).first()).toContainText("0 ₸");
  // Со ссылкой и без неё: сумма вровень с названием.
  for (const text of ["Возвраты", "Себестоимость проданного"]) {
    const [name, value] = await page
      .locator(".uk-prow", { hasText: text })
      .first()
      .evaluate((e) =>
        [".uk-prow__name", ".uk-prow__value"].map((sel) => {
          const r = document.createRange();
          r.selectNodeContents(e.querySelector(sel)?.querySelector("a") ?? e.querySelector(sel) ?? e);
          const box = r.getBoundingClientRect();
          return box.top + box.height / 2;
        }),
      );
    expect(Math.abs((name ?? 0) - (value ?? 99)), text).toBeLessThan(3);
  }
  const head = page.locator(".m-head");
  await expect(head.getByRole("button", { name: "Действия" })).toHaveCount(0);
  await head.getByRole("button", { name: "Поделиться" }).click();
  await expect(page.getByRole("dialog", { name: "Поделиться" })).toBeVisible();
  await page.getByRole("dialog", { name: "Поделиться" }).getByRole("button", { name: "Закрыть" }).click();
});

test("1419: «Прибыль» за любые даты — календарём, до валовой прибыли; за месяц — с расходами", async () => {
  await open("#/money/profit");
  await expect(page.getByText("Чистая прибыль", { exact: true }).first()).toBeVisible();
  const filters = page.locator(".m-head").getByRole("button", { name: /^Фильтры/ });
  await filters.click();
  await page.getByRole("button", { name: "Выбрать даты" }).click();
  await page.locator(".uk-cal__day[aria-current=date]").click();
  await page.locator(".uk-cal__day[aria-current=date]").click();
  await page.getByRole("button", { name: "Готово" }).click();
  await page.getByRole("button", { name: "Показать" }).click();
  await expect(page.getByText("Расходы и чистая прибыль считаются за целые месяцы.")).toBeVisible();
  await expect(page.locator(".uk-prow", { hasText: "Валовая прибыль" }).first()).toBeVisible();
  await expect(page.locator(".uk-prow", { hasText: "Чистая прибыль" })).toHaveCount(0);
  await filters.click();
  await page.getByRole("button", { name: "Выбрать даты" }).click();
  await page.getByRole("button", { name: "Весь месяц" }).click();
  await page.getByRole("button", { name: "Готово" }).click();
  await page.getByRole("button", { name: "Показать" }).click();
  await expect(page.locator(".uk-prow", { hasText: "Чистая прибыль" }).first()).toBeVisible();
});

test("1415: на странице настроек одна строка — раскрыта сразу", async () => {
  await open("#/settings/look");
  await page.getByRole("button", { name: /^Мои таблицы/ }).click();
  await expect(page.getByRole("button", { name: "Сбросить вид" }).or(page.locator(".uk-set-acts button")).first()).toBeVisible();
});

test("1420: анимация и шрифт названия — выпадающими списками, образец меняется сразу", async () => {
  await open("#/settings/look");
  await page.getByRole("button", { name: /^Запуск программы/ }).click();
  await expect(page.getByRole("radio")).toHaveCount(0);
  const font = page.getByRole("button", { name: "Шрифт названия" });
  await font.click();
  const list = page.getByRole("listbox", { name: "Шрифт названия" });
  await expect(list.getByRole("option")).toHaveCount(9);
  await expect(list.getByRole("option", { name: "Lobster" }).locator(".uk-font-lobster")).toBeVisible();
  await fits(page, "запуск программы");
  await list.getByRole("option", { name: "Lobster" }).click();
  await expect(font.locator(".uk-font-lobster")).toBeVisible();
  await page.getByRole("button", { name: "Анимация" }).click();
  await page.getByRole("option", { name: "Кружево" }).click();
  await expect(page.getByRole("button", { name: "Анимация" })).toHaveText("Кружево");
  // Выбор общий для магазина — возвращаем прежний.
  await font.click();
  await page.getByRole("option", { name: "Inter" }).click();
  await expect(font).toHaveText("Inter");
});

test("1410, 1413: причина и сотрудник в окне подтверждения", async () => {
  await open("#/stock/writeoffs");
  await page.locator(".m-rows .m-row", { hasText: /Проведен[ао]|Проведён/ }).last().click();
  await actions(page).getByRole("button", { name: "Отменить" }).click();
  const who = last().locator(".uk-cf__pinbox .uk-pick__btn");
  if (await who.count()) {
    const [btn, box] = await Promise.all([who.boundingBox(), last().locator(".uk-cf__pinbox").boundingBox()]);
    expect(Math.abs((btn?.width ?? 0) - (box?.width ?? 0))).toBeLessThan(2);
  }
  await last().getByRole("button", { name: "Отмена", exact: true }).click();
});

test("смена закрыта за собой", async () => {
  await open("#/pos");
  await expect(page.locator(".m-till").getByText(/^Смена № [^·]+$/)).toBeVisible();
  await closeShift(page);
});
