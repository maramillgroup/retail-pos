import { expect, test } from "@playwright/test";
import { confirmPin, fits, login, readSeed, register, watch } from "./helpers";

// Ключи телефона не действуют на адресах из цифр: страница открывается по имени.
const HOME = (process.env.PHONE_URL ?? "http://127.0.0.1:8080/phone").replace("127.0.0.1", "localhost");
test.use({ baseURL: `${HOME}/` });

test("вход по Face ID: кнопка внизу, включение после PIN-кода, вход без PIN-кода, выключение", async ({ page, context }, info) => {
  test.skip(info.project.name !== "android", "учебный телефон с распознаванием есть только у Chromium");
  const errors = watch(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await register(page, "Телефон с Face ID");
  const face = page.getByRole("button", { name: "Войти по отпечатку" });
  await expect(face).toBeVisible();
  await expect(page.getByRole("button", { name: "Отсканируйте свой бейдж" })).toHaveCount(0);
  await fits(page, "вход с Face ID");

  // Ещё не включён: подсказка, вход по PIN-коду и предложение включить.
  await face.click();
  await expect(page.getByRole("status").filter({ hasText: "не включён" })).toBeVisible();
  await login(page);
  const sheet = page.getByRole("dialog", { name: "Вход по отпечатку" });
  await fits(page, "включение Face ID");
  await sheet.getByRole("button", { name: "Включить" }).click();
  await expect(sheet).toBeHidden();

  // Закрыли программу — вход одним нажатием.
  await page.reload();
  await face.click();
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible();

  // Выбран другой сотрудник — Face ID не предлагается: вошла бы Дарья, а не он (замечание 1137).
  await page.reload();
  const people = page.getByRole("group", { name: "Сотрудник" });
  await people.getByRole("button", { name: /Татьяна/ }).click();
  await expect(face).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Отсканируйте свой бейдж" })).toBeVisible();
  await people.getByRole("button", { name: /Дарья/ }).click();
  await expect(face).toBeVisible();
  // Прежний сотрудник забыт — выбран владелец Face ID, видно, кто войдёт.
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k !== "retail.device_token" && !k.includes("device")).forEach((k) => localStorage.removeItem(k)));
  await page.reload();
  await expect(people.getByRole("button", { name: /Дарья/ })).toHaveAttribute("aria-pressed", "true");
  await face.click();
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible();

  // Телефон не узнал человека — остаётся PIN-код.
  await page.reload();
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await face.click();
  await expect(page.getByRole("alert")).toContainText(/Введите PIN.код/);
  await login(page);
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });

  // «Этот телефон»: выключили и включили снова — своим PIN-кодом.
  await page.evaluate(() => (window.location.hash = "#/settings/phone"));
  const line = page.getByRole("switch", { name: "Вход по отпечатку" });
  await expect(line).toBeChecked();
  await line.click();
  await expect(line).not.toBeChecked();
  await line.click();
  await confirmPin(page, readSeed().pin === "0000" ? "1111" : "0000");
  await expect(sheet.getByRole("alert")).toContainText(/Неверный PIN.код/);
  await confirmPin(page);
  await sheet.getByRole("button", { name: "Включить" }).click();
  await expect(line).toBeChecked();

  // Операция — тоже по Face ID (замечание 964): окно подтверждения, затем журнал и отвязка телефона.
  const byFace = page.getByRole("dialog").getByRole("button", { name: "По отпечатку" });
  const flip = async () => {
    await page.evaluate(() => (window.location.hash = "#/settings/roles"));
    await page.getByRole("button", { name: /^Продавец/ }).first().click();
    await page.getByRole("button", { name: "Скидки", exact: true }).click();
    await page.locator('.m-desk [role="switch"], .m-desk input[type="checkbox"]').first().click();
    await page.getByRole("button", { name: "Сохранить" }).click();
    await expect(byFace).toBeVisible();
    await fits(page, "подтверждение по Face ID");
  };
  await flip();
  // Телефон не узнал: окно остаётся, PIN-код под рукой.
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await byFace.click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Телефон не подтвердил");
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });
  await byFace.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await flip();
  await byFace.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.evaluate(() => (window.location.hash = "#/settings/phone"));
  await page.getByRole("button", { name: "Отключить телефон от магазина" }).click();
  await byFace.click();
  await expect(page.getByRole("heading", { name: "Подключение телефона" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("телефон без блокировки экрана: вход по бейджу, «Этот телефон» говорит, что включить (замечание 968)", async ({ page }, info) => {
  const errors = watch(page);
  await page.addInitScript(() => {
    const w = window as Window & { lockOn?: boolean };
    Object.assign(window, { PublicKeyCredential: { isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(w.lockOn === true) } });
  });
  const by = info.project.name === "android" ? "отпечатку" : "Face ID";
  await register(page, "Телефон без отпечатка");
  await expect(page.getByRole("button", { name: "Отсканируйте свой бейдж" })).toBeVisible();
  await expect(page.getByRole("button", { name: `Войти по ${by}` })).toHaveCount(0);
  await login(page);
  await page.evaluate(() => (window.location.hash = "#/settings/phone"));
  const line = page.getByRole("switch", { name: `Вход по ${by}` });
  await expect(page.getByText(/^Недоступен\./)).toBeVisible();
  await expect(line).toHaveCount(0);
  await fits(page, "«Этот телефон», телефон не готов");
  // Включили блокировку в настройках телефона и вернулись в программу.
  await page.evaluate(() => {
    Object.assign(window, { lockOn: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(line).toBeVisible();
  await expect(page.getByText(/^Недоступен\./)).toHaveCount(0);
  expect(errors).toEqual([]);
});
