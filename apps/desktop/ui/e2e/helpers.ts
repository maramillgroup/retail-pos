import { expect, type Locator, type Page } from "@playwright/test";

// Обычный прогон — ширины задачи (§12.2: 1440, 960, 640); приёмка вехи — все контрольные ширины §8.5 (E2E_WIDTHS=all).
const WIDTHS = process.env.E2E_WIDTHS === "all" ? [1920, 1440, 1366, 1280, 960, 760, 640] : [1440, 960, 640];
// Девять тем (ADR-0045, решение владельца 23.12.2026) — атрибут корня, как при выборе в «Внешний вид».
const THEMES = ["classic", "graphite", "sea", "caramel", "dusk", "lilac", "forest", "rose", "midnight"] as const;
/**
 * Снимки (экраны × ширины × темы, пары «макет | программа») — только при E2E_SHOTS=1. Решение заказчика 17.12.2026:
 * внешний вид он проверяет сам, обычный прогон проверяет действия и не тратит время на снимки.
 */
const SHOTS = process.env.E2E_SHOTS === "1";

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

/** Скриншоты для отчёта о проверке (ТЗ 12.6, шаг 6): ширины × 7 тем. */
/** `fullPage: false` — только первый экран (длинный документ на сотни строк). */
export async function shots(page: Page, name: string, opts: { fullPage?: boolean } = {}) {
  if (!SHOTS) {
    // Без снимков остаётся проверка: нет горизонтального переполнения на текущей ширине.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow, `${name}: горизонтальное переполнение`).toBe(false);
    await page.setViewportSize({ width: 1440, height: 900 });
    return;
  }
  for (const theme of THEMES) {
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.mouse.move(1, 899);
      await settleMenu(page, `${name}-${w}-${theme}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow, `${name} ${w}px ${theme}: горизонтальное переполнение`).toBe(false);
      await page.screenshot({ path: `e2e/screenshots/${name}-${w}-${theme}.png`, fullPage: opts.fullPage ?? true, animations: "disabled" });
    }
  }
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "classic";
  });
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
  if (!SHOTS) {
    await page.setViewportSize({ width: 1440, height: 900 });
    return;
  }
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

/** Стили страницы — чтобы отрисовать этикетку отдельно (в своей вкладке с нужной плотностью точек). */
async function pageCss(page: Page): Promise<string> {
  return page.evaluate(() =>
    Array.from(document.styleSheets)
      .map((s) => {
        try {
          return Array.from(s.cssRules)
            .map((r) => r.cssText)
            .join("\n");
        } catch {
          return "";
        }
      })
      .join("\n"),
  );
}

/** Снимок того, что уходит в печать: элемент `.uk-print-area` в режиме печати, `dotsPerMm` точек на мм. */
export async function printShot(page: Page, selector: string, path: string, dotsPerMm: number): Promise<Buffer> {
  const html = await page.locator(selector).first().evaluate((el) => el.outerHTML);
  const css = await pageCss(page);
  const browser = page.context().browser();
  if (!browser) throw new Error("нет браузера для снимка печати");
  // 1 мм = 96 / 25,4 px CSS; плотность точек задаёт масштаб устройства.
  const tmp = await browser.newPage({ deviceScaleFactor: dotsPerMm / (96 / 25.4) });
  await tmp.emulateMedia({ media: "print" });
  // Вкладка открывается на адресе приложения, а не about:blank: шрифты (Inter) грузятся со своего адреса, как в
  // программе. С about:blank новый Chromium (Playwright 1.65) не пускает запросы к локальному серверу.
  const url = `${new URL(page.url()).origin}/__print-shot`;
  await tmp.route(url, (r) =>
    r.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<html><head><style>${css}</style></head><body style="margin:0;background:#fff"><div class="uk-print-area uk-print-area--thermal" style="display:block;position:static">${html}</div></body></html>`,
    }),
  );
  await tmp.goto(url);
  await tmp.evaluate(() => document.fonts.ready);
  // Снимок с запасным шрифтом — не печать программы: проверка, что Inter загружен.
  const inter = await tmp.evaluate(() => [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Inter" && f.status === "loaded"));
  if (!inter) throw new Error("снимок печати: шрифт Inter не загрузился");
  const shot = await tmp.locator(".uk-print-area > *").first().screenshot({ path, animations: "disabled" });
  await tmp.close();
  return shot;
}

/**
 * Пара этикетки «превью в макете | то, что уходит в печать» (ADR-0025): превью макета — 5 px на мм
 * (`docs/mockups/Labels/preview-<вид>.png`), печать — в том же масштабе. Нет снимка макета — только печать.
 */
export async function labelPair(page: Page, kind: string, title: string, w: number, h: number, print: Buffer) {
  if (!SHOTS) return;
  const { readFileSync, existsSync, mkdirSync } = await import("node:fs");
  const file = `../../../docs/mockups/Labels/preview-${kind}.png`;
  if (!existsSync(file)) return;
  const mock = readFileSync(file);
  const browser = page.context().browser();
  if (!browser) throw new Error("нет браузера для пары снимков");
  mkdirSync("e2e/screenshots/pairs/Labels", { recursive: true });
  const img = (b: Buffer) => `data:image/png;base64,${b.toString("base64")}`;
  const mw = mock.readUInt32BE(16);
  const mh = mock.readUInt32BE(20);
  const tmp = await browser.newPage();
  await tmp.setContent(
    `<body style="margin:0;background:#3a3a36;font:600 15px system-ui;color:#fff">
      <div style="padding:10px 16px">${title} · ${w} × ${h} мм · слева превью в макете, справа печать (5 px на мм)</div>
      <div style="display:flex;gap:24px;align-items:flex-start;padding:0 16px 16px"><img src="${img(mock)}" width="${mw}" height="${mh}" style="background:#fff"><img src="${img(print)}" width="${w * 5}" height="${h * 5}" style="background:#fff;outline:1px dashed #999"></div>
    </body>`,
  );
  await tmp.screenshot({ path: `e2e/screenshots/pairs/Labels/${kind}.png`, fullPage: true });
  await tmp.close();
}

/**
 * Скан штрихкода — как его шлёт сканер в режиме клавиатуры: все цифры и Enter подряд, без пауз (ТЗ 3.5).
 * Набор `keyboard.type` по одной клавише на загруженной машине CI давал паузы больше 50 мс — программа
 * справедливо считала это ручным вводом и отбрасывала начало кода, и тест падал случайно.
 */
export async function scanCode(page: Page, code: string) {
  await page.evaluate((c) => {
    const target = document.activeElement instanceof HTMLElement && document.activeElement.tagName !== "INPUT" ? document.activeElement : document.body;
    for (const key of [...c.split(""), "Enter"]) {
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      target.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }));
    }
  }, code);
}

/** «Провести»: приход без поставщика сначала спрашивает «Приход без поставщика» → «Провести всё равно» (ADR-0031 п. 7). */
export async function clickPost(page: Page) {
  await page.getByRole("button", { name: "Провести" }).click();
  await page.getByRole("dialog").first().waitFor();
  const warn = page.getByRole("dialog", { name: "Приход без поставщика" });
  if (await warn.count()) await warn.getByRole("button", { name: "Провести всё равно" }).click();
}

/** Выбор в списке ui-kit (PickList, замечание 18 к b1.2): открыть список и щёлкнуть вариант. */
export async function pick(scope: Locator | Page, label: string | RegExp, option: string | RegExp) {
  // Кнопка списка (aria-haspopup="listbox"), а не одноимённый заголовок столбца с сортировкой.
  await scope.getByRole("button", { name: label, exact: true }).and(scope.locator('[aria-haspopup="listbox"]')).click();
  await scope.getByRole("listbox", { name: label }).getByRole("option", { name: option, exact: true }).click();
}

/**
 * Виды списков хранятся на сервере для сотрудника (замечание 73 к b1.2) и переходят между тестами. Тест, которому
 * нужен чистый список, сбрасывает их: вход по бейджу через API и «Сбросить мои настройки таблиц».
 */
export async function resetViews(page: Page, badge: string) {
  const api = `${(process.env.VITE_API_BASE ?? "http://127.0.0.1:8080").replace(/\/$/, "")}/api/v1`;
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  if (!device) throw new Error("нет токена компьютера");
  const login = await page.request.post(`${api}/auth/login/badge`, { headers: { "x-device-token": device }, data: { code: badge } });
  expect(login.ok(), await login.text()).toBe(true);
  const session = ((await login.json()) as { session_token: string }).session_token;
  const reset = await page.request.post(`${api}/core/prefs/reset-tables`, { headers: { authorization: `Bearer ${session}` }, data: {} });
  expect(reset.ok(), await reset.text()).toBe(true);
}

/**
 * Закрыть боковую панель «×». Если в ней что-то меняли — панель спрашивает «Изменения не сохранены. Закрыть?»
 * (замечание 9 к b1.3); тест закрывает без сохранения.
 */
export async function closePanel(panel: Locator) {
  await panel.getByRole("button", { name: "Закрыть", exact: true }).first().click();
  const ask = panel.page().getByRole("dialog", { name: "Изменения не сохранены" });
  if (await ask.isVisible()) await ask.getByRole("button", { name: "Закрыть без сохранения" }).click();
}

/** Действие из «⋯» шапки документа (шаблон §8.3; замечание 174): «Отменить проведение», «Удалить черновик». */
export async function docMenu(page: Page, item: string) {
  await page.locator(".uk-dh").getByRole("button", { name: "Ещё", exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}
