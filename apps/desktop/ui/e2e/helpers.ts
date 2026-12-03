import { expect, type Page } from "@playwright/test";

const WIDTHS = [1440, 960, 640] as const;
const THEMES = ["light", "dark"] as const;

/** Скриншоты для отчёта о проверке (ТЗ 12.6, шаг 6): 3 ширины × 2 темы. */
export async function shots(page: Page, name: string) {
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme });
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow, `${name} ${w}px ${theme}: горизонтальное переполнение`).toBe(false);
      await page.screenshot({ path: `e2e/screenshots/${name}-${w}-${theme}.png`, fullPage: true });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
}

export async function typePin(page: Page, pin: string) {
  for (const d of pin) await page.getByRole("button", { name: d, exact: true }).click();
}

/** Высота артборда на холсте макетов (docs/mockups/canvas.json) — тот же размер окна для программы. */
export const MOCKUP_HEIGHT: Record<string, number> = {
  LockScreen: 900,
  Roles: 1812,
  ReceiptList: 1072,
  Receipt: 2348,
  ReceiptDone: 1088,
  Writeoff: 1072,
  WriteoffDoc: 1248,
  WriteoffDone: 808,
  RevalueList: 960,
  RevalueDoc: 960,
  RevalueDone: 960,
  Labels: 1788,
};

/** Снимок программы для пары с макетом: окно 1440 × высота артборда, светлая тема. */
export async function appShot(page: Page, mockup: string) {
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: MOCKUP_HEIGHT[mockup] ?? 900 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `e2e/screenshots/app-${mockup}.png` });
  if (mockup === "ReceiptList") {
    await page.screenshot({ path: "e2e/screenshots/app-TopBar.png", clip: { x: 0, y: 0, width: 1440, height: 48 } });
    await page.screenshot({ path: "e2e/screenshots/app-Sidebar.png", clip: { x: 0, y: 48, width: 240, height: 1024 } });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
