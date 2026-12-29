import { expect, test, type Page } from "@playwright/test";
import { login, register, watch } from "./helpers";

// Запуск программы с логотипом, названием и анимацией магазина (ADR-0089, п. 9).
test.use({ contextOptions: { reducedMotion: "no-preference" } });
const CORE = "/api/v1/core";
/** Какая доля ширины заставки в квадрате закрашена красным: логотип в этих проверках — красный квадрат, на заставке — круг.
 * На медленном устройстве логотип — отдельным холстом поверх общего. */
const RED = (box: Element) => {
  const [first, ...over] = [...box.querySelectorAll("canvas")];
  const at = first?.getBoundingClientRect();
  if (!first || !at?.width) return 0;
  const c = Object.assign(document.createElement("canvas"), { width: Math.round(at.width), height: Math.round(at.height) });
  const g = c.getContext("2d");
  if (!g) return 0;
  g.drawImage(first, 0, 0, c.width, c.height);
  for (const l of over) {
    const r = l.getBoundingClientRect();
    g.globalAlpha = Number(getComputedStyle(l).opacity);
    g.drawImage(l, r.x - at.x, r.y - at.y, r.width, r.height);
  }
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if ((d[i] ?? 0) > 200 && (d[i + 1] ?? 255) < 40 && (d[i + 2] ?? 255) < 40) n++;
  return n / c.width ** 2;
};

/** Фото на «Главной» загружены: Safari пишет ошибкой каждое, загрузку которого оборвала перезагрузка страницы. */
const pictures = async (page: Page) => {
  await page.waitForLoadState("networkidle");
  await expect.poll(() => page.evaluate(() => [...document.images].every((i) => i.complete))).toBe(true);
};

test("запуск — логотип, название и анимация магазина; нажатие сразу убирает заставку", async ({ page, browser }) => {
  const errors = watch(page);
  await register(page, "Запуск");
  const me = page.waitForRequest((r) => r.url().endsWith("/auth/me"));
  await login(page);
  const { authorization } = await (await me).allHeaders();
  const headers = { authorization };
  const get = async (path: string) => (await (await page.request.get(CORE + path, { headers })).json()) as Record<string, unknown>;
  const logo = await get("/company/logo");
  const look = await get("/company/look");
  const png = await page.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 600, height: 600 });
    const g = c.getContext("2d");
    if (g) {
      g.fillStyle = "#e00000";
      g.fillRect(0, 0, 600, 600);
    }
    return c.toDataURL("image/png").split(",")[1] ?? "";
  });
  const boot = page.locator("#boot");
  try {
    const file = (await (await page.request.post(`${CORE}/files`, { headers: { ...headers, "content-type": "image/png" }, data: Buffer.from(png, "base64") })).json()) as { id: string };
    expect((await page.request.post(`${CORE}/company/logo`, { headers, data: { logo_file_id: file.id, source_file_id: null, crop: null } })).ok()).toBe(true);
    expect((await page.request.post(`${CORE}/company/look`, { headers, data: { animation: "pulse", font: "lobster" } })).ok()).toBe(true);
    // Вошли — логотип и вид запуска сохранились на телефоне.
    await pictures(page);
    await page.reload();
    await login(page);
    await expect.poll(() => page.evaluate(() => `${localStorage.getItem("retail.store_logo")?.length ?? 0} ${localStorage.getItem("retail.store_look")}`)).toMatch(/^\d{3,}.*pulse/);

    await pictures(page);
    await page.reload();
    await expect(boot).toHaveClass(/boot--pulse boot--font-lobster/);
    await expect(boot.locator(".boot__name")).toHaveText(await page.evaluate(() => localStorage.getItem("retail.store_name") ?? ""));
    await expect.poll(() => boot.evaluate(RED)).toBeGreaterThan(0.01);
    // Доиграла — ушла сама; под ней уже вход.
    await expect(boot).toHaveCount(0, { timeout: 15_000 });
    await page.reload();
    await expect(page.getByRole("button", { name: "Цифра 1", exact: true })).toBeAttached();
    await expect(boot).toBeAttached();
    await page.mouse.click(5, 5);
    await expect(boot).toHaveCount(0, { timeout: 2_000 });

    // Ссылка магазина на телефоне, который ещё не подключали: логотип и название — уже его.
    const link = await page.evaluate(() => document.cookie.match(/shop=(\w+)/)?.[1] ?? "");
    const fresh = await browser.newContext({ reducedMotion: "no-preference" });
    const other = await fresh.newPage();
    await other.goto(new URL(`./?s=${link}`, page.url()).href);
    await expect.poll(() => other.locator("#boot").evaluate(RED)).toBeGreaterThan(0.01);
    await fresh.close();
  } finally {
    await page.request.post(`${CORE}/company/logo`, { headers, data: logo });
    await page.request.post(`${CORE}/company/look`, { headers, data: look });
  }
  expect(errors).toEqual([]);
});

test("«Шёлковая лента» на узком экране улетает и не закрывает логотип", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#boot")).toHaveCount(0, { timeout: 15_000 });
  await page.evaluate(() => {
    const logo = Object.assign(document.createElement("canvas"), { width: 256, height: 256 });
    const g = logo.getContext("2d");
    if (g) {
      g.fillStyle = "#e00000";
      g.fillRect(0, 0, 256, 256);
    }
    const box = Object.assign(document.createElement("div"), { id: "sample" });
    document.body.append(box);
    (window as unknown as { retailBoot: { play: (b: Element, o: object) => void } }).retailBoot.play(box, { name: "Магазин", logo: logo.toDataURL(), animation: "ribbon", font: "inter" });
  });
  // Круг логотипа — треть ширины экрана, то есть 0,09 её квадрата.
  await expect.poll(() => page.locator("#sample").evaluate(RED), { timeout: 40_000 }).toBeGreaterThan(0.085);
});
