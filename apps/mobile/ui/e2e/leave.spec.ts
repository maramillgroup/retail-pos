import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { bottom, closeShift, fakeCamera, fits, leave, lockedScreen, login, opener, person, register, typePin, watch, readSeed } from "./helpers";

// Блокировка, когда программу свернули или погас экран телефона (ADR-0139).
test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];
let open: (hash: string) => Promise<void>;
const cart = () => page.locator(".m-item");

/** Сканер по Bluetooth: набирает код быстрее, чем это успевает сделать проверка по одной клавише. */
const scanBadge = (badge: string) =>
  page.evaluate((code) => {
    for (const key of [...code, "Enter"]) document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  }, badge);

/** Срок на телефоне — тем же запросом, что у «Настроек»; программа узнаёт его вместе с правами. */
async function lockAfter(minutes: number) {
  const asked = page.waitForRequest((r) => r.url().endsWith("/auth/me"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const me = await asked;
  const { authorization } = await me.allHeaders();
  const saved = await page.request.post(me.url().replace(/me$/, "security"), { headers: { authorization }, data: { phone_lock_min: minutes } });
  expect(saved.status(), await saved.text()).toBe(200);
  const fresh = page.waitForResponse((r) => r.url().endsWith("/auth/me"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(((await (await fresh).json()) as { security: { phone_lock_min: number } }).security.phone_lock_min).toBe(minutes);
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Сворачивание");
  await login(page);
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

test("касса: чек и открытое окно ждут под экраном входа, тот же сотрудник продолжает", async () => {
  await open("#/pos");
  const start = page.getByRole("dialog", { name: "Открытие смены" });
  await expect(start.getByRole("button", { name: "Открыть смену" })).toBeVisible();
  await start.getByRole("button", { name: "Открыть смену" }).click();
  await page.getByRole("searchbox").fill("кож");
  await page.locator(".m-sizes button", { has: page.locator("small", { hasText: /^([2-9]|\d\d)$/ }) }).first().click();
  await expect(cart()).toHaveCount(1);
  await page.getByRole("button", { name: "Оплатить" }).click();
  const pay = page.getByRole("dialog", { name: /^Оплата наличными/ });
  await pay.getByLabel("Получено от покупателя").fill("99000");

  await leave(page);
  await expect(lockedScreen(page)).toBeVisible();
  await expect(person(page)).toHaveAccessibleName(/Дарья/);
  await expect(pay).toBeHidden();
  await expect(cart()).toBeHidden();
  await fits(page, "программа заблокирована");
  // Список сотрудников открывается поверх, «Назад» телефона закрытый экран не меняет.
  await person(page).click();
  await expect(page.getByRole("dialog", { name: "Сотрудник" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog", { name: "Сотрудник" })).toHaveCount(0);
  await page.goBack();
  await expect(lockedScreen(page)).toBeVisible();

  await typePin(page, readSeed().pin);
  await expect(lockedScreen(page)).toHaveCount(0);
  await expect(pay.getByLabel("Получено от покупателя")).toHaveValue(/99\s?000/);
  await pay.getByRole("button", { name: "Закрыть" }).click();
  await expect(cart()).toHaveCount(1);
});

test("бейдж сканером на экране входа достаётся входу, а не кассе под ним", async () => {
  await leave(page);
  await expect(lockedScreen(page)).toBeVisible();
  await expect(person(page)).toBeEnabled();
  await scanBadge(readSeed().badge);
  await expect(lockedScreen(page)).toHaveCount(0);
  await expect(cart()).toHaveCount(1);
});

test("камера сканера не блокирует, а под экраном входа выключается", async () => {
  await fakeCamera(page, "", true);
  await page.getByRole("button", { name: "Сканировать", exact: true }).first().click();
  await expect(page.locator(".m-cam")).toBeVisible();
  await expect(lockedScreen(page)).toHaveCount(0);
  await leave(page);
  await expect(page.locator(".m-cam")).toBeHidden();
  await typePin(page, readSeed().pin);
  await expect(page.locator(".m-cam")).toBeVisible();
  await page.locator(".m-cam").getByRole("button", { name: "Закрыть" }).click();
  await expect(cart()).toHaveCount(1);
});

test("вошёл другой сотрудник — чужого экрана нет, чек в «Отложенных»", async () => {
  await leave(page);
  await expect(person(page)).toBeEnabled();
  const held = page.waitForResponse((r) => r.url().endsWith("/pos/checks") && r.request().method() === "POST");
  const badge = /Марина .*бейдж (\S+)/.exec(readFileSync(process.env.SEED_FILE ?? "", "utf8"))?.[1] ?? "";
  await scanBadge(badge);
  await expect(lockedScreen(page)).toHaveCount(0);
  await expect(cart()).toHaveCount(0);
  expect((await held).status()).toBeLessThan(300);
  // У Марины временный PIN-код: программа просит свой — её экран не показывается, возвращается Дарья.
  await page.reload();
  await login(page);
  await open("#/pos");
  await expect(page.getByRole("button", { name: "Отложенные · 1" })).toBeVisible();
  await expect(cart()).toHaveCount(0);
});

test("«Сменить сотрудника», и программу свернули: возврата к прежнему нет", async () => {
  await open("#/home");
  await page.locator(".m-me").click();
  await page.getByRole("button", { name: "Сменить сотрудника" }).click();
  await expect(page.getByRole("button", { name: "Назад" })).toBeVisible();
  await leave(page);
  await expect(lockedScreen(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Назад" })).toHaveCount(0);
  await login(page);
});

test("срок из «Настроек»: «Не блокировать» — свернули и работают дальше, «Сразу» — снова вход", async () => {
  await lockAfter(-1);
  await leave(page);
  await expect(bottom(page)).toBeVisible();
  await expect(lockedScreen(page)).toHaveCount(0);
  await open("#/settings/security");
  await page.getByRole("button", { name: /^Автоблокировка/ }).click();
  await expect(page.getByText("На телефоне при сворачивании")).toBeVisible();
  await expect(page.getByRole("dialog").or(page.locator(".m-app")).last()).toContainText("Не блокировать");
  await fits(page, "автоблокировка");
  await lockAfter(0);
  await leave(page);
  await expect(lockedScreen(page)).toBeVisible();
  await login(page);
  // Смена закрывается только без отложенных чеков.
  await open("#/pos");
  await page.getByRole("button", { name: "Отложенные · 1" }).click();
  await page.getByRole("dialog", { name: /^Отложенные/ }).getByRole("button", { name: "Продолжить" }).click();
  await page.locator(".m-item").getByRole("button", { name: "Убрать" }).click();
  await expect(cart()).toHaveCount(0);
  await closeShift(page);
});
