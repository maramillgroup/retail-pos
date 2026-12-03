import { readFileSync, mkdirSync } from "node:fs";
import { test, type Page } from "@playwright/test";

/**
 * Снимки макетов холста (ТЗ 12.7, шаг 1): каждый артборд открывается в браузере (рендер, а не HTML-код)
 * в размере холста; снимается исходное состояние и состояния, которые открываются нажатием: панель
 * фильтров, меню «+», «Поделиться», столбцы, окно позиции, добавление товара, подтверждение, выбор строки.
 * Результат — mockups-out/<Экран>/NN-состояние.png; в репозиторий кладутся в docs/mockups/<Экран>/.
 */
const SRC = "../../../docs/mockups/src";
const OUT = "mockups-out";
const BASE = "http://127.0.0.1:4174";

interface Board {
  w: number;
  h: number;
}
const canvas = JSON.parse(readFileSync(`${SRC}/canvas.json`, "utf8")) as { boards: Record<string, Board>; order: string[] };

interface Recipe {
  name: string;
  selector: string;
  only?: string[];
}

const RECIPES: Recipe[] = [
  { name: "filters", selector: "button[data-flt]" },
  { name: "plus-menu", selector: 'button[data-plus][aria-haspopup="menu"]' },
  { name: "add", selector: 'button[aria-label="Добавить товар"], button[data-plus]:not([aria-haspopup])' },
  { name: "columns", selector: "button[data-gear]" },
  { name: "share", selector: "button[data-share]" },
  { name: "row-panel", selector: 'tr.row a.rowlink[href="#"]' },
  { name: "selected", selector: "input[data-sel]" },
  { name: "confirm-post", selector: 'button[aria-label="Провести"]' },
  { name: "confirm-unpost", selector: 'button[aria-label="Отменить проведение"]' },
  { name: "store-menu", selector: 'header button[aria-haspopup="menu"]', only: ["TopBar"] },
];

async function open(page: Page, file: string, b: Board) {
  await page.setViewportSize({ width: b.w, height: b.h });
  await page.goto(`${BASE}/${file}`);
  await page.waitForLoadState("networkidle");
  // Шрифты и отрисовка компонентов (dc-import) — после загрузки.
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
}

for (const file of canvas.order) {
  const name = file.replace(/\.dc\.html$/, "");
  const b = canvas.boards[file];
  test(`макет: ${name}`, async ({ page }) => {
    mkdirSync(`${OUT}/${name}`, { recursive: true });
    await open(page, file, b);
    const base = await page.screenshot({ path: `${OUT}/${name}/01-default.png` });
    let n = 2;
    for (const r of RECIPES) {
      if (r.only && !r.only.includes(name)) continue;
      await open(page, file, b);
      const el = page.locator(r.selector).first();
      if ((await el.count()) === 0 || !(await el.isVisible())) continue;
      const url = page.url();
      try {
        await el.click({ timeout: 3000 });
      } catch {
        continue;
      }
      await page.waitForTimeout(500);
      if (page.url() !== url) continue;
      const shot = await page.screenshot();
      if (shot.equals(base)) continue;
      await page.screenshot({ path: `${OUT}/${name}/${String(n).padStart(2, "0")}-${r.name}.png` });
      n += 1;
    }
  });
}
