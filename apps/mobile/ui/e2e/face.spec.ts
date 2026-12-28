import { expect, test, type Page } from "@playwright/test";
import { confirmPin, fits, login, person, readSeed, register, watch } from "./helpers";

// Ключи телефона не действуют на адресах из цифр: страница открывается по имени.
const HOME = (process.env.PHONE_URL ?? "http://127.0.0.1:8080/phone").replace("127.0.0.1", "localhost");
test.use({ baseURL: `${HOME}/` });

/** «Мой профиль»: здесь одна настройка Face ID на вход и на подтверждения (макет, страница 3). */
async function profile(page: Page) {
  await page.evaluate(() => (window.location.hash = "#/settings/phone"));
  await page.getByRole("button", { name: /^Мой профиль/ }).click();
}

test("вход: у цифр одна кнопка — бейдж, а когда включён, Face ID; включение после PIN-кода, выключение (замечание 1142)", async ({ page, context }, info) => {
  test.skip(info.project.name !== "android", "учебный телефон с распознаванием есть только у Chromium");
  const errors = watch(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await register(page, "Телефон с Face ID", "Дарья");
  const face = page.getByRole("button", { name: "Войти по отпечатку" });
  const badge = page.getByRole("button", { name: "Отсканируйте свой бейдж" });
  const menu = page.getByRole("button", { name: "Меню" });
  // Личный телефон (ADR-0107): имя владельца сразу, выбирать некого.
  await expect(page.locator(".m-entry__own")).toContainText("Дарья");
  await expect(person(page)).toHaveCount(0);
  // Ещё не включён: только бейдж; после входа по PIN-коду — предложение включить.
  await expect(badge).toBeVisible();
  await expect(face).toHaveCount(0);
  await fits(page, "вход, Face ID не включён");
  await login(page);
  const sheet = page.getByRole("dialog", { name: "Вход по отпечатку" });
  await fits(page, "включение Face ID");
  await sheet.getByRole("button", { name: "Включить" }).click();
  await expect(sheet).toBeHidden();

  // Закрыли программу и открыли снова — вход без единого нажатия.
  await page.reload();
  await expect(menu).toBeVisible();

  // Телефон не узнал человека: сам — молча, по нажатию — объясняет; остаётся PIN-код, а под ошибкой — вход по бейджу.
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await page.reload();
  await expect(face).toBeVisible();
  await expect(badge).toHaveCount(0);
  await fits(page, "вход, Face ID включён");
  const byBadge = page.getByRole("button", { name: "Войти по бейджу" });
  await expect(byBadge).toHaveCount(0);
  const top = async () => Math.round((await page.getByRole("button", { name: "Цифра 1", exact: true }).boundingBox())?.y ?? 0);
  const before = await top();
  await expect(async () => {
    await face.click();
    await expect(page.getByRole("alert")).toContainText(/Введите PIN.код/, { timeout: 1000 });
  }).toPass();
  await expect(face).toBeVisible();
  expect(await top()).toBe(before);
  await fits(page, "вход, Face ID не узнал");
  await byBadge.click();
  await page.locator(".m-cam").getByLabel("Штрихкод", { exact: true }).fill(readSeed().badge);
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });

  // «Мой профиль»: выключили и включили снова — своим PIN-кодом.
  await profile(page);
  const line = page.getByRole("switch", { name: "Отпечаток" });
  await expect(line).toBeChecked();
  await line.click();
  await expect(line).not.toBeChecked();
  // Выключили — на экране входа снова бейдж, включить второй раз программа сама не предлагает.
  await page.reload();
  await expect(badge).toBeVisible();
  await expect(face).toHaveCount(0);
  await login(page);
  await expect(sheet).toHaveCount(0);
  await profile(page);
  await line.click();
  await confirmPin(page, readSeed().pin === "0000" ? "1111" : "0000");
  await expect(sheet.getByRole("alert")).toContainText(/Неверный PIN.код/);
  await confirmPin(page);
  await sheet.getByRole("button", { name: "Включить" }).click();
  await expect(line).toBeChecked();

  // Свои действия на личном телефоне не подтверждают (ADR-0119): включаем это у роли «Владелец» — здесь ещё без кода.
  await page.evaluate(() => (window.location.hash = "#/settings/roles"));
  await page.getByRole("button", { name: /^Владелец/ }).first().click();
  await page.getByRole("checkbox", { name: "Подтверждать и на личных устройствах" }).click();
  await page.getByRole("button", { name: "Сохранить роль" }).click();
  await expect(page.getByRole("dialog").locator("input")).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "Сохранить роль" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Операция — тоже по Face ID (замечание 964): окно подтверждения, затем журнал и отвязка телефона.
  const byFace = page.getByRole("dialog").getByRole("button", { name: "По отпечатку" });
  const flip = async () => {
    await page.evaluate(() => (window.location.hash = "#/settings/roles"));
    await page.getByRole("button", { name: /^Продавец/ }).first().click();
    await page.getByRole("button", { name: "Скидки", exact: true }).click();
    await page.getByRole("checkbox", { name: "Скидка ко дню рождения", exact: true }).click();
    await page.getByRole("button", { name: "Сохранить" }).click();
  };
  // Телефон узнал владельца — подтверждено без единого нажатия (замечание 1150).
  await flip();
  await expect(page.getByText(/Роль «.+» сохранена/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Не узнал: сам — молча, окно остаётся, цифры под рукой; по нажатию — объясняет.
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await flip();
  await expect(byFace).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Сканировать бейдж" })).toHaveCount(0);
  await fits(page, "подтверждение по Face ID");
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveCount(0);
  await byFace.click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Телефон не подтвердил");
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });
  await byFace.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.evaluate(() => (window.location.hash = "#/settings/phone"));
  await page.getByRole("button", { name: "Отключить телефон от магазина" }).click();
  await expect(page.getByRole("heading", { name: "Подключение телефона" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("телефон без блокировки экрана: вход по бейджу, «Мой профиль» говорит, что включить (замечание 968)", async ({ page }, info) => {
  const errors = watch(page);
  await page.addInitScript(() => {
    const w = window as Window & { lockOn?: boolean };
    Object.assign(window, { PublicKeyCredential: { isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(w.lockOn === true) } });
  });
  const by = info.project.name === "android" ? "отпечатку" : "Face ID";
  await register(page, "Телефон без отпечатка", "Дарья");
  await expect(page.getByRole("button", { name: "Отсканируйте свой бейдж" })).toBeVisible();
  await expect(page.getByRole("button", { name: `Войти по ${by}` })).toHaveCount(0);
  await login(page);
  await profile(page);
  const line = page.getByRole("switch", { name: info.project.name === "android" ? "Отпечаток" : "Face ID" });
  await expect(page.getByText(/^Недоступен\./)).toBeVisible();
  await expect(line).toHaveCount(0);
  await fits(page, "«Мой профиль», телефон не готов");
  // Включили блокировку в настройках телефона и вернулись в программу.
  await page.evaluate(() => {
    Object.assign(window, { lockOn: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(line).toBeVisible();
  await expect(page.getByText(/^Недоступен\./)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("«Устройства»: телефон делают общим и снова личным, на общем Face ID нет (ADR-0107)", async ({ page }, info) => {
  const errors = watch(page);
  const name = `Сменный ${info.project.name}`;
  await register(page, name, "Дарья");
  await login(page);
  await page.evaluate(() => (window.location.hash = "#/settings/phone"));
  await page.getByRole("button", { name: /^Тип телефона/ }).click();
  const row = page.getByRole("button", { name: new RegExp(`^${name} \\(это устройство\\)`) });
  await expect(row).toContainText("Личное · Дарья");
  await row.click();
  await fits(page, "«Устройства»");
  await page.getByRole("radio", { name: "Общее", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("сможет войти любой сотрудник");
  const w = page.getByRole("dialog");
  for (const pin of [readSeed().pin === "0000" ? "1111" : "0000", readSeed().pin]) {
    if (pin === readSeed().pin) await expect(w).toContainText(/Неверный PIN.код/);
    await confirmPin(page, pin);
  }
  await expect(row).toContainText("Общее");
  await profile(page);
  await expect(page.getByText(/^Включается только на личном телефоне/)).toBeVisible();
  await fits(page, "«Мой профиль», общий");
  await page.reload();
  await expect(person(page)).toBeVisible();
  expect(errors).toEqual([]);
});
