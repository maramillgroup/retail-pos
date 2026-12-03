import { existsSync, readFileSync } from "node:fs";
import { test } from "@playwright/test";
import { MOCKUP_HEIGHT } from "./helpers";

/**
 * Сверка с макетами (ТЗ 12.6, шаг 6): артборд холста и снимок программы рядом на 1440 px.
 * Запускается последним (имя файла): снимки программы делают login.spec и stock.spec.
 */
const SIZES: Record<string, [number, number]> = {
  ...Object.fromEntries(Object.entries(MOCKUP_HEIGHT).map(([k, h]) => [k, [1440, h] as [number, number]])),
  TopBar: [1440, 48],
  Sidebar: [240, 1024],
};

const png = (path: string) => `data:image/png;base64,${readFileSync(path).toString("base64")}`;

for (const [name, [w, h]] of Object.entries(SIZES)) {
  test(`макет | программа: ${name}`, async ({ page }) => {
    const app = `e2e/screenshots/app-${name}.png`;
    test.skip(!existsSync(app), `нет снимка программы ${app}`);
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`http://127.0.0.1:4174/${name}.dc.html`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500);
    const mockup = `e2e/screenshots/mockup-${name}.png`;
    await page.screenshot({ path: mockup, clip: { x: 0, y: 0, width: w, height: h } });

    await page.setViewportSize({ width: w * 2 + 48, height: h + 56 });
    await page.setContent(`<!doctype html><html><body style="margin:0;font:600 18px system-ui;background:#fff">
      <div style="display:flex;gap:16px;padding:8px 16px;background:#fff">
        <figure style="margin:0;width:${w}px"><figcaption style="padding:4px 0 8px">Макет · ${name}</figcaption><img src="${png(mockup)}" style="display:block;outline:1px solid #ccc"></figure>
        <figure style="margin:0;width:${w}px"><figcaption style="padding:4px 0 8px">Программа</figcaption><img src="${png(app)}" style="display:block;outline:1px solid #ccc"></figure>
      </div></body></html>`);
    await page.screenshot({ path: `e2e/screenshots/compare-${name}.png`, fullPage: true });
  });
}
