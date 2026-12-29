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
 * Окно подтверждения: четвёртая цифра PIN-кода подтверждает сама (ADR-0118). Есть причина — остаётся и кнопка `ok`.
 */
export async function confirmWith(dialog: Locator, pin: string, ok: string | RegExp) {
  const field = dialog.getByLabel("PIN-код");
  await expect(field).toBeVisible();
  const button = dialog.getByRole("button", { name: ok, exact: true });
  const reason = (await dialog.locator(".uk-cf__reason").count()) > 0;
  if (!reason) await expect(button).toHaveCount(0);
  await field.fill(pin);
  if (reason) await button.click();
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

/** Окно «Печать и экспорт» документа или карточки, сразу на форме «Этикетки товаров» (ADR-0049). */
export async function openLabels(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "Этикетки товаров" }).check();
  return dialog;
}

/** После проведения приёмки окно открывается само на этикетках («Спрашивать»); тесту они не нужны — закрыть. */
export async function skipLabels(page: Page) {
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: "Этикетки товаров" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

/** «Печать» в открытом окне: возвращает то, что ушло на принтер, — блок `.uk-print-area` вместе с размером страницы. */
export async function printHtml(page: Page): Promise<string> {
  await page.evaluate(() => {
    const w = window as unknown as { __printed: string };
    w.__printed = "";
    window.print = () => {
      w.__printed = document.querySelector(".uk-print-area")?.outerHTML ?? "";
    };
  });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Печать", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: string }).__printed)).not.toBe("");
  // Блок печати убирается, когда сервер отметил печать: до этого на странице он был бы вторым рядом с копией из теста.
  await expect(page.locator(".uk-print-area")).toHaveCount(0);
  return page.evaluate(() => (window as unknown as { __printed: string }).__printed);
}

/** Снимок печати: первый элемент `selector` из `printHtml` в режиме печати, `dotsPerMm` точек на мм. */
export async function printShot(page: Page, html: string, selector: string, path: string, dotsPerMm: number) {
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
      body: `<html><head><style>${css}</style></head><body style="margin:0;background:#fff">${html}</body></html>`,
    }),
  );
  await tmp.goto(url);
  await tmp.evaluate(() => document.fonts.ready);
  // Снимок с запасным шрифтом — не печать программы: проверка, что Inter загружен.
  const inter = await tmp.evaluate(() => [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Inter" && f.status === "loaded"));
  if (!inter) throw new Error("снимок печати: шрифт Inter не загрузился");
  await tmp.locator(selector).first().screenshot({ path, animations: "disabled" });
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

/** «Провести»: приёмка без поставщика сначала спрашивает «Приёмка без поставщика» → «Провести всё равно» (ADR-0031 п. 7). */
export async function clickPost(page: Page) {
  await page.getByRole("button", { name: "Провести" }).click();
  await page.getByRole("dialog").first().waitFor();
  const warn = page.getByRole("dialog", { name: "Приёмка без поставщика" });
  if (await warn.count()) await warn.getByRole("button", { name: "Провести всё равно" }).click();
}

/** Выбор в списке ui-kit (PickList, замечание 18 к b1.2): открыть список и щёлкнуть вариант. */
export async function pick(scope: Locator | Page, label: string | RegExp, option: string | RegExp) {
  // Кнопка списка (aria-haspopup="listbox"), а не одноимённый заголовок столбца с сортировкой.
  await scope.getByRole("button", { name: label, exact: true }).and(scope.locator('[aria-haspopup="listbox"]')).click();
  const list = scope.getByRole("listbox", { name: label });
  await list.getByRole("option", { name: option, exact: true }).click();
  // Список с выбором нескольких остаётся открытым (ADR-0102).
  if ((await list.count()) && (await list.getAttribute("aria-multiselectable", { timeout: 1000 }).catch(() => null))) await list.page().keyboard.press("Escape");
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
  // Документ страницей (ADR-0088): «Отмена» вместо «×».
  if ((await panel.getAttribute("role")) === "region") {
    await panel.getByRole("button", { name: "Отмена", exact: true }).click();
    const drop = panel.page().getByRole("dialog", { name: "Изменения не сохранены" }).getByRole("button", { name: "Не сохранять" });
    if (await drop.isVisible()) await drop.click();
    return;
  }
  await panel.getByRole("button", { name: "Закрыть", exact: true }).first().click();
  const ask = panel.page().getByRole("dialog", { name: "Изменения не сохранены" });
  if (await ask.isVisible()) await ask.getByRole("button", { name: "Закрыть без сохранения" }).click();
}

/** «Изменить» с карандашом: поля страницы открываются на том же месте (ADR-0088). */
export async function editPage(panel: Locator) {
  await panel.getByRole("button", { name: "Изменить", exact: true }).click();
}

/** Действие из «⋯» шапки документа (шаблон §8.3; замечание 174): «Отменить проведение», «Удалить черновик». */
export async function docMenu(page: Page, item: string) {
  await page.locator(".uk-dh").getByRole("button", { name: "Ещё", exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/** «Закрыть смену» — значок на полосе кассы (ТЗ ревизии 255, замечание 326). */
export async function menuCloseShift(page: Page) {
  await page.locator(".uk-rmk__bar").getByRole("button", { name: "Закрыть смену" }).click();
}

/** Необязательные поля новой карточки — под «Ещё поля» (ADR-0078). */
export async function openMore(scope: Page | Locator) {
  await scope.getByRole("button", { name: /^Ещё поля/ }).click();
}

/** Закрытие смены, следующий шаг: 1 наличные → 2 размен → 3 Z-отчёт → 4 проверка (ADR-0078). */
export async function closeStep(close: Locator, name: "Размен на завтра" | "Z-отчёт" | "Проверка") {
  await close.getByRole("button", { name: "Далее" }).click();
  await expect(close.locator("[aria-current=step]")).toContainText(name);
}

/**
 * Закрытие смены до конца с любого шага: без Z-отчёта (об этом сказано на «Проверке»), отложенные чеки удаляются.
 * Возвращает окно «Смена № N закрыта».
 */
export async function finishShift(page: Page): Promise<Locator> {
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  for (const step of ["Размен на завтра", "Z-отчёт", "Проверка"] as const) {
    const now = (await close.locator("[aria-current=step]").innerText()).replace(/\s+/g, " ");
    if (now.includes("Проверка") || (step === "Размен на завтра" && !now.includes("Наличные")) || (step === "Z-отчёт" && now.includes("Z-отчёт"))) continue;
    await closeStep(close, step);
  }
  await expect(close.getByText(/^Z-отчёт внешней кассы не введён/)).toBeVisible();
  const held = close.getByRole("checkbox", { name: "Удалить отложенные чеки" });
  if (await held.isVisible()) await held.check();
  await close.getByRole("button", { name: "Закрыть смену" }).click();
  const done = page.getByRole("dialog", { name: /^Смена № \d+ закрыта$/ });
  await expect(done).toBeVisible();
  return done;
}

/**
 * «Готово» в окне закрытой смены: закрывший остаётся в программе и попадает на «Главную» (замечание 1145) — и снова в кассу,
 * к открытию смены.
 */
export async function leaveShift(page: Page) {
  await page.getByRole("dialog", { name: /^Смена № \d+ закрыта$/ }).getByRole("button", { name: "Готово" }).click();
  await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Главная");
  await page.evaluate(() => (window.location.hash = "#/pos"));
  await expect(page.getByRole("button", { name: "Открыть смену" })).toBeVisible();
}

/** Открыть смену в окне «Открытие смены» (ADR-0113); `badges` — кого ещё отметить: бейджем в «Составе смены». */
export async function openTill(page: Page, ...badges: string[]) {
  const dlg = page.getByRole("dialog", { name: "Открытие смены" });
  await dlg.getByRole("button", { name: "Открыть смену" }).click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Касса", exact: true })).toBeVisible();
  if (badges.length > 0) {
    await page.locator(".uk-rmk__bar").getByRole("button", { name: "Состав смены" }).click();
    const crew = page.getByRole("dialog", { name: "Состав смены" });
    const staff = crew.locator(".uk-rmk__staff");
    await expect(staff).toHaveCount(1);
    for (const [i, code] of badges.entries()) {
      await scanCode(page, code);
      await expect(staff).toHaveCount(i + 2);
    }
    await page.keyboard.press("Escape");
    await expect(crew).toHaveCount(0);
  }
  await expect(page.getByLabel("Сканер или поиск товара")).toBeFocused();
}

/**
 * Закрыть смену этого компьютера без расхождения. Сотрудник не может быть на двух сменах, а кто не на смене, не продаёт
 * (замечание 429): сценарий, открывший смену, закрывает её за собой.
 */
export async function closeShift(page: Page) {
  await menuCloseShift(page);
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  const expected = close.locator(".uk-rmk__row", { hasText: "Должно быть в кассе" }).locator("span").nth(1);
  await expect(expected).toBeVisible();
  await close.getByLabel("Посчитайте наличные в кассе").fill((await expected.innerText()).replace(/[^\d,]/g, ""));
  await finishShift(page);
  await leaveShift(page);
}

/** Запросы к серверу от имени сотрудника (вход по бейджу) — подготовить данные, не проходя экраны. */
export async function apiAs(page: Page, badge: string) {
  const api = `${(process.env.VITE_API_BASE ?? "http://127.0.0.1:8080").replace(/\/$/, "")}/api/v1`;
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  if (!device) throw new Error("нет токена компьютера");
  const login = await page.request.post(`${api}/auth/login/badge`, { headers: { "x-device-token": device }, data: { code: badge } });
  expect(login.ok(), await login.text()).toBe(true);
  const session = ((await login.json()) as { session_token: string }).session_token;
  return async <T>(method: "GET" | "POST", path: string, data?: unknown): Promise<T> => {
    const r = await page.request.fetch(`${api}${path}`, { method, headers: { authorization: `Bearer ${session}` }, data });
    expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBe(true);
    return (await r.text()) ? ((await r.json()) as T) : (undefined as T);
  };
}

/** «PIN-код» у права роли «Владелец» (ADR-0119): включить или выключить. */
export async function rolePin(call: Awaited<ReturnType<typeof apiAs>>, code: string, on: boolean) {
  type Role = { role_id: string; code: string; name: string };
  type Detail = { home_blocks: string[]; permissions: { code: string; granted: boolean; require_pin: boolean; scope: string }[] };
  const owner = (await call<Role[]>("GET", "/auth/roles")).find((r) => r.code === "owner") as Role;
  const d = await call<Detail>("GET", `/auth/roles/${owner.role_id}`);
  const pins = d.permissions.filter((p) => p.require_pin && p.code !== code).map((p) => p.code);
  await call("POST", `/auth/roles/${owner.role_id}`, {
    name: owner.name,
    permissions: d.permissions.filter((p) => p.granted).map((p) => p.code),
    own: d.permissions.filter((p) => p.granted && p.scope === "own").map((p) => p.code),
    home_blocks: d.home_blocks,
    pins: on ? [...pins, code] : pins,
    confirmation: { by: "pin", pin: "4821", user_id: null },
  });
}

/** Свой товар на складе: сценарий не зависит от остатков, которые оставили другие. */
export async function receiveShoe(call: Awaited<ReturnType<typeof apiAs>>, name: string, sizeLabel: string | string[], article: string, place: string | null = null) {
  const refs = await call<{ categories: { id: string; name: string }[]; size_scales: { name: string; values: { id: string; label: string }[] }[] }>("GET", "/catalog/references");
  const sizes = refs.size_scales.find((s) => s.name === "Обувь RU")?.values.filter((v) => [sizeLabel].flat().includes(v.label)) ?? [];
  const { id, version } = await call<{ id: string; version: number }>("POST", "/stock/receipts", { doc_date: new Date().toLocaleDateString("sv-SE"), supplier_id: null, lines: [] });
  await call("POST", `/stock/receipts/${id}/products`, {
    version,
    name,
    article,
    category_id: refs.categories.find((c) => c.name === "Обувь")?.id,
    type_name: "Лоферы",
    gender: "female",
    season: "demi",
    color: "чёрный",
    material: null,
    brand: null,
    country: null,
    description: null,
    attributes: [],
    photo_file_ids: [],
    unit_cost: 1_000_000,
    sale_price: 2_000_000,
    location_id: place,
    sizes: sizes.map((s) => ({ size_value_id: s.id, qty: 3, factory_barcode: null, ntin: null, gtin: null })),
  });
  await call("POST", `/stock/receipts/${id}/post`, { confirmation: { by: "pin", pin: "4821", user_id: null } });
}

/** «Настройки» (ADR-0086): строка по названию, раскрытая, если есть что раскрывать. */
export async function openSetting(page: Page, name: string, card?: string): Promise<Locator> {
  const scope = card ? page.getByRole("region", { name: card, exact: true }) : page;
  const row = scope.locator(".uk-nset-ev").filter({ has: page.locator("b").and(page.getByText(name, { exact: true })) });
  await expect(row).toBeVisible();
  const line = row.locator("button.uk-nset-ev__name");
  if ((await line.count()) && (await line.getAttribute("aria-expanded")) === "false") await line.click();
  return row;
}

/** Выбрать вариант в строке «Настроек»; правка сохраняется сразу — ждём ответа сервера. */
export async function pickSetting(page: Page, name: string, option: string | RegExp, card?: string) {
  const row = await openSetting(page, name, card);
  const radio = row.getByRole("radio", { name: option, exact: true });
  if ((await radio.getAttribute("aria-checked")) === "true") return;
  await saving(page, () => radio.click());
  await expect(radio).toHaveAttribute("aria-checked", "true");
}

/** Поле в строке «Настроек»: набрать и выйти по Enter — сохраняется. */
export async function typeSetting(page: Page, name: string, value: string, card?: string) {
  const row = await openSetting(page, name, card);
  const field = row.getByRole("textbox");
  if ((await field.inputValue()) === value) return;
  await field.fill(value);
  await saving(page, () => field.press("Enter"));
}

/** Действие, после которого настройка уходит на сервер: ждём ответа. */
export async function saving(page: Page, act: () => Promise<unknown>) {
  const done = page.waitForResponse((r) => r.request().method() !== "GET" && r.request().method() !== "OPTIONS");
  await act();
  expect((await done).ok()).toBe(true);
}

/** Масштаб 115 % — как «Мой профиль › Внешний вид» (только на это окно, без сохранения). */
export const scale = (page: Page, on: boolean) =>
  page.evaluate((x) => {
    if (x) document.documentElement.dataset.scale = "115";
    else delete document.documentElement.dataset.scale;
    window.dispatchEvent(new Event("resize"));
  }, on);

/** Элемент виден целиком: в каждом углу и посередине — он сам, а не то, что поверх него. */
export async function wholly(l: Locator) {
  await expect
    .poll(() =>
      l.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const at: [number, number][] = [
          [r.left + 3, r.top + 3],
          [r.right - 3, r.top + 3],
          [r.left + r.width / 2, r.top + r.height / 2],
          [r.left + 3, r.bottom - 3],
          [r.right - 3, r.bottom - 3],
        ];
        return at.every(([x, y]) => {
          const top = document.elementFromPoint(x, y);
          return top !== null && (el.contains(top) || top.contains(el));
        });
      }),
    )
    .toBe(true);
}

/** Новый сотрудник с временным PIN-кодом; `close` — закрыть ему доступ. */
export async function newcomer(page: Page, ownerBadge: string) {
  const call = await apiAs(page, ownerBadge);
  const roles = await call<{ roles: { id: string; name: string }[] }>("GET", "/staff/employees");
  const role = roles.roles.find((r) => r.name === "Продавец")?.id;
  const name = `Новенькая ${Date.now() % 100000}`;
  const made = await call<{ user_id: string; temporary_pin: string }>("POST", "/staff/employees", {
    first_name: name,
    last_name: null,
    position: null,
    role_id: role,
    phone: null,
    whatsapp: null,
    hired_at: null,
    note: null,
    discount_max_bp: null,
    birth_date: null,
    personal_tax_id: null,
  });
  const close = () => call("POST", `/staff/employees/${made.user_id}/close`, { reason: "Проверка", confirmation: { by: "pin", pin: "4821", user_id: null } });
  return { name, pin: made.temporary_pin, close };
}
