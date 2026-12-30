import { expect, test, type Page } from "@playwright/test";
import { pick, scanCode, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Обновление программы (ADR-0105). Команды программы изображает подмена Tauri, смена и сотрудники — настоящие. */
const seed = readSeed();

async function open(page: Page, shift: { open: boolean }) {
  await page.addInitScript(() => {
    const token = "e2e.device_token";
    const w = window as unknown as { __TAURI_INTERNALS__: unknown; upd: { ready: boolean; percent: number | null; fail: boolean; installed: number; page: string | null } };
    w.upd = { ready: false, percent: null, fail: true, installed: 0, page: null };
    const state = () => ({ version: "0.1.0-b9.1", ready: w.upd.ready, percent: w.upd.percent, failed: false, changes: { ru: ["История действий", "Фильтры"], kk: ["Әрекеттер тарихы", "Сүзгілер"] }, page: true });
    const commands: Record<string, (a: Record<string, string | null>) => unknown> = {
      local_api: () => null,
      device_token_get: () => window.localStorage.getItem(token),
      device_token_set: (a) => (a.token ? window.localStorage.setItem(token, a.token) : window.localStorage.removeItem(token)),
      printers: () => [],
      log_read: () => "",
      update_check: (a) => (a.endpoint?.endsWith("/api/v1/core/desktop-release") ? state() : null),
      update_state: state,
      update_page: (a) => (w.upd.page = a.lang),
      // Первая загрузка обрывается, вторая доходит до конца.
      update_download: async () => {
        if (w.upd.fail) {
          w.upd.fail = false;
          throw new Error("connection reset");
        }
        w.upd.percent = 40;
        await new Promise((ok) => window.setTimeout(ok, 1500));
        w.upd.percent = null;
        w.upd.ready = true;
      },
      update_install: () => new Promise(() => (w.upd.installed += 1)),
    };
    w.__TAURI_INTERNALS__ = {
      invoke: (cmd: string, args: Record<string, string | null> = {}) => Promise.resolve().then(() => commands[cmd]?.(args) ?? null),
    };
  });
  // Смена этого компьютера: в общем прогоне её могли оставить открытой другие тесты.
  await page.route("**/pos/state", async (route) => {
    const response = await route.fetch();
    const state = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...state, shift: shift.open ? { id: "x" } : null } });
  });
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
}

test("новая версия: значок в шапке, загрузка с повтором, установка только при закрытой смене", async ({ page }) => {
  const shift = { open: false };
  await open(page, shift);
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Обновление программы: 0.1.0-b9.1" }).click();
  const panel = page.getByRole("dialog", { name: "Обновление программы" });
  await expect(panel.getByText("Версия 0.1.0-b9.1")).toBeVisible();
  // Что изменилось — в окне и по ссылке (ADR-0137).
  await expect(panel.getByRole("listitem")).toHaveText(["История действий", "Фильтры"]);
  await panel.getByRole("button", { name: "Подробнее об обновлении" }).click();
  expect(await page.evaluate(() => (window as unknown as { upd: { page: string | null } }).upd.page)).toBe("ru");

  await panel.getByRole("button", { name: "Скачать" }).click();
  await expect(panel.getByRole("alert")).toHaveText("Обновление не загружено. Проверьте интернет и повторите.");
  await panel.getByRole("button", { name: "Скачать" }).click();
  await expect(panel.getByText("Загружено 40 %")).toBeVisible();
  const install = panel.getByRole("button", { name: "Установить" });
  await expect(install).toBeEnabled();

  // Смену открыли, пока окно обновления было на экране: программа не закрывается.
  shift.open = true;
  await install.click();
  await expect(panel.getByText("Установить можно после закрытия смены на этом компьютере.")).toBeVisible();
  await expect(install).toBeDisabled();
  const installed = () => page.evaluate(() => (window as unknown as { upd: { installed: number } }).upd.installed);
  expect(await installed()).toBe(0);

  shift.open = false;
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "Обновление программы: 0.1.0-b9.1" }).click();
  await install.click();
  await expect(panel.getByText("Идёт установка…")).toBeVisible();
  await expect.poll(installed).toBe(1);

  // В кассе значка нет: там только текущая работа.
  await page.evaluate(() => (window.location.hash = "#/pos"));
  await expect(page.getByRole("button", { name: /^Обновление программы/ })).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("новая версия: у продавца значка нет — программу обновляют владелец и управляющий", async ({ page }) => {
  await open(page, { open: false });
  await scanCode(page, seed.users["Татьяна"].badge);
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  await expect(page.getByRole("img", { name: "На связи" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Обновление программы/ })).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
