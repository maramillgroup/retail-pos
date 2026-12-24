import { expect, test } from "@playwright/test";
import { pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Замечания 460 и 478 (ADR-0074): сервер на ПК не запустился — программа работает с сервером учёта, но не молчит. Окно программы
 * изображает подмена команд Tauri: `local_api` отвечает ошибкой, как в сборке b1.15 на ноутбуке с Windows 10.
 */
const seed = readSeed();
const REASON = "сервер ПК остановился при запуске (код 1): initdb: child process was terminated by exception 0xC0000005";

test("460: работа без связи не запустилась — видно у точки связи, владельцу уведомление, «Попробовать снова» запускает ещё раз", async ({ page }) => {
  await page.addInitScript((reason) => {
    const token = "e2e.device_token";
    const add = (key: string, v: string) => window.localStorage.setItem(key, `${window.localStorage.getItem(key) ?? ""}${v}\n`);
    const commands: Record<string, (a: Record<string, string | null>) => unknown> = {
      local_api: () => Promise.reject(new Error(reason)),
      local_retry: () => add("e2e.retry", "1"),
      device_token_get: () => window.localStorage.getItem(token),
      device_token_set: (a) => (a.token ? window.localStorage.setItem(token, a.token) : window.localStorage.removeItem(token)),
      printers: () => [],
      log_read: () => "",
      log_write: (a) => add("e2e.log", a.line ?? ""),
    };
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      invoke: (cmd: string, args: Record<string, string | null> = {}) => Promise.resolve(commands[cmd]?.(args) ?? null),
    };
  }, REASON);
  // И сервер учёта старше программы: про «PIN и защиту» ещё не знает (замечание 478).
  await page.route("**/auth/me", async (route) => {
    const response = await route.fetch();
    const me = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...me, security: undefined } });
  });
  const stored = (key: string) => page.evaluate((k) => window.localStorage.getItem(k) ?? "", key);
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  const told = page.waitForResponse((r) => r.url().endsWith("/notify/client-events"));
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();

  // Не «На связи»: без интернета программа здесь работать не будет.
  await expect(page.getByRole("img", { name: "Без интернета не работает" })).toBeVisible();
  await expect(page.getByRole("img", { name: "На связи" })).toHaveCount(0);
  expect((await told).status()).toBe(204);
  // Причина — в журнале программы.
  expect(await stored("e2e.log")).toContain("0xC0000005");

  await page.evaluate(() => {
    window.location.hash = "#/settings/sync";
  });
  await expect(page.getByText(/^Работа без связи не запустилась на этом компьютере/)).toBeVisible();
  await page.getByRole("button", { name: "Попробовать снова" }).click();
  // Окно открывается заново — снова вход.
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  expect(await stored("e2e.retry")).toBe("1\n");
});
