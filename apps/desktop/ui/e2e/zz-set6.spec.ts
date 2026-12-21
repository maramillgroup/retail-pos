import { expect, test, type Page } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания 1–359, набор 6 «Уведомления» (ADR-0047; макеты NotifyLog и TopBar, ТЗ ревизии 254): тесты действий. */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

async function notifySettings(page: Page) {
  await page.evaluate(() => {
    window.location.hash = "#/settings/notify";
  });
  await expect(page.getByRole("table", { name: "Касса" })).toBeVisible();
}

test("331, 332: таблицы во всю ширину, столбцы каналов без прокрутки, сетки разделов совпадают; единица справа от поля", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await enter(page);
  await notifySettings(page);
  await page.getByRole("button", { name: /^Склад/ }).click();
  const cash = page.getByRole("table", { name: "Касса" });
  const stock = page.getByRole("table", { name: "Склад" });
  const wrap = cash.locator("xpath=..");
  expect(await wrap.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const xs = (t: typeof cash) => t.getByRole("columnheader").evaluateAll((ths) => ths.map((th) => Math.round(th.getBoundingClientRect().left)));
  expect(await xs(stock)).toEqual(await xs(cash));
  const field = cash.getByRole("textbox", { name: "Возврат дороже: порог" });
  const unit = cash.locator(".uk-nset-th__unit").first();
  const f = await field.boundingBox();
  const u = await unit.boundingBox();
  expect(Math.abs((u?.y ?? 0) + (u?.height ?? 0) / 2 - ((f?.y ?? 0) + (f?.height ?? 0) / 2))).toBeLessThan(4);
  expect(u?.x ?? 0).toBeGreaterThan((f?.x ?? 0) + (f?.width ?? 0));
  // Ошибка не сдвигает единицу.
  await field.fill("-5");
  await expect(cash.getByText("Не меньше 0")).toBeVisible();
  const u2 = await unit.boundingBox();
  expect(Math.abs((u2?.x ?? 0) - (u?.x ?? 0))).toBeLessThan(1);
  expect(Math.abs((u2?.y ?? 0) - (u?.y ?? 0))).toBeLessThan(1);
  await page.getByRole("button", { name: "Отменить" }).click();
});

test("333, 334: «−5» — «Не меньше 0» у поля сразу, «Сохранить» ведёт к полю; «20000» → «20 000» до сохранения", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await enter(page);
  await notifySettings(page);
  const field = page.getByRole("table", { name: "Касса" }).getByRole("textbox", { name: "Возврат дороже: порог" });
  await field.fill("20000");
  await expect(field).toHaveValue("20 000");
  await field.fill("-5");
  await expect(page.getByText("Не меньше 0")).toBeVisible();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.locator(".uk-frame__main").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(field).toBeInViewport();
  await expect(field).toBeFocused();
  await page.getByRole("button", { name: "Отменить" }).click();
  await expect(field).toHaveValue("20 000");
});

test("335, 336, 338: роли по порядку; смена роли с правками — «Сохранить изменения?»; «Отменить · Сохранить» закреплены внизу", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await enter(page);
  await notifySettings(page);
  await page.getByRole("button", { name: "Роль", exact: true }).click();
  const options = await page.getByRole("listbox", { name: "Роль" }).getByRole("option").allInnerTexts();
  expect(options.slice(0, 3)).toEqual(["Владелец", "Управляющий", "Продавец"]);
  await page.keyboard.press("Escape");
  const field = page.getByRole("table", { name: "Касса" }).getByRole("textbox", { name: "Возврат дороже: порог" });
  await field.fill("25 000");
  const dock = page.locator(".uk-set-dock");
  await expect(dock).toBeInViewport();
  await expect(dock.getByRole("button", { name: "Сохранить" })).toBeVisible();
  await pick(page, "Роль", "Продавец");
  const ask = page.getByRole("dialog", { name: "Сохранить изменения?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Отмена" }).click();
  await expect(field).toHaveValue("25 000");
  await pick(page, "Роль", "Продавец");
  await page.getByRole("dialog", { name: "Сохранить изменения?" }).getByRole("button", { name: "Не сохранять" }).click();
  await expect(page.getByRole("button", { name: "Роль", exact: true })).toContainText("Продавец");
  await expect(page.getByRole("table", { name: "Касса" }).getByRole("textbox", { name: "Возврат дороже: порог" })).toHaveValue("20 000");
});

test("337: тихие часы «25:99» — поле красное, ошибка у полей сразу", async ({ page }) => {
  await enter(page);
  await notifySettings(page);
  const from = page.getByRole("textbox", { name: "Тихие часы: с" });
  await from.fill("25:99");
  await expect(from).toHaveAttribute("aria-invalid", "true");
  const err = page.getByText("Время — от 00:00 до 23:59");
  await expect(err).toBeVisible();
  const [c, d] = await err.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--danger)";
    document.body.append(probe);
    const danger = getComputedStyle(probe).color;
    probe.remove();
    return [getComputedStyle(el).color, danger];
  });
  expect(c).toBe(d);
  await page.getByRole("button", { name: "Отменить" }).click();
});
