import { expect, test, type Page } from "@playwright/test";
import { pick, scale, typePin, wholly } from "./helpers";
import { readSeed } from "./seed";

/**
 * Экран входа целиком в окне, без прокрутки (замечание 1025, видео с MacBook Air): высоты окна MacBook Air 1440×900 и
 * 1470×956 под строкой меню и заголовком, с Dock внизу и без, и 1366×768 с панелью задач. В Chromium (Windows) и WebKit
 * (macOS) — по имени файла, как `zz-layers`.
 */
const seed = readSeed();
const WINDOWS = [
  [1470, 903],
  [1440, 847],
  [1440, 810],
  [1440, 777],
  [1366, 768],
  [1366, 696],
] as const;

async function fits(page: Page, state: string) {
  const enter = page.getByRole("button", { name: "Войти" });
  for (const [width, height] of WINDOWS) {
    await page.setViewportSize({ width, height });
    for (const big of [false, true]) {
      await scale(page, big);
      const hidden = await page.evaluate(() => {
        let most = 0;
        for (let e = document.querySelector(".uk-center-screen"); e; e = e.parentElement) most = Math.max(most, e.scrollHeight - e.clientHeight);
        return most;
      });
      expect(hidden, `${state}: ${width}×${height}, масштаб ${big ? 115 : 100} % — прокрутка`).toBeLessThanOrEqual(0);
      await wholly(page.locator(".uk-brand-mark"));
      await wholly(enter);
      // Цифры остаются удобными для нажатия.
      const key = await page.getByRole("button", { name: "5", exact: true }).boundingBox();
      expect(key?.height ?? 0).toBeGreaterThanOrEqual(40);
    }
    await scale(page, false);
  }
}

test("1025: вход помещается в окно целиком — обычный, с ошибкой и с «Отмена»", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByRole("region", { name: "Вход", exact: true })).toBeVisible();
  await fits(page, "вход");

  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "1111");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("alert")).toContainText("Неверный PIN-код");
  await fits(page, "неверный PIN-код");

  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
  await expect(page.getByRole("button", { name: "Отмена" })).toBeVisible();
  await typePin(page, "1111");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("alert")).toContainText("Неверный PIN-код");
  await fits(page, "смена пользователя, неверный PIN-код");
  await wholly(page.getByRole("button", { name: "Отмена" }));
});
