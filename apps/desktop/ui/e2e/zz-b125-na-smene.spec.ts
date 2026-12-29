import { expect, test, type Page } from "@playwright/test";
import { apiAs, dutyIcon, dutyList, leaveShift, openTill, pick, resetViews, scanCode, typePin } from "./helpers";
import { readSeed } from "./seed";

/** «На смене» (ADR-0128): одна отметка для всех; есть право продавать — сотрудник сразу и в кассе. */
const seed = readSeed();
const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

test("«На смене»: добавляют и заканчивают с любого экрана, последний в кассе закрывает её, кладовщик остаётся", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await resetViews(page, seed.users["Дарья"].badge);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  // Марина — кладовщик: права продавать у её роли на время проверки нет.
  type Role = { role_id: string; code: string; name: string };
  type Detail = { home_blocks: string[]; permissions: { code: string; granted: boolean; scope: string }[] };
  const role = (await call<Role[]>("GET", "/auth/roles")).find((r) => r.code === "manager") as Role;
  const was = await call<Detail>("GET", `/auth/roles/${role.role_id}`);
  const granted = was.permissions.filter((p) => p.granted);
  const rights = (keep: (code: string) => boolean) =>
    call("POST", `/auth/roles/${role.role_id}`, {
      name: role.name,
      permissions: granted.filter((p) => keep(p.code)).map((p) => p.code),
      own: granted.filter((p) => p.scope === "own" && keep(p.code)).map((p) => p.code),
      home_blocks: was.home_blocks,
      confirmation: { by: "pin", pin: "4821", user_id: null },
    });
  await rights((code) => !code.startsWith("pos."));
  try {
    await pick(page, "Сотрудник", "Дарья С. — Владелец");
    await typePin(page, "4821");
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Главная");

    // Касса закрыта: на смену встаёт и тот, кто не продаёт. PIN-код — четвёртая цифра добавляет сама.
    await expect(dutyIcon(page)).toHaveAccessibleName("На смене: 0");
    await dutyIcon(page).click();
    const list = dutyList(page);
    await expect(list).toContainText("На смене никого нет");
    await list.getByRole("button", { name: "Добавить" }).click();
    const add = page.getByRole("dialog", { name: "Добавить на смену" });
    await expect(add).toBeVisible();
    await scanCode(page, seed.users["Марина"].badge);
    await expect(add).toHaveCount(0);
    await expect(list.locator("li")).toHaveText([/Марина.*с \d\d:\d\d.*Закончить/]);
    // Бейдж при открытом списке добавляет сразу; кто уже на смене, того среди имён нет.
    await scanCode(page, seed.users["Татьяна"].badge);
    await expect(list.locator("li")).toHaveCount(2);
    await list.getByRole("button", { name: "Добавить" }).click();
    await add.getByRole("button", { name: "Сотрудник", exact: true }).click();
    await expect(page.getByRole("option", { name: /Дарья/ })).toHaveCount(1);
    await expect(page.getByRole("option", { name: /Марина|Татьяна/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await add.getByRole("button", { name: "Отмена" }).click();
    await page.keyboard.press("Escape");
    await expect(dutyIcon(page)).toHaveAccessibleName("На смене: 2");

    // Кассу открыли: продавцы уже в ней, кладовщик на смене, но не продавец.
    await go(page, "#/pos");
    await openTill(page);
    await expect(dutyIcon(page)).toHaveAccessibleName("На смене: 3");
    await page.getByRole("button", { name: "Продавец", exact: true }).click();
    await expect(page.getByRole("option", { name: /Татьяна/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /Марина/ })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Закончить можно с «Главной»; последний в кассе попадает на её закрытие.
    await go(page, "#/home");
    await dutyIcon(page).click();
    await list.getByRole("button", { name: /^Закончить: Татьяна/ }).click();
    const end = page.getByRole("dialog", { name: "Закончить смену" });
    await expect(end).toContainText(/Татьяна.*, на смене с \d\d:\d\d/);
    // Видно, кто остаётся в кассе, и её можно сразу закрыть (ADR-0129); кладовщика среди них нет.
    await expect(end).toContainText(/В кассе остаются: Дарья/);
    await expect(end).not.toContainText(/остаются:.*Марина/);
    await end.getByRole("button", { name: "Закрыть смену" }).click();
    const early = page.getByRole("dialog", { name: "Закрытие смены" });
    await expect(early).toContainText(/Смена закончится у всех, кто в кассе: .*Татьяна/);
    await page.keyboard.press("Escape");
    await expect(early).toHaveCount(0);
    await go(page, "#/home");
    await dutyIcon(page).click();
    await list.getByRole("button", { name: /^Закончить: Татьяна/ }).click();
    await scanCode(page, seed.users["Татьяна"].badge);
    await expect(end).toHaveCount(0);
    await list.getByRole("button", { name: /^Закончить: Дарья/ }).click();
    const close = page.getByRole("dialog", { name: "Закрытие смены" });
    await expect(close).toContainText("последний сотрудник в кассе");
    const due = await close.locator(".uk-rmk__row", { hasText: "Должно быть" }).locator("span").nth(1).innerText();
    await close.getByLabel("Посчитано в кассе").fill(due.replace(/[^\d,]/g, ""));
    await close.getByRole("button", { name: "Закрыть смену" }).click();
    await leaveShift(page);
    await go(page, "#/home");
    await expect(dutyIcon(page)).toHaveAccessibleName("На смене: 1");
    await dutyIcon(page).click();
    await expect(list.locator("li")).toHaveText([/Марина/]);
    await list.getByRole("button", { name: /^Закончить: Марина/ }).click();
    await scanCode(page, seed.users["Марина"].badge);
    await expect(list).toContainText("На смене никого нет");
  } finally {
    await rights(() => true);
  }
});
