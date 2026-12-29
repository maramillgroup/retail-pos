import { expect, test, type Page } from "@playwright/test";
import { closeShift, login, opener, readSeed, register, watch } from "./helpers";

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
  await expect(page.getByText(/^Смена № .+ · на связи$/)).toBeVisible();
  await page.getByRole("searchbox").fill("кож");
  await page.locator(".m-sizes button", { has: page.locator("small", { hasText: /^[1-9]/ }) }).first().click();
  await expect(page.locator(".m-item")).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^Продавец/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Оплатить" }).click();
  await page.getByRole("dialog").last().getByRole("radio", { name: "Карта" }).click();
  const sent = page.waitForRequest((r) => r.url().endsWith("/pos/checks") && r.method() === "POST");
  await page.getByRole("button", { name: "Провести оплату" }).click();
  expect((await sent).postDataJSON().seller_id).toBeTruthy();
  await win(/^Чек № .+ проведён$/).getByRole("button", { name: "Готово" }).click();
});

test("«На смене» и меню: отмечать некого, вместо «Сменить сотрудника» — «Заблокировать»", async () => {
  await page.getByRole("button", { name: "Действия со сменой" }).click();
  const menu = page.getByRole("dialog").last();
  await expect(menu.getByRole("button", { name: "Сменить сотрудника" })).toHaveCount(0);
  await menu.getByRole("button", { name: "Закрыть", exact: true }).click();
  await page.getByRole("button", { name: "На смене: 1" }).click();
  await expect(win("На смене").getByRole("button", { name: /^Закончить: / })).toBeVisible();
  await expect(win("На смене").getByRole("button", { name: "Добавить" })).toHaveCount(0);
  await win("На смене").getByRole("button", { name: "Закрыть" }).click();
  await open("#/home");
  await page.getByRole("button", { name: "Меню" }).click();
  await expect(page.getByRole("button", { name: "Сменить сотрудника" })).toHaveCount(0);
  await page.getByRole("button", { name: "Заблокировать" }).click();
  await expect(page.getByRole("heading", { name: "Программа заблокирована" })).toBeVisible();
  await login(page);
  // И в меню сотрудника на «Главной»: менять некого, остальное такое же.
  await page.locator(".m-me").click();
  const mine = page.getByRole("dialog", { name: /^Дарья/ });
  await expect(mine.getByRole("button", { name: "Мой профиль" })).toBeVisible();
  await expect(mine.getByRole("button", { name: "Сменить сотрудника" })).toHaveCount(0);
  await mine.getByRole("button", { name: "Заблокировать" }).click();
  await expect(page.getByRole("button", { name: "Цифра 1", exact: true })).toBeVisible();
});

test("код набирают раньше, чем загрузилось имя: вход после загрузки, «Выберите сотрудника» не появляется", async () => {
  await page.route("**/auth/lock-screen/users", async (r) => {
    await new Promise((done) => setTimeout(done, 1500));
    await r.continue();
  });
  await page.reload();
  for (const d of readSeed().pin) await page.getByRole("button", { name: `Цифра ${d}`, exact: true }).click();
  await expect(page.getByText("Выберите сотрудника")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
});

test("закрытие смены на личном телефоне — и сразу «Главная»", async () => {
  await open("#/pos");
  await closeShift(page);
  await open("#/pos");
  await expect(win("Открытие смены").getByRole("button", { name: "Открыть смену" })).toBeVisible();
});
