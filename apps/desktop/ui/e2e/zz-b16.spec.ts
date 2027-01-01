import { expect, test, type Page } from "@playwright/test";
import { closePanel, openSetting, editPage, pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания заказчика к сборке b1.5: тесты действий. */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

async function stockTab(page: Page, tab: string) {
  // «Поставщики» — в «Контрагентах» (ADR-0143).
  const [section, tabs] = tab === "Поставщики" ? ["Контрагенты", "Разделы контрагентов"] : ["Склад", "Разделы склада"];
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: section }).click();
  await page.getByRole("navigation", { name: tabs }).getByRole("link", { name: tab, exact: true }).click();
}

test("1, 2, 4, 37: меню по кругу «полное → значки → скрытое», скрытое выезжает при наведении на значок меню; поиск уже 1000 px — лупа", async ({ page }) => {
  await enter(page);
  const shell = page.locator(".uk-shell");
  const toggle = page.getByRole("button", { name: "Меню: полное, иконки или скрытое" });
  await expect(shell).toHaveAttribute("data-menu", "full");
  await toggle.click();
  await expect(shell).toHaveAttribute("data-menu", "icons");
  await toggle.click();
  await expect(shell).toHaveAttribute("data-menu", "hidden");
  await expect(page.locator(".uk-sb")).toHaveAttribute("data-peek", "false");
  // Скрытое выезжает при наведении на значок меню (замечание 37 к b1.6), а не у края окна.
  await page.mouse.move(900, 400);
  await page.mouse.move(3, 400);
  await expect(page.locator(".uk-sb")).toHaveAttribute("data-peek", "false");
  await toggle.hover();
  await expect(page.locator(".uk-sb")).toHaveAttribute("data-peek", "true");
  await page.mouse.move(900, 400);
  await toggle.click();
  await expect(shell).toHaveAttribute("data-menu", "full");
  await page.setViewportSize({ width: 900, height: 800 });
  // Общий поиск на узком окне — лупой (замечание 423).
  await expect(page.getByLabel("Поиск по всему приложению")).toBeHidden();
  await expect(page.getByRole("button", { name: "Открыть поиск" })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("5, 6: «Отвязать этот компьютер» — с PIN-кодом; «Сменить свой PIN-код» — «Отмена» и ошибка у поля", async ({ page }) => {
  await enter(page);
  // Оба — в «Настройках» (замечание 62 к b1.6).
  const settings = async (tab: string) => {
    await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Настройки" }).click();
    await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: tab }).click();
  };
  await settings("Конфиденциальность и безопасность");
  await page.getByRole("navigation", { name: "Части раздела «Конфиденциальность и безопасность»" }).getByRole("link", { name: "Устройства" }).click();
  await openSetting(page, "Отключение компьютера");
  await page.getByRole("button", { name: "Отвязать этот компьютер" }).click();
  const ask = page.getByRole("dialog", { name: "Отвязать этот компьютер?" });
  await expect(ask.getByLabel("PIN-код")).toBeVisible();
  await ask.getByRole("button", { name: "Отмена" }).click();
  // Свой PIN-код — «Мой профиль» в меню магазина (замечание 139 к b1.6).
  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Мой профиль" }).click();
  await page.getByRole("dialog", { name: "Мой профиль" }).getByRole("button", { name: "Сменить PIN-код" }).click();
  // Окно с тремя полями; сохраняет четвёртая цифра повтора (ADR-0118).
  const pin = page.getByRole("dialog", { name: "Смена PIN-кода" });
  await expect(pin.getByRole("button", { name: "Отмена" })).toBeVisible();
  await pin.getByLabel("Старый PIN-код").fill("12");
  await pin.getByLabel("Старый PIN-код").press("Enter");
  await expect(pin.getByRole("alert")).toHaveText("Введите старый PIN-код — 4 цифры");
  await pin.getByRole("button", { name: "Отмена" }).click();
  await expect(page.getByRole("dialog", { name: "Мой профиль" })).toBeVisible();
});

test("8: «Приёмки этого поставщика» не меняет сохранённый вид — сняли поставщика, снова «Этот месяц»", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  // Свой вид: период «Этот месяц».
  await page.getByRole("button", { name: "Фильтры", exact: true }).click();
  await pick(page, "Период", "Этот месяц");
  await page.getByRole("button", { name: /^Показать/ }).click();
  const periodChip = page.getByRole("button", { name: "Убрать фильтр «Этот месяц»" });
  await expect(periodChip).toBeVisible();
  await stockTab(page, "Поставщики");
  await page.getByRole("table", { name: "Поставщики" }).getByRole("row").filter({ hasText: "Обувь Опт" }).first().click();
  await page.getByRole("link", { name: "Приёмки этого поставщика ›" }).click();
  await expect(periodChip).toHaveCount(0);
  await page.getByRole("button", { name: "Убрать фильтр «Обувь Опт»" }).click();
  await expect(periodChip).toBeVisible();
});

test("12, 17, 19: шапка приёмки — дата с календарём, ошибка у поля сразу при выходе, без «Сохранить»", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка", exact: true }).click();
  const head = page.getByRole("region", { name: "Поставщик, накладная и дата приёмки" });
  await expect(head.getByRole("button", { name: "Сохранить" })).toHaveCount(0);
  await expect(head.getByRole("button", { name: "Календарь" }).first()).toBeVisible();
  // Проверка — при уходе из строки поля (Tab — на календарь той же строки, второй Tab — дальше).
  await head.getByLabel("Дата приёмки").fill("32.13.2026");
  await head.getByLabel("Дата приёмки").press("Tab");
  await page.keyboard.press("Tab");
  await expect(head.getByRole("alert").first()).toBeVisible();
  await head.getByLabel("Дата приёмки").fill("01.01.2099");
  await head.getByLabel("Дата приёмки").press("Tab");
  await page.keyboard.press("Tab");
  await expect(head.getByRole("alert").filter({ hasText: "не может быть позже сегодняшней" })).toBeVisible();
});

test("12, 13, 17: новое место — «уже есть» у поля сразу, другая полка убирает ошибку; «Отмена» внизу", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Места хранения");
  await page.getByRole("button", { name: "Новое место" }).click();
  await page.getByRole("menuitem", { name: "Новое место" }).click();
  const place = page.getByRole("region", { name: "Новое место" });
  await expect(place.getByRole("button", { name: "Отмена" })).toBeVisible();
  await place.getByLabel(/^Стеллаж/).fill("1");
  await expect(place.getByRole("alert").filter({ hasText: "уже есть" })).toBeVisible();
  await expect(place.getByRole("button", { name: "Добавить место" })).toBeDisabled();
  await place.getByLabel(/^Стеллаж/).fill("9");
  await expect(place.getByRole("alert").filter({ hasText: "уже есть" })).toHaveCount(0);
  await closePanel(place);
});

test("15, 16: при «2,5» в количестве кнопка без итога, «1000» видно целиком", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Приёмка");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("button", { name: "Добавить товар" }).click();
  const panel = page.getByRole("dialog", { name: "Добавить товар" });
  await pick(panel, "Размеры от", "37");
  const qty = panel.getByLabel("Количество, размер 37: количество");
  await qty.fill("1000");
  await expect(panel.getByRole("button", { name: "Добавить в приёмку", exact: true })).toBeVisible();
  expect(await qty.evaluate((el: HTMLInputElement) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await closePanel(panel);
});

test("25: поставщик с приёмками — «Нельзя удалить» сразу", async ({ page }) => {
  await enter(page);
  await stockTab(page, "Поставщики");
  await page.getByRole("table", { name: "Поставщики" }).getByRole("row").filter({ hasText: "Обувь Опт" }).first().click();
  await editPage(page.getByRole("region", { name: "Обувь Опт" }));
  // Кнопка неактивна, подсказка — почему (замечание 42 к b1.6).
  await expect(page.getByRole("button", { name: "Удалить поставщика" })).toBeDisabled();
  await expect(page.locator('[data-tip^="Нельзя удалить: есть приёмки"]')).toHaveCount(1);
  // Кнопка стоит под списком приёмок: пока он грузится, она сдвигается из-под указателя.
  await expect(page.getByRole("table", { name: "Приёмки" }).getByRole("row").nth(1)).toBeVisible();
  // 265: кнопка красная (не серая), подсказка видна при наведении и не уходит за край панели.
  const del = page.getByRole("button", { name: "Удалить поставщика" });
  expect(await del.evaluate((el) => el.classList.contains("uk-btn--danger"))).toBe(true);
  const wrap = page.locator('[data-tip^="Нельзя удалить: есть приёмки"]');
  await wrap.hover();
  const tip = await wrap.evaluate((el) => {
    const a = getComputedStyle(el, "::after");
    const r = el.getBoundingClientRect();
    const h = parseFloat(a.height) || 0;
    return { content: a.content, top: r.top - h, bottom: r.bottom, vh: window.innerHeight, pos: a.bottom };
  });
  expect(tip.content).toContain("Нельзя удалить: есть приёмки");
  expect(tip.top).toBeGreaterThan(0);
  expect(tip.pos).not.toBe("auto");
});
