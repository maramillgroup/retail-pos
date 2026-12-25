import { expect, test, type Page } from "@playwright/test";
import { apiAs, closeShift, pick, printHtml, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * «Продажи › Акции» (ADR-0065): создать акцию → этикетка с ценой по акции → касса применяет её сама → итоги в карточке →
 * изменить → завершить досрочно с PIN-кодом. Акции за собой завершаем: у других сценариев цены должны остаться прежними.
 */
const seed = readSeed();
const NAME = "Осенние сапоги";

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

const money = (text: string) => Number(text.replace(/[^\d,]/g, "").replace(",", "."));

async function openTill(page: Page) {
  await go(page, "#/pos");
  const open = page.getByRole("button", { name: "Открыть смену" });
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  await expect(open.or(sale)).toBeVisible();
  if (await open.isVisible()) {
    await page.getByLabel("Наличные в кассе на начало").fill("10000");
    await open.click();
  }
  await expect(sale).toBeVisible();
}

async function addBoots(page: Page) {
  await page.getByLabel("Сканер или поиск товара").fill("Сапоги");
  const sizes = page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: /, размер / });
  await expect(sizes.first()).toBeVisible();
  const inStock = sizes.filter({ hasText: "·" });
  await ((await inStock.count()) ? inStock.first() : sizes.first()).click();
  await expect(page.getByRole("table", { name: "Чек" }).locator("tbody tr")).toHaveCount(1);
}

test("акция: создать, этикетка, касса сама даёт скидку, итоги, изменить, завершить с PIN-кодом", async ({ page }) => {
  await enter(page);
  await go(page, "#/sales");
  await page.getByRole("link", { name: "Акции" }).click();
  await expect(page.getByText("Акций пока нет")).toBeVisible();
  await page.getByRole("button", { name: "+ Новая акция" }).click();

  const panel = page.getByRole("dialog", { name: "Новая акция" });
  // Шесть видов, слова «тенге» нет нигде.
  await panel.getByRole("button", { name: "Тип", exact: true }).click();
  await expect(panel.getByRole("listbox", { name: "Тип" }).getByRole("option")).toHaveText(["Скидка в процентах", "Скидка суммой", "Новая цена", "Скидка на второй товар", "Скидка от суммы чека", "День рождения"]);
  await page.keyboard.press("Escape");
  await expect(panel).not.toContainText(/тенге/i);

  // Пустая форма — ошибки у полей, акция не создаётся.
  await panel.getByRole("button", { name: "Запустить акцию" }).click();
  await expect(panel).toContainText("Введите название");
  await expect(panel).toContainText("Введите процент больше нуля");
  await expect(panel).toContainText("Выберите товары или нажмите «Все товары»");

  await panel.getByLabel("Название").fill(NAME);
  await panel.getByLabel("Скидка, %").fill("12,5");
  await panel.getByLabel("Найти товар для акции").fill("сапоги");
  const goods = panel.getByRole("list", { name: "Товары в акции" }).getByRole("checkbox");
  await expect(goods.first()).toBeVisible();
  const count = await goods.count();
  for (let i = 0; i < count; i++) await goods.nth(i).click();
  await expect(panel.getByText(`Выбрано: ${count}`)).toBeVisible();
  await expect(panel.getByText(/^Маржа по акции ~\d+ %$/)).toBeVisible();
  await expect(panel.getByRole("checkbox", { name: "После создания — печать этикеток" })).toBeChecked();
  await panel.getByRole("button", { name: "Запустить акцию" }).click();

  // Окно печати открылось само на этикетках «Акция»: обычная цена зачёркнута, рядом цена по акции.
  const labels = page.getByRole("dialog", { name: /Печать и экспорт/ }).or(page.getByRole("dialog"));
  await expect(labels.getByRole("radio", { name: "Этикетки товаров" })).toBeChecked();
  await expect(labels.getByRole("radio", { name: /^Акция/ })).toHaveAttribute("aria-checked", "true");
  const html = await printHtml(page);
  const old = money(/uk-lbl__old">([^<]+)</.exec(html)?.[1] ?? "");
  const now = money(/uk-lbl__price[^>]*>([^<]+)</.exec(html)?.[1] ?? "");
  expect(old).toBeGreaterThan(0);
  expect(now).toBeLessThan(old);
  expect(Math.abs(now - old * 0.875)).toBeLessThan(1);

  await expect(page.getByRole("heading", { name: NAME })).toBeVisible();
  const card = page.url().split("#")[1];
  const results = page.getByLabel("Итоги акции");
  await expect(results).toContainText("0 пар");

  // Касса применяет акцию сама, без PIN-кода.
  await openTill(page);
  await addBoots(page);
  const check = page.getByRole("table", { name: "Чек" });
  await expect(check).toContainText(NAME);
  await page.getByRole("button", { name: "Применить акцию" }).click();
  const dlg = page.getByRole("dialog", { name: "Акции к чеку" });
  await expect(dlg).toContainText(NAME);
  await expect(dlg).toContainText("применена автоматически");
  await page.keyboard.press("Escape");
  const total = page.getByRole("status", { name: /^Итого: / });
  const paid = money(((await total.getAttribute("aria-label")) ?? "").replace("Итого:", ""));
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  const pay = page.getByRole("dialog", { name: /^Оплата картой · / });
  await expect(noStock.or(pay)).toBeVisible();
  if (await noStock.isVisible()) {
    await noStock.getByLabel("PIN-код").fill("4821");
    await noStock.getByRole("button", { name: "Продать", exact: true }).click();
  }
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  await page.getByRole("button", { name: "Готово" }).click();

  // Итоги в карточке — по проведённому чеку.
  await go(page, card.replace(/^/, "#"));
  await expect(results).toContainText("1 пара");
  expect(money((await results.locator(".uk-stat").first().locator("span").innerText()) ?? "")).toBe(paid);

  // Изменить: вид не меняется, новое название видно сразу и в истории.
  await page.getByRole("button", { name: "Изменить", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Изменить акцию" });
  await expect(edit).toContainText("уже пробитые чеки не меняются");
  await edit.getByLabel("Название").fill(`${NAME} 2`);
  await edit.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { name: `${NAME} 2` })).toBeVisible();
  await expect(page.getByRole("table", { name: "История акции" })).toContainText("Изменена");

  // Список: акция «Действует», в поиске находится по словам.
  await go(page, "#/sales/promos");
  await page.getByRole("searchbox").first().fill("сапоги осен");
  const row = page.getByRole("table", { name: "Акции" }).locator("tbody tr");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("−12,5 %");
  await row.getByText(`${NAME} 2`).click();

  // Завершить досрочно — с PIN-кодом; в новом чеке скидки уже нет.
  await page.getByRole("button", { name: "Завершить досрочно" }).click();
  const fin = page.getByRole("dialog", { name: "Завершить акцию сейчас?" });
  await fin.getByLabel("PIN-код").fill("4821");
  await fin.getByRole("button", { name: "Завершить акцию", exact: true }).click();
  await expect(page.getByRole("table", { name: "История акции" })).toContainText("Завершена досрочно");
  await expect(page.getByRole("button", { name: "Завершить досрочно" })).toHaveCount(0);
  await openTill(page);
  await addBoots(page);
  await expect(page.getByRole("status", { name: /^Итого: / })).not.toHaveAttribute("aria-label", "Итого: 0 ₸");
  await expect(check).not.toContainText(NAME);
  await check.getByRole("button", { name: /^Убрать/ }).click();
  await closeShift(page);
});

test("акции: шесть видов создаются с экрана, завершённые скрыты фильтром по умолчанию, узкое окно", async ({ page }) => {
  await enter(page);
  // Начало — в будущем: цены в кассе и на этикетках у других сценариев не меняются.
  const d = new Date(Date.now() + 40 * 86_400_000);
  const start = `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
  const kinds: [string, [string, string][], RegExp][] = [
    ["Скидка суммой", [["Скидка с каждой единицы", "1500"]], /−1\s500\s₸/],
    ["Новая цена", [["Новая цена", "9000"]], /9\s000\s₸/],
    ["Скидка на второй товар", [["Скидка на второй товар, %", "50"]], /−50 %/],
    ["Скидка от суммы чека", [["Скидка, %", "5"], ["Сумма чека от", "30000"]], /Чек от 30\s000\s₸/],
    ["День рождения", [["Скидка, %", "10"]], /±7 дн\./],
  ];
  for (const [kind, fields, shown] of kinds) {
    await go(page, "#/sales/promos");
    await page.locator(".uk-scr-page").getByRole("button", { name: /^\+? ?Новая акция$/ }).first().click();
    const panel = page.getByRole("dialog", { name: "Новая акция" });
    await pick(panel, "Тип", kind);
    await panel.getByLabel("Название").fill(`Проверка: ${kind}`);
    for (const [label, value] of fields) await panel.getByRole("textbox", { name: label }).fill(value);
    await panel.getByRole("textbox", { name: "Период с" }).fill(start);
    const all = panel.getByRole("button", { name: "Все товары" });
    if (await all.isVisible()) await all.click();
    // Акция ещё не началась — печатать этикетки рано.
    await expect(panel.getByRole("checkbox", { name: "После создания — печать этикеток" })).toHaveCount(0);
    await panel.getByRole("button", { name: "Запустить акцию" }).click();
    await expect(page.getByRole("heading", { name: `Проверка: ${kind}` })).toBeVisible();
    await expect(page.locator(".uk-dh")).toContainText(shown);
    await expect(page.locator(".uk-dh")).toContainText("Запланирована");
    await page.getByRole("button", { name: "Завершить досрочно" }).click();
    const fin = page.getByRole("dialog", { name: "Завершить акцию сейчас?" });
    await fin.getByLabel("PIN-код").fill("4821");
    await fin.getByRole("button", { name: "Завершить акцию", exact: true }).click();
    await expect(page.locator(".uk-dh")).toContainText("Завершена");
  }

  await go(page, "#/sales/promos");
  // Поиск первого сценария список запомнил — убрать.
  await page.getByRole("searchbox").first().fill("");
  await expect(page.getByText("Ничего не найдено")).toBeVisible();
  await page.getByRole("button", { name: "Убрать фильтр «Действуют и запланированы»" }).click();
  await expect(page.getByRole("table", { name: "Акции" }).locator("tbody tr").filter({ hasText: "Проверка: " })).toHaveCount(kinds.length);

  await page.setViewportSize({ width: 640, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});

test("день рождения: кнопкой, найденному покупателю, один раз; сдача — от суммы со скидкой", async ({ page }) => {
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  // Регистрация открывается первым сохранением правил.
  const { settings } = await call<{ settings: object }>("GET", "/sales/customers/settings");
  const { invite } = await call<{ invite: { path: string } }>("POST", "/sales/customers/settings", settings);
  const tail = String(1000 + (Date.now() % 9000));
  const now = new Date();
  const phone = await page.context().newPage();
  await phone.goto(`${(process.env.VITE_API_BASE ?? "http://127.0.0.1:8080").replace(/\/$/, "")}${invite.path}`);
  await phone.getByLabel(/^Номер телефона/).fill(`8 701 333 ${tail.slice(0, 2)} ${tail.slice(2)}`);
  await phone.getByLabel(/^Фамилия/).fill("Именинникова");
  await phone.getByLabel(/^Имя/).fill("Анна");
  await phone.getByLabel(/^Дата рождения/).fill(`${String(now.getDate()).padStart(2, "0")}.${String(now.getMonth() + 1).padStart(2, "0")}.1988`);
  await phone.getByLabel(/^С правилами программы/).check();
  await phone.getByRole("button", { name: "Зарегистрироваться" }).click();
  await expect(phone.getByRole("heading", { name: "Готово!" })).toBeVisible();
  await phone.close();

  // Скидка сразу после регистрации: 0 дней, чтобы не ждать месяц.
  const promo = await call<{ promo: { id: string } }>("POST", "/sales/promos", {
    name: "Именинникам",
    kind: "birthday",
    percent_bp: 1000,
    money: null,
    check_from: null,
    window_days: 7,
    signup_days: 0,
    starts_on: now.toLocaleDateString("sv-SE"),
    ends_on: null,
    all_products: true,
    products: [],
    version: null,
  });

  const total = page.getByRole("status", { name: /^Итого: / });
  const sum = async () => money(((await total.getAttribute("aria-label")) ?? "").replace("Итого:", ""));
  const dlg = page.getByRole("dialog", { name: "Акции к чеку" });
  const pickCustomer = async () => {
    await page.getByLabel("Телефон покупателя").fill(tail);
    await page.getByRole("button", { name: "Найти", exact: true }).click();
    await expect(page.locator(".uk-rmk__cust")).toContainText("Именинникова Анна");
  };
  await openTill(page);
  await addBoots(page);
  await expect.poll(sum).toBeGreaterThan(0);
  const full = await sum();

  // Без покупателя скидки нет.
  await page.getByRole("button", { name: "Применить акцию" }).click();
  await expect(dlg).toContainText("Сначала выберите покупателя в чеке");
  await expect(dlg.getByRole("button", { name: "Применить", exact: true })).toBeDisabled();
  await dlg.getByRole("button", { name: "Закрыть" }).click();

  await pickCustomer();
  await expect.poll(sum).toBe(full);
  await page.getByRole("button", { name: "Применить акцию" }).click();
  await dlg.getByRole("button", { name: "Применить", exact: true }).click();
  await expect.poll(sum).toBeCloseTo(full * 0.9, 0);
  const due = await sum();

  await page.getByRole("button", { name: /^Оплатить / }).click();
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  const pay = page.getByRole("dialog", { name: /^Оплата наличными · / });
  await expect(noStock.or(pay)).toBeVisible();
  if (await noStock.isVisible()) {
    await noStock.getByLabel("PIN-код").fill("4821");
    await noStock.getByRole("button", { name: "Продать", exact: true }).click();
  }
  await pay.getByLabel(/^Получено/).fill(String(due + 500).replace(".", ","));
  await expect(pay).toContainText(/Сдача\s*500\s₸/);
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  await page.getByRole("button", { name: "Готово" }).click();

  // Второй раз на этот день рождения — нельзя.
  await addBoots(page);
  await pickCustomer();
  await page.getByRole("button", { name: "Применить акцию" }).click();
  await expect(dlg).toContainText("В этот день рождения скидки ещё не было");
  await expect(dlg.getByRole("button", { name: "Применить", exact: true })).toBeDisabled();
  await dlg.getByRole("button", { name: "Закрыть" }).click();
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Убрать/ }).click();
  await closeShift(page);
  await call("POST", `/sales/promos/${promo.promo.id}/finish`, { confirmation: { by: "pin", pin: "4821", user_id: null } });
});
