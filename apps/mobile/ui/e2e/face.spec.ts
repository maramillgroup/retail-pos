import { expect, test } from "@playwright/test";
import { fits, login, readSeed, register, typePin, watch } from "./helpers";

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
  const face = page.getByRole("button", { name: "Войти по отпечатку или лицу" });
  await expect(face).toBeVisible();
  await expect(page.getByRole("button", { name: "Сканируйте бейдж" })).toHaveCount(0);
  await fits(page, "вход с Face ID");

  // Ещё не включён: подсказка, вход по PIN-коду и предложение включить.
  await face.click();
  await expect(page.getByRole("status").filter({ hasText: "не включён" })).toBeVisible();
  await login(page);
  const sheet = page.getByRole("dialog", { name: "Вход по отпечатку или лицу" });
  await fits(page, "включение Face ID");
  await sheet.getByRole("button", { name: "Включить" }).click();
  await expect(sheet).toBeHidden();

  // Закрыли программу — вход одним нажатием.
  await page.reload();
  await face.click();
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible();

  // Телефон не узнал человека — остаётся PIN-код.
  await page.reload();
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await face.click();
  await expect(page.getByRole("alert")).toContainText("Введите PIN-код");
  await login(page);
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });

  // «Этот телефон»: выключили и включили снова — своим PIN-кодом.
  await page.evaluate(() => (window.location.hash = "#/settings/phone"));
  const line = page.getByRole("switch", { name: "Вход по отпечатку или лицу" });
  await expect(line).toBeChecked();
  await line.click();
  await expect(line).not.toBeChecked();
  await line.click();
  await typePin(page, readSeed().pin === "0000" ? "1111" : "0000");
  await expect(sheet.getByRole("alert")).toContainText("Неверный PIN-код");
  await typePin(page, readSeed().pin);
  await sheet.getByRole("button", { name: "Включить" }).click();
  await expect(line).toBeChecked();
  expect(errors).toEqual([]);
});
