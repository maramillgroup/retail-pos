import { expect, test, type Page } from "@playwright/test";
import { closeShift, confirmPin, fits, login, opener, register, watch } from "./helpers";

// ADR-0141: смена одна на магазин, у телефона кассу делают отдельной.
let first: Page;
let second: Page;
let errors: string[][];
const SECOND = "Второй телефон";
const win = (page: Page, name: string | RegExp) => page.getByRole("dialog", { name });
const shift = (page: Page) => page.locator(".m-till").getByText(/^Смена № [^·]+$/);

test.beforeAll(async ({ browser }) => {
  [first, second] = [await (await browser.newContext()).newPage(), await (await browser.newContext()).newPage()];
  errors = [watch(first), watch(second)];
  await register(first, "Первый телефон");
  await login(first);
  await register(second, SECOND);
  await login(second);
});
test.afterEach(() => expect(errors.flatMap((e) => e.splice(0))).toEqual([]));
test.afterAll(async () => {
  await first.close();
  await second.close();
});

test("смену открыли на одном телефоне — второй продаёт в неё без открытия, закрывают один раз", async () => {
  await opener(first)("#/pos");
  await win(first, "Открытие смены").getByRole("button", { name: "Открыть смену" }).click();
  await expect(shift(first)).toBeVisible();

  await opener(second)("#/pos");
  await expect(shift(second)).toHaveText(await shift(first).innerText());
  await expect(win(second, "Открытие смены")).toHaveCount(0);
  await second.getByRole("searchbox").fill("замша");
  await second.locator(".m-sizes button", { has: second.locator("small", { hasText: /^[1-9]/ }) }).first().click();
  await second.getByRole("button", { name: "Оплатить" }).click();
  await second.getByRole("dialog").last().getByRole("radio", { name: "Карта" }).click();
  await second.getByRole("button", { name: "Провести оплату" }).click();
  await win(second, /^Чек № .+ проведён$/).getByRole("button", { name: "Готово" }).click();

  // Закрыли на первом: второму снова предлагают открыть.
  await closeShift(first);
  await opener(second)("#/home");
  await opener(second)("#/pos");
  await expect(win(second, "Открытие смены").getByRole("button", { name: "Открыть смену" })).toBeVisible();
});

test("«Касса на устройствах»: отдельная — открытая смена магазина на этот телефон не действует", async () => {
  const open = opener(second);
  const setTill = async (to: string) => {
    await open("#/home");
    await open(`#/settings/security?card=${encodeURIComponent("Касса на устройствах")}`);
    const row = second.getByRole("button", { name: new RegExp(`^${SECOND} \\(это устройство\\).*(Общая|Отдельная)`) });
    await row.click();
    await second.getByRole("radiogroup", { name: new RegExp(`^${SECOND}`) }).getByRole("radio", { name: to }).click();
    await fits(second, `касса: ${to}`);
    await confirmPin(second);
    await expect(row).toContainText(to);
  };
  await setTill("Отдельная");
  await opener(first)("#/pos");
  await win(first, "Открытие смены").getByRole("button", { name: "Открыть смену" }).click();
  await expect(shift(first)).toBeVisible();
  await open("#/pos");
  await expect(win(second, "Открытие смены").getByRole("button", { name: "Открыть смену" })).toBeVisible();

  await setTill("Общая");
  await open("#/pos");
  await expect(shift(second)).toBeVisible();
  await opener(first)("#/home");
  await opener(first)("#/pos");
  await closeShift(first);
});
