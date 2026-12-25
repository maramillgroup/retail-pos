import { test, expect, type Page } from "@playwright/test";
import { openSetting, scanCode, shots, typePin } from "./helpers";
import { readSeed } from "./seed";

const seed = readSeed();
test.describe.serial("вход в приложение ПК (веха В0)", () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
  });

  test("первый запуск: регистрация компьютера владельцем", async () => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Регистрация компьютера" })).toBeVisible();
    await shots(page, "01-register");
    await page.getByLabel("E-mail владельца").fill(seed.email);
    await page.getByLabel("Пароль").fill("неверный-пароль");
    await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
    await expect(page.getByRole("alert")).toContainText("Неверный e-mail или пароль");
    await page.getByLabel("Пароль").fill(seed.password);
    await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
    await expect(page.getByRole("heading", { name: "Вход в систему" })).toBeVisible();
  });

  test("экран блокировки: сотрудник из списка (имя и роль) и вход по временному PIN", async () => {
    // «Сотрудник» — список ui-kit (замечание 10 к b1.4).
    await expect(page.getByRole("button", { name: "Войти" })).toBeDisabled();
    await shots(page, "02-lock");
    await page.getByRole("button", { name: "Сотрудник", exact: true }).click();
    const who = page.getByRole("listbox", { name: "Сотрудник" });
    await expect(who.getByRole("option")).toHaveText(["Выберите себя", "Дарья С. — Владелец", "Марина — Управляющий", "Татьяна — Продавец"]);
    await who.getByRole("option", { name: "Дарья С. — Владелец", exact: true }).click();
    await typePin(page, seed.users["Дарья"].pin === "0000" ? "1111" : "0000");
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByRole("alert")).toContainText("Неверный PIN-код");
    await typePin(page, seed.users["Дарья"].pin);
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByRole("heading", { name: "Задайте свой PIN-код" })).toBeVisible();
  });

  test("обязательная смена временного PIN: простой отклоняется", async () => {
    await shots(page, "03-change-pin");
    await page.getByLabel("Новый PIN-код", { exact: true }).fill("1234");
    await page.getByLabel("Новый PIN-код ещё раз").fill("1234");
    await page.getByRole("button", { name: "Сохранить" }).click();
    await expect(page.getByRole("alert")).toContainText("Слишком простой PIN-код");
    // После ошибки поля PIN пустые (замечание 23 к b1.2).
    await expect(page.getByLabel("Новый PIN-код", { exact: true })).toHaveValue("");
    await page.getByLabel("Новый PIN-код", { exact: true }).fill("4821");
    await page.getByLabel("Новый PIN-код ещё раз").fill("4821");
    await page.getByRole("button", { name: "Сохранить" }).click();
    await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  });

  test("владелец: все разделы меню, Настройки › Роли и права", async () => {
    const menu = page.getByRole("navigation", { name: "Главное меню" });
    await expect(menu.getByRole("link")).toHaveText(["КАССА", "Главная", "Продажи", "Склад", "Деньги", "Аналитика", "Персонал", "Помощник", "Настройки"]);
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Главная");
    await page.setViewportSize({ width: 960, height: 900 });
    await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "icons");
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "full");
    await shots(page, "04-shell-owner");
    await menu.getByRole("link", { name: "Настройки" }).click();
    // «Настройки» открываются на первой вкладке — «Профиль компании» (замечание 345); роли — своей вкладкой.
    await expect(page.getByRole("navigation", { name: "Разделы настроек" }).locator('[aria-current="page"]')).toHaveText("Профиль компании");
    await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: "Роли и права" }).click();
    // Роль — выпадающим списком со счётчиком прав, рядом карандаш и «Создать роль» (замечание 27 к b1.6).
    const pickRole = async (re: RegExp) => {
      await page.getByRole("button", { name: "Роль", exact: true }).click();
      await page.getByRole("listbox", { name: "Роль" }).getByRole("option", { name: re }).click();
    };
    await page.getByRole("button", { name: "Роль", exact: true }).click();
    await expect(page.getByRole("listbox", { name: "Роль" }).getByRole("option")).toHaveText([/^Владелец · \d+ прав/, /^Управляющий/, /^Продавец/]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Создать роль" })).toBeVisible();
    // Счёт прав одинаковый в списке ролей и по разделам (замечание 25 к b1.3).
    const inList = (await page.getByRole("button", { name: "Роль", exact: true }).innerText()).match(/(\d+) прав/)?.[1];
    let sum = 0;
    for (const area of ["Касса и продажи", "Склад", "Персонал и деньги", "Система"]) {
      await page.getByRole("navigation", { name: "Разделы программы" }).getByRole("button", { name: area }).click();
      sum += Number((await page.getByText(/^Разрешено \d+ из \d+$/).innerText()).match(/\d+/)?.[0]);
    }
    expect(String(sum)).toBe(inList);
    await shots(page, "05-roles");
    // Встроенную роль можно переименовать (с PIN); права не меняются; одинаковое имя — нельзя.
    await pickRole(/^Управляющий/);
    const rename = async (name: string) => {
      const field = page.getByRole("textbox", { name: "Название роли" });
      if (!(await field.isVisible())) await page.getByRole("button", { name: "Переименовать роль" }).click();
      await field.fill(name);
      await field.press("Enter");
    };
    await page.getByRole("button", { name: "Переименовать роль" }).click();
    await expect(page.getByRole("textbox", { name: "Название роли" })).toHaveValue("Управляющий");
    const save = async (pin: string) => {
      const dialog = page.getByRole("dialog", { name: /^Сохранить роль/ });
      await dialog.getByLabel("PIN-код").fill(pin);
      await dialog.getByRole("button", { name: "Сохранить роль" }).click();
      return dialog;
    };
    // Занятое имя — ошибка под полем сразу, без окна PIN.
    await rename("Продавец");
    await expect(page.getByRole("alert").filter({ hasText: "Роль «Продавец» уже есть" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Сохранить роль" })).toHaveCount(0);
    await rename("Управляющая");
    await save("4821");
    await expect(page.getByRole("status").filter({ hasText: "Роль «Управляющая» сохранена" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Роль", exact: true })).toContainText("Управляющая");
    await rename("Управляющий");
    await save("4821");
    await expect(page.getByRole("button", { name: "Роль", exact: true })).toContainText("Управляющий");
  });

  test("меню значков; меню магазина — «Мой профиль» (свой PIN-код, ссылка на внешний вид), «Сменить пользователя», версия", async () => {
    await page.getByRole("button", { name: "Меню: полное, иконки или скрытое" }).click();
    await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "icons");
    await page.getByRole("button", { name: "Меню: полное, иконки или скрытое" }).click();
    await page.getByRole("button", { name: "Меню: полное, иконки или скрытое" }).click();
    await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "full");
    // Замечания 62, 139 к b1.6: свой PIN-код и внешний вид — в «Мой профиль», у всех сотрудников.
    await page.getByRole("button", { name: /Демо-магазин/ }).click();
    await expect(page.getByRole("menuitem", { name: "Сменить свой PIN-код" })).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Мой профиль" }).click();
    const profile = page.getByRole("dialog", { name: "Мой профиль" });
    await expect(profile.getByText("Сменить свой PIN-код")).toBeVisible();
    // Внешний вид — в «Настройки › Внешний вид» (замечание 349): ссылка из профиля, меню применяется сразу.
    await profile.getByRole("link", { name: /Настройки › Внешний вид/ }).click();
    await expect(profile).toHaveCount(0);
    await openSetting(page, "Меню слева");
    await page.getByRole("radiogroup", { name: "Меню слева" }).getByRole("radio", { name: "Значки" }).click();
    await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "icons");
    await page.getByRole("radiogroup", { name: "Меню слева" }).getByRole("radio", { name: "Полное" }).click();
    await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "full");
  });

  test("смена пользователя: продавец входит по бейджу (сканер) и видит только свои разделы", async () => {
    await page.getByRole("button", { name: /Демо-магазин/ }).click();
    await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
    await expect(page.getByRole("heading", { name: "Вход в систему" })).toBeVisible();
    await scanCode(page, seed.users["Татьяна"].badge);
    await expect(page.getByRole("heading", { name: "Задайте свой PIN-код" })).toBeVisible();
    await page.getByLabel("Временный PIN-код").fill(seed.users["Татьяна"].pin);
    await page.getByLabel("Новый PIN-код", { exact: true }).fill("5937");
    await page.getByLabel("Новый PIN-код ещё раз").fill("5937");
    await page.getByRole("button", { name: "Сохранить" }).click();
    const menu = page.getByRole("navigation", { name: "Главное меню" });
    await expect(menu.getByRole("link")).toHaveText(["КАССА", "Главная", "Продажи", "Склад", "Персонал", "Помощник"]);
    await shots(page, "06-shell-seller");
    // Раздел, закрытый правами, не открывается и по прямому адресу (сессия хранится в памяти — без перезагрузки).
    await page.evaluate(() => {
      window.location.hash = "#/money";
    });
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Главная");
  });
});
