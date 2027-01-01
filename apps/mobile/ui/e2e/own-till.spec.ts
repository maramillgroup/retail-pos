import { expect, test, type Page } from "@playwright/test";
import { addGoods, bottom, closeShift, leave, lockedScreen, login, opener, part, readSeed, register, tile, watch } from "./helpers";

// 1146, ADR-0113: на личном телефоне программа нигде не спрашивает, кто работает.
let page: Page;
let errors: string[];
let open: (hash: string) => Promise<void>;
const win = (name: string | RegExp) => page.getByRole("dialog", { name });

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Личный телефон владельца", "Дарья");
  await login(page);
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

test("открытие смены и чек — без выбора сотрудника, продавец — владелец телефона", async () => {
  await open("#/pos");
  await expect(win("Открытие смены")).toBeVisible();
  await expect(win("Открытие смены").getByRole("button", { name: "Сменить сотрудника" })).toHaveCount(0);
  await win("Открытие смены").getByRole("button", { name: "Открыть смену" }).click();
  await expect(page.locator(".m-till").getByText(/^Смена № [^·]+$/)).toBeVisible();
  await addGoods(page, "кож", true);
  await expect(page.locator(".m-item")).toHaveCount(1);
  await expect(page.getByText("Продавец", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Оплатить" }).click();
  await page.getByRole("dialog").last().getByRole("radio", { name: "Карта" }).click();
  const sent = page.waitForRequest((r) => r.url().endsWith("/pos/checks") && r.method() === "POST");
  await page.getByRole("button", { name: "Провести оплату" }).click();
  expect((await sent).postDataJSON().seller_id).toBeTruthy();
  await win(/^Чек № .+ проведён$/).getByRole("button", { name: "Готово" }).click();
});

test("«На смене» и меню: отмечать некого, «Сменить сотрудника» и «Заблокировать» нет", async () => {
  await part(page, "Смена").click();
  await expect(page.getByText("В кассе по программе", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Сменить сотрудника" })).toHaveCount(0);
  await page.getByRole("button", { name: "На смене: 1" }).click();
  const duty = page.getByRole("region", { name: "На смене", exact: true });
  await expect(duty.getByRole("button", { name: /^Закончить: / })).toBeVisible();
  await expect(duty.getByRole("button", { name: "Добавить" })).toHaveCount(0);
  await duty.getByRole("button", { name: "Закрыть" }).click();
  await open("#/home");
  // Личный телефон: кружка сотрудника на «Главной» нет.
  await expect(page.locator(".m-me")).toHaveCount(0);
  await tile(page, "Персонал");
  await page.getByRole("navigation", { name: "Персонал" }).getByRole("button", { name: "Мой профиль" }).click();
  await expect(page.getByRole("button", { name: "Сменить сотрудника" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Заблокировать" })).toHaveCount(0);
  await leave(page);
  await expect(lockedScreen(page)).toBeVisible();
  await login(page);
});

test("код набирают раньше, чем загрузилось имя: вход после загрузки, «Выберите сотрудника» не появляется", async () => {
  await page.route("**/auth/lock-screen/users", async (r) => {
    await new Promise((done) => setTimeout(done, 1500));
    await r.continue();
  });
  await page.reload();
  for (const d of readSeed().pin) await page.getByRole("button", { name: `Цифра ${d}`, exact: true }).click();
  await expect(page.getByText("Выберите сотрудника")).toHaveCount(0);
  await expect(bottom(page)).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
});

test("закрытие смены на личном телефоне — и сразу «Главная»", async () => {
  await open("#/pos");
  await closeShift(page);
  await open("#/pos");
  await expect(win("Открытие смены").getByRole("button", { name: "Открыть смену" })).toBeVisible();
});
