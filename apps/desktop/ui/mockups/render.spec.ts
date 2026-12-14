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
  /** Нажатия по порядку: каждое — селектор элемента. */
  selector: string | string[];
  only?: string[];
  /** Высота окна, если состояние не помещается в артборд (меню магазина у верхней полосы). */
  height?: number;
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
  { name: "share-save", selector: ["button[data-share]", 'button:has-text("Сохранить как")'] },
  { name: "share-whatsapp", selector: ["button[data-share]", 'button:has-text("WhatsApp")'] },
  { name: "store-menu", selector: 'header button[aria-haspopup="menu"]', only: ["TopBar"], height: 420 },
  // Карточка товара: панель «Изменить товар», «История товара», сохранение.
  { name: "edit", selector: 'button[aria-label="Изменить"]', only: ["Product"] },
  { name: "history", selector: 'text="Показать всю историю · 37 ›"', only: ["Product"] },
  { name: "edit-saved", selector: ['button[aria-label="Изменить"]', 'button:has-text("Сохранить")'], only: ["Product"] },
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
      await open(page, file, r.height ? { w: b.w, h: r.height } : b);
      const url = page.url();
      let ok = true;
      for (const sel of Array.isArray(r.selector) ? r.selector : [r.selector]) {
        const el = page.locator(sel).first();
        if ((await el.count()) === 0 || !(await el.isVisible())) {
          ok = false;
          break;
        }
        try {
          await el.click({ timeout: 3000 });
        } catch {
          ok = false;
          break;
        }
        await page.waitForTimeout(400);
      }
      if (!ok || page.url() !== url) continue;
      const shot = await page.screenshot();
      if (shot.equals(base)) continue;
      await page.screenshot({ path: `${OUT}/${name}/${String(n).padStart(2, "0")}-${r.name}.png` });
      n += 1;
    }
  });
}

/**
 * Превью этикеток каждого вида (макеты Labels и LabelsPromo, ADR-0025): нажатие на карточку вида — снимок блока
 * «Пример этикетки» (5 px на мм). Эталон для пар «превью в макете | печать».
 */
const LABEL_KINDS: [string, string, string][] = [
  ["classic", "Классика", "Labels"],
  ["bigPrice", "Крупная цена", "Labels"],
  ["box", "На коробку", "Labels"],
  ["promo", "Акция", "LabelsPromo"],
  ["showcase", "Образец на витрину", "Labels"],
  ["shop", "С названием магазина", "Labels"],
  ["compact", "Компактная", "Labels"],
  ["mini", "Мини", "Labels"],
];

test("макет: превью этикеток по видам", async ({ page }) => {
  mkdirSync(`${OUT}/Labels`, { recursive: true });
  for (const [kind, title, board] of LABEL_KINDS) {
    await open(page, `${board}.dc.html`, canvas.boards[`${board}.dc.html`]);
    await page.locator("button").filter({ hasText: title }).first().click();
    await page.waitForTimeout(300);
    await page.locator('[aria-label="Пример этикетки"]').screenshot({ path: `${OUT}/Labels/preview-${kind}.png` });
  }
});
