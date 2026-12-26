import { expect, test } from "@playwright/test";
import { pick, resetViews, scale, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечание 824 к b1.19 (проверка на Mac 26.12.2026). Проверка действиями (ADR-0030). */
const seed = readSeed();

test("824: «Настройки» — при прокрутке между верхней полосой и вкладками не видно содержимого", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await resetViews(page, seed.users["Дарья"].badge);
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/settings/print";
  });
  const tabs = page.locator(".uk-scr-page--set > .uk-stabs").first();
  await expect(tabs).toBeVisible();
  // Chromium прижимает вкладки к самой полосе, macOS — на несколько точек ниже: ставим их ниже и смотрим, что в просвете.
  const over = () =>
    tabs.evaluate((el) => {
      const box = el.closest(".uk-frame__main") as HTMLElement;
      (el as HTMLElement).style.top = "0px";
      box.scrollTop = 300;
      const [b, t] = [box.getBoundingClientRect(), el.getBoundingClientRect()];
      const shown: string[] = [];
      for (let x = t.left + 2; x < t.right - 2; x += 10) for (let y = b.top + 1; y < t.top; y += 2) {
        const at = document.elementFromPoint(x, y);
        if (!at || !el.contains(at)) shown.push(at?.className.toString() ?? "");
      }
      return { gap: t.top - b.top, moved: box.scrollTop, shown };
    });
  for (const [width, height, large] of [[1440, 800, false], [1366, 600, false], [656, 700, true]] as const) {
    await page.setViewportSize({ width, height });
    await scale(page, large);
    const got = await over();
    expect(got.moved).toBeGreaterThan(100);
    expect(got.gap, `ширина ${width}`).toBeGreaterThan(4);
    expect(got.shown, `ширина ${width}`).toEqual([]);
  }
});
