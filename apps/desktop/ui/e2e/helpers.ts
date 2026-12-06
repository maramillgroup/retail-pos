import { expect, type Page } from "@playwright/test";

const WIDTHS = [1440, 960, 640] as const;
const THEMES = ["light", "dark"] as const;

/**
 * Меню слева после смены ширины окна: ждём конца разворота (анимация 0,18 с) и проверяем ширину по макету —
 * полное 240 px, «значки» 76 px. Ширина пишется в `menu-widths.jsonl` для отчёта.
 */
async function settleMenu(page: Page, shot: string) {
  const nav = page.getByRole("navigation", { name: "Главное меню" });
  if ((await nav.count()) === 0) return;
  const vw = page.viewportSize()?.width ?? 0;
  // Режим меню: сам по ширине окна (полное от 1100 px) или выбранный пользователем.
  const mode = await page.locator(".uk-sb").getAttribute("data-mode");
  if (mode === "hidden") return;
  const want = mode === "icons" ? 76 : 240;
  await expect.poll(async () => Math.round((await nav.boundingBox())?.width ?? 0), { message: `${shot}: ширина меню` }).toBe(want);
  const icon = await nav.locator(".uk-sb__item svg").first().boundingBox();
  expect(Math.round(icon?.width ?? 0), `${shot}: значок меню сжат`).toBe(20);
  const { appendFileSync, mkdirSync } = await import("node:fs");
  mkdirSync("e2e/screenshots", { recursive: true });
  appendFileSync("e2e/screenshots/menu-widths.jsonl", `${JSON.stringify({ shot, viewport: vw, mode, menu: want, icon: 20 })}\n`);
}

/** Скриншоты для отчёта о проверке (ТЗ 12.6, шаг 6): 3 ширины × 2 темы. */
export async function shots(page: Page, name: string) {
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme });
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.mouse.move(1, 899);
      await settleMenu(page, `${name}-${w}-${theme}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow, `${name} ${w}px ${theme}: горизонтальное переполнение`).toBe(false);
      await page.screenshot({ path: `e2e/screenshots/${name}-${w}-${theme}.png`, fullPage: true, animations: "disabled" });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
}

export async function typePin(page: Page, pin: string) {
  for (const d of pin) await page.getByRole("button", { name: d, exact: true }).click();
}

/**
 * Пара «макет | программа» (ТЗ 12.7, шаг 6): экран снимается в размере артборда холста и кладётся рядом
 * со снимком макета `docs/mockups/<Экран>/<состояние>.png`. Результат — e2e/screenshots/pairs/<Экран>/.
 */
export async function pair(page: Page, screen: string, file: string, as?: string) {
  const { readFileSync, mkdirSync } = await import("node:fs");
  const mock = readFileSync(`../../../docs/mockups/${screen}/${file}.png`);
  const w = mock.readUInt32BE(16);
  const h = mock.readUInt32BE(20);
  await page.setViewportSize({ width: w, height: h });
  // Курсор — в пустой угол меню, чтобы на снимке не было наведения на ссылку.
  await page.mouse.move(1, h - 1);
  await page.waitForTimeout(300);
  await settleMenu(page, `pairs/${screen}/${as ?? file}`);
  const app = await page.screenshot({ animations: "disabled" });
  mkdirSync(`e2e/screenshots/pairs/${screen}`, { recursive: true });
  // Страница теста может быть открыта через browser.newPage() — тогда своя вкладка в её контексте недоступна.
  const browser = page.context().browser();
  if (!browser) throw new Error("нет браузера для пары снимков");
  const tmp = await browser.newPage();
  const img = (b: Buffer) => `data:image/png;base64,${b.toString("base64")}`;
  await tmp.setViewportSize({ width: w * 2 + 48, height: h + 44 });
  await tmp.setContent(
    `<body style="margin:0;background:#3a3a36;font:600 15px system-ui;color:#fff">
      <div style="display:flex;gap:16px;padding:0 16px"><div style="width:${w}px;padding:10px 0">Макет · ${screen} · ${file}</div><div style="width:${w}px;padding:10px 0">Программа (демо-данные)${as ? ` · ${as}` : ""}</div></div>
      <div style="display:flex;gap:16px;padding:0 16px"><img src="${img(mock)}" width="${w}" height="${h}"><img src="${img(app)}" width="${w}" height="${h}"></div>
    </body>`,
  );
  await tmp.screenshot({ path: `e2e/screenshots/pairs/${screen}/${as ?? file}.png`, fullPage: true });
  await tmp.close();
  await page.setViewportSize({ width: 1440, height: 900 });
}
