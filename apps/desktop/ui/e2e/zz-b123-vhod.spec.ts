import { expect, test, type Page } from "@playwright/test";
import { newcomer, pick, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Вход, блокировка, смена PIN-кода и пауза по принятым макетам (ADR-0118). */
const seed = readSeed();
const OWNER = "Дарья С. — Владелец";
const menu = (page: Page) => page.getByRole("navigation", { name: "Главное меню" });
const login = (page: Page) => page.getByRole("region", { name: "Вход", exact: true });

async function register(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(login(page)).toBeVisible();
  await resetViews(page, seed.users["Дарья"].badge);
}

test("меню сотрудника: «Заблокировать» возвращает на тот же экран, «Сменить сотрудника» — «Назад» или другой сотрудник", async ({ page }) => {
  await register(page);
  await pick(page, "Сотрудник", OWNER);
  await typePin(page, "4821");
  await expect(menu(page)).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/settings/look";
  });
  await expect(page.getByRole("navigation", { name: "Где вы" })).toContainText("Настройки");
  await page.locator(".uk-store__btn").click();
  const items = (await page.getByRole("menuitem").allTextContents()).slice(0, 3);
  expect(items).toEqual(["Сменить сотрудника", "Мой профиль", "Заблокировать"]);
  await page.getByRole("menuitem", { name: "Заблокировать" }).click();
  await expect(page.getByRole("heading", { name: "Программа заблокирована" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Назад" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Сотрудник", exact: true })).toHaveText(OWNER);
  await page.keyboard.type("4821");
  await expect(menu(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/settings\/look$/);

  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Сменить сотрудника" }).click();
  await expect(page.getByRole("heading", { name: "Смена сотрудника" })).toBeVisible();
  await page.getByRole("button", { name: "Назад" }).click();
  await expect(menu(page)).toBeVisible();

  // Заблокировал один, вошёл другой — «Главная», а не экран прежнего сотрудника.
  await page.evaluate(() => {
    window.location.hash = "#/settings/look";
  });
  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Заблокировать" }).click();
  await pick(page, "Сотрудник", "Татьяна — Продавец");
  await typePin(page, "5937");
  await expect(menu(page)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Главная");
});

test("бейдж сканируется при курсоре в поле PIN-кода: входит его владелец, первые цифры кода за PIN-код не принимаются", async ({ page }) => {
  await register(page);
  await pick(page, "Сотрудник", OWNER);
  await expect(page.locator(".uk-pin-input__field")).toBeFocused();
  const pins: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/auth/login/pin")) pins.push(r.url());
  });
  // Четыре цифры подряд и остальное — одним набором, как сканер.
  await page.keyboard.type(`${seed.users["Татьяна"].badge}\n`);
  await expect(menu(page)).toBeVisible();
  await expect(page.locator(".uk-store__name")).toHaveText(/Татьяна/);
  expect(pins).toEqual([]);
});

test("смена PIN-кода и пауза: шаги, «не совпадают» у повтора, обратный отсчёт только у этого сотрудника", async ({ page }) => {
  await register(page);
  const who = await newcomer(page, seed.users["Дарья"].badge);
  await page.reload();
  await pick(page, "Сотрудник", `${who.name} — Продавец`);
  await typePin(page, who.pin);
  await expect(page.getByRole("heading", { name: "Задайте свой PIN-код" })).toBeVisible();
  const steps = page.getByRole("group", { name: "Шаги" }).getByRole("button");
  await expect(steps).toHaveText(["1. Новый", "2. Повтор"]);
  await expect(steps.first()).toHaveAttribute("aria-current", "step");
  await page.keyboard.type("5937");
  await expect(steps.last()).toHaveAttribute("aria-current", "step");
  await page.keyboard.type("5938");
  await expect(page.getByRole("alert")).toHaveText("PIN-коды не совпадают");
  await expect(page.getByLabel("Повторите новый PIN-код")).toHaveValue("");
  await expect(page.getByLabel("Новый PIN-код", { exact: true })).toHaveValue("5937");
  await page.keyboard.type("5937");
  await expect(menu(page)).toBeVisible();

  // Свой PIN-код ещё раз — уже со старым, из «Моего профиля».
  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Мой профиль" }).click();
  await page.getByRole("button", { name: "Сменить PIN-код" }).click();
  const change = page.getByRole("dialog", { name: "Смена PIN-кода" });
  await expect(change.getByRole("group", { name: "Шаги" }).getByRole("button")).toHaveText(["1. Старый", "2. Новый", "3. Повтор"]);
  await page.keyboard.type("0001");
  await page.keyboard.type("7395");
  await page.keyboard.type("7395");
  // Старый не подошёл: новый и повтор вводить заново не нужно.
  await expect(change.getByRole("alert")).toContainText("Неверный PIN-код");
  await expect(change.getByLabel("Старый PIN-код")).toHaveValue("");
  await expect(change.getByLabel("Повторите новый PIN-код")).toHaveValue("7395");
  await page.keyboard.type("5937");
  await expect(page.getByRole("dialog", { name: "Мой профиль" })).toContainText("PIN-код изменён");
  await page.keyboard.press("Escape");

  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Заблокировать" }).click();
  for (let i = 1; i <= 5; i++) {
    await typePin(page, "0002");
    await expect(page.getByRole("alert")).toContainText(i < 5 ? "Неверный PIN-код" : /Повторите через (5:00|4:5\d)/);
    await expect(page.locator('.uk-pin-dot[data-on="true"]')).toHaveCount(0);
  }
  // Цифр нет, время идёт; бейдж и другие сотрудники — как обычно.
  await expect(page.getByRole("button", { name: "5", exact: true })).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("Или отсканируйте бейдж");
  await expect(page.getByRole("alert")).toContainText(/4:5[0-8]/);
  await pick(page, "Сотрудник", OWNER);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await pick(page, "Сотрудник", `${who.name} — Продавец`);
  await expect(page.getByRole("alert")).toContainText(/Повторите через 4:/);
  await pick(page, "Сотрудник", OWNER);
  await typePin(page, "4821");
  await expect(menu(page)).toBeVisible();
  await who.close();
});
