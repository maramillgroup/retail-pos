import { expect, test, type Page } from "@playwright/test";
import { closePanel, pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания заказчика к сборке b1.3: правила ввода — одна деталь ui-kit на каждом экране, тесты действий. */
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

async function stockTab(page: Page, tab: string) {
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: tab, exact: true }).click();
}

test("6, 7: поставщик — маска телефона при наборе, лишние цифры и БИН с ошибкой — у поля; Esc спрашивает о несохранённом", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Поставщики");
  await page.getByRole("button", { name: "Новый поставщик", exact: true }).click();
  const card = page.getByRole("dialog", { name: "Новый поставщик" });
  const phone = card.getByLabel("Телефон");
  await phone.pressSequentially("87011112233");
  await expect(phone).toHaveValue("+7 701 111 22 33");
  await phone.pressSequentially("44");
  // Лишние цифры не отрезаются молча: видно и ошибка при сохранении.
  await expect(phone).toHaveValue("+7 701 111 22 3344");
  await card.getByLabel("Название").fill("Проверка ввода");
  await card.getByLabel("БИН / ИИН").fill("123456789012");
  await card.getByRole("button", { name: "Сохранить" }).click();
  await expect(card).toContainText("Лишние цифры: +7 и 10 цифр");
  // Панель сама ставит курсор в первое поле с ошибкой — дождаться, как человек, потом исправлять телефон.
  await page.waitForTimeout(300);
  await phone.fill("");
  await phone.pressSequentially("7011112233", { delay: 40 });
  await expect(phone).toHaveValue("+7 701 111 22 33");
  await card.getByRole("button", { name: "Сохранить" }).click();
  await expect(card).toContainText("не сходится контрольная цифра");

  // Закрыть с изменениями — вопрос, «Остаться» — панель на месте.
  await page.keyboard.press("Escape");
  const ask = page.getByRole("dialog", { name: "Изменения не сохранены" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Отмена" }).click();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Отмена" }).click();
  await ask.getByRole("button", { name: "Закрыть без сохранения" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("1–3, 9: цены в панели товара — ошибка у поля, ничего не исправляется молча; тиыны — до двух знаков", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка", exact: true }).click();
  const head = page.getByRole("dialog", { name: "Новая приёмка", exact: true });
  await head.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  const cost = panel.getByLabel("Закупочная цена, за ед.");
  for (const [typed, error] of <[string, string | RegExp][]>[
    ["12000,555", "Не больше 2 знаков после запятой"],
    ["12,000,5", "Один разделитель: запятая или точка"],
    ["12-5", "Минус — только в начале"],
    ["-5", "Без минуса"],
    ["12р", "Только цифры и одна запятая или точка"],
    ["200000000", /Не больше 100.000.000/],
  ]) {
    await cost.fill("");
    await cost.pressSequentially(typed);
    await expect(panel.getByRole("alert").filter({ hasText: error })).toBeVisible();
    await expect(cost).toHaveAttribute("aria-invalid", "true");
  }
  // Точка — как запятая, пробелы тысяч — при наборе.
  await cost.fill("");
  await cost.pressSequentially("12000.5");
  await expect(cost).toHaveValue("12 000,5");
  await expect(cost).not.toHaveAttribute("aria-invalid", "true");
  // Esc с введённым — вопрос о несохранённом (замечание 9 к b1.3).
  await page.keyboard.press("Escape");
  const ask = page.getByRole("dialog", { name: "Изменения не сохранены" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Закрыть без сохранения" }).click();
  await expect(panel).toHaveCount(0);
});

test("шаг 2: «Настройки › Компания › Числа и округление» — без тиынов цена с копейками — ошибка у поля", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: "Компания" }).click();
  await expect(page.getByRole("heading", { name: "Числа и округление" })).toBeVisible();
  await pick(page, "Цены: знаков после запятой", "0");
  await pick(page, "Цена по проценту округляется до", "10 ₸");
  const numbers = page.locator(".uk-set-card").filter({ hasText: "Числа и округление" });
  await numbers.getByRole("button", { name: "Сохранить" }).click();
  await expect(numbers.getByText("Сохранено", { exact: true })).toBeVisible();

  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("dialog", { name: "Новая приёмка", exact: true }).getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await panel.getByLabel("Цена продажи").pressSequentially("24000,5");
  await expect(panel.getByRole("alert").filter({ hasText: "Только целое число" })).toBeVisible();
  await closePanel(panel);

  // Вернуть как было: другие сценарии считают с тиынами.
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: "Компания" }).click();
  await pick(page, "Цены: знаков после запятой", "2");
  await pick(page, "Цена по проценту округляется до", "1 ₸");
  const again = page.locator(".uk-set-card").filter({ hasText: "Числа и округление" });
  await again.getByRole("button", { name: "Сохранить" }).click();
  await expect(again.getByText("Сохранено", { exact: true })).toBeVisible();
});

test("16: поставщик в шапке приёмки — список ui-kit с поиском", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка", exact: true }).click();
  const head = page.getByRole("dialog", { name: "Новая приёмка", exact: true });
  await head.getByRole("button", { name: "Поставщик", exact: true }).click();
  await head.getByRole("searchbox", { name: "Поставщик: поиск" }).fill("сапоги");
  const list = head.getByRole("listbox", { name: "Поставщик" });
  await expect(list.getByRole("option")).toHaveCount(1);
  await list.getByRole("option").first().click();
  await expect(head.getByRole("button", { name: "Поставщик", exact: true })).toHaveText("Сапоги Плюс");
  await closePanel(head);
});

test("38, 69: на экране входа «Подключить другой магазин» нет — только в «Настройки › Связь и копии» с PIN владельца", async ({ page }) => {
  await enter(page);
  await page.getByRole("button", { name: /Демо-магазин/ }).click();
  await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
  await expect(page.getByRole("button", { name: "Войти" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Подключить другой магазин" })).toHaveCount(0);
});

test("10, 11, 30: товары — таблетки размеров целиком, фильтр с полуразмерами; на 640 px «Остаток» и «Цена» видны без прокрутки (188 к b1.7)", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Товары");
  const table = page.getByRole("table", { name: "Товары" });
  await expect(table.locator(".uk-szp__p").first()).toBeVisible();
  for (const chip of await table.locator(".uk-szp__p").all()) expect(await chip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  await expect(page.getByRole("group", { name: "Размеры" }).getByRole("button", { name: /^37[,.]5$/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 640, height: 800 });
  await expect(table.getByRole("columnheader", { name: "Цена" })).toHaveCount(1);
  await expect(table.getByRole("columnheader", { name: "Остаток" })).toHaveCount(1);
  // Замечание 188 к b1.7: главные столбцы на 640 px — без прокрутки, второстепенные прячутся.
  const wrap = page.locator(".uk-table-wrap").first();
  // Столбцы прячутся после замера новой ширины — дождаться, а не мерить в тот же миг.
  const wide = () =>
    wrap.evaluate((el) =>
      el.scrollWidth <= el.clientWidth + 1 ? "" : `шире на ${el.scrollWidth - el.clientWidth} px: ${[...el.querySelectorAll("thead th")].map((th) => `${(th.textContent ?? "").trim() || "□"} ${Math.round(th.getBoundingClientRect().width)}`).join(", ")}`,
    );
  await expect.poll(wide).toBe("");
});

test("24: новый стеллаж с занятым номером — ошибка у поля, «Создать места» неактивна; полок 999 — ошибка, а не 99", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Места хранения");
  // Места уже есть — «Новый стеллаж» в меню «+».
  await page.getByRole("button", { name: "Новое место" }).click();
  await page.getByRole("menuitem", { name: "Новый стеллаж" }).click();
  const rack = page.getByRole("dialog", { name: "Новый стеллаж" });
  await rack.getByLabel(/^Стеллаж/).fill("1");
  await expect(rack.getByRole("alert").filter({ hasText: "уже есть" })).toBeVisible();
  await expect(rack.getByRole("button", { name: /^Создать места/ })).toBeDisabled();
  await rack.getByLabel(/^Стеллаж/).fill("7");
  await rack.getByLabel(/^Полок/).fill("999");
  await expect(rack.getByLabel(/^Полок/)).toHaveValue("999");
  await expect(rack.getByRole("alert").filter({ hasText: "Не больше 99" })).toBeVisible();
  await expect(rack.getByRole("button", { name: /^Создать места/ })).toBeDisabled();
  await closePanel(rack);
});

test("24: список зон пришёл позже окна «Новый стеллаж» — выбрана первая зона, занятый номер — ошибка", async ({ page }) => {
  await enter(page);
  let release = () => {};
  const opened = new Promise<void>((ok) => (release = ok));
  await page.route(/\/catalog\/locations(\?|$)/, async (route) => {
    await opened;
    await route.continue();
  });
  await stockTab(page, "Места хранения");
  await page.getByRole("button", { name: "Новое место" }).click();
  await page.getByRole("menuitem", { name: "Новый стеллаж" }).click();
  const rack = page.getByRole("dialog", { name: "Новый стеллаж" });
  await rack.getByLabel(/^Стеллаж/).fill("1");
  await expect(rack.getByRole("button", { name: "Зона" })).toHaveText("+ Новая зона…");
  release();
  await expect(rack.getByRole("button", { name: "Зона" })).toContainText("A — ");
  await expect(rack.getByRole("alert").filter({ hasText: "уже есть" })).toBeVisible();
  await closePanel(rack);
});
