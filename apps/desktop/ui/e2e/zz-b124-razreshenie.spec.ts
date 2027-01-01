import { expect, test, type Page } from "@playwright/test";
import { apiAs, closeShift, openTill, receiveShoe, scanCode } from "./helpers";
import { readSeed } from "./seed";

/** Запрос разрешения на телефон из кассы компьютера (ADR-0121): скидка продавца, которому она не разрешена. */
const seed = readSeed();
const total = (page: Page) => page.getByRole("status", { name: /^Итого: / }).getAttribute("aria-label");

/** Скидка ставится сразу, а разрешение продавцу нужно перед оплатой (ADR-0142). */
async function ask(page: Page) {
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^(Скидка$|Изменить скидку: )/ }).click();
  const disc = page.getByRole("dialog", { name: /^Скидка · / });
  await disc.getByLabel("Скидка на строку").fill("500");
  await expect(disc.locator(".uk-rmk__row", { hasText: "Скидка на строку" })).toContainText("₸");
  await disc.getByRole("button", { name: "Применить" }).click();
  await expect(page.getByText("Скидку нужно подтвердить перед оплатой")).toBeVisible();
  await page.keyboard.press("F2");
  await expect(page.getByRole("dialog", { name: "Ручная скидка" })).toContainText("Могут разрешить: Дарья");
  await page.getByRole("dialog", { name: "Ручная скидка" }).getByRole("button", { name: "Отправить запрос на телефон" }).click();
  const wait = page.getByRole("dialog", { name: "Нужно разрешение" });
  await expect(wait).toContainText("Ждём ответа");
  return wait;
}

test("скидка: запрос отменяют, отклоняют и разрешают — к оплате ведёт только разрешённая", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByRole("region", { name: "Вход", exact: true })).toBeVisible();
  await scanCode(page, seed.users["Татьяна"].badge);
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  const boss = await apiAs(page, seed.users["Дарья"].badge);
  await receiveShoe(boss, "Ботинки запрос", "38", "ASK-1");
  const asks: string[] = [];
  page.on("response", (r) => {
    if (r.url().endsWith("/auth/asks") && r.ok()) void r.json().then((v: { id: string }) => asks.push(v.id));
  });
  const last = async (n: number) => {
    await expect.poll(() => asks.length).toBe(n);
    return asks[n - 1];
  };

  await page.evaluate(() => {
    window.location.hash = "#/pos";
  });
  await openTill(page);
  await page.getByLabel("Сканер или поиск товара").fill("Ботинки запрос");
  const sizes = page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: /, размер 38/ });
  await sizes.first().click();
  await expect(page.getByRole("status", { name: /^Итого: / })).not.toHaveAttribute("aria-label", /^Итого: 0\s₸$/);
  const before = await total(page);

  // Окно закрыли — ответить уже нельзя, оплаты нет.
  let wait = await ask(page);
  await wait.getByRole("button", { name: "Отменить запрос" }).click();
  await expect(wait).toHaveCount(0);
  const first = await last(1);
  await expect.poll(async () => (await boss<{ status: string }>("GET", `/auth/asks/${first}`)).status).toBe("cancelled");
  const pay = page.getByRole("dialog", { name: /^Оплата/ });
  await expect(pay).toHaveCount(0);

  wait = await ask(page);
  await boss("POST", `/auth/asks/${await last(2)}/answer`, { allow: false, confirmation: null });
  const no = page.getByRole("dialog", { name: "Не разрешено" });
  await expect(no).toContainText("Не разрешает: Дарья");
  await no.getByRole("button", { name: "Продать без скидки" }).click();
  await expect(no).toHaveCount(0);
  // Без скидки — сразу к оплате, с полной суммой.
  await expect(pay).toBeVisible();
  expect(await total(page)).toBe(before);
  await page.keyboard.press("Escape");
  await expect(pay).toHaveCount(0);

  wait = await ask(page);
  await boss("POST", `/auth/asks/${await last(3)}/answer`, { allow: true, confirmation: { by: "badge", code: seed.users["Дарья"].badge } });
  await expect(wait).toHaveCount(0);
  await expect(pay).toBeVisible();
  expect(await total(page)).not.toBe(before);
  await page.keyboard.press("Escape");
  await expect(pay).toHaveCount(0);

  // Набранный чек убираем, смену закрываем: дальше она нужна другим сценариям.
  await page.getByRole("button", { name: /^Отложенные · \d+ F4$/ }).click();
  const held = page.getByRole("dialog", { name: "Отложенные чеки" });
  await held.getByRole("button", { name: /^Отложить текущий чек/ }).click();
  await expect(held).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Отложенные · [1-9]\d* F4$/ })).toBeVisible();
  await closeShift(page);
});
