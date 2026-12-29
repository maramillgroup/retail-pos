import { expect, test, type Page } from "@playwright/test";
import { bottom, confirmPin, fits, login, newPin, register, typePin, watch } from "./helpers";

const enter = (page: Page, code: string) => page.getByLabel("Код подключения").fill(code);

// Личный телефон сотрудника — кодом из его карточки, без пароля владельца магазина (ADR-0117).
test("новый сотрудник: код в карточке, телефон по ссылке и цифрами, свой PIN-код", async ({ page, browser }, info) => {
  const errors = watch(page);
  await register(page);
  await login(page);
  // Магазин у обоих телефонов проверки один — имена разные.
  const first = info.project.name === "iphone" ? "Асель" : "Алия";
  await page.evaluate(() => (window.location.hash = "#/staff/employees?new=1"));
  await page.getByRole("textbox", { name: "Имя" }).fill(first);
  await page.getByRole("button", { name: "Роль" }).click();
  await page.getByRole("option", { name: "Продавец", exact: true }).click();
  await page.getByRole("checkbox", { name: "Напечатать бейдж после сохранения" }).click();
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page.getByRole("button", { name: "Готово" }).click();
  await page.getByText(first).first().click();
  await page.getByRole("navigation", { name: "Разделы карточки" }).getByRole("button", { name: "Вход в программу" }).click();
  const connect = page.getByRole("button", { name: "Подключить телефон" });
  const show = async () => {
    await connect.click();
    await confirmPin(page);
    const text = page.getByLabel("Код подключения", { exact: true });
    const send = page.getByRole("button", { name: "Показать код" });
    await expect(text.or(send)).toBeVisible();
    if (await send.count()) await send.click();
    await expect(text).toBeVisible();
    return ((await text.textContent()) ?? "").replace(/\s/g, "");
  };

  // Код отменили — он больше не подключает.
  const cancelled = await show();
  await expect(page.getByRole("img", { name: /^QR.код/ })).toBeVisible();
  await fits(page, "код подключения");
  await page.getByRole("button", { name: "Отменить код" }).click();
  const code = await show();

  const { path } = (await page.evaluate(async () => (await fetch("/api/v1/sales/phone-page", { headers: { "x-device-token": localStorage.getItem("retail.device_token") ?? "" } })).json())) as { path: string };
  const phone = await (await browser.newContext(info.project.use)).newPage();
  const phoneErrors = watch(phone);
  await phone.goto(path);
  if (cancelled !== code) {
    await enter(phone, cancelled);
    await expect(phone.getByRole("alert")).toContainText("Код неверный");
  }
  await enter(phone, code);
  await expect(phone.getByRole("heading", { name: first })).toBeVisible();
  await fits(phone, "свой PIN-код");
  // Цифры и кнопка — на экране любой высоты (замечание 1402).
  const was = phone.viewportSize();
  for (const [width, height] of [[320, 568], [375, 667], [360, 780]] as const) {
    await phone.setViewportSize({ width, height });
    await expect(phone.locator(".uk-pin-form .uk-btn").last(), `${width}×${height}`).toBeInViewport({ ratio: 1 });
    await expect(phone.locator(".m-entry h1")).toBeInViewport({ ratio: 1 });
  }
  if (was) await phone.setViewportSize(was);
  await newPin(phone, "5937");
  await phone.getByRole("button", { name: "Далее" }).click();
  await expect(bottom(phone)).toBeVisible({ timeout: 15_000 });
  // Окно с кодом закрылось само, телефон — в карточке.
  await expect(page.getByLabel("Код подключения", { exact: true })).toHaveCount(0);
  await expect(page.getByText(new RegExp(`· ${first}`)).first()).toBeVisible();

  // Второй телефон — QR-кодом: PIN-код уже есть, его не задают заново.
  const again = await show();
  const second = await (await browser.newContext(info.project.use)).newPage();
  await second.goto(`${path}#c=${again}`);
  const skip = second.getByRole("button", { name: "Продолжить без значка" });
  const own = second.locator(".m-entry__own");
  await expect(skip.or(own)).toBeVisible();
  if (await skip.count()) await skip.click();
  await expect(own).toContainText(first);
  await typePin(second, "5937");
  await expect(bottom(second)).toBeVisible({ timeout: 15_000 });
  expect([...errors, ...phoneErrors]).toEqual([]);
});
